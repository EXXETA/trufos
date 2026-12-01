import { text } from 'node:stream/consumers';
import { Url } from 'postman-collection';
import {
  type AuthorizationInformation,
  type AuthorizationInformationNoInherit,
  AuthorizationType,
  AutomaticHeaderKey,
  buildUrl,
  type CollectionExporter,
  commentOutScript,
  type ExportedChild,
  type ExportedCollection,
  type ExportedFolder,
  type ExportedRequest,
  type ExportOptions,
  type ExportWarning,
  type FormDataBody,
  inheritHeaders,
  isBlankHeader,
  isSentDerivedHeader,
  isSentHeader,
  normalizeHeaderKey,
  type OAuth1AuthorizationInformation,
  OAuth1Method,
  type OAuth2AuthorizationInformation,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
  type PluginBodies,
  type PluginCollectionReader,
  type PluginFileSystem,
  type PluginLogger,
  RequestBodyType,
  type TrufosHeader,
  type TrufosURL,
  type VariableMap,
} from 'shim/plugin';
import {
  LANGUAGE_MIME_TYPES,
  type PostmanAuth,
  type PostmanAuthAttribute,
  type PostmanBody,
  type PostmanCollection,
  type PostmanEvent,
  type PostmanFolder,
  type PostmanFormParam,
  type PostmanItem,
  type PostmanKeyValue,
  type PostmanRequestItem,
  type PostmanUrl,
  type PostmanVariable,
  POSTMAN_SCHEMA_URL,
  toRawLanguage,
} from './postman-format';

/** The automatic headers of Trufos that a request can disable, but Postman always sends. */
const DISABLABLE_AUTOMATIC_HEADERS = [
  AutomaticHeaderKey.CONTENT_TYPE,
  AutomaticHeaderKey.USER_AGENT,
] as const;

/** The types of the scripts of a request and the events of Postman they are written to. */
const SCRIPT_EVENTS = [
  ['pre-request', 'prerequest'],
  ['post-response', 'test'],
] as const;

/** Goes in front of every exported script, which is commented out. */
const SCRIPT_NOTICE =
  'Exported from Trufos and commented out, because Postman scripts use another API (pm).';

/** The item of the collection a warning is about. */
type WarningItem = Pick<ExportWarning, 'itemName' | 'itemType'>;

/** The collection and the folders above an item, the outermost level first. */
type Ancestors = (ExportedCollection | ExportedFolder)[];

/** @returns `disabled: true` for an inactive entry, as Postman leaves the flag out otherwise */
function disabled(isActive: boolean): { disabled?: true } {
  return isActive ? {} : { disabled: true };
}

/** @returns the key-value pairs without the empty rows, as Postman key-values */
function toKeyValues(entries: TrufosHeader[]): PostmanKeyValue[] {
  return entries
    .filter((entry) => !isBlankHeader(entry))
    .map(({ key, value, isActive }) => ({ key, value, ...disabled(isActive) }));
}

/**
 * @param url the URL of a request
 * @returns the Postman URL. Postman builds the URL from its parts, so they are written as well.
 */
function toUrl({ base, query }: TrufosURL): PostmanUrl {
  const params = query.filter(({ key }) => key.trim() !== '');
  const raw = buildUrl({ base, query: params.filter(({ isActive }) => isActive) });
  const { protocol, host, port, path, hash } = Url.parse(raw);
  return {
    raw,
    protocol,
    host,
    port,
    path,
    hash,
    query: params.map(({ key, value, isActive }) => ({
      key,
      value: value ?? null,
      ...disabled(isActive),
    })),
  };
}

/** @returns the parameters of an authorization, leaving out unset ones */
function toAttributes(
  parameters: Record<string, string | boolean | undefined>
): PostmanAuthAttribute[] {
  const attributes: PostmanAuthAttribute[] = [];
  for (const [key, value] of Object.entries(parameters)) {
    if (value === undefined) continue;
    attributes.push({ key, value, type: typeof value === 'boolean' ? 'boolean' : 'string' });
  }
  return attributes;
}

/**
 * An exporter for Postman v2.1 collections. It writes a single JSON file with the folders as item
 * groups and the requests as items, in their order.
 */
export class PostmanExporter implements CollectionExporter {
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
    this.log.info('Exporting collection to Postman:', collection.title);
    const json = await new PostmanExport(this.bodies, reportWarning).toCollection(collection);
    // the collection holds its bodies inline, so it is in memory to write the file anyway
    await this.fs.writeFile(targetPath, `${JSON.stringify(json, null, 2)}\n`);
  }
}

/**
 * Binds what the steps of an export need, the bodies to read and where to report warnings, so that
 * they are not passed through every method.
 */
class PostmanExport {
  constructor(
    private readonly bodies: PluginBodies,
    private readonly reportWarning: (warning: ExportWarning) => void
  ) {}

