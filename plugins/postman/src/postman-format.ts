/**
 * The parts of the Postman v2.1 collection format that the exporter writes and the importer reads
 * beyond the typings of the Postman SDK.
 */
import { mimeTypeEssence, mimeTypeSyntax } from 'shim/plugin';
import { z } from 'zod';

/** The JSON Schema of the Postman v2.1 collection format. */
export const POSTMAN_SCHEMA_URL =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

/** The languages of a raw body. Postman highlights the body by it and sends a `Content-Type`. */
export const PostmanRawLanguage = z.enum(['json', 'xml', 'html', 'javascript', 'text']);
export type PostmanRawLanguage = z.infer<typeof PostmanRawLanguage>;

/** The `Content-Type` Postman sends for a raw body of a language unless the request sets one. */
export const LANGUAGE_MIME_TYPES: Record<PostmanRawLanguage, string> = {
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  javascript: 'application/javascript',
  text: 'text/plain',
};

/**
 * @param mimeType the MIME type of a text body, maybe with parameters such as a charset
 * @returns the language of a raw body that fits the MIME type best
 */
export function toRawLanguage(mimeType: string): PostmanRawLanguage {
  const syntax = mimeTypeSyntax(mimeType);
  if (syntax !== undefined) return syntax;
  const essence = mimeTypeEssence(mimeType);
  if (essence === 'text/html') return 'html';
  if (essence === 'application/javascript' || essence === 'text/javascript') return 'javascript';
  return 'text';
}

/** A key-value pair, e.g. a header or a variable. */
export interface PostmanKeyValue {
  key: string;
  value: string;
  disabled?: boolean;
}

export interface PostmanQueryParam {
  key: string;
  /** Null for a parameter without `=`. */
  value: string | null;
  disabled?: boolean;
}

export interface PostmanUrl {
  /** The URL as it is sent, without the disabled query parameters. */
  raw: string;
  protocol?: string;
  host?: string[] | string;
  port?: string;
  path?: string[] | string;
  query?: PostmanQueryParam[];
  hash?: string;
}

export interface PostmanVariable {
  key: string;
  value: string;
  type: 'string';
  description?: string;
}

/** A parameter of an authorization. */
export interface PostmanAuthAttribute {
  key: string;
  value: string | boolean;
  type: 'string' | 'boolean';
}

/** The types of authorization the exporter writes. */
export type PostmanAuthType = 'noauth' | 'bearer' | 'basic' | 'digest' | 'oauth1' | 'oauth2';

/** An authorization. Its parameters are in the property named after its type. */
export type PostmanAuth = {
  [T in PostmanAuthType]: { type: T } & Partial<Record<T, PostmanAuthAttribute[]>>;
}[PostmanAuthType];

export type PostmanFormParam =
  | { key: string; type: 'text'; value: string; contentType?: string; disabled?: boolean }
  | { key: string; type: 'file'; src?: string; contentType?: string; disabled?: boolean };

export type PostmanBody =
  | { mode: 'raw'; raw: string; options: { raw: { language: PostmanRawLanguage } } }
  | { mode: 'formdata'; formdata: PostmanFormParam[] }
  | { mode: 'file'; file: { src?: string } };

/** A script that runs before the request (`prerequest`) or after the response (`test`). */
export interface PostmanEvent {
  listen: 'prerequest' | 'test';
  script: { type: 'text/javascript'; exec: string[] };
}

export interface PostmanRequest {
  method: string;
  url: PostmanUrl;
  header: PostmanKeyValue[];
  body?: PostmanBody;
  /** Without an authorization, the request inherits the one of its folder or collection. */
  auth?: PostmanAuth;
}

export interface PostmanRequestItem {
  id: string;
  name: string;
  request: PostmanRequest;
  event?: PostmanEvent[];
}

export interface PostmanFolder {
  id: string;
  name: string;
  item: PostmanItem[];
  /** Without an authorization, the folder inherits the one of its parent. */
  auth?: PostmanAuth;
}

export type PostmanItem = PostmanFolder | PostmanRequestItem;

export interface PostmanCollection {
  info: { _postman_id: string; name: string; schema: string };
  item: PostmanItem[];
  auth?: PostmanAuth;
  variable: PostmanVariable[];
}
