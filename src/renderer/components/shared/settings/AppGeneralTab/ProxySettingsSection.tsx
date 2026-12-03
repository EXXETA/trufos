import type { ReactElement } from 'react';
import { ProxyMode, type ProxySettings, ProxyUrl } from 'shim/app-settings';
import {
  selectProxySettings,
  useAppSettingsActions,
  useAppSettingsStore,
} from '@/state/appSettingsStore';
import { Alert } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CommitField, type ParseResult } from '@/components/shared/settings/CommitField';
import { Field } from '@/components/shared/settings/Field';

const MODE_OPTIONS: { value: ProxyMode; label: string }[] = [
  { value: ProxyMode.OFF, label: 'Off' },
  { value: ProxyMode.SYSTEM, label: 'System' },
  { value: ProxyMode.MANUAL, label: 'Manual' },
];

const MODE_DESCRIPTIONS: Record<ProxyMode, string> = {
  [ProxyMode.OFF]: 'Requests connect to the servers directly.',
  [ProxyMode.SYSTEM]:
    'Requests use the proxy of the operating system, e.g. from its network settings or a proxy ' +
    'auto-config (PAC) file.',
  [ProxyMode.MANUAL]: 'Requests use the proxy below, except for the hosts excluded from it.',
};

/** Parses the text of the URL input. An empty text removes the URL. */
function parseProxyUrl(text: string): ParseResult<string | undefined> {
  const trimmed = text.trim();
  if (trimmed === '') return { value: undefined };
  const parsed = ProxyUrl.safeParse(trimmed);
  return parsed.success ? { value: parsed.data } : { error: parsed.error.issues[0].message };
}

/** The proxy requests are sent through. */
export const ProxySettingsSection = (): ReactElement => {
  const proxy = useAppSettingsStore(selectProxySettings);
  const { updateSettings } = useAppSettingsActions();

  const update = (changes: Partial<ProxySettings>) =>
    updateSettings({ proxy: { ...proxy, ...changes } });

  return (
    <div className="flex flex-col gap-2">
      <Field id="proxy-mode" label="Proxy">
        <Select value={proxy.mode} onValueChange={(mode) => update({ mode: mode as ProxyMode })}>
          <SelectTrigger id="proxy-mode" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODE_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <span className="text-sm text-(--text-secondary)">{MODE_DESCRIPTIONS[proxy.mode]}</span>
      {proxy.mode === ProxyMode.MANUAL && (
        <div className="flex flex-col gap-3">
          <CommitField
            id="proxy-url"
            label="Proxy URL"
            placeholder="http://proxy.example.com:8080"
            value={proxy.url}
            format={(url) => url ?? ''}
            parse={parseProxyUrl}
            onCommit={(url) => update({ url })}
          />
          {proxy.url == null && (
            <Alert variant="danger">Requests fail until the URL of the proxy is entered.</Alert>
          )}
          <CommitField
            id="proxy-no-proxy"
            label="Connect directly to"
            placeholder="localhost, .internal.example.com"
            value={proxy.noProxy}
            format={(noProxy) => noProxy}
            parse={(noProxy) => ({ value: noProxy })}
            onCommit={(noProxy) => update({ noProxy })}
          />
          <span className="text-sm text-(--text-secondary)">
            Hosts separated by commas. A leading dot also excludes the subdomains.
          </span>
        </div>
      )}
    </div>
  );
};
