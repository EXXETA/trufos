import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IndexedExporter } from 'shim/plugin';
import { usePluginStore } from '@/state/pluginStore';
import { ExportEditor } from './ExportEditor';

const eventService = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
  exportCollection: vi.fn(),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn() }));

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: { instance: eventService },
}));

vi.mock('@/components/ui/sonner', () => ({ toast }));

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

/** Puts the given exporters of plugins into the plugin store. */
function receiveExporters(...exporters: IndexedExporter[]) {
  usePluginStore.getState().receive({ plugins: [], contributions: { importers: [], exporters } });
}

async function selectFormat(name: string) {
  await userEvent.click(screen.getByRole('combobox', { name: 'Format' }));
  await userEvent.click(await screen.findByRole('option', { name }));
}

describe('ExportEditor', () => {
  beforeEach(() => {
    receiveExporters();
    eventService.exportCollection.mockResolvedValue({ warnings: [] });
    eventService.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/out' });
  });

  it('exports a password-protected ZIP archive by default', async () => {
    render(<ExportEditor />);

    await userEvent.type(screen.getByLabelText('Password (optional)'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: 'Export as ZIP…' }));

    expect(eventService.showSaveDialog).toHaveBeenCalledWith({
      defaultPath: 'my-api.zip',
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    });
    expect(eventService.exportCollection).toHaveBeenCalledWith('/collection', '/out', 'Zip', {
      includeSecrets: false,
      settings: { password: 'pw' },
    });
    expect(toast.success).toHaveBeenCalled();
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
    render(<ExportEditor />);

    await selectFormat('Postman');
    expect(screen.queryByLabelText('Password (optional)')).toBeNull();
    expect(screen.getByText('Where it goes')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Workspace'), 'team');
    await userEvent.click(screen.getByLabelText(/Include secrets/));
    await userEvent.click(screen.getByRole('button', { name: 'Export as Postman…' }));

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
    render(<ExportEditor />);

    await userEvent.type(screen.getByLabelText('Password (optional)'), 'pw');
    await selectFormat('Postman');

    expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
  });

  it('does not send the settings of a plugin that was disabled meanwhile to ZIP', async () => {
    receiveExporters(
      exporter({ options: [{ id: 'password', type: 'secret', label: 'Password' }] })
    );
    render(<ExportEditor />);

    await selectFormat('Postman');
    await userEvent.type(screen.getByLabelText('Password'), 'plugin-secret');
    act(() => receiveExporters());
    await userEvent.click(screen.getByRole('button', { name: 'Export as ZIP…' }));

    expect(eventService.exportCollection).toHaveBeenCalledWith('/collection', '/out', 'Zip', {
      includeSecrets: false,
      settings: {},
    });
  });

  it('keeps the export running when the exporter falls back to ZIP', async () => {
    receiveExporters(exporter());
    eventService.exportCollection.mockReturnValue(new Promise(() => {}));
    render(<ExportEditor />);

    await selectFormat('Postman');
    await userEvent.click(screen.getByRole('button', { name: 'Export as Postman…' }));
    expect(screen.getByRole('combobox', { name: 'Format' })).toHaveProperty('disabled', true);
    act(() => receiveExporters());

    expect(screen.getByRole('button', { name: 'Exporting…' })).toHaveProperty('disabled', true);
    expect(eventService.exportCollection).toHaveBeenCalledTimes(1);
  });

  it('asks a directory exporter for a directory', async () => {
    receiveExporters(
      exporter({ id: 'bruno.collection', pluginId: 'bruno', name: 'Bruno', target: 'directory' })
    );
    eventService.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/bruno'] });
    render(<ExportEditor />);

    await selectFormat('Bruno');
    await userEvent.click(screen.getByRole('button', { name: 'Export as Bruno…' }));

    expect(eventService.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultPath: '.',
        properties: ['openDirectory', 'createDirectory'],
      })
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
    render(<ExportEditor />);

    await userEvent.click(screen.getByLabelText(/Include secrets/));
    await selectFormat('Postman');

    expect(screen.getByRole('checkbox')).toHaveProperty('disabled', true);
    expect(screen.getByText('The Postman exporter cannot export secrets.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Export as Postman…' }));
    expect(eventService.exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/out',
      'postman.collection',
      expect.objectContaining({ includeSecrets: false })
    );
  });

  it('shows the warnings of the export', async () => {
    eventService.exportCollection.mockResolvedValue({
      warnings: [{ message: 'Not supported', itemName: 'request' }],
    });
    render(<ExportEditor />);

    await userEvent.click(screen.getByRole('button', { name: 'Export as ZIP…' }));

    expect(toast.warning).toHaveBeenCalledWith('Export incomplete', expect.anything());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('does not export if the user cancels the dialog', async () => {
    eventService.showSaveDialog.mockResolvedValue({ canceled: true });
    render(<ExportEditor />);

    await userEvent.click(screen.getByRole('button', { name: 'Export as ZIP…' }));

    expect(eventService.exportCollection).not.toHaveBeenCalled();
  });
});
