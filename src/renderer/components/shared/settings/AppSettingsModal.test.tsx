import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { AppSettingsModal } from './AppSettingsModal';

const { openLogDirectoryMock, showErrorMock, updateSettingsMock, appSettings } = vi.hoisted(() => ({
  openLogDirectoryMock: vi.fn<() => Promise<void>>(),
  showErrorMock: vi.fn(),
  updateSettingsMock: vi.fn(),
  appSettings: {
    theme: 'system',
    verifyTlsCertificates: true,
    requestTimeoutSeconds: 300,
    proxy: { mode: 'off', noProxy: '' },
  },
}));

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: { instance: { openLogDirectory: () => openLogDirectoryMock() } },
}));

vi.mock('@/error/errorHandler', () => ({
  showError: (message: string, error: unknown) => showErrorMock(message, error),
}));

vi.mock('@/state/appSettingsStore', () => ({
  selectThemePreference: (s: typeof appSettings) => s.theme,
  selectVerifyTlsCertificates: (s: typeof appSettings) => s.verifyTlsCertificates,
  selectProxySettings: (s: typeof appSettings) => s.proxy,
  selectRequestTimeoutSeconds: (s: typeof appSettings) => s.requestTimeoutSeconds,
  useAppSettingsActions: () => ({ updateSettings: updateSettingsMock }),
  useAppSettingsStore: (selector: (s: typeof appSettings) => unknown) => selector(appSettings),
}));

describe('AppSettingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appSettings.verifyTlsCertificates = true;
    appSettings.proxy = { mode: 'off', noProxy: '' };
  });

  it('shows whether TLS certificates are verified', () => {
    appSettings.verifyTlsCertificates = false;
    render(<AppSettingsModal isOpen onClose={vi.fn()} />);

    const checkbox = screen.getByRole('checkbox', { name: 'Verify TLS certificates' });
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
  });

  it('turns off verifying TLS certificates', async () => {
    render(<AppSettingsModal isOpen onClose={vi.fn()} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Verify TLS certificates' });
    expect(checkbox.getAttribute('aria-checked')).toBe('true');

    await userEvent.click(checkbox);

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({ verifyTlsCertificates: false });
  });

  it.each([
    // the input keeps its focus, so only removing it stores the value
    ['Escape', () => userEvent.keyboard('{Escape}')],
    // a regression check: here the click moves the focus first, so the blur stores the value
    ['the close button', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
  ])('saves a typed value when the dialog is closed with %s', async (_, close) => {
    appSettings.proxy = { mode: 'manual', noProxy: '' };
    const ClosableModal = () => {
      const [isOpen, setOpen] = useState(true);
      return <AppSettingsModal isOpen={isOpen} onClose={() => setOpen(false)} />;
    };
    render(<ClosableModal />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Connect directly to' }), 'localhost');

    await close();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({
      proxy: { mode: 'manual', noProxy: 'localhost' },
    });
  });

  it('shows the plugins on their own tab', async () => {
    render(<AppSettingsModal isOpen onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('tab', { name: 'Plugins' }));

    expect(screen.getByText('No plugins are installed.')).toBeTruthy();
  });

  it('opens the logs folder via the event service', async () => {
    openLogDirectoryMock.mockResolvedValueOnce();
    render(<AppSettingsModal isOpen onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Open Logs Folder' }));

    expect(openLogDirectoryMock).toHaveBeenCalledOnce();
    expect(showErrorMock).not.toHaveBeenCalled();
  });

  it('shows an error when the logs folder cannot be opened', async () => {
    const error = new Error('nope');
    openLogDirectoryMock.mockRejectedValueOnce(error);
    render(<AppSettingsModal isOpen onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Open Logs Folder' }));

    await waitFor(() =>
      expect(showErrorMock).toHaveBeenCalledWith('Could not open the logs folder', error)
    );
  });
});
