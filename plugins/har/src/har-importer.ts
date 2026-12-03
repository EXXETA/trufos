import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  type AuthorizationInformation,
  AuthorizationType,
  type Collection,
  type CollectionImporter,
  DisplayableError,
  type Folder,
  type FormDataBody,
  type ImportWarning,
  mimeTypeEssence,
  parseUrl,
  type PluginFileSystem,
  type PluginLogger,
  type RequestBody,
  RequestBodyType,
  RequestMethod,
  type TrufosHeader,
  type TrufosRequest,
  truncate,
} from 'shim/plugin';
import { z } from 'zod';
import { HarEntry, type HarHeader, type HarParam, type HarPostData } from './har-format';
import { readHarEntries } from './har-reader';

const DEFAULT_MIME_TYPE = 'text/plain';
const MULTIPART_MIME_TYPE = 'multipart/form-data';
const MAX_TITLE_LENGTH = 100;

/**
 * Headers that the HTTP client or the browser sets itself, or that only apply to a single
 * connection. HTTP/2 pseudo headers, e.g. `:authority`, are left out as well.
 */
const AUTOMATIC_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'te',
  'upgrade',
  // set by every browser, but Trufos does not decompress responses
  'accept-encoding',
]);

const Method = z.enum(RequestMethod);

/** Matches the credentials of a basic authorization. */
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

type SkipReason = 'notHttp' | 'unsupportedMethod' | 'invalid';

/** Why entries of a HAR file are skipped, as the end of the warning about them. */
const SKIP_REASONS: Record<SkipReason, string> = {
  notHttp: 'without an HTTP URL',
  unsupportedMethod: 'with an unsupported method',
  invalid: 'that could not be read',
};

/** The item of the collection a warning is about. */
type WarningItem = Pick<ImportWarning, 'itemName' | 'itemType'>;

/**
 * @param value the value of an `Authorization` header
 * @returns the authorization, if it is a bearer or basic one Trufos can send itself
 */
function importAuthorization(value: string): AuthorizationInformation | undefined {
  const [scheme, credentials = ''] = value.trim().split(/\s+/, 2);
  switch (scheme.toLowerCase()) {
    case 'bearer':
      return credentials === ''
        ? undefined
        : { type: AuthorizationType.BEARER, token: credentials };
    case 'basic': {
      if (!BASE64_REGEX.test(credentials)) return;
      const decoded = Buffer.from(credentials, 'base64').toString('utf8');
      const separator = decoded.indexOf(':');
      if (separator === -1) return;
      return {
        type: AuthorizationType.BASIC,
        username: decoded.slice(0, separator),
        password: decoded.slice(separator + 1),
      };
    }
  }
}

/**
 * Imports the headers of a request, without those that are set automatically.
 * @param harHeaders the headers of the request in the HAR file
 * @param hasBody whether the request has a body, which carries the content type instead
 * @returns the headers, and the authorization of the first `Authorization` header Trufos can send
 * itself. Its header is left out, so its credentials are stored as secrets.
 */
function importHeaders(
  harHeaders: HarHeader[],
  hasBody: boolean
): { headers: TrufosHeader[]; auth?: AuthorizationInformation } {
  let auth: AuthorizationInformation | undefined;
  const headers: TrufosHeader[] = [];
  for (const { name, value } of harHeaders) {
    const key = name.toLowerCase();
    if (key.startsWith(':') || AUTOMATIC_HEADERS.has(key)) continue;
    // a multipart boundary in the header would not match the body Trufos builds
    if (key === 'content-type' && hasBody) continue;
    if (key === 'authorization' && auth === undefined) {
      auth = importAuthorization(value);
      if (auth !== undefined) continue;
    }
    headers.push({ key: name, value, isActive: true });
  }
  return { headers, auth };
}

/** Imports the requests of HAR files that browsers and proxies capture. */
export class HarImporter implements CollectionImporter {
  constructor(
    private readonly log: PluginLogger,
    private readonly fs: PluginFileSystem
  ) {}

  public async importCollection(
    srcFilePath: string,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<Collection> {
    const harImport = new HarImport(path.parse(srcFilePath).name, reportWarning);
    try {
      const stream = await this.fs.openReadStream(srcFilePath);
      await readHarEntries(stream, (entry) => harImport.addEntry(entry));
    } catch (error) {
      throw new DisplayableError(
        `Could not read a HAR file from "${srcFilePath}". ` +
          'Make sure the selected file is a valid HAR file with at least one request.',
        'Import Error',
        error
      );
    }
    const collection = harImport.finish();
    this.log.info(`Imported ${collection.children.length} hosts from a HAR file`);
    return collection;
  }
}

/**
 * One import of a HAR file: the collection being built and the entries skipped so far. Instances
 * are single-use.
 */
class HarImport {
  private readonly collection: Collection;
  private readonly foldersByHost = new Map<string, Folder>();
  /** The number of skipped entries by the reason, in the order the reasons first occurred. */
  private readonly skipped = new Map<SkipReason, number>();

