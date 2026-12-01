import {
  type FormParam,
  Collection as PostmanCollection,
  CollectionDefinition,
  Item,
  ItemGroup,
  RequestAuth as PostmanRequestAuth,
  type Url,
} from 'postman-collection';
import {
  type AuthorizationInformationNoInherit,
  AuthorizationType,
  type CollectionImporter,
  DisplayableError,
  type FormDataBody,
  type Folder as TrufosFolder,
  type ImportWarning,
  type OAuth1AuthorizationInformation,
  OAuth1Method,
  OAuth1SignatureMethod,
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
  type RequestMethod,
  type Collection as TrufosCollection,
  type TrufosRequest,
  type TrufosURL,
  VARIABLE_NAME_REGEX,
  type VariableMap,
} from 'shim/plugin';
import { z } from 'zod';
import { LANGUAGE_MIME_TYPES, PostmanRawLanguage } from './postman-format';

const DEFAULT_MIME_TYPE = 'text/plain';

/**
 * A Postman collection file. Only the title is checked, as the Postman SDK reads the rest of the
 * file and tolerates what it does not know.
 */
const CollectionFile = z.looseObject({ info: z.looseObject({ name: z.string() }) });

/** The options of a raw body, which the typings of the Postman SDK lack. */
const RawBodyOptions = z.object({
  options: z.object({ raw: z.object({ language: PostmanRawLanguage }) }),
});

/**
 * A field of form data. The typings of the Postman SDK lack its type and file, so it is read from
 * its JSON. A value of an unexpected type is ignored.
 */
const FormField = z.object({
  key: z.string().catch(''),
  value: z.string().nullish().catch(undefined),
  type: z.string().optional().catch(undefined),
  /** The file of a file field. Postman can send several, Trufos one. */
  src: z.union([z.string(), z.string().array()]).nullish().catch(undefined),
  contentType: z.string().optional().catch(undefined),
  disabled: z.boolean().optional().catch(undefined),
});

/** The item of the collection a warning is about. */
type WarningItem = Pick<ImportWarning, 'itemName' | 'itemType'>;

/** @returns the text of a description of the Postman SDK */
function getDescription(description: string | { content: string } | undefined): string | undefined {
  return typeof description === 'string' ? description : description?.content;
}

/** The query is taken from its parameters, because the URL as a string leaves disabled ones out. */
function importUrl(url: Url): TrufosURL {
  return {
    base: parseUrl(url.toString()).base,
    query: url.query.all().map(({ key, value, disabled }) => ({
      key: key ?? '',
      value: value ?? undefined,
      isActive: !disabled,
    })),
  };
}

/** Imports the username and password of an authorization that authenticates with them. */
function importCredentials(parameters: Map<string, string>): {
  username: string;
  password: string;
} {
  return {
    username: parameters.get('username') ?? '',
    password: parameters.get('password') ?? '',
  };
}

/**
 * An importer for Postman collections. It will import the collection and all of its variables,
 * folders and requests. It imports using the DFS algorithm.
 */
export class PostmanImporter implements CollectionImporter {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem
  ) {}

  public async importCollection(
    srcFilePath: string,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<TrufosCollection> {
    // read Postman collection
    let json: CollectionDefinition;
    try {
      json = CollectionFile.parse(JSON.parse(await this.fs.readFile(srcFilePath, 'utf8')));
    } catch (error) {
      throw new DisplayableError(
        `Could not read a Postman collection from "${srcFilePath}". ` +
          'Make sure the selected file is a valid Postman collection.',
        'Import Error',
        error
      );
    }
    const collection = new PostmanImport(reportWarning).import(new PostmanCollection(json));
    this.log.info(`Loaded ${Object.keys(collection.variables).length} collection variables`);
    return collection;
  }
}

/**
 * Binds where the steps of an import report their warnings, so that it is not passed through every
 * method.
 */
class PostmanImport {
  constructor(private readonly reportWarning: (warning: ImportWarning) => void) {}

  public import(postmanCollection: PostmanCollection): TrufosCollection {
    const variables: VariableMap = {};
    for (const variable of postmanCollection.variables.all()) {
      // v2.1 names a variable by its key, older collections by its ID
      const key = variable.key ?? variable.id;
      if (key === undefined || !VARIABLE_NAME_REGEX.test(key)) continue;
      variables[key] = {
        value: variable.toString(),
        description: getDescription(variable.description),
      };
    }

    const item: WarningItem = { itemName: postmanCollection.name, itemType: 'collection' };
    const collection: TrufosCollection = {
      id: postmanCollection.id,
      type: 'collection',
      lastModified: Date.now(),
      title: postmanCollection.name,
      dirPath: '', // must be set after import
      children: [],
      variables,
      environments: {},
      // without an authorization, the collection sends none, like in Postman
      auth: postmanCollection.auth && this.importAuth(postmanCollection.auth, item),
    };

    // import children
    this.importItems(collection, postmanCollection.items.all());
    return collection;
  }

