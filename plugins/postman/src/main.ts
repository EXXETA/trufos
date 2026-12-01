import type { PluginActivate } from 'shim/plugin';
import { PostmanExporter } from './postman-exporter';
import { PostmanImporter } from './postman-importer';

export const activate: PluginActivate = (host) => ({
  importers: { collection: new PostmanImporter(host.log, host.fs) },
  exporters: { collection: new PostmanExporter(host.log, host.fs, host.collection, host.bodies) },
});