  constructor(
    title: string,
    private readonly reportWarning: (warning: ImportWarning) => void
  ) {
    this.collection = {
      id: randomUUID(),
      type: 'collection',
      lastModified: Date.now(),
      title,
      dirPath: '', // set by the import service
      children: [],
      variables: {},
      environments: {},
    };
  }

  /** Adds the request of an entry of the HAR file to the folder of its host. */
  public addEntry(rawEntry: unknown): void {
    const entry = HarEntry.safeParse(rawEntry);
    if (!entry.success) return this.skip('invalid');
    const { request } = entry.data;

    const url = URL.parse(request.url);
    if (url === null) return this.skip('invalid');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return this.skip('notHttp');
    const method = Method.safeParse(request.method.toUpperCase());
    if (!method.success) return this.skip('unsupportedMethod');

    const folder = this.getFolder(url.host);
    const title = truncate(`${method.data} ${url.pathname}`, MAX_TITLE_LENGTH, '/');
    const item: WarningItem = { itemName: title, itemType: 'request' };
    const contentType = request.headers.find(
      ({ name }) => name.toLowerCase() === 'content-type'
    )?.value;
    const body = this.importBody(request.postData, contentType, item);
    const { headers, auth } = importHeaders(request.headers, body.type !== RequestBodyType.NONE);

    const trufosRequest: TrufosRequest = {
      id: randomUUID(),
      parentId: folder.id,
      type: 'request',
      lastModified: Date.now(),
      title,
      // the query as captured; the fragment is never sent and would end up in the last query value
      url: parseUrl(request.url.split('#', 1)[0]),
      method: method.data,
      headers,
      body,
      // without an authorization of its own, a request sends the one of the collection, if any
      auth: auth ?? { type: AuthorizationType.INHERIT },
    };
    folder.children.push(trufosRequest);
  }

  /** Reports the skipped entries and returns the collection. */
  public finish(): Collection {
    for (const [reason, count] of this.skipped) {
      this.reportWarning({
        itemName: this.collection.title,
        itemType: 'collection',
        message: `Skipped ${count} ${count === 1 ? 'entry' : 'entries'} ${SKIP_REASONS[reason]}.`,
      });
    }
    return this.collection;
  }

  private skip(reason: SkipReason): void {
    this.skipped.set(reason, (this.skipped.get(reason) ?? 0) + 1);
  }

  private getFolder(host: string): Folder {
    let folder = this.foldersByHost.get(host);
    if (folder === undefined) {
      folder = {
        id: randomUUID(),
        parentId: this.collection.id,
        type: 'folder',
        lastModified: Date.now(),
        title: host,
        children: [],
      };
      this.foldersByHost.set(host, folder);
      this.collection.children.push(folder);
    }
    return folder;
  }

  /**
   * @param postData the body of the request in the HAR file
   * @param contentType the value of the `Content-Type` header of the request, if any
   * @param item the request, for warnings
   */
  private importBody(
    postData: HarPostData | undefined,
    contentType: string | undefined,
    item: WarningItem
  ): RequestBody {
    if (postData === undefined) return { type: RequestBodyType.NONE };
    const { text, params = [] } = postData;
    const mimeType = postData.mimeType || contentType || DEFAULT_MIME_TYPE;

    // params of multipart data carry their files, those of url-encoded data are only a fallback
    if (params.length !== 0) {
      if (mimeTypeEssence(mimeType) === MULTIPART_MIME_TYPE) {
        return this.importFormData(params, item);
      }
      if (!text) {
        const urlEncoded = new URLSearchParams(
          params.map(({ name, value }): [string, string] => [name, value ?? ''])
        );
        return { type: RequestBodyType.TEXT, text: urlEncoded.toString(), mimeType };
      }
    }
    if (text !== undefined) return { type: RequestBodyType.TEXT, text, mimeType };

    this.reportWarning({
      ...item,
      message: 'The body is not imported, because the HAR file does not contain it.',
    });
    return { type: RequestBodyType.NONE };
  }

  private importFormData(params: HarParam[], item: WarningItem): FormDataBody {
    const fields = params.map(
      ({ name, value, fileName, contentType }): FormDataBody['fields'][number] => ({
        key: name,
        isActive: true,
        value:
          fileName === undefined
            ? {
                type: RequestBodyType.TEXT,
                text: value ?? '',
                mimeType: contentType ?? DEFAULT_MIME_TYPE,
              }
            : { type: RequestBodyType.FILE, mimeType: contentType },
      })
    );

    const fileFields = params.filter(({ fileName }) => fileName !== undefined);
    if (fileFields.length !== 0) {
      const names = fileFields.map(({ name }) => `"${name}"`).join(', ');
      this.reportWarning({
        ...item,
        message:
          `The files of the form fields ${names} are not part of the HAR file. ` +
          'Select them again before sending the request.',
      });
    }
    return { type: RequestBodyType.FORM_DATA, fields };
  }
}
