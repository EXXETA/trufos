import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexedExporter } from 'shim/plugin';
import { usePluginStore } from '@/state/pluginStore';
import { CollectionExport } from './CollectionExport';

const eventService = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
  exportCollection: vi.fn(),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn() }));

const showError = vi.hoisted(() => vi.fn());

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: { instance: eventService },
}));

vi.mock('@/components/ui/sonner', () => ({ toast }));

vi.mock('@/error/errorHandler', () => ({ showError }));

vi.mock('@/state/collectionStore', () => ({
  useCollectionStore: (
    selector: (state: { collection: { dirPath: string; title: string } }) => unknown
  ) => selector({ collection: { dirPath: '/collection', title: 'My API' } }),
}));

function exporter(overrides: Partial<IndexedExporter> = {}): IndexedExporter {
  return {
    id: 'postman.collection',
    pluginId: 'postman',
    name: 'Postman',
    target: 'file',
    extensions: ['json'],
    options: [],
    canExportSecrets: true,
    ...overrides,
  };
}

const bruno = exporter({
  id: 'bruno.collection',
  pluginId: 'bruno',
  name: 'Bruno',
  target: 'directory',
  extensions: [],
});

/** Puts the given exporters of plugins into the plugin store. */
function receiveExporters(...exporters: IndexedExporter[]) {
  usePluginStore.getState().receive({ plugins: [], contributions: { importers: [], exporters } });
}

async function selectFormat(name: string) {
  await userEvent.click(screen.getByRole('tab', { name }));
}

/** Picks the target of the shown exporter through the mocked save or open dialog. */
async function pickTarget() {
  await userEvent.click(
    screen.getByRole('button', { name: /Select (file|directory) to export to/ })
  );
}

function exportButton(name: string): HTMLElement {
  return screen.getByRole('button', { name: `Export as ${name}` });
}

