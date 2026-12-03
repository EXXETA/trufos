import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, ProxyMode, type ProxySettings } from 'shim/app-settings';
import { ProxySettingsSection } from './ProxySettingsSection';

const { settingsState, updateSettingsMock } = vi.hoisted(() => ({
  settingsState: { proxy: {} as ProxySettings },
  updateSettingsMock: vi.fn(),
}));

vi.mock('@/state/appSettingsStore', () => ({
  selectProxySettings: (state: typeof settingsState) => state.proxy,
  useAppSettingsStore: (selector: (state: typeof settingsState) => unknown) =>
    selector(settingsState),
  useAppSettingsActions: () => ({ updateSettings: updateSettingsMock }),
}));

const PROXY_URL = 'http://proxy.example.com:8080';

function configure(changes: Partial<ProxySettings>) {
  settingsState.proxy = { ...settingsState.proxy, ...changes };
}

const urlInput = () => screen.getByRole('textbox', { name: 'Proxy URL' });
const noProxyInput = () => screen.getByRole('textbox', { name: 'Connect directly to' });

describe('ProxySettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsState.proxy = DEFAULT_APP_SETTINGS.proxy;
  });

  it('is off by default and shows no proxy fields', () => {
    render(<ProxySettingsSection />);

    expect(screen.getByRole('combobox', { name: 'Proxy' }).textContent).toContain('Off');
    expect(screen.queryByRole('textbox', { name: 'Proxy URL' })).toBeNull();
  });

  it('switches to a manual proxy', async () => {
    render(<ProxySettingsSection />);

    await userEvent.click(screen.getByRole('combobox', { name: 'Proxy' }));
    await userEvent.click(screen.getByRole('option', { name: 'Manual' }));

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: { ...DEFAULT_APP_SETTINGS.proxy, mode: ProxyMode.MANUAL },
    });
  });

  it('keeps the URL of the manual proxy when switching the mode', async () => {
    configure({ mode: ProxyMode.MANUAL, url: PROXY_URL });
    render(<ProxySettingsSection />);

    await userEvent.click(screen.getByRole('combobox', { name: 'Proxy' }));
    await userEvent.click(screen.getByRole('option', { name: 'System' }));

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: { mode: ProxyMode.SYSTEM, url: PROXY_URL, noProxy: '' },
    });
  });

  it('stores a valid URL once the input loses focus', async () => {
    configure({ mode: ProxyMode.MANUAL });
    render(<ProxySettingsSection />);

    await userEvent.type(urlInput(), ` ${PROXY_URL} `);
    expect(updateSettingsMock).not.toHaveBeenCalled();
    await userEvent.tab();

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: { mode: ProxyMode.MANUAL, url: PROXY_URL, noProxy: '' },
    });
  });

  it('warns that requests fail without a URL', () => {
    configure({ mode: ProxyMode.MANUAL });
    render(<ProxySettingsSection />);

    expect(screen.getByText('Requests fail until the URL of the proxy is entered.')).toBeTruthy();
  });

  it('keeps warning until a URL is stored', async () => {
    configure({ mode: ProxyMode.MANUAL });
    render(<ProxySettingsSection />);

    await userEvent.type(urlInput(), PROXY_URL);

    expect(screen.getByText('Requests fail until the URL of the proxy is entered.')).toBeTruthy();
  });

  it.each([
    ['proxy.example.com:8080', 'Enter an http:// or https:// URL'],
    ['socks5://proxy.example.com:1080', 'Enter an http:// or https:// URL'],
    ['http://user:secret@proxy.example.com:8080', 'credentials are not supported'],
  ])('does not store the invalid URL %s and says why', async (url, reason) => {
    configure({ mode: ProxyMode.MANUAL, url: PROXY_URL });
    render(<ProxySettingsSection />);

    await userEvent.clear(urlInput());
    await userEvent.type(urlInput(), `${url}{Enter}`);

    expect(updateSettingsMock).not.toHaveBeenCalled();
    expect(screen.getByText(new RegExp(reason))).toBeTruthy();
  });

  it('removes the URL once the input is emptied', async () => {
    configure({ mode: ProxyMode.MANUAL, url: PROXY_URL });
    render(<ProxySettingsSection />);

    await userEvent.clear(urlInput());
    await userEvent.tab();

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: { mode: ProxyMode.MANUAL, url: undefined, noProxy: '' },
    });
  });

  it('stores the hosts excluded from the proxy on Enter', async () => {
    configure({ mode: ProxyMode.MANUAL, url: PROXY_URL });
    render(<ProxySettingsSection />);

    await userEvent.type(noProxyInput(), 'localhost, .internal.example.com{Enter}');

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: {
        mode: ProxyMode.MANUAL,
        url: PROXY_URL,
        noProxy: 'localhost, .internal.example.com',
      },
    });
  });
});
