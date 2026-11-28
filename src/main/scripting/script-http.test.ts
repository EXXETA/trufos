import { describe, expect, it, vi } from 'vitest';
import {
  createScriptRequest,
  createScriptResponse,
  type ScriptRequestSource,
  type ScriptResponseSource,
} from './script-http';
import type { ScriptRealm } from './script-realm';

/** The realm of the tests themselves. */
const realm: ScriptRealm = { parseJson: JSON.parse, promise: (promise) => promise };

function responseSource(overrides: Partial<ScriptResponseSource> = {}): ScriptResponseSource {
  return {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'], empty: undefined },
    duration: 12,
    size: 7,
    readText: vi.fn(() => Promise.resolve('{"a":1}')),
    ...overrides,
  };
}

function requestSource(overrides: Partial<ScriptRequestSource> = {}): ScriptRequestSource {
  return {
    method: 'POST',
    url: 'http://localhost/login',
    headers: { accept: 'application/json' },
    readText: vi.fn(() => Promise.resolve('{"user":"me"}')),
    ...overrides,
  };
}

describe('createScriptResponse()', () => {
  it('should provide the response as frozen objects', () => {
    // Act
    const response = createScriptResponse(responseSource(), realm);

    // Assert
    expect(response).toMatchObject({ status: 200, statusText: 'OK', duration: 12, size: 7 });
    expect(Object.isFrozen(response)).toBe(true);
    expect(Object.isFrozen(response.headers)).toBe(true);
    expect(Object.isFrozen(response.headers['set-cookie'])).toBe(true);
  });

  it('should leave out headers without value', () => {
    // Act
    const { headers } = createScriptResponse(responseSource(), realm);

    // Assert
    expect(headers).toEqual({ 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] });
  });

  it('should provide a header with one value as a string', () => {
    // Act
    const { headers } = createScriptResponse(
      responseSource({ headers: { 'x-one': ['a'], 'x-two': ['a', 'b'] } }),
      realm
    );

    // Assert
    expect(headers).toEqual({ 'x-one': 'a', 'x-two': ['a', 'b'] });
  });

  it('should read the body only once', async () => {
    // Arrange
    const source = responseSource();
    const response = createScriptResponse(source, realm);

    // Act
    await response.text();
    await response.json();

    // Assert
    expect(source.readText).toHaveBeenCalledOnce();
  });

  it('should not read the body if the script does not ask for it', () => {
    // Arrange
    const source = responseSource();

    // Act
    createScriptResponse(source, realm);

    // Assert
    expect(source.readText).not.toHaveBeenCalled();
  });

  it('should parse the body with the given parser', async () => {
    // Arrange
    const parseJson = vi.fn((text: string): unknown => JSON.parse(text));

    // Act
    const json = await createScriptResponse(responseSource(), { ...realm, parseJson }).json();

    // Assert
    expect(json).toEqual({ a: 1 });
    expect(parseJson).toHaveBeenCalledWith('{"a":1}');
  });

  it('should reject a body that is not valid JSON', async () => {
    // Arrange
    const source = responseSource({ readText: () => Promise.resolve('nope') });

    // Act & Assert
    await expect(createScriptResponse(source, realm).json()).rejects.toBeInstanceOf(SyntaxError);
  });

  it('should keep the size readable if the body cannot be read', async () => {
    // Arrange
    const error = new Error('too large');
    const source = responseSource({ size: 6_000_000, readText: () => Promise.reject(error) });
    const response = createScriptResponse(source, realm);

    // Act & Assert
    await expect(response.text()).rejects.toBe(error);
    expect(response.size).toBe(6_000_000);
  });
});

describe('createScriptRequest()', () => {
  it('should provide the request as frozen objects', async () => {
    // Act
    const request = createScriptRequest(requestSource(), realm);

    // Assert
    expect(request).toMatchObject({ method: 'POST', url: 'http://localhost/login' });
    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(request.headers)).toBe(true);
    await expect(request.json()).resolves.toEqual({ user: 'me' });
  });

  it('should resolve undefined for a request without a text body', async () => {
    // Arrange
    const request = createScriptRequest(
      requestSource({ readText: () => Promise.resolve(undefined) }),
      realm
    );

    // Act & Assert
    await expect(request.text()).resolves.toBeUndefined();
    await expect(request.json()).rejects.toThrow('The request has no text body.');
  });
});
