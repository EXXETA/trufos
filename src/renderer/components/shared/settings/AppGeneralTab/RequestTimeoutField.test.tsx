import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REQUEST_TIMEOUT_SECONDS, REQUEST_TIMEOUT_LABEL } from 'shim/app-settings';
import { parseRequestTimeout, RequestTimeoutField } from './RequestTimeoutField';

const { settingsState, updateSettingsMock } = vi.hoisted(() => ({
  settingsState: { requestTimeoutSeconds: 300 },
  updateSettingsMock: vi.fn(),
}));

vi.mock('@/state/appSettingsStore', () => ({
  selectRequestTimeoutSeconds: (state: typeof settingsState) => state.requestTimeoutSeconds,
  useAppSettingsStore: (selector: (state: typeof settingsState) => unknown) =>
    selector(settingsState),
  useAppSettingsActions: () => ({ updateSettings: updateSettingsMock }),
}));

const timeoutInput = () => screen.getByRole('textbox', { name: REQUEST_TIMEOUT_LABEL });

describe('parseRequestTimeout', () => {
  it.each([
    ['0', 0],
    ['300', 300],
    [' 60 ', 60],
    [String(MAX_REQUEST_TIMEOUT_SECONDS), MAX_REQUEST_TIMEOUT_SECONDS],
  ])('accepts "%s"', (text, seconds) => {
    expect(parseRequestTimeout(text)).toEqual({ value: seconds });
  });

  it.each(['', '-1', '2.5', '1e3', 'abc', String(MAX_REQUEST_TIMEOUT_SECONDS + 1)])(
    'refuses "%s"',
    (text) => {
      expect(parseRequestTimeout(text)).toHaveProperty('error');
    }
  );
});

describe('RequestTimeoutField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsState.requestTimeoutSeconds = 300;
  });

  it('shows the stored timeout', () => {
    render(<RequestTimeoutField />);

    expect(timeoutInput()).toHaveProperty('value', '300');
  });

  it('stores a valid timeout once the input loses focus', async () => {
    render(<RequestTimeoutField />);

    await userEvent.clear(timeoutInput());
    await userEvent.type(timeoutInput(), '60');
    expect(updateSettingsMock).not.toHaveBeenCalled();
    await userEvent.tab();

    expect(updateSettingsMock).toHaveBeenCalledExactlyOnceWith({ requestTimeoutSeconds: 60 });
  });

  it('explains an invalid timeout and does not store it', async () => {
    render(<RequestTimeoutField />);

    await userEvent.clear(timeoutInput());
    await userEvent.type(timeoutInput(), '-5');
    await userEvent.tab();

    expect(screen.getByText('Enter a whole number of seconds, e.g. 300')).toBeTruthy();
    expect(updateSettingsMock).not.toHaveBeenCalled();
  });
});
