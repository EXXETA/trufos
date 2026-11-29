import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { RequestBodyType, type TrufosRequest } from 'shim/objects/request';
import { RequestMethod } from 'shim/objects/request-method';
import { parseUrl } from 'shim/objects/url';
import type { FileSnapshot } from 'main/util/fs-util';
import { bodyFileOf } from './body-file';

function requestWith(body: TrufosRequest['body']): TrufosRequest {
  return {
    id: 'r1',
    parentId: 'c1',
    type: 'request',
    lastModified: 0,
    title: 'Request',
    url: parseUrl('https://example.com/'),
    method: RequestMethod.POST,
    headers: [],
    body,
  };
}

const snapshot: FileSnapshot = { size: 0, stream: () => Readable.from([]), close: vi.fn() };

describe('bodyFileOf()', () => {
  it('should return the opened file of a body', () => {
    const request = requestWith({ type: RequestBodyType.FILE, filePath: '/payload.json' });
    expect(bodyFileOf(request, snapshot)).toBe(snapshot);
  });

  it('should fail for a file body whose file does not exist', () => {
    const request = requestWith({ type: RequestBodyType.FILE, filePath: '/payload.json' });
    expect(() => bodyFileOf(request, undefined)).toThrow(
      expect.objectContaining({
        title: 'File Not Found',
        description: 'The file of the body does not exist: /payload.json',
      })
    );
  });

  it.each<[string, TrufosRequest['body']]>([
    ['a text body that was never written', { type: RequestBodyType.TEXT, mimeType: 'text/plain' }],
    ['a file body without a file', { type: RequestBodyType.FILE }],
    ['no body', { type: RequestBodyType.NONE }],
  ])('should return no file for %s', (_, body) => {
    expect(bodyFileOf(requestWith(body), undefined)).toBeUndefined();
  });
});
