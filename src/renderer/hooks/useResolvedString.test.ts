import { renderHook, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import type { FolderInfo } from 'shim/collection-model';
import type { EnvironmentMap } from 'shim/objects/environment';
import type { TrufosRequest } from 'shim/objects/request';
import type { VariableMap } from 'shim/objects/variables';

const resolveVariablesInString =
  vi.fn<(ownerId: string, string: string) => Promise<string | null>>();

// the mocks are hoisted, so they must not dereference the variables above before the tests run
vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: {
    instance: {
      resolveVariablesInString: (ownerId: string, string: string) =>
        resolveVariablesInString(ownerId, string),
    },
  },
}));

/**
 * col
 * ├── f1   the folder of the request
 * │   └── r1
 * └── f2   another folder
 */
const collectionState = {
  collection: {
    id: 'col',
    type: 'collection' as const,
    variables: {} as VariableMap,
    environments: {} as EnvironmentMap,
  },
  selectedEnvironmentKey: undefined as string | undefined,
  folders: new Map<string, Pick<FolderInfo, 'id' | 'parentId' | 'type' | 'variables'>>(),
  requests: new Map<string, Pick<TrufosRequest, 'parentId'>>(),
};
vi.mock('@/state/collectionStore', () => ({
  useCollectionStore: (selector: (state: typeof collectionState) => unknown) =>
    selector(collectionState),
}));

import { useResolvedString } from './useResolvedString';

/** Replaces a folder, the way the store does when it changes. */
function setFolder(id: string, variables: VariableMap) {
  collectionState.folders = new Map(collectionState.folders).set(id, {
    id,
    parentId: 'col',
    type: 'folder',
    variables,
  });
}

describe('useResolvedString', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    collectionState.collection.variables = {};
    collectionState.collection.environments = {};
    collectionState.selectedEnvironmentKey = undefined;
    collectionState.folders = new Map();
    setFolder('f1', {});
    setFolder('f2', {});
    collectionState.requests = new Map([['r1', { parentId: 'f1' }]]);
  });

  it('should return the resolved string', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue('https://example.com/users');

    // Act
    const { result } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}/users'));

    // Assert
    expect(result.current).toBeUndefined(); // still pending
    await waitFor(() => expect(result.current).toBe('https://example.com/users'));
    expect(resolveVariablesInString).toHaveBeenCalledWith('r1', '{{ baseUrl }}/users');
  });

  it('should return null when a variable is not defined', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue(null);

    // Act
    const { result } = renderHook(() => useResolvedString('r1', '{{ missing }}'));

    // Assert
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('should stay pending when the resolution fails', async () => {
    // Arrange
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    resolveVariablesInString.mockRejectedValue(new Error('IPC is broken'));

    // Act
    const { result } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));

    // Assert
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it('should resolve again when the string changes', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(({ string }) => useResolvedString('r1', string), {
      initialProps: { string: 'a' },
    });
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    resolveVariablesInString.mockResolvedValue('second');
    rerender({ string: 'b' });

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
    expect(resolveVariablesInString).toHaveBeenCalledTimes(2);
  });

  it('should resolve again when the collection variables change', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    collectionState.collection.variables = { baseUrl: { value: 'https://example.com' } };
    resolveVariablesInString.mockResolvedValue('second');
    rerender();

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
  });

  it('should resolve again when another environment is selected', async () => {
    // Arrange
    collectionState.collection.environments = { dev: { variables: {} }, prod: { variables: {} } };
    collectionState.selectedEnvironmentKey = 'dev';
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    collectionState.selectedEnvironmentKey = 'prod';
    resolveVariablesInString.mockResolvedValue('second');
    rerender();

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
  });

  it('should resolve again when a folder of the request changes', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    setFolder('f1', { baseUrl: { value: 'https://example.com' } });
    resolveVariablesInString.mockResolvedValue('second');
    rerender();

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
  });

  it('should not resolve again when another folder changes', async () => {
    // Arrange
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    setFolder('f2', { baseUrl: { value: 'https://example.com' } });
    rerender();

    // Assert
    expect(resolveVariablesInString).toHaveBeenCalledTimes(1);
  });

  it('should resolve again when the request is moved to another folder', async () => {
    // Arrange
    setFolder('f2', { baseUrl: { value: 'https://example.com' } });
    resolveVariablesInString.mockResolvedValue('first');
    const { result, rerender } = renderHook(() => useResolvedString('r1', '{{ baseUrl }}'));
    await waitFor(() => expect(result.current).toBe('first'));

    // Act
    collectionState.requests = new Map([['r1', { parentId: 'f2' }]]);
    resolveVariablesInString.mockResolvedValue('second');
    rerender();

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
  });

  it('should ignore the result of an outdated resolution', async () => {
    // Arrange: the first resolution finishes after the second one
    let resolveFirst!: (value: string) => void;
    resolveVariablesInString.mockReturnValueOnce(
      new Promise((resolve) => (resolveFirst = resolve))
    );
    resolveVariablesInString.mockResolvedValueOnce('second');
    const { result, rerender } = renderHook(({ string }) => useResolvedString('r1', string), {
      initialProps: { string: 'a' },
    });

    // Act
    rerender({ string: 'b' });
    await waitFor(() => expect(result.current).toBe('second'));
    resolveFirst('first');

    // Assert
    await waitFor(() => expect(result.current).toBe('second'));
  });
});
