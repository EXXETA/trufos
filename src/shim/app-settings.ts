import { z } from 'zod';
import { McpServerSettings } from './mcp';

export enum TrufosTheme {
  Light = 'light',
  Dark = 'dark',
}

export const ThemePreference = z.union([z.enum(TrufosTheme), z.literal('system')]);
export type ThemePreference = z.infer<typeof ThemePreference>;

/** How requests reach the servers they are sent to. */
export enum ProxyMode {
  /** Requests connect to the servers directly. */
  OFF = 'off',
  /** The proxy of the operating system, e.g. from its network settings or a PAC file. */
  SYSTEM = 'system',
  /** The proxy is set in the app settings. */
  MANUAL = 'manual',
}

/**
 * The URL of an HTTP(S) proxy. Credentials are refused, as the settings file stores them in plain
 * text.
 */
export const ProxyUrl = z
  .url({ protocol: /^https?$/, error: 'Enter an http:// or https:// URL, e.g. http://proxy:8080' })
  // runs even if the URL is invalid, which the check above reports already
  .refine((url) => {
    const parsed = URL.parse(url);
    return parsed == null || (parsed.username === '' && parsed.password === '');
  }, 'Proxies that require credentials are not supported');

export const ProxySettings = z.object({
  mode: z.enum(ProxyMode).default(ProxyMode.OFF),
  /** The proxy of {@link ProxyMode.MANUAL}. It is kept in the other modes to switch back to it. */
  url: ProxyUrl.optional(),
  /**
   * The hosts {@link ProxyMode.MANUAL} connects to directly, separated by commas, like `NO_PROXY`,
   * e.g. `localhost, .internal.example.com`.
   */
  noProxy: z.string().default(''),
});
export type ProxySettings = z.infer<typeof ProxySettings>;

/** The longest request timeout, about 24 days: timers of Node.js do not support longer ones. */
export const MAX_REQUEST_TIMEOUT_SECONDS = Math.floor((2 ** 31 - 1) / 1000);

export const AppSettings = z.object({
  theme: ThemePreference.default('system'),
  /**
   * Whether the TLS certificates of the servers requests are sent to are verified. Settings stored
   * before this existed verify them.
   */
  verifyTlsCertificates: z.boolean().default(true),
  /**
   * How many seconds a request waits for the response to start and between two chunks of its body
   * before it fails. `0` waits forever. Settings stored before this existed wait 300 seconds, the
   * default of undici.
   */
  requestTimeoutSeconds: z.int().min(0).max(MAX_REQUEST_TIMEOUT_SECONDS).default(300),
  /** The proxy requests are sent through. Settings stored before this existed have it off. */
  proxy: ProxySettings.prefault({}),
  /** The MCP server agents use to work with the app. Settings stored before this existed have it off. */
  mcpServer: McpServerSettings.prefault({}),
});
export type AppSettings = z.infer<typeof AppSettings>;

export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = Object.freeze(AppSettings.parse({}));

/** The label of {@link AppSettings.verifyTlsCertificates} in the app settings, e.g. to refer to it. */
export const VERIFY_TLS_CERTIFICATES_LABEL = 'Verify TLS certificates';

/** The label of {@link AppSettings.requestTimeoutSeconds} in the app settings, e.g. to refer to it. */
export const REQUEST_TIMEOUT_LABEL = 'Request timeout (seconds)';
