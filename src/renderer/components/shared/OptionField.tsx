import type { ChangeEvent, ReactElement } from 'react';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import type { OptionDescription } from 'shim/option';

export interface OptionFieldProps {
  option: OptionDescription;
  value: string;
  onChange: (value: string) => void;
}

/** A field for an option an importer or exporter declares, e.g. a password. */
export const OptionField = ({ option, value, onChange }: OptionFieldProps): ReactElement => {
  const id = `option-${option.id}`;
  const props = {
    id,
    value,
    placeholder: option.placeholder,
    onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {option.label}
      </label>
      {option.type === 'secret' ? <SecretInput secret {...props} /> : <Input {...props} />}
      {option.description && <p className="text-muted-foreground text-xs">{option.description}</p>}
    </div>
  );
};

/**
 * Returns the values of the options the user filled in, so an empty field counts as not set.
 * @param values the values of the options by their ID
 */
export function filledInSettings(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''));
}
