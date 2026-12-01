import type { IndexedExporter, QualifiedId } from './plugin/contributions';

/** What the export dialog shows of an exporter, without its ID. */
type ExporterDescription = Omit<IndexedExporter, 'id' | 'pluginId'>;

/** The option of the ZIP export that encrypts the archive with AES-256. */
export const ZIP_PASSWORD_OPTION = 'password';

/**
 * The exporters of the app itself, described like the exporters of plugins, so the export dialog
 * renders all of them the same way. The main process registers their implementations by
 * {@link BuiltInExportStrategy}.
 */
export const BUILT_IN_EXPORTERS = Object.freeze([
  {
    id: 'Zip' as const,
    name: 'ZIP',
    target: 'file',
    extensions: ['zip'],
    canExportSecrets: true,
    options: [
      {
        id: ZIP_PASSWORD_OPTION,
        type: 'secret',
        label: 'Password (optional)',
        placeholder: 'Encrypt the archive with AES-256',
        description: 'Without a password, included secrets are stored unencrypted in the archive.',
      },
    ],
  },
] satisfies (ExporterDescription & { id: string })[]);

/** The ID of a built-in exporter. */
export type BuiltInExportStrategy = (typeof BUILT_IN_EXPORTERS)[number]['id'];

/** A built-in exporter, or the {@link QualifiedId} of an exporter contributed by a plugin. */
export type ExportStrategy = BuiltInExportStrategy | QualifiedId;

/** An exporter the user can choose in the export dialog: a built-in one or one of a plugin. */
export type ExporterInfo = ExporterDescription & { id: ExportStrategy };

/**
 * Whether the given strategy is a built-in exporter rather than one of a plugin.
 * @param strategy the strategy to check
 */
export function isBuiltInExportStrategy(
  strategy: ExportStrategy
): strategy is BuiltInExportStrategy {
  return BUILT_IN_EXPORTERS.some(({ id }) => id === strategy);
}
