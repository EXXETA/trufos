import { session } from 'electron';
import { ProxyMode, type ProxySettings } from 'shim/app-settings';
import { DisplayableError } from 'shim/error/DisplayableError';

/** The proxy a request is sent through, resolved from the {@link ProxySettings}. */
export interface ResolvedProxy {
  /** The URL of the proxy, or `undefined` to connect directly. */
  url?: string;
  /** The hosts connected to directly, see {@link ProxySettings.noProxy}. */
  noProxy: string;
}

/** The URL schemes of the kinds of proxies in a PAC result that undici can connect to. */
const PROXY_SCHEMES = new Map([
  ['PROXY', 'http'],
  ['HTTPS', 'https'],
]);

/**
 * Resolves the proxy a request to the given URL is sent through.
 * @param settings the proxy settings of the app
 * @param requestUrl the URL of the request, which the system proxy depends on
 * @throws DisplayableError if the proxy is set manually but has no URL, or the system proxy is not
 * supported
 */
export async function resolveProxy(
  { mode, url, noProxy }: ProxySettings,
  requestUrl: string
): Promise<ResolvedProxy> {
  switch (mode) {
    case ProxyMode.OFF:
      return { noProxy: '' };
    case ProxyMode.SYSTEM:
      // Chromium resolves the proxy of the operating system, e.g. from the network settings of
      // macOS or a PAC file. The environment variables of the app do not contain it if the app is
      // started from the desktop.
      return {
        url: parsePacResult(await session.defaultSession.resolveProxy(requestUrl)),
        noProxy: '',
      };
    case ProxyMode.MANUAL:
      if (url == null) {
        throw new DisplayableError(
          'The proxy is set manually, but has no URL. Please enter it in the app settings or turn the proxy off.',
          'Proxy URL Missing'
        );
      }
      return { url, noProxy };
  }
}

/**
 * Parses the result of a PAC script, e.g. `PROXY proxy:8080; DIRECT`. Chromium falls back to the
 * next entry if a proxy fails, undici does not, so the first supported entry is used.
 * @returns the URL of the proxy, or `undefined` to connect directly
 * @throws DisplayableError if no entry is supported, e.g. only SOCKS proxies
 */
export function parsePacResult(result: string): string | undefined {
  const entries = result
    .split(';')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) return undefined;

  for (const entry of entries) {
    const [type, hostAndPort] = entry.split(/\s+/);
    const kind = type.toUpperCase();
    if (kind === 'DIRECT') return undefined;
    const scheme = PROXY_SCHEMES.get(kind);
    if (scheme != null && hostAndPort != null) return `${scheme}://${hostAndPort}`;
  }
  throw new DisplayableError(
    `The system proxy "${result}" is not supported. Only HTTP and HTTPS proxies are.`,
    'Proxy Not Supported'
  );
}
