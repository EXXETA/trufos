/** The MIME type of plain text, e.g. of a new text body. */
export const TEXT_MIME_TYPE = 'text/plain';

/** The MIME type of JSON. */
export const JSON_MIME_TYPE = 'application/json';

/** The structured syntaxes a MIME type can declare that Trufos and the formats it exports know. */
export type MimeTypeSyntax = 'json' | 'xml';

// A `Map` avoids the inherited-property trap a plain object has: with an object,
// `MIME_TYPE_SYNTAXES['constructor']` would return `Object`, and MIME types come from servers.
const MIME_TYPE_SYNTAXES = new Map<string, MimeTypeSyntax>([
  ['application/json', 'json'],
  ['text/json', 'json'],
  ['application/xml', 'xml'],
  ['text/xml', 'xml'],
]);

/** The structured syntax suffixes (RFC 6839) Trufos knows, e.g. `json` in `application/problem+json`. */
const SUFFIX_SYNTAXES = new Map<string, MimeTypeSyntax>([
  ['json', 'json'],
  ['xml', 'xml'],
]);

/** Captures the structured syntax suffix (RFC 6839), e.g. `json` in `application/problem+json`. */
const STRUCTURED_SUFFIX = /^[^\s/]+\/[^\s/]+\+([^\s/+]+)$/;

/**
 * Reduces a MIME type to its essence: the media type without parameters, trimmed and lowercased,
 * e.g. `"application/json; charset=utf-8"` becomes `"application/json"`. Shared by every place
 * that compares MIME types so they normalise the same way.
 *
 * @param mimeType the raw MIME type value
 * @returns the lowercased media type, without parameters
 */
export function mimeTypeEssence(mimeType: string): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase();
}

/**
 * Returns whether content of a MIME type is JSON or XML. Parameters and casing are ignored, the
 * common `text/json` and `text/xml` spellings are recognised, and a subtype with a structured
 * syntax suffix (RFC 6839) has the syntax of that suffix, so `application/problem+json` is JSON
 * and `application/soap+xml` is XML.
 *
 * @param mimeType the MIME type
 * @returns the syntax, or `undefined` if the content is neither JSON nor XML
 */
export function mimeTypeSyntax(mimeType: string): MimeTypeSyntax | undefined {
  const essence = mimeTypeEssence(mimeType);
  const suffix = STRUCTURED_SUFFIX.exec(essence)?.[1];
  return (
    MIME_TYPE_SYNTAXES.get(essence) ?? (suffix != null ? SUFFIX_SYNTAXES.get(suffix) : undefined)
  );
}