  private importItems(parent: TrufosCollection | TrufosFolder, items: (Item | ItemGroup<Item>)[]) {
    for (const item of items) {
      if (item instanceof ItemGroup) {
        this.importFolder(parent, item);
      } else if (item instanceof Item) {
        this.importRequest(parent, item);
      }
    }
  }

  private importFolder(parent: TrufosCollection | TrufosFolder, postmanFolder: ItemGroup<Item>) {
    const item: WarningItem = { itemName: postmanFolder.name, itemType: 'folder' };
    const { auth } = postmanFolder;
    if (auth?.type === 'noauth') {
      this.reportWarning({
        ...item,
        message:
          'The folder sends no authorization in Postman, but Trufos folders cannot turn off the ' +
          'authorization they inherit, so its requests send the authorization of its parent, if ' +
          'there is one.',
      });
    }
    const folder: TrufosFolder = {
      id: postmanFolder.id as string,
      parentId: parent.id,
      type: 'folder',
      lastModified: Date.now(),
      title: postmanFolder.name,
      children: [],
      // without an authorization, a folder inherits it in both tools
      auth: auth && this.importAuth(auth, item),
    };

    this.importItems(folder, postmanFolder.items.all());
    parent.children.push(folder);
  }

  private importRequest(parent: TrufosCollection | TrufosFolder, postmanItem: Item) {
    const { request } = postmanItem;
    const item: WarningItem = { itemName: postmanItem.name, itemType: 'request' };

    const trufosRequest: TrufosRequest = {
      id: postmanItem.id as string,
      parentId: parent.id,
      type: 'request',
      lastModified: Date.now(),
      title: postmanItem.name,
      url: importUrl(request.url),
      headers: request.headers.all().map((header) => ({
        key: header.key,
        value: header.value,
        isActive: !header.disabled,
      })),
      method: request.method as RequestMethod,
      body: this.importBody(request, item),
      // a Postman request without an authorization inherits the one of its parent
      auth: request.auth
        ? this.importAuth(request.auth, item)
        : { type: AuthorizationType.INHERIT },
    };

    parent.children.push(trufosRequest);
  }

  private importBody(request: Item['request'], item: WarningItem): RequestBody {
    const contentType: string | undefined = request.headers.get('Content-Type') ?? undefined;
    switch (request.body?.mode) {
      case 'file':
        return {
          type: RequestBodyType.FILE,
          filePath: request.body.file?.src ?? undefined,
          mimeType: contentType,
        };
      case 'raw': {
        // Postman sends the Content-Type of the language of the body unless a header sets one
        const options = RawBodyOptions.safeParse(request.body.toJSON());
        const languageMimeType = options.success
          ? LANGUAGE_MIME_TYPES[options.data.options.raw.language]
          : undefined;
        return {
          type: RequestBodyType.TEXT,
          text: request.body.raw,
          mimeType: contentType ?? languageMimeType ?? DEFAULT_MIME_TYPE,
        };
      }
      case 'formdata':
        return {
          type: RequestBodyType.FORM_DATA,
          fields: (request.body.formdata?.all() ?? []).map((param) =>
            this.importFormField(param, item)
          ),
        };
      default:
        // no body, or a mode Trufos cannot import
        return { type: RequestBodyType.NONE };
    }
  }

  private importFormField(param: FormParam, item: WarningItem): FormDataBody['fields'][number] {
    const { key, value, type, src, contentType, disabled } = FormField.parse(param.toJSON());
    const isActive = !disabled;
    if (type !== 'file') {
      return {
        key,
        isActive,
        value: {
          type: RequestBodyType.TEXT,
          text: value ?? '',
          mimeType: contentType ?? DEFAULT_MIME_TYPE,
        },
      };
    }
    const files = typeof src === 'string' ? [src] : (src ?? []);
    if (files.length > 1) {
      this.reportWarning({
        ...item,
        message: `Only the first file of the form field "${key}" is imported, because Trufos sends one file per field.`,
      });
    }
    return {
      key,
      isActive,
      value: { type: RequestBodyType.FILE, filePath: files[0], mimeType: contentType },
    };
  }

