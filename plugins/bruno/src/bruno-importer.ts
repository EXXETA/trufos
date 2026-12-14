// The types of @usebruno/lang are declared next door and have to travel with every program that
// includes this file, e.g. the main process through the bundled plugin list.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./bruno-types.d.ts" />
import {
  bruToJsonV2,
  bruToEnvJsonV2,
  collectionBruToJson,
  BrunoAuth,
  BrunoRequest,
  type BrunoVariableJson,
} from '@usebruno/lang';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AuthorizationType,
  type CollectionImporter,
  DisplayableError,
  isErrnoException,
  type Folder as TrufosFolder,
  type FormDataBody,
  type ImportWarning,
  type OAuth2AuthorizationInformation,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
  OAuth2PKCECodeChallengeMethod,
  type Oauth2BaseAuthorizationInformation,
  parseUrl,
  type PluginFileSystem,
  type PluginLogger,
  type RequestBody,
  RequestBodyType,
  RequestMethod,
  type Collection as TrufosCollection,
  type TrufosRequest,
  VARIABLE_NAME_REGEX,
  type VariableMap,
} from 'shim/plugin';
import { z } from 'zod';

const DEFAULT_MIME_TYPE = 'text/plain';

/** The item of the collection a warning is about. */
type WarningItem = Omit<ImportWarning, 'message'>;

/** Maps Bruno body type strings to HTTP MIME types. */
const BODY_MIME_TYPES: Record<string, string> = {
  json: 'application/json',
  text: 'text/plain',
  xml: 'application/xml',
  formUrlEncoded: 'application/x-www-form-urlencoded',
};

/** Directories to skip when walking the collection tree. */
const IGNORED_DIRS = new Set(['environments', 'node_modules']);

/** The file with the settings of a folder. */
const FOLDER_FILE = 'folder.bru';

/** The files with the settings of the collection or a folder, which are no requests. */
const SETTINGS_FILES = new Set(['bruno.json', 'collection.bru', FOLDER_FILE]);

/** @returns the position of an item, which is last if its `seq` is missing or not a number */
function parseSeq(seq?: string): number {
  const parsed = seq != null ? parseInt(seq, 10) : NaN;
  return Number.isNaN(parsed) ? Infinity : parsed;
}

/**
 * @param vars the variables of an environment, a folder or the collection
 * @returns the enabled variables that have a valid name
 */
function toVariableMap(
  vars: Pick<BrunoVariableJson, 'name' | 'value' | 'enabled' | 'description'>[]
): VariableMap {
  const variables: VariableMap = {};
  for (const { name, value, enabled, description } of vars) {
    if (enabled && VARIABLE_NAME_REGEX.test(name)) {
      variables[name] = description ? { value, description } : { value };
    }
  }
  return variables;
}

/** The part of a `bruno.json` file that is imported. */
const BrunoJson = z.object({
  name: z.string(),
  uid: z.string().optional(),
});
type BrunoJson = z.infer<typeof BrunoJson>;

/**
 * An importer for Bruno collections. A Bruno collection is a directory containing a
 * `bruno.json` metadata file, `.bru` request files and optional subdirectories (folders).
 * An optional `environments/` subdirectory may contain `.bru` environment files.
 * Items are ordered according to their `seq` field in the meta block.
 */
export class BrunoImporter implements CollectionImporter {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem
  ) {}

  public async importCollection(
    srcFilePath: string,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<TrufosCollection> {
    // Accept either the collection directory or the bruno.json file
    const stat = await this.fs.stat(srcFilePath);
    const collectionDir = stat.isDirectory() ? srcFilePath : path.dirname(srcFilePath);
    return await new BrunoImport(this.log, this.fs, collectionDir, reportWarning).import();
  }
}

/**
 * One import run. What belongs to the run lives here as fields, so that concurrent imports do not
 * get in each other's way. Instances are single-use.
 */
