import type { ReactElement } from 'react';
import { MAX_REQUEST_TIMEOUT_SECONDS, REQUEST_TIMEOUT_LABEL } from 'shim/app-settings';
import {
  selectRequestTimeoutSeconds,
  useAppSettingsActions,
  useAppSettingsStore,
} from '@/state/appSettingsStore';
import { CommitField, type ParseResult } from '@/components/shared/settings/CommitField';

/** Parses the text of the timeout input: a whole number of seconds, at least 0. */
export function parseRequestTimeout(text: string): ParseResult<number> {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { error: 'Enter a whole number of seconds, e.g. 300' };
  const seconds = Number(trimmed);
  if (seconds > MAX_REQUEST_TIMEOUT_SECONDS) {
    return { error: `Enter at most ${MAX_REQUEST_TIMEOUT_SECONDS} seconds` };
  }
  return { value: seconds };
}

/** How long requests wait for the server before they fail. */
export const RequestTimeoutField = (): ReactElement => {
  const requestTimeoutSeconds = useAppSettingsStore(selectRequestTimeoutSeconds);
  const { updateSettings } = useAppSettingsActions();

  return (
    <div className="flex flex-col gap-2">
      <CommitField
        id="request-timeout"
        label={REQUEST_TIMEOUT_LABEL}
        className="w-32"
        inputMode="numeric"
        value={requestTimeoutSeconds}
        format={String}
        parse={parseRequestTimeout}
        onCommit={(seconds) => updateSettings({ requestTimeoutSeconds: seconds })}
      />
      <span className="text-sm text-(--text-secondary)">
        How long a request waits for the server to start responding and between two parts of the
        response. 0 waits forever.
      </span>
    </div>
  );
};