  /**
   * @param postmanAuth the authorization of a request, folder or collection
   * @param item the item the authorization belongs to, for warnings
   * @returns the authorization, or undefined if it sends none or Trufos does not support it
   */
  private importAuth(
    postmanAuth: PostmanRequestAuth,
    item: WarningItem
  ): AuthorizationInformationNoInherit | undefined {
    const parameters = new Map<string, string>();
    for (const param of postmanAuth.parameters().all()) {
      if (param.key != null && param.key !== '') parameters.set(param.key, param.value);
    }

    switch (postmanAuth.type) {
      case 'noauth':
        return;
      case 'basic':
        return { type: AuthorizationType.BASIC, ...importCredentials(parameters) };
      case 'digest':
        return { type: AuthorizationType.DIGEST, ...importCredentials(parameters) };
      case 'bearer':
        return {
          type: AuthorizationType.BEARER,
          token: parameters.get('token') ?? '',
        };
      case 'oauth2':
        return this.importOAuth2(parameters, item);
      case 'oauth1':
        return this.importOAuth1(parameters, item);
      default:
        this.reportWarning({
          ...item,
          message: `The authorization is not imported, because Trufos does not support the Postman authorization type "${postmanAuth.type}".`,
        });
        return;
    }
  }

  private importOAuth2(
    parameters: Map<string, string>,
    item: WarningItem
  ): OAuth2AuthorizationInformation | undefined {
    const base: Omit<Oauth2BaseAuthorizationInformation, 'method'> = {
      type: AuthorizationType.OAUTH2,
      issuerUrl: '',
      tokenUrl: parameters.get('accessTokenUrl') ?? '',
      clientId: parameters.get('clientId') ?? '',
      clientSecret: parameters.get('clientSecret') ?? '',
      scope: parameters.get('scope') ?? '',
      clientAuthenticationMethod:
        parameters.get('client_authentication') === 'body'
          ? OAuth2ClientAuthenticationMethod.REQUEST_BODY
          : OAuth2ClientAuthenticationMethod.BASIC_AUTH,
    };

    const grantType = parameters.get('grant_type');
    switch (grantType) {
      case 'authorization_code':
        return {
          ...base,
          method: OAuth2Method.AUTHORIZATION_CODE,
          authorizationUrl: parameters.get('authUrl') ?? '',
          callbackUrl: parameters.get('redirect_uri') ?? '',
          state: parameters.get('state'),
        };
      case 'authorization_code_with_pkce':
        return {
          ...base,
          method: OAuth2Method.AUTHORIZATION_CODE_PKCE,
          authorizationUrl: parameters.get('authUrl') ?? '',
          callbackUrl: parameters.get('redirect_uri') ?? '',
          state: parameters.get('state'),
          codeChallengeMethod:
            parameters.get('challengeAlgorithm') === 'plain'
              ? OAuth2PKCECodeChallengeMethod.PLAIN
              : OAuth2PKCECodeChallengeMethod.S256,
          codeVerifier: parameters.get('code_verifier'),
        };
      case 'client_credentials':
        return {
          ...base,
          method: OAuth2Method.CLIENT_CREDENTIALS,
        };
      default:
        this.reportWarning({
          ...item,
          message: `The OAuth 2.0 authorization is not imported, because Trufos does not support the grant type "${grantType}".`,
        });
        return;
    }
  }

  /**
   * Postman cannot obtain an OAuth 1.0 access token through a browser login, so it is imported as
   * an existing token.
   */
  private importOAuth1(
    parameters: Map<string, string>,
    item: WarningItem
  ): OAuth1AuthorizationInformation | undefined {
    const signatureMethod = parameters.get('signatureMethod') ?? OAuth1SignatureMethod.HMAC_SHA1;
    const parsed = z.enum(OAuth1SignatureMethod).safeParse(signatureMethod);
    if (!parsed.success) {
      this.reportWarning({
        ...item,
        message: `The OAuth 1.0 authorization is not imported, because Trufos does not support the signature method "${signatureMethod}".`,
      });
      return;
    }
    return {
      type: AuthorizationType.OAUTH1,
      method: OAuth1Method.EXISTING_TOKEN,
      consumerKey: parameters.get('consumerKey') ?? '',
      consumerSecret: parameters.get('consumerSecret') ?? '',
      signatureMethod: parsed.data,
      realm: parameters.get('realm'),
      token: parameters.get('token'),
      tokenSecret: parameters.get('tokenSecret'),
    };
  }
}
