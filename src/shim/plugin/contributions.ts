import type { ExporterContribution, ImporterContribution, PluginPermission } from './manifest';

/**
 * The ID of a contribution outside its plugin: the ID of the plugin and the ID of the contribution
 * in the plugin's manifest, joined with a dot, e.g. `postman.collection`. Built-in IDs never
 * contain a dot, so they cannot collide with plugin contributions.
 */
export type QualifiedId = `${string}.${string}`;

/**
 * @param pluginId the ID of the plugin
 * @param contributionId the ID of the contribution in the plugin's manifest
 * @returns the ID of the contribution outside its plugin
 */
export function qualifyId(pluginId: string, contributionId: string): QualifiedId {
  return `${pluginId}.${contributionId}`;
}

/**
 * @param id an ID that may be a {@link QualifiedId}
 * @returns the ID of the plugin and of the contribution, or undefined if the ID is not qualified
 */
export function splitQualifiedId(
  id: string
): { pluginId: string; contributionId: string } | undefined {
  const index = id.indexOf('.');
  if (index === -1) return undefined;
  return { pluginId: id.slice(0, index), contributionId: id.slice(index + 1) };
}

/** A contribution of an enabled plugin, marked with its {@link QualifiedId} and its plugin. */
type IndexedContribution<T extends { id: string }> = Omit<T, 'id'> & {
  id: QualifiedId;
  pluginId: string;
};

export type IndexedImporter = IndexedContribution<ImporterContribution>;
export type IndexedExporter = IndexedContribution<ExporterContribution> & {
  /** Whether the exporter can export secrets, i.e. its plugin declares the `secrets` permission. */
  canExportSecrets: boolean;
};

/** The contributions of all enabled plugins, built from their manifests. */
export interface PluginContributions {
  importers: IndexedImporter[];
  exporters: IndexedExporter[];
}

/** What the app knows about a plugin without loading it. */
export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: PluginPermission[];
  enabled: boolean;
  /** Why the plugin cannot be used in this session, e.g. its activation failed. */
  error?: string;
}

/** All plugins and the contributions of the enabled ones, taken at the same moment. */
export interface PluginsSnapshot {
  plugins: PluginInfo[];
  contributions: PluginContributions;
}
