import undici, { type Dispatcher, FormData } from 'undici';
import { getDurationFromNow, getSteadyTimestamp } from 'main/util/time-util';
import { pipeline } from 'node:stream/promises';
import fs from 'node:fs';
import { Readable } from 'stream';
import {
  getAuthorizationHeader,
  getVariableScope,
  resolveVariablesInHeaders,
  resolveVariablesInStream,
  resolveVariablesInString,
  type VariableScope,
} from 'main/environment/service/variable-resolver';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { buildUrl } from 'shim/objects/url';
import { UnmatchedVariableError } from 'template-replace-stream';
import { StoredBody, TrufosResponse } from 'shim/objects/response';
import { calculateResponseSize } from 'main/util/size-calculation';
import { app } from 'electron';
import process from 'node:process';
import { BodyStore } from 'main/network/service/body-store';
import type { FileSnapshot } from 'main/util/fs-util';
import { bodyFileOf } from 'main/network/service/body-file';
import {
  ScriptCollectionChangedError,
  ScriptingService,
  type ScriptRun,
} from 'main/scripting/scripting-service';
import {
  postResponseSources,
  preRequestSources,
  type SentRequestWithResponse,
} from 'main/network/service/script-sources';
import { groupHeaders, type GroupedHeaders } from 'main/network/service/http-headers';
import { ScriptType } from 'shim/scripting';
import { DisplayableError } from 'shim/error/DisplayableError';
import { mapRequestError } from 'main/network/service/request-error';
import type { RequestRecorder } from 'main/network/service/request-recorder';
import { copyRequestBody } from 'main/network/service/request-body-copy';
import {
  CollectionStateService,
  type PreparedRequest,
} from 'main/collection-state/collection-state-service';
import { HistoryService } from 'main/history/history-service';
import { LatestResponseBodies } from 'main/network/service/latest-response-bodies';
import { TrufosId } from 'shim/objects/id';
import {
  type AutomaticHeaderValues,
  type CollectionModel,
  DEFAULT_FILE_MIME_TYPE,
  resolveAuthorization,
  resolveHeaders,
} from 'shim/collection-model';
import { DispatcherCache } from 'main/network/service/dispatcher-cache';
import { resolveProxy } from 'main/network/service/proxy';
import { SettingsService } from 'main/persistence/service/settings-service';
import { discoverOAuth2Endpoints } from 'main/network/authentication/oauth2/discovery';
import type { OAuth2Endpoints } from 'shim/event-service';

const bodyStore = BodyStore.instance;
const scriptingService = ScriptingService.instance;
const collectionState = CollectionStateService.instance;

/** A request body as it is sent */
interface OutgoingBody {
  body?: Readable | FormData;
  size?: number;
}

/**
 * Singleton service for making HTTP requests
 */
export class HttpService {
  public static readonly instance = new HttpService();

  private readonly abortControllers = new Map<string, AbortController>();

  /** @param dispatchers provides the dispatcher each request is sent with */
  constructor(private readonly dispatchers: Pick<DispatcherCache, 'get'> = new DispatcherCache()) {}

  /**
   * Sends a request of the open collection as it is now, including its body and scripts, even if
   * it is changed while it is sent. The request is recorded in the history.
   * @param requestId the ID of the request
   * @param abortKey the key to abort the request with, see {@link abortRequest}
   * @returns the response, or null if the request was aborted
   */
  public async sendRequest(requestId: TrufosId, abortKey?: string): Promise<TrufosResponse | null> {
    // registered before anything is awaited, so an abort cannot slip through while preparing
    const abortController = new AbortController();
    if (abortKey != null) this.abortControllers.set(abortKey, abortController);

    let response: TrufosResponse | null;
    let bodyFile: PreparedRequest['bodyFile'];
    try {
      const prepared = await collectionState.prepareRequest(requestId);
      bodyFile = prepared.bodyFile;
      if (abortController.signal.aborted) {
        logger.debug('Request was aborted while it was prepared:', requestId);
        return null;
      }
      const { request, model } = prepared;
      response = await HistoryService.instance.record(
        request,
        model.collection.dirPath,
        async (recorder) => {
          try {
            return await this.fetchAsync(prepared, recorder, abortController.signal);
          } catch (error) {
            // An aborted request simply has no response. This is the outcome the caller asked for, so
            // it is reported as one instead of as the platform's abort error.
            if (!abortController.signal.aborted) throw error;
            logger.debug('Request was aborted:', request.id);
            return null;
          }
        }
      );
    } finally {
      // another send may have taken over the key meanwhile
      if (abortKey != null && this.abortControllers.get(abortKey) === abortController) {
        this.abortControllers.delete(abortKey);
      }
      // the request is finished, so nothing streams the body anymore
      await bodyFile?.close();
    }

    // the response panel and the collection runner show the latest response of a request
    if (response != null) LatestResponseBodies.instance.set(requestId, response.body?.id);
    return response;
  }

