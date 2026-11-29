import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import type { Dispatcher } from 'undici';
import { BODY_SIZE_LIMIT } from 'shim/body';
import { type CollectionModel, resolveHeaders } from 'shim/collection-model';
import type { HttpHeaders } from 'shim/objects/headers';
import { RequestBodyType, type TrufosRequest } from 'shim/objects/request';
import type { StoredBody } from 'shim/objects/response';
import { buildUrl } from 'shim/objects/url';
import { BodyStore } from 'main/network/service/body-store';
import { groupHeaders } from 'main/network/service/http-headers';
import type { BodyCopy } from 'main/network/service/request-body-copy';
import type { FileSnapshot } from 'main/util/fs-util';
import { bodyFileOf } from 'main/network/service/body-file';
import type { ScriptHeaders } from 'shim/scripting';
import type { ScriptHttpSources } from 'main/scripting/script-http';

const bodyStore = BodyStore.instance;

/** Thrown if a script reads a body larger than {@link BODY_SIZE_LIMIT}. */
export class BodyTooLargeError extends Error {
  constructor() {
    super(
      `The body is larger than ${BODY_SIZE_LIMIT / 1_000_000} MB and cannot be read by scripts.`
    );
    this.name = BodyTooLargeError.name;
  }
}

/**
 * Returns what a pre-request script reads: the request as defined, as its variables are resolved
 * after the script.
 * @param bodyFile the file the body of the request is sent from, see `RequestFiles.bodyFile`
 */
export function preRequestSources(
  request: TrufosRequest,
  model: CollectionModel,
  bodyFile?: FileSnapshot
): ScriptHttpSources {
  return {
    request: {
      method: request.method,
      url: buildUrl(request.url),
      headers: toScriptHeaders(
        groupHeaders(resolveHeaders(model, request).filter(({ isAutomatic }) => !isAutomatic))
      ),
      text: readableBodyOf(request, () => readBody(bodyFileOf(request, bodyFile))),
    },
  };
}

/** A request as it was sent and its response, see {@link postResponseSources}. */
export interface SentRequestWithResponse {
  request: TrufosRequest;
  /** The resolved URL. */
  url: string;
  /** The headers the request was sent with. */
  sentHeaders: HttpHeaders;
  /** The copy of the sent body. It is complete or cancelled once the response is received. */
  bodyCopy?: BodyCopy;
  responseData: Pick<Dispatcher.ResponseData, 'statusCode' | 'statusText' | 'headers'>;
  /** The duration of the request in milliseconds. */
  duration: number;
  /** The stored body of the response. */
  responseBody?: StoredBody;
}

/** Returns what a post-response script reads: the request as sent and the response. */
export function postResponseSources({
  request,
  url,
  sentHeaders,
  bodyCopy,
  responseData,
  duration,
  responseBody,
}: SentRequestWithResponse): ScriptHttpSources {
  return {
    request: {
      method: request.method,
      url,
      headers: toScriptHeaders(sentHeaders),
      text: readableBodyOf(request, async () => {
        await bodyCopy?.done;
        return await readBody(storedBody(bodyCopy?.id));
      }),
    },
    response: {
      status: responseData.statusCode,
      statusText: responseData.statusText,
      headers: toScriptHeaders(responseData.headers),
      duration,
      size: responseBody?.size ?? 0,
      text: () => readBody(storedBody(responseBody?.id)),
    },
  };
}

/**
 * Reads the body of a request only if it is a text or file body. Scripts get `undefined` for form
 * data, which is serialized only while it is sent, and for a request without a body.
 */
function readableBodyOf(
  request: TrufosRequest,
  read: () => Promise<string>
): () => Promise<string | undefined> {
  const { type } = request.body;
  const readable = type === RequestBodyType.TEXT || type === RequestBodyType.FILE;
  return async () => (readable ? await read() : undefined);
}

/** A body a script can read: its size and how to stream it. */
type ScriptBody = Pick<FileSnapshot, 'size' | 'stream'>;

/**
 * Returns a body of the {@link BodyStore} for a script.
 * @param id the ID of the body, or undefined if it was never written
 * @returns the body, or undefined if there is none. A body removed meanwhile streams as empty.
 */
function storedBody(id: string | undefined): ScriptBody | undefined {
  const size = id == null ? undefined : bodyStore.getSize(id);
  if (id == null || size == null) return undefined;
  return { size, stream: () => bodyStore.openBody(id) ?? Readable.from([]) };
}

/**
 * Reads a body for a script. Its size is known, so a body that is too large is not opened at all.
 * @param body the body, or undefined if there is none, which reads as empty
 * @throws a {@link BodyTooLargeError} if it is larger than {@link BODY_SIZE_LIMIT}
 */
async function readBody(body: ScriptBody | undefined): Promise<string> {
  if (body == null) return '';
  if (body.size > BODY_SIZE_LIMIT) throw new BodyTooLargeError();
  return await text(body.stream());
}

/**
 * Normalizes headers for scripts: drops the ones without a value, and only a header with more than
 * one value has an array, the way they are received.
 */
export function toScriptHeaders(headers: HttpHeaders): ScriptHeaders {
  const result: Record<string, string | readonly string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value == null || value.length === 0) continue;
    if (!Array.isArray(value)) result[key] = value;
    else result[key] = value.length === 1 ? value[0] : value;
  }
  return result;
}
