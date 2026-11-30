// The types of @usebruno/lang are declared next door and have to travel with every program that
// includes this file, e.g. the main process through the bundled plugin list.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./bruno-types.d.ts" />
import {
  type BrunoAuthJson,
  type BrunoBodyJson,
  type BrunoFolderJson,
  type BrunoKeyValueJson,
  type BrunoMultipartFieldJson,
  type BrunoOAuth1Json,
  type BrunoOAuth2Json,
  type BrunoRequestJson,
  type BrunoVariableJson,
  envJsonToBruV2,
  jsonToBruV2,
  jsonToCollectionBru,
} from '@usebruno/lang';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import {
  type AuthorizationInformation,
  AuthorizationType,
  buildUrl,
  type CollectionExporter,
  DisplayableError,
  type EnvironmentMap,
  type ExportedChild,
  type ExportedCollection,
  type ExportedFolder,
  type ExportedRequest,
  type ExportOptions,
  type ExportWarning,
  type FormDataBody,
  type OAuth1AuthorizationInformation,
  OAuth1Method,
  type OAuth2AuthorizationInformation,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
  OAuth2PKCECodeChallengeMethod,
  type PluginBodies,
  type PluginCollectionReader,
  type PluginFileSystem,
  type PluginLogger,
  RequestBodyType,
  sanitizeFileName,
  truncate,
  uniqueName,
  type VariableMap,
} from 'shim/plugin';

/** The names Bruno gives a meaning in the directory of a collection, so no item may take them. */
const RESERVED_COLLECTION_NAMES = ['bruno.json', 'collection.bru', 'environments', 'node_modules'];

/** The names Bruno gives a meaning in the directory of a folder, so no item may take them. */
const RESERVED_FOLDER_NAMES = ['folder.bru'];

/** The maximum length of a file name derived from a title, without its extension. */
const MAX_FILE_NAME_LENGTH = 64;

/** The modes of a Bruno body that a Trufos text body is written as. */
type TextBodyMode = 'json' | 'xml' | 'text' | 'formUrlEncoded';

/** The `Content-Type` Bruno sends for a body mode unless the request sets one. */
const MODE_CONTENT_TYPES: Record<TextBodyMode, string> = {
  json: 'application/json',
  xml: 'application/xml',
  text: 'text/plain',
  formUrlEncoded: 'application/x-www-form-urlencoded',
};

/** The types of the scripts of a request and the blocks of a `.bru` file they are written to. */
const SCRIPT_BLOCKS = [
  ['pre-request', 'req'],
  ['post-response', 'res'],
] as const;

/** Goes in front of every exported script, which is commented out. */
const SCRIPT_NOTICE =
  'Exported from Trufos and commented out, because Bruno scripts use another API (bru, req, res).';

/** The item of the collection a warning is about. */
type WarningItem = Pick<ExportWarning, 'itemName' | 'itemType'>;

/**
 * Picks a file name for a title that is unique in its directory. File systems may ignore case, so
 * names are compared without it.
 * @param title the title of the item
 * @param taken the names already taken in the directory, in lower case. The new name is added.
 * @param extension the extension of the file, e.g. `.bru`, or nothing for a directory
 */
function uniqueFileName(title: string, taken: Set<string>, extension = ''): string {
  const isTaken = (name: string) => taken.has(`${name}${extension}`.toLowerCase());
  const baseName = sanitizeFileName(truncate(title, MAX_FILE_NAME_LENGTH, ' '));
  const fileName = `${uniqueName(baseName, isTaken)}${extension}`;
  taken.add(fileName.toLowerCase());
  return fileName;
}

/**
 * @param mimeType the MIME type of a text body, maybe with parameters such as a charset
 * @returns the Bruno body mode that fits the MIME type best
 */
function toTextBodyMode(mimeType: string): TextBodyMode {
  const essence = mimeType.split(';')[0].trim().toLowerCase();
  if (essence === 'application/json' || essence.endsWith('+json')) return 'json';
  if (essence === 'application/xml' || essence === 'text/xml' || essence.endsWith('+xml')) {
    return 'xml';
  }
  if (essence === MODE_CONTENT_TYPES.formUrlEncoded) return 'formUrlEncoded';
  return 'text';
}