  /** Aborts a request sent with the given abort key, see {@link sendRequest}. */
  public abortRequest(abortKey: string): void {
    this.abortControllers.get(abortKey)?.abort();
    this.abortControllers.delete(abortKey);
  }

  /**
   * Fetches the endpoints an authorization server publishes, with the TLS setting and the client
   * certificate of the open collection.
   * @param ownerId the request, folder or collection the authorization belongs to, whose variables
   * are used
   * @param issuerUrl the issuer URL. It may contain variables.
   * @throws DisplayableError if the endpoints cannot be discovered
   */
  public async discoverOAuth2Endpoints(
    ownerId: string,
    issuerUrl: string
  ): Promise<OAuth2Endpoints> {
    const model = await collectionState.read((model) => model);
    const url = await this.resolveVariablesInUrl(getVariableScope(model, ownerId), issuerUrl);
    logger.info('Discovering the OAuth2 endpoints of', url);
    return await discoverOAuth2Endpoints(
      url,
      (requestUrl) => this.getDispatcher(model, requestUrl),
      SettingsService.instance.settings.proxy
    );
  }

  /**
   * Fetch a resource asynchronously. The response body is written to a temporary file. Any failure
   * is mapped to a user-friendly {@link DisplayableError}.
   * @param prepared the request to send. Its body file is not closed. It is sent with the model the
   * pre-request script leaves behind, or with the prepared one if there is no such script.
   * @returns response object
   */
  public async fetchAsync(
    prepared: PreparedRequest,
    recorder: RequestRecorder,
    signal?: AbortSignal
  ): Promise<TrufosResponse> {
    try {
      return await this.doFetchAsync(prepared, recorder, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw mapRequestError(error, SettingsService.instance.settings.proxy);
    }
  }

  private async doFetchAsync(
    { request, bodyFile, scripts, model: preparedModel }: PreparedRequest,
    recorder: RequestRecorder,
    signal?: AbortSignal
  ) {
    // Requests and responses are not logged as a whole as they may contain secrets. They are
    // recorded in the request history instead.
    logger.info(`Sending ${request.method} request ${request.id}`);

    // Everything is resolved after the script, so the variables it sets are used. If the script
    // cannot run or its variables are discarded, the request is not sent.
    const model = await this.runScript(scripts, {
      type: ScriptType.PRE_REQUEST,
      log: recorder.scriptLog,
      model: preparedModel,
      http: preRequestSources(request, preparedModel, bodyFile),
    });

    // resolve variables (except in body, which is resolved stream-based during send)
    const scope = getVariableScope(model, request.parentId);
    const url = await this.resolveVariablesInUrl(scope, buildUrl(request.url));

    // set authorization header if an authorization applies to the request
    let authorization: string | undefined;
    const auth = resolveAuthorization(model, request);
    if (auth != null) {
      try {
        logger.debug('Generating authentication header');
        authorization = await getAuthorizationHeader(scope, auth, {
          method: request.method,
          url,
          getChallenges: () => this.fetchChallenges(model, scope, request, url, signal),
          getDispatcher: (requestUrl) => this.getDispatcher(model, requestUrl),
        });
      } catch (e) {
        logger.error('Failed to generate authentication header:', e);
        if (e instanceof DisplayableError) throw e;
        throw new DisplayableError(
          'Please check your authentication settings and try again.',
          'Authentication Failed',
          e
        );
      }
    }

    const { body, size } = await this.readBody(scope, request, bodyFile);
    let sentHeaders: GroupedHeaders;
    try {
      sentHeaders = await this.buildSentHeaders(model, scope, request, {
        authorization,
        contentLength: size?.toString(),
        hasBody: body != null,
      });
    } catch (error) {
      // the body is not sent, so its stream is destroyed right away
      if (body instanceof Readable) body.destroy();
      throw error;
    }
    const [sentBody, bodyCopy] = copyRequestBody(body, sentHeaders);
    recorder.sent({ method: request.method, url, headers: sentHeaders }, bodyCopy);

    // measure duration of the request
    const now = getSteadyTimestamp();
    const responseData = await undici.request(url, {
      dispatcher: await this.getDispatcher(model, url),
      method: request.method,
      headers: sentHeaders,
      body: sentBody,
      signal,
    });

    const duration = getDurationFromNow(now);
    logger.info(`Received response in ${duration}ms`);

    // write the response body to an encrypted temporary file
    let responseBody: StoredBody | undefined;
    if (responseData.body != null) {
      const { id, stream } = bodyStore.create(responseData.headers);
      logger.debug('Writing response body', id);
      await pipeline(responseData.body, stream).catch((error: unknown) => {
        bodyStore.remove(id);
        throw error;
      });
      responseBody = { id, size: bodyStore.getSize(id) ?? 0 };
      logger.debug('Successfully written response body');
    }

    // The response is received, so what was not sent of the request body will never be sent. The
    // copy is complete from now on, whether or not a script reads it.
    bodyCopy?.cancel();

    // runs once the response body is stored, so the script can read it. The body has no other
    // owner yet, so it cannot be deleted while the script reads it.
    await this.runPostResponseScript(scripts, recorder, model, {
      request,
      url,
      sentHeaders,
      bodyCopy,
      responseData,
      duration,
      responseBody,
    });

    // return a new Response instance
    const response: TrufosResponse = {
      type: 'response',
      metaInfo: {
        status: responseData.statusCode,
        duration: duration,
        size: calculateResponseSize(responseData.headers, responseBody?.size),
      },
      headers: Object.freeze(responseData.headers),
      body: responseBody,
    };

    logger.debug(`Returning response with body ${responseBody?.id}`);
    return response;
  }

  /**
   * Sends a request without its body, the same way `curl --digest` does, and returns the
   * challenges of the server if it asks for authentication. The request is not recorded.
   * @param model the model to resolve the headers with
   * @param scope the variables to resolve in the headers
   * @param request the request to send
   * @param url the resolved URL
   * @returns the values of the `WWW-Authenticate` headers of a 401 response, or an empty array
   */
  private async fetchChallenges(
    model: CollectionModel,
    scope: VariableScope,
    request: TrufosRequest,
    url: string,
    signal?: AbortSignal
  ): Promise<string[]> {
    logger.debug('Sending the request without its body to fetch the authentication challenge');
    const headers = await this.buildSentHeaders(model, scope, request, { hasBody: false });
    // a Content-Length the user set themselves would not match the empty body
    delete headers['content-length'];
    let response: Dispatcher.ResponseData;
    try {
      response = await undici.request(url, {
        dispatcher: await this.getDispatcher(model, url),
        method: request.method,
        headers,
        signal,
      });
      await response.body.dump();
    } catch (error) {
      throw mapRequestError(error, SettingsService.instance.settings.proxy);
    }
    const { statusCode, headers: responseHeaders } = response;
    if (statusCode !== 401) return [];
    const challenges = responseHeaders['www-authenticate'];
    if (challenges == null) return [];
    return Array.isArray(challenges) ? challenges : [challenges];
  }

  /**
   * Returns the headers a request is sent with, with their variables resolved.
   * @param values what is known about the automatic headers, except the User-Agent
   */
  private async buildSentHeaders(
    model: CollectionModel,
    scope: VariableScope,
    request: TrufosRequest,
    values: Omit<AutomaticHeaderValues, 'userAgent'>
  ): Promise<GroupedHeaders> {
    const headers = resolveHeaders(model, request, { ...values, userAgent: this.getUserAgent() });
    return groupHeaders(await resolveVariablesInHeaders(scope, headers));
  }

  /** @throws DisplayableError if the URL references a variable that is not defined */
  private async resolveVariablesInUrl(scope: VariableScope, url: string): Promise<string> {
    try {
      return await resolveVariablesInString(scope, url, { throwOnUndefinedVariable: true });
    } catch (error) {
      if (error instanceof UnmatchedVariableError) {
        throw new DisplayableError(
          `The variable "${error.variableName}" used in the URL is not defined.`,
          'Undefined Variable',
          error
        );
      }
      throw error;
    }
  }

  /**
   * Returns the dispatcher to send a request of a collection with.
   * @param url the URL of the request, which the system proxy depends on
   */
  private async getDispatcher(model: CollectionModel, url: string): Promise<Dispatcher> {
    const { verifyTlsCertificates, proxy } = SettingsService.instance.settings;
    return await this.dispatchers.get({
      verifyTlsCertificates,
      proxy: await resolveProxy(proxy, url),
      clientCertificate: model.collection.clientCertificate,
    });
  }

  /**
   * Reads the request body from the file system. Its content type is an automatic header, see
   * `getAutomaticHeaders()`.
   * @param request request object
   * @returns the body and its size, each undefined if the request has none
   */
  private async readBody(
    scope: VariableScope,
    request: TrufosRequest,
    bodyFile?: FileSnapshot
  ): Promise<OutgoingBody> {
    const { body } = request;
    switch (body.type) {
      case RequestBodyType.NONE:
        return {};
      case RequestBodyType.TEXT:
        if (bodyFile == null) return {};
        return { body: resolveVariablesInStream(scope, bodyFile.stream()) };
      case RequestBodyType.FILE: {
        const file = bodyFileOf(request, bodyFile);
        return file == null ? {} : { body: file.stream(), size: file.size };
      }
      case RequestBodyType.FORM_DATA: {
        // undici sets the multipart content type including its boundary
        const form = new FormData();
        for (const field of body.fields) {
          // the user switched the field off in the Form Data tab
          if (!field.isActive) continue;
          switch (field.value.type) {
            case RequestBodyType.TEXT: {
              form.append(field.key, await resolveVariablesInString(scope, field.value.text ?? ''));
              break;
            }
            case RequestBodyType.FILE: {
              const { filePath, mimeType } = field.value;
              if (filePath != null) {
                const file = await fs.openAsBlob(filePath, {
                  type: mimeType ?? DEFAULT_FILE_MIME_TYPE,
                });
                form.append(field.key, file, field.value.fileName);
              }
              break;
            }
            default:
              throw new Error('Unknown form data field value type');
          }
        }
        return { body: form };
      }
      default:
        throw new Error('Unknown body type');
    }
  }

  /** Returns the User-Agent header that requests send unless they disable or override it. */
  private getUserAgent(): string {
    return `Trufos/${app.getVersion()} (${process.platform} ${process.getSystemVersion()}; ${process.arch})`;
  }

  /**
   * Executes the post-response script of a request, if it has one. The response is received
   * already, so it is kept even if the script cannot run because another collection was opened.
   * @param sent the request as it was sent and its response
   */
  private async runPostResponseScript(
    scripts: PreparedRequest['scripts'],
    recorder: RequestRecorder,
    model: CollectionModel,
    sent: SentRequestWithResponse
  ): Promise<void> {
    try {
      await this.runScript(scripts, {
        type: ScriptType.POST_RESPONSE,
        log: recorder.scriptLog,
        model,
        http: postResponseSources(sent),
      });
    } catch (error) {
      if (!(error instanceof ScriptCollectionChangedError)) throw error;
      const message = `${error.message} The response is kept.`;
      logger.warn(message);
      recorder.scriptLog({ script: ScriptType.POST_RESPONSE, level: 'warn', args: [message] });
    }
  }

  /**
   * Executes the script of the given type of a prepared request, if it has one.
   * @returns the model after the script, see {@link ScriptingService.executeScript}
   */
  private async runScript(
    scripts: PreparedRequest['scripts'],
    run: Omit<ScriptRun, 'code'>
  ): Promise<CollectionModel> {
    const code = scripts[run.type];
    if (code == null) return run.model;
    return await scriptingService.executeScript({ ...run, code });
  }
}