  public async toCollection(collection: ExportedCollection): Promise<PostmanCollection> {
    const item: WarningItem = { itemName: collection.title, itemType: 'collection' };
    // a Postman collection cannot hold environments, which is expected and therefore no warning
    if (collection.clientCertificate != null) {
      this.reportWarning({
        ...item,
        message:
          'The client certificate is not exported, because Postman configures client ' +
          'certificates per domain. Add it in the settings of Postman.',
      });
    }
    return {
      info: { _postman_id: collection.id, name: collection.title, schema: POSTMAN_SCHEMA_URL },
      item: await this.toItems(collection.children, [collection]),
      // without an authorization, the collection sends none, which is what Postman does as well
      auth: collection.auth === undefined ? undefined : this.toAuth(collection.auth, item),
      variable: toVariables(collection.variables),
    };
  }

  /**
   * @param children the requests and folders of the collection or of a folder
   * @param ancestors the collection and the folders above the children
   */
  private async toItems(children: ExportedChild[], ancestors: Ancestors): Promise<PostmanItem[]> {
    const items: PostmanItem[] = [];
    for (const child of children) {
      items.push(
        child.type === 'folder'
          ? await this.toFolder(child, ancestors)
          : await this.toRequest(child, ancestors)
      );
    }
    return items;
  }

  private async toFolder(folder: ExportedFolder, ancestors: Ancestors): Promise<PostmanFolder> {
    const item: WarningItem = { itemName: folder.title, itemType: 'folder' };
    return {
      id: folder.id,
      name: folder.title,
      item: await this.toItems(folder.children, [...ancestors, folder]),
      // without an authorization, a folder inherits it in both tools
      auth: folder.auth === undefined ? undefined : this.toAuth(folder.auth, item),
    };
  }

  /**
   * Postman has no headers on collections and folders, so the request gets the ones it inherits,
   * by the same rules Trufos sends them.
   * @param request the request
   * @param ancestors the collection and the folders above the request
   */
  private async toRequest(
    request: ExportedRequest,
    ancestors: Ancestors
  ): Promise<PostmanRequestItem> {
    const item: WarningItem = { itemName: request.title, itemType: 'request' };
    const disabledKeys = new Set(request.disabledHeaders);
    const disabledAutomaticKeys = DISABLABLE_AUTOMATIC_HEADERS.filter((key) =>
      disabledKeys.has(key)
    );
    if (disabledAutomaticKeys.length > 0) {
      this.reportWarning({
        ...item,
        message:
          `The disabled automatic headers (${disabledAutomaticKeys.join(', ')}) are sent by ` +
          'Postman, because it cannot disable them per request.',
      });
    }

    const inherited = inheritHeaders(ancestors, request)
      .filter(isSentDerivedHeader)
      .map(({ header }) => header);
    const headers = [...inherited, ...request.headers];
    const { body, contentType } = await this.toBody(request);
    const sendsContentType = headers.some(
      (header) =>
        isSentHeader(header) && normalizeHeaderKey(header.key) === AutomaticHeaderKey.CONTENT_TYPE
    );
    const contentTypeDisabled = disabledKeys.has(AutomaticHeaderKey.CONTENT_TYPE);
    if (contentType !== undefined && !sendsContentType && !contentTypeDisabled) {
      headers.push({ key: 'Content-Type', value: contentType, isActive: true });
    }

    const result: PostmanRequestItem = {
      id: request.id,
      name: request.title,
      request: {
        method: request.method,
        url: toUrl(request.url),
        header: toKeyValues(headers),
        body,
        auth: this.toRequestAuth(request.auth, item),
      },
    };
    const events = toEvents(request);
    if (events.length > 0) result.event = events;
    return result;
  }

  /**
   * @returns the Postman body of the request, and the `Content-Type` to send if it is not the one
   * Postman sends for the body
   */
  private async toBody(
    request: ExportedRequest
  ): Promise<{ body?: PostmanBody; contentType?: string }> {
    const { body } = request;
    switch (body.type) {
      case RequestBodyType.NONE:
        return {};
      case RequestBodyType.TEXT: {
        // a Postman collection holds the body inline, so it has to be in memory anyway
        const stream = await this.bodies.openRequestBody(request.dirPath);
        const raw = stream === undefined ? '' : await text(stream);
        const language = toRawLanguage(body.mimeType);
        return {
          body: { mode: 'raw', raw, options: { raw: { language } } },
          contentType: body.mimeType === LANGUAGE_MIME_TYPES[language] ? undefined : body.mimeType,
        };
      }
      case RequestBodyType.FILE:
        return {
          body: { mode: 'file', file: { src: body.filePath } },
          contentType: body.filePath === undefined ? undefined : body.mimeType,
        };
      case RequestBodyType.FORM_DATA:
        return { body: { mode: 'formdata', formdata: toFormData(body) } };
    }
  }

  /**
   * Postman lets a request without an authorization inherit one, so a request that sends none says
   * so, and a request that inherits has none.
   */
  private toRequestAuth(
    auth: AuthorizationInformation | undefined,
    item: WarningItem
  ): PostmanAuth | undefined {
    if (auth === undefined) return { type: 'noauth' };
    if (auth.type === AuthorizationType.INHERIT) return undefined;
    return this.toAuth(auth, item);
  }

