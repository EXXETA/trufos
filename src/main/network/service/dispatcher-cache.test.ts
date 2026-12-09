import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fsp from 'node:fs/promises';
import tls from 'node:tls';
import { type Dispatcher, type EnvHttpProxyAgent, MockAgent, request } from 'undici';
import { DispatcherCache } from './dispatcher-cache';
import type { ResolvedProxy } from './proxy';
import { DisplayableError } from 'shim/error/DisplayableError';

const CERT_PATH = '/certs/client.crt';
const KEY_PATH = '/certs/client.key';
const CA_PATH = '/certs/ca.crt';

const PROXY_URL = 'http://proxy.example.com:8080';
const DIRECT: ResolvedProxy = { noProxy: '' };
const PROXIED: ResolvedProxy = { url: PROXY_URL, noProxy: 'localhost' };

function fakeDispatcher(): Dispatcher {
  const dispatcher = new MockAgent();
  vi.spyOn(dispatcher, 'close');
  return dispatcher;
}

describe('DispatcherCache', () => {
  let createAgent: ReturnType<typeof vi.fn<(options: EnvHttpProxyAgent.Options) => Dispatcher>>;
  let cache: DispatcherCache;

  beforeEach(async () => {
    createAgent = vi.fn(() => fakeDispatcher());
    cache = new DispatcherCache(createAgent);
    await fsp.mkdir('/certs', { recursive: true });
    await fsp.writeFile(CERT_PATH, 'cert');
    await fsp.writeFile(KEY_PATH, 'key');
    await fsp.writeFile(CA_PATH, 'ca');
  });

  it.each([true, false])(
    'rejects unauthorized certificates if verifying them is %s',
    async (verifyTlsCertificates) => {
      await cache.get({ verifyTlsCertificates, requestTimeoutSeconds: 300, proxy: DIRECT });

      expect(createAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          connect: { rejectUnauthorized: verifyTlsCertificates },
          requestTls: { rejectUnauthorized: verifyTlsCertificates },
          proxyTls: { rejectUnauthorized: verifyTlsCertificates },
        })
      );
    }
  );

  it('reuses the dispatcher while the options stay the same', async () => {
    const options = {
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: CERT_PATH, keyPath: KEY_PATH },
    };
    const readFile = vi.spyOn(fsp, 'readFile');

    const first = await cache.get(options);
    const second = await cache.get({
      ...options,
      clientCertificate: { ...options.clientCertificate },
    });

    expect(second).toBe(first);
    expect(createAgent).toHaveBeenCalledOnce();
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it('tells apart the same file used as a different part of the client certificate', async () => {
    const first = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: CERT_PATH, keyPath: CA_PATH },
    });

    const second = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: CERT_PATH, caPath: CA_PATH },
    });

    expect(second).not.toBe(first);
  });

  it('creates a dispatcher once for concurrent requests', async () => {
    const [first, second] = await Promise.all([
      cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: DIRECT }),
      cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: DIRECT }),
    ]);

    expect(second).toBe(first);
    expect(createAgent).toHaveBeenCalledOnce();
  });

  it('builds another dispatcher when the options change', async () => {
    const first = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
    });

    const second = await cache.get({
      verifyTlsCertificates: false,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
    });

    expect(second).not.toBe(first);
  });

  it.each([
    [300, 300_000],
    [60, 60_000],
    [0, 0],
  ])(
    'waits %i seconds for the response headers and between chunks of the body',
    async (requestTimeoutSeconds, milliseconds) => {
      await cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds, proxy: DIRECT });

      expect(createAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ headersTimeout: milliseconds, bodyTimeout: milliseconds })
      );
    }
  );

  it('keeps the connect timeout of undici', async () => {
    await cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 60, proxy: DIRECT });

    expect(createAgent.mock.calls[0][0]).not.toHaveProperty('connectTimeout');
  });

  it('builds another dispatcher when the request timeout changes', async () => {
    const options = { verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: DIRECT };
    const first = await cache.get(options);

    const second = await cache.get({ ...options, requestTimeoutSeconds: 60 });

    expect(second).not.toBe(first);
    expect(createAgent).toHaveBeenLastCalledWith(
      expect.objectContaining({ headersTimeout: 60_000, bodyTimeout: 60_000 })
    );
  });

  it('closes the dispatcher built first once there are more than four', async () => {
    const dispatchers: Dispatcher[] = [];
    for (const host of ['a', 'b', 'c', 'd', 'e']) {
      const proxy = { ...PROXIED, url: `http://${host}.example.com:8080` };
      dispatchers.push(
        await cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy })
      );
    }

    expect(dispatchers[0].close).toHaveBeenCalledOnce();
    for (const kept of dispatchers.slice(1)) expect(kept.close).not.toHaveBeenCalled();
  });

  it('reads the certificate files again once they changed', async () => {
    const options = {
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: CERT_PATH },
    };
    const first = await cache.get(options);

    await fsp.writeFile(CERT_PATH, 'renewed cert');
    await fsp.utimes(CERT_PATH, new Date(), new Date(Date.now() + 60_000));
    const second = await cache.get(options);

    expect(second).not.toBe(first);
    expect(createAgent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        connect: expect.objectContaining({ cert: Buffer.from('renewed cert') }),
      })
    );
  });

  it('uses the client certificate and trusts its CA in addition to the default ones', async () => {
    await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: CERT_PATH, keyPath: KEY_PATH, caPath: CA_PATH },
    });

    expect(createAgent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        connect: {
          rejectUnauthorized: true,
          cert: Buffer.from('cert'),
          key: Buffer.from('key'),
          ca: [...tls.getCACertificates(), Buffer.from('ca')],
        },
      })
    );
  });

  it.each([true, false])(
    'applies the client certificate and verifying certificates (%s) to servers behind the proxy',
    async (verifyTlsCertificates) => {
      await cache.get({
        verifyTlsCertificates,
        requestTimeoutSeconds: 300,
        proxy: PROXIED,
        clientCertificate: { certPath: CERT_PATH, keyPath: KEY_PATH, caPath: CA_PATH },
      });

      // the proxy agents of undici ignore `connect` and use `requestTls` for the server instead
      expect(createAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          requestTls: {
            rejectUnauthorized: verifyTlsCertificates,
            cert: Buffer.from('cert'),
            key: Buffer.from('key'),
            ca: [...tls.getCACertificates(), Buffer.from('ca')],
          },
        })
      );
    }
  );

  it.each([true, false])(
    'verifies the certificate of the proxy if verifying certificates is %s, without the client certificate',
    async (verifyTlsCertificates) => {
      await cache.get({
        verifyTlsCertificates,
        requestTimeoutSeconds: 300,
        proxy: PROXIED,
        clientCertificate: { certPath: CERT_PATH, keyPath: KEY_PATH },
      });

      expect(createAgent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ proxyTls: { rejectUnauthorized: verifyTlsCertificates } })
      );
    }
  );

  it('overrides the proxy environment variables with empty proxies without a proxy', async () => {
    await cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: DIRECT });

    expect(createAgent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ httpProxy: '', httpsProxy: '' })
    );
  });

  it('uses the proxy for all requests except the excluded hosts', async () => {
    await cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: PROXIED });

    expect(createAgent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ httpProxy: PROXY_URL, httpsProxy: PROXY_URL, noProxy: 'localhost' })
    );
  });

  it.each<[string, ResolvedProxy]>([
    ['is removed', DIRECT],
    ['URL changes', { ...PROXIED, url: 'http://other-proxy.example.com:3128' }],
    ['excluded hosts change', { ...PROXIED, noProxy: 'localhost, .internal.example.com' }],
  ])('builds another dispatcher when the proxy %s', async (_, changed) => {
    const first = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: PROXIED,
    });

    const second = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: changed,
    });

    expect(second).not.toBe(first);
  });

  it('does not keep a dispatcher whose certificate could not be read', async () => {
    const options = {
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy: DIRECT,
      clientCertificate: { certPath: '/missing' },
    };

    await expect(cache.get(options)).rejects.toThrow();
    await fsp.writeFile('/missing', 'cert');

    await expect(cache.get(options)).resolves.toBeDefined();
  });

  it.each([
    ['certificate', { certPath: '/missing' }],
    ['private key', { certPath: CERT_PATH, keyPath: '/missing' }],
    ['CA certificate', { certPath: CERT_PATH, caPath: '/missing' }],
  ])('names the %s file that does not exist in a displayable error', async (_, certificate) => {
    const error: unknown = await cache
      .get({
        verifyTlsCertificates: true,
        requestTimeoutSeconds: 300,
        proxy: DIRECT,
        clientCertificate: certificate,
      })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(DisplayableError);
    expect(error).toMatchObject({ description: expect.stringContaining('"/missing"') });
    expect(error).toMatchObject({ description: expect.not.stringContaining('ENOENT') });
  });

  it('reports a certificate file that exists but cannot be read in a displayable error', async () => {
    vi.spyOn(fsp, 'readFile').mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), {
        code: 'EACCES',
        syscall: 'open',
        path: CERT_PATH,
      })
    );

    await expect(
      cache.get({
        verifyTlsCertificates: true,
        requestTimeoutSeconds: 300,
        proxy: DIRECT,
        clientCertificate: { certPath: CERT_PATH },
      })
    ).rejects.toMatchObject({
      name: 'DisplayableError',
      description: expect.stringContaining(`"${CERT_PATH}"`),
    });
  });

  it('reports a certificate path that is a directory in a displayable error', async () => {
    // Node does not name the path of a failed read of an open file
    vi.spyOn(fsp, 'readFile').mockRejectedValueOnce(
      Object.assign(new Error('EISDIR: illegal operation on a directory, read'), {
        code: 'EISDIR',
        syscall: 'read',
      })
    );

    await expect(
      cache.get({
        verifyTlsCertificates: true,
        requestTimeoutSeconds: 300,
        proxy: DIRECT,
        clientCertificate: { certPath: CERT_PATH },
      })
    ).rejects.toMatchObject({
      name: 'DisplayableError',
      description: expect.stringContaining('a client certificate file'),
    });
  });

  it('does not blame the certificate files for other failures', async () => {
    const error = Object.assign(new Error('invalid option'), { code: 'UND_ERR_INVALID_ARG' });
    createAgent.mockImplementationOnce(() => {
      throw error;
    });

    await expect(
      cache.get({ verifyTlsCertificates: true, requestTimeoutSeconds: 300, proxy: DIRECT })
    ).rejects.toBe(error);
  });
});

