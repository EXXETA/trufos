import { describe, expect, it } from 'vitest';
import { AppSettings, MAX_REQUEST_TIMEOUT_SECONDS, ProxyMode, ProxyUrl } from './app-settings';

describe('AppSettings', () => {
  it('turns the proxy off for settings stored before it existed', () => {
    const settings = AppSettings.parse({ theme: 'dark', verifyTlsCertificates: true });

    expect(settings.proxy).toEqual({ mode: ProxyMode.OFF, noProxy: '' });
  });

  it('keeps the URL of the manual proxy in the other modes', () => {
    const proxy = { mode: ProxyMode.OFF, url: 'http://proxy:8080', noProxy: 'localhost' };

    expect(AppSettings.parse({ proxy }).proxy).toEqual(proxy);
  });
});

describe('AppSettings.requestTimeoutSeconds', () => {
  it('waits 300 seconds for settings stored before it existed', () => {
    const settings = AppSettings.parse({ theme: 'dark', verifyTlsCertificates: true });

    expect(settings.requestTimeoutSeconds).toBe(300);
  });

  it.each([0, 1, 300, MAX_REQUEST_TIMEOUT_SECONDS])('accepts %i seconds', (seconds) => {
    expect(AppSettings.parse({ requestTimeoutSeconds: seconds }).requestTimeoutSeconds).toBe(
      seconds
    );
  });

  it.each([-1, 2.5, MAX_REQUEST_TIMEOUT_SECONDS + 1])('refuses %d seconds', (seconds) => {
    expect(AppSettings.safeParse({ requestTimeoutSeconds: seconds }).success).toBe(false);
  });
});

describe('ProxyUrl', () => {
  it.each(['http://proxy:8080', 'https://proxy.example.com', 'http://10.0.0.1:3128'])(
    'accepts %s',
    (url) => {
      expect(ProxyUrl.safeParse(url).success).toBe(true);
    }
  );

  it.each([
    ['without a protocol', 'proxy:8080'],
    ['with another protocol', 'socks5://proxy:1080'],
    ['with credentials', 'http://user:secret@proxy:8080'],
    ['with a user name', 'http://user@proxy:8080'],
    ['that is empty', ''],
  ])('refuses a URL %s', (_, url) => {
    expect(ProxyUrl.safeParse(url).success).toBe(false);
  });
});
