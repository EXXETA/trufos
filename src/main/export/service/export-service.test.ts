import { describe, expect, it, vi } from 'vitest';
import { PluginService } from 'main/plugin/plugin-service';
import { InternalError } from 'main/error/internal-error';
import type { CollectionExporter } from 'shim/plugin';
import { ExportService } from './export-service';
import { ZipExporter } from './zip-exporter';
import { NO_EXPORT_OPTIONS } from './export.test-helpers';

describe('ExportService', () => {
  it('exports with an exporter of a plugin', async () => {
    const exporter: CollectionExporter = { exportCollection: vi.fn(async () => {}) };
    const getExporter = vi.spyOn(PluginService.instance, 'getExporter');
    getExporter.mockResolvedValueOnce(exporter);

    const options = { includeSecrets: true, settings: { token: 'abc' } };

    await ExportService.instance.exportCollection(
      '/collection',
      '/export.json',
      'my-plugin.x',
      options
    );

    expect(getExporter).toHaveBeenCalledWith('my-plugin.x');
    expect(exporter.exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/export.json',
      options,
      expect.any(Function)
    );
  });

  it('exports a ZIP archive with the built-in exporter', async () => {
    const exportCollection = vi
      .spyOn(ZipExporter.prototype, 'exportCollection')
      .mockResolvedValueOnce();
    const getExporter = vi.spyOn(PluginService.instance, 'getExporter');

    const options = { includeSecrets: false, settings: { password: 'pw' } };

    await ExportService.instance.exportCollection('/collection', '/export.zip', 'Zip', options);

    expect(exportCollection).toHaveBeenCalledWith(
      '/collection',
      '/export.zip',
      options,
      expect.any(Function)
    );
    expect(getExporter).not.toHaveBeenCalled();
  });

  it('logs the IDs of the settings but not their values', async () => {
    vi.spyOn(PluginService.instance, 'getExporter').mockResolvedValueOnce({
      exportCollection: async () => {},
    });
    const info = vi.spyOn(logger, 'info').mockImplementation(() => logger);

    await ExportService.instance.exportCollection('/collection', '/out', 'p.x', {
      includeSecrets: false,
      settings: { password: 'hunter2' },
    });

    expect(info).toHaveBeenCalledWith(expect.stringContaining('"p.x"'), {
      includeSecrets: false,
      settings: ['password'],
    });
  });

  it('returns and logs the warnings of the exporter', async () => {
    const warning = { message: 'Not supported', itemName: 'request' };
    vi.spyOn(PluginService.instance, 'getExporter').mockResolvedValueOnce({
      exportCollection: async (_dirPath, _targetPath, _options, reportWarning) =>
        reportWarning(warning),
    });
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

    const result = await ExportService.instance.exportCollection(
      '/collection',
      '/out',
      'p.x',
      NO_EXPORT_OPTIONS
    );

    expect(result).toEqual({ warnings: [warning] });
    expect(warn).toHaveBeenCalledWith('Export warning: Not supported', warning);
  });

  it('throws if no exporter is registered for the strategy', async () => {
    vi.spyOn(PluginService.instance, 'getExporter').mockResolvedValueOnce(undefined);

    const action = ExportService.instance.exportCollection(
      '/collection',
      '/out',
      'unknown.x',
      NO_EXPORT_OPTIONS
    );

    await expect(action).rejects.toThrow(InternalError);
  });
});