class BrunoImport {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem,
    private readonly collectionDir: string,
    private readonly reportWarning: (warning: ImportWarning) => void
  ) {}

  public async import(): Promise<TrufosCollection> {
    // Read collection metadata
    const brunoJsonPath = path.join(this.collectionDir, 'bruno.json');
    let brunoJson: BrunoJson;
    try {
      brunoJson = BrunoJson.parse(JSON.parse(await this.fs.readFile(brunoJsonPath, 'utf8')));
    } catch (error) {
      throw new DisplayableError(
        `Could not read Bruno collection metadata at "${brunoJsonPath}". ` +
          'Make sure the selected directory is a valid Bruno collection containing a readable bruno.json.',
        'Import Error',
        error
      );
    }
    this.log.info('Importing Bruno collection:', brunoJson.name);

    const collection: TrufosCollection = {
      id: brunoJson.uid ?? crypto.randomUUID(),
      type: 'collection',
      lastModified: Date.now(),
      title: brunoJson.name,
      dirPath: '', // must be set after import
      children: [],
      variables: {},
      environments: await this.importEnvironments(),
    };

    await this.importDirectory(collection, this.collectionDir);
    return collection;
  }

  private async importEnvironments(): Promise<TrufosCollection['environments']> {
    const environmentsDir = path.join(this.collectionDir, 'environments');
    const environments: TrufosCollection['environments'] = {};

    let files: string[];
    try {
      files = await this.fs.readdir(environmentsDir);
    } catch (error) {
      // environments/ directory may not exist — that's fine
      if (!isErrnoException(error) || error.code !== 'ENOENT') {
        this.reportWarning({
          message: `Skipped the environments because their directory could not be read: ${this.toErrorMessage(error)}`,
          filePath: this.relativePath(environmentsDir),
        });
      }
      return environments;
    }

    for (const file of files.sort()) {
      if (!file.endsWith('.bru')) continue;
      const filePath = path.join(environmentsDir, file);
      const envName = path.basename(file, '.bru');
      try {
        const content = await this.fs.readFile(filePath, 'utf8');
        const variables = toVariableMap(bruToEnvJsonV2(content).variables);
        if (Object.keys(variables).length > 0) {
          environments[envName] = { variables };
        }
      } catch (error) {
        this.reportWarning({
          message: `Skipped the environment "${envName}" because it could not be read: ${this.toErrorMessage(error)}`,
          filePath: this.relativePath(filePath),
          itemName: envName,
          itemType: 'environment',
        });
      }
    }

    return environments;
  }

  private async importDirectory(
    parent: TrufosCollection | TrufosFolder,
    dirPath: string
  ): Promise<void> {
    const entries = await this.fs.readdir(dirPath, { withFileTypes: true });

    type SortableEntry = { seq: number; name: string };
    const requests: (SortableEntry & { parsed: BrunoRequest; filePath: string })[] = [];
    const folders: (SortableEntry & { fullPath: string })[] = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') || SETTINGS_FILES.has(entry.name)) continue;

      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        folders.push({ seq: Infinity, name: entry.name, fullPath });
      } else if (entry.isFile() && entry.name.endsWith('.bru')) {
        const content = await this.fs.readFile(fullPath, 'utf8');
        try {
          const parsed = bruToJsonV2(content);
          requests.push({
            seq: parseSeq(parsed.meta?.seq),
            name: entry.name,
            parsed,
            filePath: fullPath,
          });
        } catch (error) {
          this.reportWarning({
            message: `Skipped Bruno file because it is not valid Bruno syntax and could not be parsed: ${this.toErrorMessage(error)}`,
            filePath: this.relativePath(fullPath),
            itemName: path.basename(entry.name, '.bru'),
          });
        }
      }
    }

    const bySeqThenName = (a: SortableEntry, b: SortableEntry) =>
      a.seq - b.seq || a.name.localeCompare(b.name);

    for (const { parsed, filePath } of requests.sort(bySeqThenName)) {
      this.importRequest(parent, parsed, filePath);
    }

    for (const { name, fullPath } of folders.sort(bySeqThenName)) {
      await this.importFolder(parent, name, fullPath);
    }
  }

  private async importFolder(
    parent: TrufosCollection | TrufosFolder,
    name: string,
    dirPath: string
  ): Promise<void> {
    const folder: TrufosFolder = {
      id: crypto.randomUUID(),
      parentId: parent.id,
      type: 'folder',
      lastModified: Date.now(),
      title: name,
      children: [],
    };
    const variables = await this.importFolderVariables(dirPath, name);
    if (variables != null) folder.variables = variables;

    await this.importDirectory(folder, dirPath);
    parent.children.push(folder);
  }

  /**
   * Reads the variables of a folder from its `folder.bru` file. Like those of environments, only the
   * enabled variables with a valid name are imported.
   * @param dirPath the directory of the folder
   * @param folderName the name of the folder, for warnings
   * @returns the variables, or undefined if the folder has none
   */
  private async importFolderVariables(
    dirPath: string,
    folderName: string
  ): Promise<VariableMap | undefined> {
    const filePath = path.join(dirPath, FOLDER_FILE);
    let content: string;
    try {
      content = await this.fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') return;
      throw error;
    }

    let variables: VariableMap;
    try {
      variables = toVariableMap(collectionBruToJson(content).vars?.req ?? []);
    } catch (error) {
      this.reportWarning({
        message: `Skipped the variables of the folder because its folder.bru could not be read: ${this.toErrorMessage(error)}`,
        filePath: this.relativePath(filePath),
        itemName: folderName,
        itemType: 'folder',
      });
      return;
    }
    return Object.keys(variables).length > 0 ? variables : undefined;
  }

  private importRequest(
    parent: TrufosCollection | TrufosFolder,
    brunoRequest: BrunoRequest,
    filePath: string
  ): void {
    const { meta, http, headers = [], params = [], body, auth } = brunoRequest;
    if (http == null) {
      const itemName = meta?.name ?? path.basename(filePath, '.bru');
      const itemType = this.getUnsupportedItemType(brunoRequest);
      this.reportWarning({
        message: `Skipped Bruno item "${itemName}" because ${this.getUnsupportedItemReason(itemType)}.`,
        filePath: this.relativePath(filePath),
        itemName,
        itemType,
      });
      return;
    }

    const parsedUrl = parseUrl(http.url ?? '');
    const queryParams = params
      .filter((p) => p.type === 'query')
      .map((p) => ({ key: p.name, value: p.value, isActive: p.enabled }));
    // Bruno keeps the query of the URL in params:query as well, together with the disabled ones
    if (queryParams.length > 0) parsedUrl.query = queryParams;

    const trufosRequest: TrufosRequest = {
      id: crypto.randomUUID(),
      parentId: parent.id,
      type: 'request',
      lastModified: Date.now(),
      title: meta.name,
      url: parsedUrl,
      method: (http.method?.toUpperCase() as RequestMethod) ?? RequestMethod.GET,
      headers: headers.map((h) => ({
        key: h.name,
        value: h.value,
        isActive: h.enabled,
      })),
      body: this.importBody(http.body, body),
      auth: this.importAuth(http.auth, auth, {
        filePath: this.relativePath(filePath),
        itemName: meta.name,
        itemType: 'request',
      }),
    };

    parent.children.push(trufosRequest);
  }

  private getUnsupportedItemType(brunoRequest: BrunoRequest): string {
    if (brunoRequest.grpc != null) return 'grpc';
    if (brunoRequest.ws != null) return 'websocket';
    return brunoRequest.meta?.type ?? 'unknown';
  }

  private getUnsupportedItemReason(itemType: string): string {
    switch (itemType) {
      case 'grpc':
        return 'it is a gRPC request. Trufos currently imports Bruno HTTP requests only';
      case 'websocket':
      case 'ws':
        return 'it is a WebSocket request. Trufos currently imports Bruno HTTP requests only';
      case 'collection':
        return 'it is collection metadata, not an HTTP request';
      case 'http':
        return 'it is marked as HTTP but does not contain a Bruno HTTP method block such as get, post, put, patch, or delete';
      case 'js':
      case 'script':
        return 'it is a script-only Bruno file. Trufos imports request scripts only when they belong to an HTTP request';
      case 'unknown':
        return 'it does not contain Bruno HTTP request data';
      default:
        return `Bruno item type "${itemType}" is not supported. Trufos currently imports Bruno HTTP requests only`;
    }
  }

  private relativePath(filePath: string): string {
    return path.relative(this.collectionDir, filePath) || filePath;
  }

  private toErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private importBody(bodyType: string | undefined, body: BrunoRequest['body']): RequestBody {
    switch (bodyType) {
      case 'json':
        return {
          type: RequestBodyType.TEXT,
          mimeType: BODY_MIME_TYPES.json,
          text: body?.json,
        };
      case 'text':
        return {
          type: RequestBodyType.TEXT,
          mimeType: BODY_MIME_TYPES.text,
          text: body?.text,
        };
      case 'xml':
        return {
          type: RequestBodyType.TEXT,
          mimeType: BODY_MIME_TYPES.xml,
          text: body?.xml,
        };
      case 'multipartForm': {
        const fields = body?.multipartForm ?? [];
        return {
          type: RequestBodyType.FORM_DATA,
          fields: fields.map((f) => ({
            key: f.name,
            isActive: f.enabled,
            value:
              f.type === 'file'
                ? { type: RequestBodyType.FILE, filePath: f.value }
                : {
                    type: RequestBodyType.TEXT,
                    mimeType: f.contentType ?? DEFAULT_MIME_TYPE,
                    text: f.value,
                  },
          })),
        } satisfies FormDataBody;
      }
      case 'formUrlEncoded':
        return {
          type: RequestBodyType.TEXT,
          mimeType: BODY_MIME_TYPES.formUrlEncoded,
          text:
            body?.formUrlEncoded
              ?.filter((f) => f.enabled)
              ?.map((f) => `${encodeURIComponent(f.name)}=${encodeURIComponent(f.value)}`)
              .join('&') ?? '',
        };
      case 'file':
        return { type: RequestBodyType.FILE };
      default:
        return { type: RequestBodyType.NONE };
    }
  }

  /**
   * @param authType the auth mode of the request
   * @param auth the auth blocks of the request
   * @param item the request, for warnings
   */
  private importAuth(
    authType: string | undefined,
    auth: BrunoAuth | undefined,
    item: WarningItem
  ): TrufosRequest['auth'] {
    if (authType === 'inherit') {
      return { type: AuthorizationType.INHERIT };
    }

    if (authType === 'none' || auth == null) return;

    if (auth.bearer != null) {
      return {
        type: AuthorizationType.BEARER,
        token: auth.bearer.token ?? '',
      };
    }

    if (auth.basic != null) {
      return { type: AuthorizationType.BASIC, ...this.importCredentials(auth.basic) };
    }

    if (auth.digest != null) {
      return { type: AuthorizationType.DIGEST, ...this.importCredentials(auth.digest) };
    }

    if (auth.oauth2 != null) {
      return this.importOAuth2(auth.oauth2, item);
    }

    return;
  }

  /** Imports the username and password of an authorization that authenticates with them. */
  private importCredentials(credentials: { username?: string; password?: string }): {
    username: string;
    password: string;
  } {
    return { username: credentials.username ?? '', password: credentials.password ?? '' };
  }

  private importOAuth2(
    oauth2: NonNullable<BrunoAuth['oauth2']>,
    item: WarningItem
  ): OAuth2AuthorizationInformation | undefined {
    const base: Omit<Oauth2BaseAuthorizationInformation, 'method'> = {
      type: AuthorizationType.OAUTH2,
      issuerUrl: '',
      tokenUrl: oauth2.accessTokenUrl ?? '',
      clientId: oauth2.clientId ?? '',
      clientSecret: oauth2.clientSecret ?? '',
      scope: oauth2.scope ?? '',
      clientAuthenticationMethod:
        oauth2.credentialsPlacement === 'body'
          ? OAuth2ClientAuthenticationMethod.REQUEST_BODY
          : OAuth2ClientAuthenticationMethod.BASIC_AUTH,
    };

    switch (oauth2.grantType) {
      case 'client_credentials':
        return { ...base, method: OAuth2Method.CLIENT_CREDENTIALS };
      case 'authorization_code':
        if (oauth2.pkce) {
          return {
            ...base,
            method: OAuth2Method.AUTHORIZATION_CODE_PKCE,
            authorizationUrl: oauth2.authorizationUrl ?? '',
            callbackUrl: oauth2.callbackUrl ?? '',
            codeChallengeMethod: OAuth2PKCECodeChallengeMethod.S256,
          };
        }
        return {
          ...base,
          method: OAuth2Method.AUTHORIZATION_CODE,
          authorizationUrl: oauth2.authorizationUrl ?? '',
          callbackUrl: oauth2.callbackUrl ?? '',
        };
      default:
        this.reportWarning({
          ...item,
          message: `The OAuth 2.0 authorization is not imported, because Trufos does not support the grant type "${oauth2.grantType}".`,
        });
        return;
    }
  }
}
