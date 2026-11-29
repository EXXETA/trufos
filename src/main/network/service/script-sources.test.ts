import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { BODY_SIZE_LIMIT } from 'shim/body';
import { RequestBodyType, type TrufosRequest } from 'shim/objects/request';
import { RequestMethod } from 'shim/objects/request-method';
import { parseUrl } from 'shim/objects/url';
import type { FileSnapshot } from 'main/util/fs-util';
import { BodyTooLargeError, preRequestSources, toScriptHeaders } from './script-sources';
import { model } from './http-service.test-helpers';

const request: TrufosRequest = {
  id: randomUUID(),
  parentId: randomUUID(),
  type: 'request',
  lastModified: 0,
  title: 'Request',
  url: parseUrl('https://example.com/{{ path }}'),
  method: RequestMethod.POST,
  headers: [{ key: 'X-Token', value: '{{ token }}', isActive: true }],
  body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
};

function snapshot(size: number, text = ''): FileSnapshot {
  return { size, stream: vi.fn(() => Readable.from([Buffer.from(text)])), close: vi.fn() };
}

describe('BodyTooLargeError', () => {
  it('should name the limit', () => {
    expect(new BodyTooLargeError().message).toBe(
      'The body is larger than 5 MB and cannot be read by scripts.'
    );
    expect(BODY_SIZE_LIMIT).toBe(5_000_000);
  });
});

describe('preRequestSources()', () => {
  it('should describe the request as defined, without resolving its variables', async () => {
    // Act
    const { request: source, response } = preRequestSources(request, model, snapshot(5, 'a{{b}}'));

    // Assert
    expect(response).toBeUndefined();
    expect(source).toMatchObject({
      method: RequestMethod.POST,
      url: 'https://example.com/{{ path }}',
      headers: { 'x-token': '{{ token }}' },
    });
    await expect(source.text()).resolves.toBe('a{{b}}');
  });

  it('should not open a text body larger than the limit', async () => {
    // Arrange
    const textBody = snapshot(BODY_SIZE_LIMIT + 1);

    // Act & Assert
    await expect(preRequestSources(request, model, textBody).request.text()).rejects.toThrow(
      BodyTooLargeError
    );
    expect(textBody.stream).not.toHaveBeenCalled();
  });

  it('should read a missing text body as empty', async () => {
    await expect(preRequestSources(request, model).request.text()).resolves.toBe('');
  });

  it('should read the file of a file body', async () => {
    // Arrange
    const fileRequest: TrufosRequest = {
      ...request,
      body: { type: RequestBodyType.FILE, filePath: '/payload.json' },
    };

    // Act & Assert
    await expect(
      preRequestSources(fileRequest, model, snapshot(7, '{"a":1}')).request.text()
    ).resolves.toBe('{"a":1}');
  });

  it('should fail to read a file body whose file does not exist, like the send', async () => {
    // Arrange
    const fileRequest: TrufosRequest = {
      ...request,
      body: { type: RequestBodyType.FILE, filePath: '/payload.json' },
    };

    // Act & Assert
    await expect(preRequestSources(fileRequest, model).request.text()).rejects.toMatchObject({
      title: 'File Not Found',
    });
  });

  it.each<[string, TrufosRequest['body']]>([
    ['form data', { type: RequestBodyType.FORM_DATA, fields: [] }],
    ['no body', { type: RequestBodyType.NONE }],
  ])('should read no body for %s', async (_, body) => {
    await expect(
      preRequestSources({ ...request, body }, model).request.text()
    ).resolves.toBeUndefined();
  });
});

describe('toScriptHeaders()', () => {
  it('should keep an array only for a header with several values', () => {
    expect(
      toScriptHeaders({ accept: ['application/json'], 'set-cookie': ['a=1', 'b=2'], host: 'x' })
    ).toEqual({ accept: 'application/json', 'set-cookie': ['a=1', 'b=2'], host: 'x' });
  });

  it('should drop headers without a value', () => {
    expect(toScriptHeaders({ empty: undefined, none: [], accept: 'a' })).toEqual({ accept: 'a' });
  });
});
