import { describe, expect, it, vi } from 'vitest';
import { session } from 'electron';
import { ProxyMode } from 'shim/app-settings';
import { DisplayableError } from 'shim/error/DisplayableError';
import { parsePacResult, resolveProxy } from './proxy';

const REQUEST_URL = 'https://api.example.com/users';
const PROXY_URL = 'http://proxy.example.com:8080';

describe('resolveProxy', () => {
  it.each([
    ['off', { mode: ProxyMode.OFF, url: PROXY_URL, noProxy: 'localhost' }, { noProxy: '' }],
    [
      'manual',
      { mode: ProxyMode.MANUAL, url: PROXY_URL, noProxy: 'localhost' },
      { url: PROXY_URL, noProxy: 'localhost' },
    ],
  ])('resolves the %s proxy without asking the system', async (_, settings, expected) => {
    await expect(resolveProxy(settings, REQUEST_URL)).resolves.toEqual(expected);
    expect(session.defaultSession.resolveProxy).not.toHaveBeenCalled();
  });

  it('reports a manual proxy without a URL', async () => {
    await expect(
      resolveProxy({ mode: ProxyMode.MANUAL, noProxy: '' }, REQUEST_URL)
    ).rejects.toMatchObject({ name: 'DisplayableError', title: 'Proxy URL Missing' });
  });

  it('asks the system for the proxy of the request URL', async () => {
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce('PROXY proxy:8080');

    await expect(
      resolveProxy({ mode: ProxyMode.SYSTEM, url: PROXY_URL, noProxy: 'localhost' }, REQUEST_URL)
    ).resolves.toEqual({ url: 'http://proxy:8080', noProxy: '' });
    expect(session.defaultSession.resolveProxy).toHaveBeenCalledExactlyOnceWith(REQUEST_URL);
  });

  it('connects directly if the system does so for the request URL', async () => {
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValueOnce('DIRECT');

    await expect(
      resolveProxy({ mode: ProxyMode.SYSTEM, noProxy: '' }, REQUEST_URL)
    ).resolves.toEqual({ url: undefined, noProxy: '' });
  });
});

describe('parsePacResult', () => {
  it.each([
    ['PROXY proxy.example.com:8080', 'http://proxy.example.com:8080'],
    ['HTTPS proxy.example.com:443', 'https://proxy.example.com:443'],
    ['PROXY [::1]:3128', 'http://[::1]:3128'],
    ['PROXY first:8080; PROXY second:8080; DIRECT', 'http://first:8080'],
    ['  proxy  spaced:8080 ;DIRECT', 'http://spaced:8080'],
    ['SOCKS5 socks:1080; PROXY proxy:8080', 'http://proxy:8080'],
  ])('uses the first supported proxy of %s', (result, expected) => {
    expect(parsePacResult(result)).toBe(expected);
  });

  it.each(['DIRECT', 'DIRECT; PROXY proxy:8080', 'SOCKS socks:1080; DIRECT', ''])(
    'connects directly for %o',
    (result) => {
      expect(parsePacResult(result)).toBeUndefined();
    }
  );

  it('reports a result without a supported entry', () => {
    const parse = () => parsePacResult('SOCKS5 socks:1080; QUIC quic:443');

    expect(parse).toThrow(DisplayableError);
    expect(parse).toThrow(expect.objectContaining({ title: 'Proxy Not Supported' }));
  });
});
