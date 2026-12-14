/**
 * Type declarations for @usebruno/lang - the official Bruno collection parser.
 * @see https://www.npmjs.com/package/@usebruno/lang
 */
declare module '@usebruno/lang' {
  export interface BrunoMeta {
    name: string;
    seq?: string;
    type?: string;
  }

  export interface BrunoHttp {
    method: string;
    url: string;
    body?: string;
    auth?: string;
  }

  export interface BrunoHeader {
    name: string;
    value: string;
    enabled: boolean;
  }

  export interface BrunoParam {
    name: string;
    value: string;
    enabled: boolean;
    type: 'query' | 'path';
  }

  export interface BrunoFormField {
    name: string;
    value: string;
    enabled: boolean;
    type: 'text' | 'file';
    contentType?: string;
  }

  export interface BrunoBody {
    json?: string;
    text?: string;
    xml?: string;
    formUrlEncoded?: BrunoFormField[];
    multipartForm?: BrunoFormField[];
  }

  export interface BrunoOAuth2 {
    grantType: 'client_credentials' | 'authorization_code' | string;
    accessTokenUrl?: string;
    clientId?: string;
    clientSecret?: string;
    scope?: string;
    credentialsPlacement?: string;
    callbackUrl?: string;
    authorizationUrl?: string;
    pkce?: boolean;
  }

  export interface BrunoAuth {
    bearer?: { token: string };
    basic?: { username: string; password: string };
    digest?: { username: string; password: string };
    oauth2?: BrunoOAuth2;
  }

  export interface BrunoRequest {
    meta: BrunoMeta;
    http?: BrunoHttp;
    grpc?: Record<string, string>;
    ws?: Record<string, string>;
    headers?: BrunoHeader[];
    params?: BrunoParam[];
    body?: BrunoBody;
    auth?: BrunoAuth;
  }

  export interface BrunoEnvVariable {
    name: string;
    value: string;
    enabled: boolean;
    secret: boolean;
  }

  export interface BrunoEnvFile {
    variables: BrunoEnvVariable[];
  }

  export interface BrunoCollectionMeta {
    name: string;
    type?: string;
  }

  export interface BrunoCollectionFile {
    meta: BrunoCollectionMeta;
    /** The variables of a `folder.bru` or `collection.bru` file, before the request is sent. */
    vars?: { req?: BrunoVariableJson[] };
  }

  // The input of the serializers. Only what the exporter writes is declared.

  /** A header, query parameter or URL encoded form field. */
  export interface BrunoKeyValueJson {
    name: string;
    value: string;
    enabled: boolean;
  }

  export interface BrunoQueryParamJson extends BrunoKeyValueJson {
    type: 'query';
  }

  export interface BrunoMultipartFieldJson {
    name: string;
    /** The text of a text field, the file paths of a file field. */
    value: string | string[];
    enabled: boolean;
    type: 'text' | 'file';
    contentType?: string;
  }

  export interface BrunoFileBodyJson {
    filePath: string;
    contentType?: string;
    selected: boolean;
  }

  export interface BrunoBodyJson {
    json?: string;
    text?: string;
    xml?: string;
    formUrlEncoded?: BrunoKeyValueJson[];
    multipartForm?: BrunoMultipartFieldJson[];
    file?: BrunoFileBodyJson[];
  }

  export interface BrunoOAuth2Json {
    grantType: 'client_credentials' | 'authorization_code';
    accessTokenUrl: string;
    authorizationUrl?: string;
    callbackUrl?: string;
    clientId: string;
    clientSecret: string;
    scope: string;
    state?: string;
    pkce?: boolean;
    credentialsPlacement: 'body' | 'basic_auth_header';
    tokenPlacement: 'header';
    tokenHeaderPrefix: string;
  }

  export interface BrunoOAuth1Json {
    consumerKey: string;
    consumerSecret: string;
    accessToken: string;
    accessTokenSecret: string;
    callbackUrl: string;
    signatureMethod: string;
    realm: string;
    placement: 'header';
    version: '1.0';
  }

  /** The authorization of a request, folder or collection. */
  export interface BrunoAuthJson {
    bearer?: { token: string };
    basic?: { username: string; password: string };
    digest?: { username: string; password: string };
    oauth2?: BrunoOAuth2Json;
    oauth1?: BrunoOAuth1Json;
  }

  export interface BrunoRequestJson {
    meta: { name: string; type: 'http'; seq: number };
    /** `body` and `auth` are the modes, e.g. `json` or `inherit`. */
    http: { method: string; url: string; body: string; auth: string };
    params: BrunoQueryParamJson[];
    headers: BrunoKeyValueJson[];
    auth: BrunoAuthJson;
    body: BrunoBodyJson;
    script: { req?: string; res?: string };
  }

  export interface BrunoVariableJson {
    name: string;
    value: string;
    enabled: boolean;
    secret?: boolean;
    description?: string;
  }

  /** The content of a `collection.bru` or `folder.bru` file. */
  export interface BrunoFolderJson {
    meta?: { name: string; seq: number };
    headers: BrunoKeyValueJson[];
    /** `mode` is e.g. `bearer` or `inherit`. */
    auth: BrunoAuthJson & { mode: string };
    vars?: { req: BrunoVariableJson[] };
  }

  export interface BrunoEnvJson {
    variables: BrunoVariableJson[];
  }

  export function bruToJsonV2(content: string): BrunoRequest;
  export function bruToEnvJsonV2(content: string): BrunoEnvFile;
  export function collectionBruToJson(content: string): BrunoCollectionFile;
  export function jsonToBruV2(json: BrunoRequestJson): string;
  export function jsonToCollectionBru(json: BrunoFolderJson): string;
  export function envJsonToBruV2(json: BrunoEnvJson): string;
}
