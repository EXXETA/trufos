import type { Readable } from 'node:stream';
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
import { type ScriptHttpSources, toScriptHeaders } from 'main/scripting/script-http';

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
 * @param textBody the text body of the request as it is sent
 */
export function preRequestSources(
  request: TrufosRequest,
  model: CollectionModel,
  textBody?: FileSnapshot
): ScriptHttpSources {
  return {
    request: {
      method: request.method,
      url: buildUrl(request.url),
      headers: toScriptHeaders(
        groupHeaders(resolveHeaders(model, request).filter(({ isAutomatic }) => !isAutomatic))
      ),
      text: textBodyOf(request, () => readBody(textBody?.size ?? 0, () => textBody?.stream())),
    },
  };
}

/**
 * Returns what a post-response script reads: the request as sent and the response.
 * @param url the resolved URL
 * @param sentHeaders the headers the request was sent with
 * @param bodyCopy the copy of the sent body. It is complete or cancelled once the response is
 * received.
 * @param duration the duration of the request in milliseconds
 * @param responseBody the stored body of the response
 */
export function postResponseSources({
  request,
  url,
  sentHeaders,
  bodyCopy,
  responseData,
  duration,
  responseBody,
}: {
  request: TrufosRequest;
  url: string;
  sentHeaders: HttpHeaders;
  bodyCopy?: BodyCopy;
  responseData: Pick<Dispatcher.ResponseData, 'statusCode' | 'statusText' | 'headers'>;
  duration: number;
  responseBody?: StoredBody;
}): ScriptHttpSources {
  return {
    request: {
      method: request.method,
      url,
      headers: toScriptHeaders(sentHeaders),
      text: textBodyOf(request, async () => {
        await bodyCopy?.done;
        return await readStoredBody(bodyCopy?.id);
      }),
    },
    response: {
      status: responseData.statusCode,
      statusText: responseData.statusText,
      headers: toScriptHeaders(responseData.headers),
      duration,
      size: responseBody?.size ?? 0,
      text: () => readStoredBody(responseBody?.id),
    },
  };
}

/** Reads the body of a request only if it is a text body, otherwise the script gets `undefined`. */
function textBodyOf(
  request: TrufosRequest,
  read: () => Promise<string>
): () => Promise<string | undefined> {
  return async () => (request.body.type === RequestBodyType.TEXT ? await read() : undefined);
}

/** Reads a stored body. A body that was never written is empty. */
async function readStoredBody(id?: string): Promise<string> {
  if (id == null) return '';
  return await readBody(bodyStore.getSize(id) ?? 0, () => bodyStore.openBody(id));
}

/**
 * Reads a body for a script. Its size is known, so a body that is too large is not opened at all.
 * @param size the size of the body in bytes
 * @param open opens the body, or returns undefined if there is none
 * @throws a {@link BodyTooLargeError} if it is larger than {@link BODY_SIZE_LIMIT}
 */
async function readBody(size: number, open: () => Readable | undefined): Promise<string> {
  if (size > BODY_SIZE_LIMIT) throw new BodyTooLargeError();
  const body = open();
  return body == null ? '' : await text(body);
}
