import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexedImporter } from 'shim/plugin';
import { usePluginStore } from '@/state/pluginStore';
import { CollectionImport } from './CollectionImport';

const eventService = vi.hoisted(() => ({ showOpenDialog: vi.fn(), importCollection: vi.fn() }));

const changeCollection = vi.hoisted(() => vi.fn());

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: { instance: eventService },
}));

vi.mock('@/state/collectionStore', () => ({
  useCollectionActions: () => ({ changeCollection }),
}));

/** Puts the given importers of plugins into the plugin store. */
function receiveImporters(...importers: IndexedImporter[]) {
  usePluginStore.getState().receive({ plugins: [], contributions: { importers, exporters: [] } });
}

function importer(overrides: Partial<IndexedImporter> = {}): IndexedImporter {
  return {
    id: 'postman.collection',
    pluginId: 'postman',
    name: 'Postman',
    source: 'file',
    extensions: ['json'],
    ...overrides,
  };
}

describe('CollectionImport', () => {
  beforeEach(() => {
    receiveImporters();
  });

  it('shows a tab for every importer of a plugin', () => {
    receiveImporters(
      importer(),
      importer({ id: 'insomnia.collection', pluginId: 'insomnia', name: 'Insomnia v4' })
    );

    render(<CollectionImport onClose={vi.fn()} />);

    expect(screen.getByRole('tab', { name: 'Postman' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Insomnia v4' })).toBeTruthy();
  });

  it('cannot switch tabs or be closed while importing', async () => {
    receiveImporters(importer());
    eventService.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/collection'] });
    changeCollection.mockReturnValue(new Promise(() => {}));
    const onClose = vi.fn();
    render(<CollectionImport onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: /Select directory of the existing/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Open Collection' }));
    await userEvent.keyboard('{Escape}');

    expect(screen.getByRole('tab', { name: 'Postman' })).toHaveProperty('disabled', true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows no tab for an importer without a plugin', () => {
    render(<CollectionImport onClose={vi.fn()} />);

    expect(screen.queryByRole('tab', { name: 'Postman' })).toBeNull();
  });

  it('accepts the file types of a file importer', async () => {
    receiveImporters(importer({ extensions: ['json', 'yaml'] }));
    render(<CollectionImport onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('tab', { name: 'Postman' }));

    expect(screen.getByText('Postman exports .json or .yaml files')).toBeTruthy();
    expect(document.querySelector('input[type="file"]')?.getAttribute('accept')).toBe(
      '.json,.yaml'
    );
  });

  it('asks a directory importer for a directory', async () => {
    receiveImporters(importer({ name: 'Hoppscotch', source: 'directory', extensions: [] }));
    render(<CollectionImport onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('tab', { name: 'Hoppscotch' }));

    expect(screen.getByText('Select Hoppscotch collection directory')).toBeTruthy();
    expect(screen.getByText('Select directory for new collection')).toBeTruthy();
  });

  describe('ZIP', () => {
    beforeEach(() => {
      vi.stubGlobal('electron', { getAbsoluteFilePath: (file: File) => `/${file.name}` });
      eventService.importCollection.mockResolvedValue({ dirPath: '/target', warnings: [] });
      changeCollection.mockResolvedValue(true);
    });

    /** Picks the archive with the file input and the target directory with the native dialog. */
    async function pickArchiveAndTarget() {
      await userEvent.click(screen.getByRole('tab', { name: 'ZIP' }));
      await userEvent.upload(
        document.querySelector<HTMLInputElement>('input[type="file"]')!,
        new File(['zip'], 'export.zip', { type: 'application/zip' })
      );
      eventService.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/target'] });
      await userEvent.click(
        screen.getByRole('button', { name: /Select directory for new collection/ })
      );
    }

    it('imports an archive with its own title and without a password', async () => {
      const onClose = vi.fn();
      render(<CollectionImport onClose={onClose} />);

      await pickArchiveAndTarget();

      expect(screen.queryByPlaceholderText('Name of the new collection')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Complete Import' }));
      expect(eventService.importCollection).toHaveBeenCalledWith('/export.zip', '/target', 'Zip', {
        title: undefined,
        settings: {},
      });
      expect(changeCollection).toHaveBeenCalledWith('/target');
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('passes the password of an encrypted archive', async () => {
      render(<CollectionImport onClose={vi.fn()} />);

      await pickArchiveAndTarget();
      await userEvent.type(screen.getByLabelText('Password (if encrypted)'), 'pw');
      await userEvent.click(screen.getByRole('button', { name: 'Complete Import' }));

      expect(eventService.importCollection).toHaveBeenCalledWith('/export.zip', '/target', 'Zip', {
        title: undefined,
        settings: { password: 'pw' },
      });
    });
  });
});
