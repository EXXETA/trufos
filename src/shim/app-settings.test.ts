import { describe, expect, it } from 'vitest';
import { AppSettings, ProxyMode, ProxyUrl } from './app-settings';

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