/** @returns the headers or query parameters without the empty rows, as Bruno key-values */
function toKeyValues(
  entries: { key: string; value?: string; isActive: boolean }[] = []
): BrunoKeyValueJson[] {
  return entries
    .filter(({ key }) => key.trim() !== '')
    .map(({ key, value, isActive }) => ({ name: key, value: value ?? '', enabled: isActive }));
}

/**
 * Comments a script out line by line, so that Bruno shows it without running it.
 * @param script the script of a request
 */
function commentOut(script: string): string {
  const lines = script.split(/\r?\n/).map((line) => (line === '' ? '//' : `// ${line}`));
  return [`// ${SCRIPT_NOTICE}`, ...lines].join('\n');
}

/**
 * An exporter for Bruno collections. It writes the directory layout Bruno works with: a
 * `bruno.json` metadata file, a `collection.bru` with the settings of the collection, one
 * directory with a `folder.bru` per folder, one `.bru` file per request and one `.bru` file per
 * environment in `environments/`. The order of the items is kept in their `seq`.
 */
export class BrunoExporter implements CollectionExporter {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem,
    private readonly collection: PluginCollectionReader,
    private readonly bodies: PluginBodies
  ) {}

  public async exportCollection(
    dirPath: string,
    targetPath: string,
    options: ExportOptions,
    reportWarning: (warning: ExportWarning) => void
  ): Promise<void> {
    const collection = await this.collection.read(dirPath, {
      includeSecrets: options.includeSecrets,
    });
    await new BrunoExport(
      this.log,
      this.fs,
      this.bodies,
      targetPath,
      options.includeSecrets,
      reportWarning
    ).export(collection);
  }
}

/**
 * One export run. What belongs to the run lives here as fields, so that concurrent exports do not
 * get in each other's way. Instances are single-use.
 */
