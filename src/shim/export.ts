import type { ExportStrategy } from './event-service';
import type { IndexedExporter } from './plugin/contributions';

/** An exporter the user can choose in the Export tab: a built-in one or one of a plugin. */
export type ExporterInfo = Omit<IndexedExporter, 'id' | 'pluginId'> & { id: ExportStrategy };

/**
 * The exporters of the app itself, described like the exporters of plugins, so the Export tab
 * renders all of them the same way. The main process registers their implementations under the
 * same IDs.
 */
export const BUILT_IN_EXPORTERS: readonly [ExporterInfo, ...ExporterInfo[]] = [
  {
    id: 'Zip',
    name: 'ZIP',
    target: 'file',
    extensions: ['zip'],
    canExportSecrets: true,
    options: [
      {
        id: 'password',
        type: 'secret',
        label: 'Password (optional)',
        placeholder: 'Encrypt the archive with AES-256',
        description: 'Without a password, included secrets are stored unencrypted in the archive.',
      },
    ],
  },
];
