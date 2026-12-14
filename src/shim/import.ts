import type { IndexedImporter, QualifiedId } from './plugin';
import { type OptionDescription, ZIP_PASSWORD_OPTION } from './option';

/** What the import dialog shows of an importer, without its ID. */
type ImporterDescription = Omit<IndexedImporter, 'id' | 'pluginId'> & {
  /**
   * The options the user fills in before the import, e.g. a password. Importers of plugins have
   * none.
   */
  options?: readonly OptionDescription[];
  /** Whether the collection keeps the title of the source, so the user does not enter one. */
  keepsTitle?: boolean;
};

/**
 * The importers of the app itself, described like the importers of plugins, so the import dialog
 * renders all of them the same way. The main process registers their implementations by
 * {@link BuiltInImportStrategy}.
 */
export const BUILT_IN_IMPORTERS = Object.freeze([
  {
    id: 'Zip' as const,
    name: 'ZIP',
    source: 'file',
    extensions: ['zip'],
    keepsTitle: true,
    options: [
      {
        id: ZIP_PASSWORD_OPTION,
        type: 'secret',
        label: 'Password (if encrypted)',
        placeholder: 'The password the archive was exported with',
      },
    ],
  },
] satisfies (ImporterDescription & { id: string })[]);

/** The ID of a built-in importer. */
export type BuiltInImportStrategy = (typeof BUILT_IN_IMPORTERS)[number]['id'];

/** A built-in importer, or the {@link QualifiedId} of an importer contributed by a plugin. */
export type ImportStrategy = BuiltInImportStrategy | QualifiedId;

/** An importer the user can choose in the import dialog: a built-in one or one of a plugin. */
export type ImporterInfo = ImporterDescription & { id: ImportStrategy };

/** What the user chose for an import. */
export interface ImportOptions {
  /** The title of the new collection, unless the importer {@link ImporterDescription.keepsTitle}. */
  title?: string;
  /** The values of the options of the importer the user filled in, by option ID. */
  settings: Record<string, string>;
}

/**
 * Whether the given strategy is a built-in importer rather than one of a plugin.
 * @param strategy the strategy to check
 */
export function isBuiltInImportStrategy(
  strategy: ImportStrategy
): strategy is BuiltInImportStrategy {
  return BUILT_IN_IMPORTERS.some(({ id }) => id === strategy);
}
