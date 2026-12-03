import type { Collection } from '../objects/collection';
import type { Folder } from '../objects/folder';
import type { TrufosRequest } from '../objects/request';
import type { ScriptType } from '../scripting';

/** A problem with a part of a collection that was skipped or handled partially. */
export interface ItemWarning {
  message: string;
  itemName?: string;
  itemType?: string;
}

/** A problem with a part of an imported collection that was skipped or imported partially. */
export interface ImportWarning extends ItemWarning {
  /** The file of the imported collection the problem is in. */
  filePath?: string;
}

/** A problem with a part of an exported collection that was skipped or exported partially. */
export type ExportWarning = ItemWarning;

/** What the user chose for an export. */
export interface ExportOptions {
  /**
   * Whether the user chose to export the secrets. An exporter passes it on to
   * {@link PluginCollectionReader.read}.
   */
  includeSecrets: boolean;
  /**
   * The values of the options of the exporter the user filled in, by the ID of the option, see
   * `ExportOptionContribution`. An option the user left empty has no entry.
   */
  settings: Readonly<Record<string, string>>;
}

/**
 * A saved request of a collection read with {@link PluginCollectionReader.read}. Its text body is
 * not part of it, it is opened with {@link PluginBodies.openRequestBody}.
 */
export interface ExportedRequest extends Omit<TrufosRequest, 'draft'> {
  /** The directory of the request, to open its body with {@link PluginBodies.openRequestBody}. */
  dirPath: string;
  /** The scripts of the request by their type. A request without a script has no entry for it. */
  scripts: Partial<Record<ScriptType, string>>;
}

export type ExportedChild = ExportedFolder | ExportedRequest;

export interface ExportedFolder extends Omit<Folder, 'children'> {
  children: ExportedChild[];
}

/**
 * The saved state of a collection: drafts are not part of it. Secrets, i.e. auth and the values of
 * secret variables, are only part of it if they were asked for and the plugin declares the
 * `secrets` permission. Without them, secret variables keep their name with an empty value, and an
 * inherited auth is kept, because it carries no secret.
 */
export interface ExportedCollection extends Omit<Collection, 'children'> {
  children: ExportedChild[];
}

