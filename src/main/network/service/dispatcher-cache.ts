import { type buildConnector, type Dispatcher, EnvHttpProxyAgent } from 'undici';
import fsp from 'node:fs/promises';
import tls from 'node:tls';
import type { ClientCertificate } from 'shim/objects/collection';
import { Cache, type CacheKey } from 'main/util/cache';
import { DisplayableError } from 'shim/error/DisplayableError';
import { isErrnoException } from 'shim/error/errno';
import type { ResolvedProxy } from 'main/network/service/proxy';

/** What the connections of a dispatcher depend on. */
export interface DispatcherOptions {
  /** Whether the TLS certificates of servers are verified, see the app settings. */
  verifyTlsCertificates: boolean;
  /**
   * How many seconds a request waits for the response headers and between two chunks of the body,
   * see the app settings. `0` waits forever.
   */
  requestTimeoutSeconds: number;
  /** The proxy the requests are sent through. */
  proxy: ResolvedProxy;
  /** The client certificate of the collection, if any. */
  clientCertificate?: ClientCertificate;
}

export type DispatcherFactory = (options: EnvHttpProxyAgent.Options) => Dispatcher;

/**
 * Keeps the dispatchers requests are sent with, so their connections are reused and the certificate
 * files are not read for every request. Only one collection is open at a time, but the system proxy
 * can send its requests through different proxies, e.g. to internal hosts directly. So a few
 * dispatchers are kept, and the one built first is closed once there are more.
 */
export class DispatcherCache {
  private readonly cache = new Cache<Dispatcher>({
    capacity: 4,
    // requests that are still sent with the evicted dispatcher finish before it closes
    dispose: (dispatcher) => dispatcher.close(),
  });

  constructor(
    private readonly createDispatcher: DispatcherFactory = (options) =>
      new EnvHttpProxyAgent(options)
  ) {}

  /**
   * Returns the dispatcher for the given options.
   * @throws DisplayableError if a certificate file cannot be read
   */
  public async get(options: DispatcherOptions): Promise<Dispatcher> {
    try {
      return await this.cache.get(await getKey(options), () => this.build(options));
    } catch (error) {
      // the user configures these files and they can move or expire at any time
      if (!isErrnoException(error) || error.syscall == null) throw error;
      // a failed read of an open file, e.g. of a directory, does not name its path
      const file = error.path != null ? `the file "${error.path}"` : 'a client certificate file';
      throw new DisplayableError(
        `Cannot read ${file}. Please check the client certificate in the settings of the collection.`,
        'Client Certificate Not Readable',
        error
      );
    }
  }

  /**
   * Builds a dispatcher. Without a proxy, it connects to all servers directly, like an `Agent`, so
   * there is one kind of dispatcher for all proxy modes.
   */
  private async build({
    verifyTlsCertificates,
    requestTimeoutSeconds,
    proxy,
    clientCertificate,
  }: DispatcherOptions): Promise<Dispatcher> {
    const serverTls = await getServerTls(verifyTlsCertificates, clientCertificate);
    // undici counts in milliseconds and also waits forever for 0
    const timeout = requestTimeoutSeconds * 1000;
    return this.createDispatcher({
      // the connect timeout keeps the default of undici
      headersTimeout: timeout,
      bodyTimeout: timeout,
      // always given, as the dispatcher takes missing ones from the environment variables
      // `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. An empty proxy connects directly.
      httpProxy: proxy.url ?? '',
      httpsProxy: proxy.url ?? '',
      noProxy: proxy.noProxy,
      // the connections to servers that are not reached through the proxy
      connect: serverTls,
      // the connections to servers behind the proxy, which ignores `connect`
      requestTls: serverTls,
      // the proxy gets no client certificate, as it is meant for the server
      proxyTls: { rejectUnauthorized: verifyTlsCertificates },
    });
  }
}

/** Returns the TLS options of the connections to the servers requests are sent to. */
async function getServerTls(
  verifyTlsCertificates: boolean,
  clientCertificate?: ClientCertificate
): Promise<buildConnector.BuildOptions> {
  if (clientCertificate == null) return { rejectUnauthorized: verifyTlsCertificates };
  const { certPath, keyPath, caPath } = clientCertificate;
  const [cert, key, ca] = await Promise.all([
    fsp.readFile(certPath),
    keyPath != null ? fsp.readFile(keyPath) : undefined,
    caPath != null ? fsp.readFile(caPath) : undefined,
  ]);
  return {
    rejectUnauthorized: verifyTlsCertificates,
    cert,
    key,
    // a custom CA replaces the default ones, so they are passed as well
    ca: ca != null ? [...tls.getCACertificates(), ca] : undefined,
  };
}

/**
 * Identifies the dispatcher for the given options. It includes the modification times of the
 * certificate files, so a dispatcher is built again once they changed.
 */
async function getKey({
  verifyTlsCertificates,
  requestTimeoutSeconds,
  proxy,
  clientCertificate,
}: DispatcherOptions): Promise<CacheKey> {
  const paths = [
    clientCertificate?.certPath,
    clientCertificate?.keyPath,
    clientCertificate?.caPath,
  ];
  const modified = await Promise.all(
    paths.map(async (path) => (path == null ? undefined : (await fsp.stat(path)).mtimeMs))
  );
  return [
    verifyTlsCertificates,
    requestTimeoutSeconds,
    proxy.url,
    proxy.noProxy,
    ...paths,
    ...modified,
  ];
}
