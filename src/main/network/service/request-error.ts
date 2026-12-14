import {
  ProxyMode,
  type ProxySettings,
  REQUEST_TIMEOUT_LABEL,
  VERIFY_TLS_CERTIFICATES_LABEL,
} from 'shim/app-settings';
import { DisplayableError } from 'shim/error/DisplayableError';

/** Maps groups of Node.js/undici error codes to a user-friendly title and description. */
const ERROR_MAPPINGS: { codes: string[]; title: string; description: string }[] = [
  {
    codes: ['ENOTFOUND', 'EAI_AGAIN'],
    title: 'Host Not Found',
    description:
      'The host could not be resolved. Please check the URL and your internet connection.',
  },
  {
    codes: ['ECONNREFUSED'],
    title: 'Connection Refused',
    description:
      'The connection was refused. Please check that the server is running and reachable.',
  },
  {
    codes: ['ECONNRESET'],
    title: 'Connection Reset',
    description: 'The connection was reset by the server before the response was received.',
  },
  {
    codes: ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'],
    title: 'Request Timed Out',
    description: 'The server did not respond in time. Please try again later.',
  },
  {
    // the timeouts of the app settings, the connect timeout above is not one of them
    codes: ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'],
    title: 'Request Timed Out',
    description: `The server did not respond within the request timeout. If the server needs more time, you can increase "${REQUEST_TIMEOUT_LABEL}" in the app settings.`,
  },
  {
    codes: [
      'CERT_HAS_EXPIRED',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ],
    title: 'Certificate Error',
    description: `The server's TLS certificate could not be verified. If you trust the server, you can turn off "${VERIFY_TLS_CERTIFICATES_LABEL}" in the app settings.`,
  },
];

/** Codes of undici for a failed connection to the proxy, e.g. a broken tunnel. */
const PROXY_CONNECTION_ERROR_CODES = ['UND_ERR_PRX_CONN', 'UND_ERR_PRX_TLS'];

/** The message of undici if the proxy refuses to open a tunnel to the server. */
const PROXY_TUNNEL_STATUS = /^Proxy response \((\d+)\) !== 200 when HTTP Tunneling$/;

/** The message of undici if the proxy of a plain HTTP request requires credentials. */
const PROXY_AUTHENTICATION_REQUIRED = 'Proxy Authentication Required (407)';

/** Read the `code` property from an error, falling back to its `cause`. Empty string if none. */
function getErrorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return typeof code === 'string' ? code : getErrorCode(cause);
}

/** Get a human-readable message from an unknown error value. */
function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error ?? '');
}

/** Returns the messages of an error and its causes, outermost first. */
function getCauseMessages(error: unknown): string[] {
  const messages: string[] = [];
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    messages.push(cause.message);
  }
  return messages;
}

/** Returns the status the proxy answered with instead of forwarding the request, if it did. */
function getProxyStatus(error: unknown): number | undefined {
  for (const message of getCauseMessages(error)) {
    if (message === PROXY_AUTHENTICATION_REQUIRED) return 407;
    const status = PROXY_TUNNEL_STATUS.exec(message)?.[1];
    if (status != null) return Number(status);
  }
  return undefined;
}

/** Names the proxy requests may be sent through, if any, e.g. in an error message. */
function getProxyName({ mode, url }: ProxySettings): string | undefined {
  switch (mode) {
    case ProxyMode.OFF:
      return undefined;
    case ProxyMode.SYSTEM:
      return 'the proxy of the system';
    case ProxyMode.MANUAL:
      // a manual proxy without a URL fails before a request is sent
      return url != null ? `the proxy "${url}"` : undefined;
  }
}

/** Maps an error only the proxy causes, e.g. a refused tunnel. */
function mapProxyError(error: unknown, code: string): DisplayableError | undefined {
  if (PROXY_CONNECTION_ERROR_CODES.includes(code)) {
    return new DisplayableError(
      'The connection to the proxy failed. Please check the proxy in the app settings.',
      'Proxy Connection Failed',
      error
    );
  }
  const status = getProxyStatus(error);
  if (status === 407) {
    return new DisplayableError(
      'The proxy requires credentials, which are not supported yet.',
      'Proxy Authentication Required',
      error
    );
  }
  if (status != null) {
    return new DisplayableError(
      `The proxy answered with status ${status} instead of connecting to the server. Please check the URL and that the proxy can reach the server.`,
      'Proxy Error',
      error
    );
  }
  return undefined;
}

/**
 * Map an error thrown while sending an HTTP request to a user-friendly {@link DisplayableError}.
 * The original error is always preserved as the {@link DisplayableError.cause} for logging.
 *
 * @param error The error thrown by undici or the surrounding send logic.
 * @param proxy The proxy the request may have been sent through. A failed connection to it looks
 * like one to the server, so the error names both.
 */
export function mapRequestError(error: unknown, proxy: ProxySettings): DisplayableError {
  if (error instanceof DisplayableError) return error;

  const code = getErrorCode(error);
  const message = getErrorMessage(error);

  if (code === 'ERR_INVALID_URL' || message.toLowerCase().includes('invalid url')) {
    return new DisplayableError('The URL you entered is invalid.', 'Invalid URL', error);
  }

  const proxyError = mapProxyError(error, code);
  if (proxyError != null) return proxyError;

  const mapping = ERROR_MAPPINGS.find(({ codes }) => codes.includes(code));
  if (mapping != null) {
    const proxyName = getProxyName(proxy);
    const proxyHint =
      proxyName != null
        ? ` If the request was sent through ${proxyName}, it may be the proxy that failed.`
        : '';
    return new DisplayableError(mapping.description + proxyHint, mapping.title, error);
  }

  return new DisplayableError(
    `The request could not be sent.${message ? ` ${message}` : ''}`,
    'Could not send Request',
    error
  );
}