export interface CollectionImporter {
  /**
   * Reads a third-party collection from the given file or directory
   * @param srcFilePath the file or directory to read from
   * @param reportWarning receives the problems of this import. Imports can run concurrently, so an
   * importer keeps nothing about an import in its own state.
   */
  importCollection(
    srcFilePath: string,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<Collection>;
}

/** Writes a collection in another format. */
export interface CollectionExporter {
  /**
   * Exports the collection at the given directory to the given target path.
   * @param dirPath the directory of the collection, to read it with `host.collection`
   * @param targetPath the file or directory to write the export to, depending on the `target` of
   * the contribution. A directory exists already, the user picked it.
   * @param options what the user chose for the export
   * @param reportWarning receives the problems of this export. Exports can run concurrently, so an
   * exporter keeps nothing about an export in its own state.
   */
  exportCollection(
    dirPath: string,
    targetPath: string,
    options: ExportOptions,
    reportWarning: (warning: ExportWarning) => void
  ): Promise<void>;
}

/** Writes to the log of the app. Every message is marked with the ID of the plugin. */
export interface PluginLogger {
  debug(message: string, ...meta: unknown[]): void;
  info(message: string, ...meta: unknown[]): void;
  warn(message: string, ...meta: unknown[]): void;
  error(message: string, ...meta: unknown[]): void;
}

/** An entry of a directory, the part of Node's `fs.Dirent` a plugin gets. */
export interface PluginDirent {
  readonly name: string;
  isFile(): boolean;
  isDirectory(): boolean;
}

/** What is known about a file, the part of Node's `fs.Stats` a plugin gets. */
export interface PluginStats {
  readonly size: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

/**
 * Reads and writes files for a plugin. Granted by a permission of the `fs` scope. Access is not
 * limited to the files of the {@link PluginFileArea} yet, so it reaches every file of the user.
 *
 * Every method mirrors the signature of its namesake in Node's `fs/promises`, with the subset of
 * options that is plain data, and binary data typed as `Uint8Array` instead of `Buffer`. Methods
 * that return handles or watchers are not mirrored. New methods are added with the first plugin
 * that needs them. Only content that has to be in memory anyway, such as a collection to import,
 * is read as a whole. A method fails like its namesake, with the `code` of Node's errors, e.g.
 * `ENOENT`, see {@link isErrnoException}. Files too large for that are read with
 * {@link PluginFileSystem.openReadStream}, which has no namesake in Node.
 */
export interface PluginFileSystem {
  readdir(path: string): Promise<string[]>;
  readdir(path: string, options: { withFileTypes: true }): Promise<PluginDirent[]>;
  stat(path: string): Promise<PluginStats>;
  mkdir(path: string): Promise<void>;
  readFile(path: string, options?: { encoding?: null; signal?: AbortSignal }): Promise<Uint8Array>;
  readFile(
    path: string,
    options: BufferEncoding | { encoding: BufferEncoding; signal?: AbortSignal }
  ): Promise<string>;
  writeFile(
    path: string,
    data: string | Uint8Array,
    options?: BufferEncoding | { encoding?: BufferEncoding; signal?: AbortSignal }
  ): Promise<void>;
  /**
   * Opens a file to read it as a stream, like {@link PluginBodies.openRequestBody}. The file is
   * opened before the call returns, so it fails like `fs.open()`, e.g. with `ENOENT`. A plugin
   * consumes or cancels every stream it opens.
   * @param path the file to read
   * @returns the content of the file
   */
  openReadStream(path: string): Promise<ReadableStream<Uint8Array>>;
}

/** Reads collections. Granted by a permission of the `collection` scope. */
export interface PluginCollectionReader {
  /**
   * Loads the saved state of the collection at the given directory, with the info files migrated
   * to the current version. Every call reads the collection again and returns a new tree.
   * @param dirPath the directory of the collection
   * @param options `includeSecrets` includes the secrets if the plugin declares the `secrets`
   * permission. Without it, they are left out silently, see {@link ExportedCollection}.
   */
  read(dirPath: string, options?: { includeSecrets?: boolean }): Promise<ExportedCollection>;
}

/** Reads request bodies. Granted by the `bodies:read` permission. */
export interface PluginBodies {
  /**
   * Opens the saved text body of a request. Bodies can be large, so they are only streamed. A
   * plugin consumes or cancels every stream it opens.
   * @param requestDirPath the directory of the request, see {@link ExportedRequest.dirPath}
   * @returns the body, or undefined if the request has no text body
   * @throws if the directory holds no request
   */
  openRequestBody(requestDirPath: string): Promise<ReadableStream<Uint8Array> | undefined>;
}

/**
 * What a plugin gets from the app when it is activated. Every call takes and returns plain data,
 * so the host can be moved behind a process boundary later. The host itself is a capability
 * object, not data: it is not meant to be spread, serialized or passed on. Its capabilities are
 * not enumerable.
 *
 * Everything that reaches outside the app is a capability of the host, and the host is built from
 * the permissions in the manifest: a capability whose permission the manifest does not declare
 * throws on access. A lint rule catches the accidental use of Node's own modules or the global
 * `fetch` in plugin code instead; it is a reminder, not a boundary. A plugin takes the
 * capabilities it needs in `activate()`, so a missing permission fails the activation test of the
 * bundled plugins instead of a user's action.
 */
export interface PluginHost {
  /** The ID of the plugin the host was built for. */
  readonly pluginId: string;
  readonly log: PluginLogger;
  /** Needs `fs:collection` or `fs:pick`. */
  readonly fs: PluginFileSystem;
  /** Needs `collection:read`. */
  readonly collection: PluginCollectionReader;
  /** Needs `bodies:read`. */
  readonly bodies: PluginBodies;
}

/**
 * The implementation of the contributions a plugin declared in its manifest, keyed by the ID of
 * each contribution in the manifest.
 */
export interface PluginInstance {
  importers?: Record<string, CollectionImporter>;
  exporters?: Record<string, CollectionExporter>;
  /** Called when the plugin is disabled. Releases everything the plugin acquired. */
  deactivate?(): Promise<void>;
}

/** Activates a plugin. Called once, on the first use of one of its contributions. */
export type PluginActivate = (host: PluginHost) => Promise<PluginInstance> | PluginInstance;

/** The main-process entry of a plugin. */
export interface PluginModule {
  activate: PluginActivate;
}