describe('CollectionExport', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    receiveExporters();
    eventService.exportCollection.mockResolvedValue({ warnings: [] });
    eventService.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/out' });
    eventService.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/bruno'] });
  });

  it('exports a password-protected ZIP archive by default and closes', async () => {
    render(<CollectionExport onClose={onClose} />);

    await userEvent.type(screen.getByLabelText('Password (optional)'), 'pw');
    await pickTarget();
    await userEvent.click(exportButton('ZIP'));

    expect(eventService.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'my-api.zip',
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    });
    expect(eventService.exportCollection).toHaveBeenCalledWith('/collection', '/out', 'Zip', {
      includeSecrets: false,
      settings: { password: 'pw' },
    });
    expect(toast.success).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('disables the export until a target is picked', async () => {
    render(<CollectionExport onClose={onClose} />);

    expect(exportButton('ZIP')).toHaveProperty('disabled', true);
    await pickTarget();
    expect(exportButton('ZIP')).toHaveProperty('disabled', false);
  });

  it('renders the options an exporter of a plugin declares', async () => {
    receiveExporters(
      exporter({
        options: [
          { id: 'workspace', type: 'text', label: 'Workspace', description: 'Where it goes' },
          { id: 'token', type: 'secret', label: 'API token' },
        ],
      })
    );
    render(<CollectionExport onClose={onClose} />);

    await selectFormat('Postman');
    expect(screen.queryByLabelText('Password (optional)')).toBeNull();
    expect(screen.getByText('Where it goes')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Workspace'), 'team');
    await userEvent.click(screen.getByLabelText(/Include secrets/));
    await pickTarget();
    await userEvent.click(exportButton('Postman'));

    expect(eventService.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'my-api.json',
      filters: [{ name: 'Postman', extensions: ['json'] }],
    });
    // the token is left empty, so it is not sent
    expect(eventService.exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/out',
      'postman.collection',
      { includeSecrets: true, settings: { workspace: 'team' } }
    );
  });

  it('does not take the settings of one exporter over to another', async () => {
    receiveExporters(
      exporter({ options: [{ id: 'password', type: 'secret', label: 'Password' }] })
    );
    render(<CollectionExport onClose={onClose} />);

    await userEvent.type(screen.getByLabelText('Password (optional)'), 'pw');
    await selectFormat('Postman');

    expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
  });

  it('does not take the target of one exporter over to another', async () => {
    receiveExporters(bruno);
    render(<CollectionExport onClose={onClose} />);

    await pickTarget();
    await selectFormat('Bruno');

    expect(screen.getByRole('button', { name: /Select directory to export to/ })).toBeTruthy();
    expect(exportButton('Bruno')).toHaveProperty('disabled', true);
  });

  it('does not send the settings of a plugin that was disabled meanwhile to ZIP', async () => {
    receiveExporters(
      exporter({ options: [{ id: 'password', type: 'secret', label: 'Password' }] })
    );
    render(<CollectionExport onClose={onClose} />);

    await selectFormat('Postman');
    await userEvent.type(screen.getByLabelText('Password'), 'plugin-secret');
    await pickTarget();
    act(() => receiveExporters());
    await pickTarget();
    await userEvent.click(exportButton('ZIP'));

    expect(eventService.exportCollection).toHaveBeenCalledWith('/collection', '/out', 'Zip', {
      includeSecrets: false,
      settings: {},
    });
  });

  it('keeps the export running when the exporter falls back to ZIP', async () => {
    receiveExporters(exporter());
    eventService.exportCollection.mockReturnValue(new Promise(() => {}));
    render(<CollectionExport onClose={onClose} />);

    await selectFormat('Postman');
    await pickTarget();
    await userEvent.click(exportButton('Postman'));
    expect(screen.getByRole('tab', { name: 'Postman' })).toHaveProperty('disabled', true);
    act(() => receiveExporters());

    expect(screen.getByRole('button', { name: 'Exporting…' })).toHaveProperty('disabled', true);
    expect(eventService.exportCollection).toHaveBeenCalledTimes(1);
  });

  it('asks a directory exporter for a directory', async () => {
    receiveExporters(bruno);
    render(<CollectionExport onClose={onClose} />);

    await selectFormat('Bruno');
    await pickTarget();
    await userEvent.click(exportButton('Bruno'));

    expect(eventService.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] })
    );
    expect(eventService.exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/bruno',
      'bruno.collection',
      expect.anything()
    );
  });

  it('does not offer secrets to an exporter that cannot export them', async () => {
    receiveExporters(exporter({ canExportSecrets: false }));
    render(<CollectionExport onClose={onClose} />);

    await userEvent.click(screen.getByLabelText(/Include secrets/));
    await selectFormat('Postman');

    expect(screen.getByRole('checkbox')).toHaveProperty('disabled', true);
    expect(screen.getByText('The Postman exporter cannot export secrets.')).toBeTruthy();
    await pickTarget();
    await userEvent.click(exportButton('Postman'));
    expect(eventService.exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/out',
      'postman.collection',
      expect.objectContaining({ includeSecrets: false })
    );
  });

  it('closes after an export with warnings', async () => {
    eventService.exportCollection.mockResolvedValue({
      warnings: [{ message: 'Not supported', itemName: 'request' }],
    });
    render(<CollectionExport onClose={onClose} />);

    await pickTarget();
    await userEvent.click(exportButton('ZIP'));

    expect(toast.warning).toHaveBeenCalledWith('Export incomplete', expect.anything());
    expect(toast.success).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open if the export fails', async () => {
    eventService.exportCollection.mockRejectedValue(new Error('disk full'));
    render(<CollectionExport onClose={onClose} />);

    await pickTarget();
    await userEvent.click(exportButton('ZIP'));

    expect(showError).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(exportButton('ZIP')).toHaveProperty('disabled', false);
  });

  it('cannot be closed while exporting', async () => {
    eventService.exportCollection.mockReturnValue(new Promise(() => {}));
    render(<CollectionExport onClose={onClose} />);

    await pickTarget();
    await userEvent.click(exportButton('ZIP'));
    await userEvent.keyboard('{Escape}');

    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the dialog without a target if picking is canceled', async () => {
    eventService.showSaveDialog.mockResolvedValue({ canceled: true });
    render(<CollectionExport onClose={onClose} />);

    await pickTarget();

    expect(exportButton('ZIP')).toHaveProperty('disabled', true);
    expect(eventService.exportCollection).not.toHaveBeenCalled();
  });
});