/**
 * Sends requests with the real dispatcher. The hosts of the `.invalid` top-level domain cannot be
 * resolved, so the error names the host the request connected to: the server or the proxy.
 */
describe('DispatcherCache with the proxy agent of undici', () => {
  const SERVER = 'server.invalid';
  const INVALID_PROXY: ResolvedProxy = { url: 'http://proxy.invalid:8080', noProxy: '' };
  let cache: DispatcherCache;

  beforeEach(() => {
    cache = new DispatcherCache();
    vi.stubEnv('HTTP_PROXY', 'http://env-proxy.invalid:8080');
    vi.stubEnv('HTTPS_PROXY', 'http://env-proxy.invalid:8080');
    vi.stubEnv('NO_PROXY', '');
    for (const name of ['http_proxy', 'https_proxy', 'no_proxy']) vi.stubEnv(name, undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** Expects a request to the server with the given proxy to resolve the given host. */
  async function expectContactedHost(proxy: ResolvedProxy, host: string, protocol = 'http') {
    const url = `${protocol}://${SERVER}/`;
    const dispatcher = await cache.get({
      verifyTlsCertificates: true,
      requestTimeoutSeconds: 300,
      proxy,
    });
    await expect(request(url, { dispatcher })).rejects.toMatchObject({
      code: 'ENOTFOUND',
      hostname: host,
    });
  }

  it.each(['http', 'https'])(
    'connects to %s servers directly without a proxy, despite the environment',
    async (protocol) => {
      await expectContactedHost(DIRECT, SERVER, protocol);
    }
  );

  it.each(['http', 'https'])(
    'connects to %s servers through the proxy instead of the environment',
    async (protocol) => {
      await expectContactedHost(INVALID_PROXY, 'proxy.invalid', protocol);
    }
  );

  it('connects to the hosts excluded from the proxy directly', async () => {
    await expectContactedHost({ ...INVALID_PROXY, noProxy: `localhost, ${SERVER}` }, SERVER);
  });

  it('ignores NO_PROXY of the environment', async () => {
    vi.stubEnv('NO_PROXY', SERVER);
    await expectContactedHost({ ...INVALID_PROXY, noProxy: '' }, 'proxy.invalid');
  });
});
