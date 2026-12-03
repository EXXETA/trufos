import type { PluginActivate } from 'shim/plugin';
import { HarImporter } from './har-importer';

export const activate: PluginActivate = (host) => ({
  importers: { archive: new HarImporter(host.log, host.fs) },
});
