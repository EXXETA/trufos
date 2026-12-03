import type { ReactElement, ReactNode } from 'react';

export interface FieldProps {
  /** The ID of the input, which the label refers to. */
  id: string;
  label: string;
  children: ReactNode;
}

/** A labelled field, laid out like the other forms of the settings: the label above the input. */
export const Field = ({ id, label, children }: FieldProps): ReactElement => (
  <div className="space-y-1">
    <label htmlFor={id} className="text-sm font-medium">
      {label}
    </label>
    <div className="flex items-center gap-2">{children}</div>
  </div>
);
