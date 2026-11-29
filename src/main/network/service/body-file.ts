import { DisplayableError } from 'shim/error/DisplayableError';
import { RequestBodyType, type TrufosRequest } from 'shim/objects/request';
import type { FileSnapshot } from 'main/util/fs-util';

/**
 * Returns the file the body of a request is sent from, see `RequestFiles.bodyFile`. The send and
 * the scripts of the request both read the body through it, so they agree on a missing file.
 * @param request the request
 * @param bodyFile the file opened for the body when the request was prepared
 * @returns the file, or undefined if there is none, e.g. for a text body that was never written
 * @throws a {@link DisplayableError} if the request has a file body whose file does not exist
 */
export function bodyFileOf(
  request: TrufosRequest,
  bodyFile: FileSnapshot | undefined
): FileSnapshot | undefined {
  const { body } = request;
  if (body.type === RequestBodyType.FILE && body.filePath != null && bodyFile == null) {
    throw new DisplayableError(
      `The file of the body does not exist: ${body.filePath}`,
      'File Not Found'
    );
  }
  return bodyFile;
}
