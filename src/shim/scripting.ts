import { VariableObject } from './objects';

export enum ScriptType {
  /** Executed before the request is sent. */
  PRE_REQUEST = 'pre-request',

  /** Executed after the response is received. */
  POST_RESPONSE = 'post-response',
}

/**
 * The console available in scripts. Its output is shown with the request in the request history
 * (sidebar → History → Console tab) and never written to the app log.
 */
export type ScriptConsole = Pick<Console, 'log' | 'info' | 'debug' | 'warn' | 'error'>;

/** Headers by lower-case name. A header sent or received more than once has an array of values. */
export type ScriptHeaders = Readonly<Record<string, string | readonly string[]>>;

/** The request a script runs for. */
export interface ScriptRequest {
  /** The HTTP method, e.g. `GET`. */
  readonly method: string;

  /**
   * The URL. In pre-request scripts as defined, with its variables unresolved, e.g.
   * `{{baseUrl}}/login`, as they are resolved after the script. In post-response scripts as sent.
   */
  readonly url: string;

  /**
   * The headers. In pre-request scripts the own and inherited headers as defined, without the
   * headers Trufos sets itself, e.g. the authorization. In post-response scripts as Trufos sent
   * them, without the headers the HTTP client adds itself, e.g. `host`.
   */
  readonly headers: ScriptHeaders;

  /**
   * Reads the body of a text or file body as UTF-8 text. A text body is read in pre-request scripts
   * as defined, with its variables unresolved, and in post-response scripts as sent. A file body
   * is sent as it is.
   * @returns the body, or `undefined` if the request has no body or form data
   * @throws if the body is larger than 5 MB
   */
  text(): Promise<string | undefined>;

  /**
   * Reads the body and parses it as JSON, see {@link text}.
   * @throws if the request has no text or file body, it is not valid JSON or larger than 5 MB
   */
  json(): Promise<unknown>;
}

/** The response a post-response script runs for. */
export interface ScriptResponse {
  /** The status code, e.g. `200`. */
  readonly status: number;

  /** The status message, e.g. `OK`. It is empty for HTTP/2, which has no status messages. */
  readonly statusText: string;

  /** The headers as received. */
  readonly headers: ScriptHeaders;

  /** The time in milliseconds until the response was received. */
  readonly duration: number;

  /** The size of the body in bytes. */
  readonly size: number;

  /**
   * Reads the body as UTF-8 text.
   * @throws if the body is larger than 5 MB
   */
  text(): Promise<string>;

  /**
   * Reads the body and parses it as JSON.
   * @throws if the body is not valid JSON or larger than 5 MB
   */
  json(): Promise<unknown>;
}

/**
 * The globals scripts can use beyond the standard ones. The script editor gets its type
 * declarations generated from this interface (see `tools/scripting-api-declarations.ts`).
 */
export interface GlobalScriptingApi {
  readonly trufos: {
    /** The current version of the app. */
    readonly version: string;

    /** The request the script runs for. */
    readonly request: ScriptRequest;

    /**
     * The response of the request, or `undefined` in pre-request scripts.
     * @example
     * // Store the token of a login response
     * const { token } = await trufos.response.json();
     * trufos.setEnvironmentVariable('token', { value: token, secret: true });
     */
    readonly response: ScriptResponse | undefined;

    /**
     * Get a variable from the current collection.
     * @param name The name of the variable.
     * @returns The current value of the variable, or `undefined` if it doesn't exist.
     */
    getCollectionVariable(name: string): string | undefined;

    /**
     * Set a variable in the current collection. If the variable doesn't exist, it will be created.
     * @param name The name of the variable.
     * @param value The value to set for the variable. Can be a string or an object with additional properties.
     * @example
     * // Set a simple string variable
     * trufos.setCollectionVariable('apiUrl', 'https://api.example.com');
     *
     * // Set a variable with additional properties
     * trufos.setCollectionVariable('userToken', {
     *   value: 'abc123',
     *   description: 'Token for authenticating API requests',
     *   secret: true, // does not appear in git and is stored encrypted
     * });
     */
    setCollectionVariable(name: string, value: string | VariableObject): void;

    /**
     * Get a variable from an environment.
     * @param name The name of the variable.
     * @param environment The name of the environment to get the variable from, or `undefined` to get it from the currently selected environment.
     * @returns The current value of the variable, or `undefined` if it doesn't exist.
     */
    getEnvironmentVariable(name: string, environment?: string): string | undefined;

    /**
     * Set a variable in an environment. If the variable doesn't exist, it will be created.
     * @param name The name of the variable.
     * @param value The value to set for the variable. Can be a string or an object with additional properties.
     * @param environment The name of the environment to set the variable in, or `undefined` to set it in the currently selected environment.
     * @example
     * // Set a simple string variable in the current environment
     * trufos.setEnvironmentVariable(undefined, 'apiUrl', 'https://api.example.com');
     *
     * // Set a variable with additional properties in a specific environment
     * trufos.setEnvironmentVariable('staging', 'userToken', {
     *   value: 'abc123',
     *   description: 'Token for authenticating API requests in staging environment',
     *   secret: true, // does not appear in git and is stored encrypted
     * });
     */
    setEnvironmentVariable(
      name: string,
      value: string | VariableObject,
      environment?: string
    ): void;
  };
}

/**
 * The context scripts run in: the scripting API plus a console. The script editor already knows
 * the console, so it is not part of {@link GlobalScriptingApi}.
 */
export interface ScriptingContext extends GlobalScriptingApi {
  /** Prints to the request history entry of the request the script runs for. */
  readonly console: ScriptConsole;
}
