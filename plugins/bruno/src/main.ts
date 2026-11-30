import type { PluginActivate } from 'shim/plugin';
import { BrunoExporter } from './bruno-exporter';
import { BrunoImporter } from './bruno-importer';

export const activate: PluginActivate = (host) => ({
  importers: { collection: new BrunoImporter(host.log, host.fs) },
  exporters: { collection: new BrunoExporter(host.log, host.fs, host.collection, host.bodies) },
});
