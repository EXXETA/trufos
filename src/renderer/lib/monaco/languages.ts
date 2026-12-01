/**
 * Language identifiers and the pure helpers that map between a language and a
 * MIME type. This module has no import side effects, so it can be imported by
 * tests and components without pulling in Monaco. The providers that register
 * languages with the editor live in `./register-languages`.
 */

import { mimeTypeEssence, type MimeTypeSyntax, mimeTypeSyntax } from 'shim/mime-type';

export enum Language {
  JSON = 'json',
  XML = 'xml',
  TEXT = 'plaintext',
}

// A Record keeps the compiler honest: every language needs a MIME type here.
const LANGUAGE_TO_MIME_TYPE: Record<Language, string> = {
  [Language.JSON]: 'application/json',
  [Language.XML]: 'application/xml',
  [Language.TEXT]: 'text/plain',
};

/** The language of content with a structured syntax. */
const SYNTAX_TO_LANGUAGE: Record<MimeTypeSyntax, Language> = {
  json: Language.JSON,
  xml: Language.XML,
};

/**
 * Converts a language value to its canonical MIME type.
 *
 * @param language The language to convert.
 * @return The corresponding MIME type.
 */
export function languageToMimeType(language: Language): string {
  return LANGUAGE_TO_MIME_TYPE[language];
}

/**
 * Converts a MIME type to its language. Parameters and casing are ignored, the
 * common `text/json` and `text/xml` spellings are recognised, and a subtype with
 * a structured syntax suffix (RFC 6839) maps to the language of that suffix —
 * so `application/problem+json` is JSON and `application/soap+xml` is XML.
 *
 * @param mimeType The MIME type string to convert.
 * @return The corresponding language, or `undefined` when it is not one the editor highlights.
 */
export function mimeTypeToLanguage(mimeType: string): Language | undefined {
  const syntax = mimeTypeSyntax(mimeType);
  if (syntax !== undefined) return SYNTAX_TO_LANGUAGE[syntax];
  return mimeTypeEssence(mimeType) === LANGUAGE_TO_MIME_TYPE[Language.TEXT]
    ? Language.TEXT
    : undefined;
}

/**
 * Determines whether the specified language supports code formatting.
 *
 * @param language The language to check, as an enum value or `undefined`.
 * @returns `true` if the language supports formatting; otherwise, `false`.
 */
export const isFormattableLanguage = (language: Language | undefined): boolean =>
  language === Language.JSON || language === Language.XML;