class BrunoExport {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem,
    private readonly bodies: PluginBodies,
    private readonly targetDir: string,
    private readonly includeSecrets: boolean,
    private readonly reportWarning: (warning: ExportWarning) => void
  ) {}

  public async export(collection: ExportedCollection): Promise<void> {
    this.log.info('Exporting collection to Bruno:', collection.title);
    await this.prepareTargetDir();

    const brunoJson = {
      version: '1',
      name: collection.title,
      type: 'collection',
      ignore: ['node_modules', '.git'],
    };
    await this.fs.writeFile(
      path.join(this.targetDir, 'bruno.json'),
      `${JSON.stringify(brunoJson, null, 2)}\n`
    );
    await this.writeCollectionBru(collection);
    await this.writeEnvironments(collection.environments);
    await this.writeChildren(this.targetDir, collection.children, RESERVED_COLLECTION_NAMES);
  }

  /** Makes sure the target directory is empty, so that no file is overwritten. */
  private async prepareTargetDir(): Promise<void> {
    const entries = await this.fs.readdir(this.targetDir);
    // hidden files, e.g. the .DS_Store of macOS, are neither read nor written by the export
    if (entries.some((name) => !name.startsWith('.'))) {
      throw new DisplayableError(
        `The directory "${this.targetDir}" is not empty. Choose an empty or new directory to ` +
          'export the Bruno collection to, so that no existing files are overwritten.',
        'Export Error'
      );
    }
  }

  private async writeCollectionBru(collection: ExportedCollection): Promise<void> {
    const item: WarningItem = { itemName: collection.title, itemType: 'collection' };
    if (collection.clientCertificate != null) {
      this.addWarning({
        ...item,
        message:
          'The client certificate is not exported, because Bruno configures client ' +
          'certificates per domain. Add it in the collection settings of Bruno.',
      });
    }
    const content = jsonToCollectionBru({
      ...this.toFolderJson(collection, 'none', item),
      vars: { req: this.toCollectionVariables(collection.variables) },
    });
    await this.fs.writeFile(path.join(this.targetDir, 'collection.bru'), content);
  }

  /**
   * Bruno has no secret collection variables, so a secret one is only written, as a plain
   * variable, if the secrets are exported.
   */
  private toCollectionVariables(variables: VariableMap): BrunoVariableJson[] {
    const result: BrunoVariableJson[] = [];
    for (const [name, { value, description, secret }] of Object.entries(variables)) {
      if (secret && !this.includeSecrets) {
        this.addWarning({
          message:
            `The secret collection variable "${name}" is not exported, because Bruno has no ` +
            'secret collection variables. Export the secrets to write it as a plain variable.',
          itemName: name,
          itemType: 'variable',
        });
        continue;
      }
      result.push({ name, value, description, enabled: true });
    }
    return result;
  }

  /**
   * Writes the environments. Bruno never stores the values of secret variables in the
   * environment file, so they are written as plain variables if the secrets are exported, and as
   * secret variables without a value otherwise.
   */
  private async writeEnvironments(environments: EnvironmentMap): Promise<void> {
    const names = Object.keys(environments);
    if (names.length === 0) return;
    const dirPath = path.join(this.targetDir, 'environments');
    await this.fs.mkdir(dirPath);

    const taken = new Set<string>();
    for (const name of names) {
      const fileName = uniqueFileName(name, taken, '.bru');
      if (fileName !== `${name}.bru`) {
        this.addWarning({
          message: `The environment "${name}" is exported as "${path.basename(fileName, '.bru')}", because Bruno takes its name from the file name.`,
          itemName: name,
          itemType: 'environment',
        });
      }
      const variables = Object.entries(environments[name].variables).map(
        ([key, { value, description, secret = false }]): BrunoVariableJson => ({
          name: key,
          value,
          description,
          enabled: true,
          secret: secret && !this.includeSecrets,
        })
      );
      await this.fs.writeFile(path.join(dirPath, fileName), envJsonToBruV2({ variables }));
    }
  }

  /**
   * Writes the requests and folders of the collection or of a folder in their order.
   * @param dirPath the directory to write them to
   * @param children the requests and folders
   * @param reservedNames the names that Bruno gives a meaning in the directory
   */
  private async writeChildren(
    dirPath: string,
    children: ExportedChild[],
    reservedNames: string[]
  ): Promise<void> {
    const taken = new Set(reservedNames);
    for (const [index, child] of children.entries()) {
      const seq = index + 1;
      if (child.type === 'folder') {
        await this.writeFolder(path.join(dirPath, uniqueFileName(child.title, taken)), child, seq);
      } else {
        const filePath = path.join(dirPath, uniqueFileName(child.title, taken, '.bru'));
        await this.writeRequest(filePath, child, seq);
      }
    }
  }

  private async writeFolder(dirPath: string, folder: ExportedFolder, seq: number): Promise<void> {
    await this.fs.mkdir(dirPath);
    const item: WarningItem = { itemName: folder.title, itemType: 'folder' };
    const content = jsonToCollectionBru({
      meta: { name: folder.title, seq },
      ...this.toFolderJson(folder, 'inherit', item),
    });
    await this.fs.writeFile(path.join(dirPath, 'folder.bru'), content);
    await this.writeChildren(dirPath, folder.children, RESERVED_FOLDER_NAMES);
  }

  private async writeRequest(
    filePath: string,
    request: ExportedRequest,
    seq: number
  ): Promise<void> {
    const item: WarningItem = { itemName: request.title, itemType: 'request' };
    if (request.disabledHeaders?.length) {
      this.addWarning({
        ...item,
        message:
          `The disabled automatic and inherited headers (${request.disabledHeaders.join(', ')}) ` +
          'are sent by Bruno, because it cannot disable them per request.',
      });
    }

    const headers = toKeyValues(request.headers);
    const { mode: bodyMode, body, contentType } = await this.toBody(request);
    const hasContentType = headers.some(({ name }) => name.toLowerCase() === 'content-type');
    if (contentType !== undefined && !hasContentType) {
      headers.push({ name: 'Content-Type', value: contentType, enabled: true });
    }
    const { mode: authMode, auth } = this.toAuth(request.auth, 'none', item);
    const json: BrunoRequestJson = {
      meta: { name: request.title, type: 'http', seq },
      http: {
        method: request.method.toLowerCase(),
        // Bruno sends the URL as it is and keeps the query parameters in sync with it
        url: buildUrl({
          base: request.url.base,
          query: request.url.query.filter(({ isActive }) => isActive),
        }),
        body: bodyMode,
        auth: authMode,
      },
      params: toKeyValues(request.url.query).map((param) => ({ ...param, type: 'query' })),
      headers,
      auth,
      body,
      script: this.toScripts(request, item),
    };
    await this.fs.writeFile(filePath, jsonToBruV2(json));
  }

  /**
   * @returns the Bruno body of the request with its mode, and the `Content-Type` to send if it is
   * not the one Bruno sends for the mode
   */
  private async toBody(
    request: ExportedRequest
  ): Promise<{ mode: string; body: BrunoBodyJson; contentType?: string }> {
    const { body } = request;
    switch (body.type) {
      case RequestBodyType.NONE:
        return { mode: 'none', body: {} };
      case RequestBodyType.TEXT: {
        // a .bru file holds the body inline, so it has to be in memory to write the file anyway
        const stream = await this.bodies.openRequestBody(request.dirPath);
        const content = stream === undefined ? '' : await text(stream);
        const mode = toTextBodyMode(body.mimeType);
        const contentType = body.mimeType === MODE_CONTENT_TYPES[mode] ? undefined : body.mimeType;
        if (mode === 'formUrlEncoded') {
          const fields = [...new URLSearchParams(content)].map(([name, value]) => ({
            name,
            value,
            enabled: true,
          }));
          return { mode, body: { formUrlEncoded: fields }, contentType };
        }
        return { mode, body: { [mode]: content }, contentType };
      }
      case RequestBodyType.FILE: {
        const file =
          body.filePath === undefined
            ? []
            : [{ filePath: body.filePath, contentType: body.mimeType, selected: true }];
        return { mode: 'file', body: { file } };
      }
      case RequestBodyType.FORM_DATA:
        return { mode: 'multipartForm', body: { multipartForm: this.toMultipartForm(body) } };
    }
  }

  private toMultipartForm(body: FormDataBody): BrunoMultipartFieldJson[] {
    return body.fields.map(({ key, isActive, value }) =>
      value.type === RequestBodyType.FILE
        ? {
            name: key,
            enabled: isActive,
            type: 'file',
            value: value.filePath === undefined ? [] : [value.filePath],
            contentType: value.mimeType,
          }
        : {
            name: key,
            enabled: isActive,
            type: 'text',
            value: value.text ?? '',
            contentType: value.mimeType === MODE_CONTENT_TYPES.text ? undefined : value.mimeType,
          }
    );
  }

  /** @returns the scripts of the request, commented out, because Bruno scripts use another API */
  private toScripts(request: ExportedRequest, item: WarningItem): BrunoRequestJson['script'] {
    const script: BrunoRequestJson['script'] = {};
    for (const [type, block] of SCRIPT_BLOCKS) {
      const content = request.scripts[type];
      if (content === undefined || content.trim() === '') continue;
      script[block] = commentOut(content);
      this.addWarning({
        ...item,
        message: `The ${type} script is exported commented out, because Bruno scripts use another API.`,
      });
    }
    return script;
  }

  /**
   * @param node the collection or a folder
   * @param fallbackMode the Bruno auth mode if the node has no authorization, see {@link toAuth}
   * @param item the node, for warnings
   * @returns the headers and the authorization of a `collection.bru` or `folder.bru` file
   */
  private toFolderJson(
    node: ExportedCollection | ExportedFolder,
    fallbackMode: 'none' | 'inherit',
    item: WarningItem
  ): Pick<BrunoFolderJson, 'headers' | 'auth'> {
    const { mode, auth } = this.toAuth(node.auth, fallbackMode, item);
    return { headers: toKeyValues(node.headers), auth: { mode, ...auth } };
  }

  /**
   * @param auth the authorization of a request, folder or collection
   * @param fallbackMode the Bruno mode if there is no authorization, i.e. what Trufos does then
   * @param item the item the authorization belongs to, for warnings
   * @returns the Bruno mode of the authorization and its block
   */
  private toAuth(
    auth: AuthorizationInformation | undefined,
    fallbackMode: 'none' | 'inherit',
    item: WarningItem
  ): { mode: string; auth: BrunoAuthJson } {
    if (auth === undefined) return { mode: fallbackMode, auth: {} };
    switch (auth.type) {
      case AuthorizationType.INHERIT:
        return { mode: 'inherit', auth: {} };
      case AuthorizationType.BEARER:
        return { mode: 'bearer', auth: { bearer: { token: auth.token } } };
      case AuthorizationType.BASIC:
        return {
          mode: 'basic',
          auth: { basic: { username: auth.username, password: auth.password } },
        };
      case AuthorizationType.DIGEST:
        return {
          mode: 'digest',
          auth: { digest: { username: auth.username, password: auth.password } },
        };
      case AuthorizationType.OAUTH2:
        return { mode: 'oauth2', auth: { oauth2: this.toOAuth2(auth, item) } };
      case AuthorizationType.OAUTH1:
        return { mode: 'oauth1', auth: { oauth1: this.toOAuth1(auth, item) } };
    }
  }

  private toOAuth2(auth: OAuth2AuthorizationInformation, item: WarningItem): BrunoOAuth2Json {
    if (auth.issuerUrl.trim() !== '') {
      this.addWarning({
        ...item,
        message:
          'The issuer URL of the OAuth 2.0 authorization is not exported, because Bruno does not ' +
          'discover the endpoints of an issuer. Enter the token and authorization URLs in Bruno ' +
          'if they are empty.',
      });
    }
    const base = {
      accessTokenUrl: auth.tokenUrl,
      clientId: auth.clientId,
      clientSecret: auth.clientSecret,
      scope: auth.scope,
      credentialsPlacement:
        auth.clientAuthenticationMethod === OAuth2ClientAuthenticationMethod.REQUEST_BODY
          ? 'body'
          : 'basic_auth_header',
      tokenPlacement: 'header',
      tokenHeaderPrefix: 'Bearer',
    } as const;
    switch (auth.method) {
      case OAuth2Method.CLIENT_CREDENTIALS:
        return { ...base, grantType: 'client_credentials' };
      case OAuth2Method.AUTHORIZATION_CODE:
      case OAuth2Method.AUTHORIZATION_CODE_PKCE: {
        const pkce = auth.method === OAuth2Method.AUTHORIZATION_CODE_PKCE;
        if (pkce && auth.codeChallengeMethod === OAuth2PKCECodeChallengeMethod.PLAIN) {
          this.addWarning({
            ...item,
            message:
              'The OAuth 2.0 authorization uses the PKCE code challenge method "plain", but ' +
              'Bruno always uses "S256".',
          });
        }
        return {
          ...base,
          grantType: 'authorization_code',
          authorizationUrl: auth.authorizationUrl,
          callbackUrl: auth.callbackUrl,
          state: auth.state ?? '',
          pkce,
        };
      }
    }
  }

  private toOAuth1(auth: OAuth1AuthorizationInformation, item: WarningItem): BrunoOAuth1Json {
    const base = {
      consumerKey: auth.consumerKey,
      consumerSecret: auth.consumerSecret,
      signatureMethod: auth.signatureMethod,
      realm: auth.realm ?? '',
      placement: 'header',
      version: '1.0',
    } as const;
    switch (auth.method) {
      case OAuth1Method.EXISTING_TOKEN:
        return {
          ...base,
          accessToken: auth.token ?? '',
          accessTokenSecret: auth.tokenSecret ?? '',
          callbackUrl: '',
        };
      case OAuth1Method.AUTHORIZATION:
        this.addWarning({
          ...item,
          message:
            'Only the consumer and the callback URL of the OAuth 1.0 authorization are ' +
            'exported, because Bruno cannot obtain an access token through a browser login. ' +
            'Enter the access token in Bruno.',
        });
        return { ...base, accessToken: '', accessTokenSecret: '', callbackUrl: auth.callbackUrl };
    }
  }

  private addWarning(warning: ExportWarning): void {
    this.reportWarning(warning);
    this.log.warn(warning.message, warning.itemName);
  }
}
