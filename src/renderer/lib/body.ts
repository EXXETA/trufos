import { HttpHeaders } from 'shim/objects/headers';
import { mimeTypeEssence } from 'shim/mime-type';

/**
 * @param headers the headers sent with a body
 * @returns the MIME type of the body without parameters like the charset, or `undefined` if the
 * headers do not declare one
 */
export function getMimeTypeFromHeaders(headers?: HttpHeaders): string | undefined {
  const value = headers?.['content-type'];
  const contentType = Array.isArray(value) ? value[0] : value;
  return contentType === undefined ? undefined : mimeTypeEssence(contentType);
}
