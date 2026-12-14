import type { ExportOptionContribution } from './plugin';

/**
 * An option the user fills in before an import or an export, e.g. a password. Exporters of plugins
 * declare theirs as `ExportOptionContribution`, which keeps its name as part of the plugin API.
 */
export type OptionDescription = ExportOptionContribution;

/** The option of the ZIP import and export with the password of the archive (AES-256). */
export const ZIP_PASSWORD_OPTION = 'password';