  private toAuth(auth: AuthorizationInformationNoInherit, item: WarningItem): PostmanAuth {
    switch (auth.type) {
      case AuthorizationType.BEARER:
        return { type: 'bearer', bearer: toAttributes({ token: auth.token }) };
      case AuthorizationType.BASIC:
        return {
          type: 'basic',
          basic: toAttributes({ username: auth.username, password: auth.password }),
        };
      case AuthorizationType.DIGEST:
        return {
          type: 'digest',
          digest: toAttributes({ username: auth.username, password: auth.password }),
        };
      case AuthorizationType.OAUTH2:
        return this.toOAuth2(auth, item);
      case AuthorizationType.OAUTH1:
        return this.toOAuth1(auth, item);
    }
  }

  private toOAuth2(auth: OAuth2AuthorizationInformation, item: WarningItem): PostmanAuth {
    if (auth.issuerUrl.trim() !== '') {
      this.reportWarning({
        ...item,
        message:
          'The issuer URL of the OAuth 2.0 authorization is not exported, because Postman does ' +
          'not discover the endpoints of an issuer. Enter the token and authorization URLs in ' +
          'Postman if they are empty.',
      });
    }
    const base = {
      accessTokenUrl: auth.tokenUrl,
      clientId: auth.clientId,
      clientSecret: auth.clientSecret,
      scope: auth.scope,
      client_authentication:
        auth.clientAuthenticationMethod === OAuth2ClientAuthenticationMethod.REQUEST_BODY
          ? 'body'
          : 'header',
      addTokenTo: 'header',
    };
    switch (auth.method) {
      case OAuth2Method.CLIENT_CREDENTIALS:
        return {
          type: 'oauth2',
          oauth2: toAttributes({ ...base, grant_type: 'client_credentials' }),
        };
      case OAuth2Method.AUTHORIZATION_CODE:
        return {
          type: 'oauth2',
          oauth2: toAttributes({
            ...base,
            grant_type: 'authorization_code',
            authUrl: auth.authorizationUrl,
            redirect_uri: auth.callbackUrl,
            state: auth.state,
          }),
        };
      case OAuth2Method.AUTHORIZATION_CODE_PKCE:
        return {
          type: 'oauth2',
          oauth2: toAttributes({
            ...base,
            grant_type: 'authorization_code_with_pkce',
            authUrl: auth.authorizationUrl,
            redirect_uri: auth.callbackUrl,
            state: auth.state,
            challengeAlgorithm: auth.codeChallengeMethod,
            code_verifier: auth.codeVerifier,
          }),
        };
    }
  }

  private toOAuth1(auth: OAuth1AuthorizationInformation, item: WarningItem): PostmanAuth {
    const base = {
      consumerKey: auth.consumerKey,
      consumerSecret: auth.consumerSecret,
      signatureMethod: auth.signatureMethod,
      realm: auth.realm,
      version: '1.0',
      addParamsToHeader: true,
    };
    switch (auth.method) {
      case OAuth1Method.EXISTING_TOKEN:
        return {
          type: 'oauth1',
          oauth1: toAttributes({ ...base, token: auth.token, tokenSecret: auth.tokenSecret }),
        };
      case OAuth1Method.AUTHORIZATION:
        this.reportWarning({
          ...item,
          message:
            'Only the consumer and the callback URL of the OAuth 1.0 authorization are ' +
            'exported, because Postman cannot obtain an access token through a browser login. ' +
            'Enter the access token in Postman.',
        });
        return { type: 'oauth1', oauth1: toAttributes({ ...base, callback: auth.callbackUrl }) };
    }
  }
}

/**
 * The values of secret variables are only part of the collection if the secrets are exported, see
 * `ExportedCollection`, so they are written like any other variable.
 */
function toVariables(variables: VariableMap): PostmanVariable[] {
  return Object.entries(variables).map(([key, { value, description }]) => ({
    key,
    value,
    type: 'string',
    description,
  }));
}

function toFormData(body: FormDataBody): PostmanFormParam[] {
  return body.fields.map(({ key, isActive, value }) =>
    value.type === RequestBodyType.FILE
      ? {
          key,
          type: 'file',
          src: value.filePath,
          contentType: value.mimeType,
          ...disabled(isActive),
        }
      : {
          key,
          type: 'text',
          value: value.text ?? '',
          contentType: value.mimeType === LANGUAGE_MIME_TYPES.text ? undefined : value.mimeType,
          ...disabled(isActive),
        }
  );
}

/** @returns the scripts of the request as events, commented out */
function toEvents(request: ExportedRequest): PostmanEvent[] {
  const events: PostmanEvent[] = [];
  for (const [type, listen] of SCRIPT_EVENTS) {
    const script = request.scripts[type];
    if (script === undefined || script.trim() === '') continue;
    events.push({
      listen,
      script: { type: 'text/javascript', exec: commentOutScript(script, SCRIPT_NOTICE) },
    });
  }
  return events;
}
