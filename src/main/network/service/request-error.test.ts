import {
  ProxyMode,
  type ProxySettings,
  REQUEST_TIMEOUT_LABEL,
  VERIFY_TLS_CERTIFICATES_LABEL,
} from 'shim/app-settings';
import { describe, it, expect } from 'vitest';
import { errors } from 'undici';
import { DisplayableError } from 'shim/error/DisplayableError';
import { mapRequestError } from './request-error';

const OFF: ProxySettings = { mode: ProxyMode.OFF, noProxy: '' };
const MANUAL: ProxySettings = {
  mode: ProxyMode.MANUAL,
  url: 'http://proxy.example.com:8080',
  noProxy: '',
};

/** Wraps an error like `fetch()` of undici does. */
function fetchFailed(cause: unknown): Error {
  return new TypeError('fetch failed', { cause });
}

/** Build a Node-style system error with a `code` (and optional extra props). */
function systemError(code: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(code), { code, ...extra });
}

describe('mapRequestError', () => {
  it('always returns a DisplayableError', () => {
    expect(mapRequestError(new Error('boom'), OFF)).toBeInstanceOf(DisplayableError);
    expect(mapRequestError('not even an error', OFF)).toBeInstanceOf(DisplayableError);
    expect(mapRequestError(undefined, OFF)).toBeInstanceOf(DisplayableError);
  });

  it('keeps an error that is displayable already', () => {
    const error = new DisplayableError('Cannot read the file', 'Client Certificate Not Readable');
    expect(mapRequestError(error, OFF)).toBe(error);
  });

  it('keeps the original error as the cause', () => {
    const original = systemError('ECONNRESET');
    expect(mapRequestError(original, OFF).cause).toBe(original);
  });

  it('reads the error code from the cause when the top-level error has none', () => {
    const wrapped = Object.assign(new Error('fetch failed'), {
      cause: systemError('ECONNREFUSED'),
    });
    expect(mapRequestError(wrapped, OFF).title).toBe('Connection Refused');
  });

  describe('DNS resolution failures', () => {
    it.each(['ENOTFOUND', 'EAI_AGAIN'])('maps DNS code %s to Host Not Found', (code) => {
      expect(mapRequestError(systemError(code), OFF).title).toBe('Host Not Found');
    });
  });

  describe('connection failures', () => {
    it('maps ECONNREFUSED', () => {
      expect(mapRequestError(systemError('ECONNREFUSED'), OFF).title).toBe('Connection Refused');
    });

    it('maps ECONNRESET', () => {
      expect(mapRequestError(systemError('ECONNRESET'), OFF).title).toBe('Connection Reset');
    });

    it.each([
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_BODY_TIMEOUT',
    ])('maps timeout code %s', (code) => {
      expect(mapRequestError(systemError(code), OFF).title).toBe('Request Timed Out');
    });

    it.each(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])(
      'points to the request timeout of the app settings for %s',
      (code) => {
        expect(mapRequestError(systemError(code), OFF).description).toContain(
          `"${REQUEST_TIMEOUT_LABEL}" in the app settings`
        );
      }
    );

    it.each(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'])(
      'does not point to the request timeout for the connect timeout %s',
      (code) => {
        expect(mapRequestError(systemError(code), OFF).description).not.toContain(
          REQUEST_TIMEOUT_LABEL
        );
      }
    );
  });

  describe('invalid URL', () => {
    it('maps the ERR_INVALID_URL code', () => {
      expect(mapRequestError(systemError('ERR_INVALID_URL'), OFF).title).toBe('Invalid URL');
    });

    it('maps undici\'s "invalid url" message', () => {
      expect(mapRequestError(new Error('invalid url'), OFF).title).toBe('Invalid URL');
    });
  });

  describe('certificate failures', () => {
    it.each([
      'CERT_HAS_EXPIRED',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ])('maps certificate code %s', (code) => {
      expect(mapRequestError(systemError(code), OFF).title).toBe('Certificate Error');
    });

    it('points to the setting that turns off verifying certificates', () => {
      expect(
        mapRequestError(systemError('DEPTH_ZERO_SELF_SIGNED_CERT'), OFF).description
      ).toContain(`"${VERIFY_TLS_CERTIFICATES_LABEL}"`);
    });
  });

  it('falls back to a generic message for unknown errors', () => {
    const error = mapRequestError(systemError('ESOMETHINGWEIRD'), OFF);
    expect(error.title).toBe('Could not send Request');
    expect(error.description.length).toBeGreaterThan(0);
  });

  describe('proxy', () => {
    it.each(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'CERT_HAS_EXPIRED'])(
      'names the manual proxy as a possible cause of %s',
      (code) => {
        const error = mapRequestError(fetchFailed(systemError(code)), MANUAL);
        expect(error.description).toContain(
          'If the request was sent through the proxy "http://proxy.example.com:8080", it may be the proxy that failed.'
        );
      }
    );

    it('names the proxy of the system as a possible cause', () => {
      const error = mapRequestError(systemError('ECONNREFUSED'), {
        mode: ProxyMode.SYSTEM,
        noProxy: '',
      });
      expect(error.title).toBe('Connection Refused');
      expect(error.description).toContain(
        'If the request was sent through the proxy of the system'
      );
    });

    it('does not mention a proxy if it is off', () => {
      expect(mapRequestError(systemError('ECONNREFUSED'), OFF).description).not.toContain('proxy');
    });

    it('does not mention a proxy for errors it cannot cause', () => {
      const error = mapRequestError(systemError('ESOMETHINGWEIRD'), MANUAL);
      expect(error.description).not.toContain('proxy');
    });

    it.each([
      new errors.ProxyConnectionError(systemError('UND_ERR_SOCKET')),
      new errors.SecureProxyConnectionError(systemError('ERR_TLS_CERT_ALTNAME_INVALID')),
    ])('blames the proxy for a failed connection to it: %s', (cause) => {
      const error = mapRequestError(fetchFailed(cause), MANUAL);
      expect(error.title).toBe('Proxy Connection Failed');
    });

    it('blames the proxy if it refuses to open a tunnel to the server', () => {
      // the message undici reports, see `ProxyAgent` of undici
      const cause = new errors.RequestAbortedError(
        'Proxy response (502) !== 200 when HTTP Tunneling'
      );
      const error = mapRequestError(fetchFailed(cause), MANUAL);
      expect(error.title).toBe('Proxy Error');
      expect(error.description).toContain('status 502');
    });

    it.each([
      new errors.RequestAbortedError('Proxy response (407) !== 200 when HTTP Tunneling'),
      new errors.InvalidArgumentError('Proxy Authentication Required (407)'),
    ])('reports a proxy that requires credentials: %s', (cause) => {
      const error = mapRequestError(fetchFailed(cause), MANUAL);
      expect(error.title).toBe('Proxy Authentication Required');
      expect(error.description).toContain('credentials');
    });
  });
});
