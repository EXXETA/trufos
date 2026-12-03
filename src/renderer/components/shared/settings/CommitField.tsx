import {
  type ComponentProps,
  type ReactElement,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Field } from './Field';

/** The result of parsing the text of a {@link CommitField}: the value to store, or why it is invalid. */
export type ParseResult<T> = { value: T } | { error: string };

export interface CommitFieldProps<T> extends Pick<
  ComponentProps<typeof Input>,
  'className' | 'inputMode' | 'placeholder'
> {
  /** The ID of the input, which the label refers to. */
  id: string;
  label: string;
  /** The stored value. */
  value: T;
  /** Returns the text the input shows for a value. */
  format: (value: T) => string;
  /** Parses the text of the input. */
  parse: (text: string) => ParseResult<T>;
  /** Stores a valid value that differs from the stored one. */
  onCommit: (value: T) => void;
}

/**
 * A labelled input that stores its value only once it is valid and the input is left: it lost focus,
 * Enter was pressed or it is removed, e.g. by closing the dialog. So e.g. a half-typed URL is not
 * stored. Invalid text is explained below the input.
 *
 * The text starts over when the stored value changes elsewhere. A valid text that was not stored
 * yet is stored then, so it overwrites that change.
 */
export const CommitField = <T,>(props: CommitFieldProps<T>): ReactElement => (
  // mounted again with each stored value, so the text starts over when it changes elsewhere
  <DraftField key={props.format(props.value)} {...props} />
);

const DraftField = <T,>({
  id,
  label,
  value,
  format,
  parse,
  onCommit,
  ...inputProps
}: CommitFieldProps<T>): ReactElement => {
  const [text, setText] = useState(() => format(value));
  // remembered, so the value is not stored again once the field is removed
  const committed = useRef(value);
  const parsed = parse(text);

  const commit = () => {
    if (!('value' in parsed) || Object.is(parsed.value, committed.current)) return;
    committed.current = parsed.value;
    onCommit(parsed.value);
  };

  // closing the dialog, e.g. with Escape, can remove the input while it has focus, without a blur
  const commitOnRemove = useEffectEvent(commit);
  useEffect(() => () => commitOnRemove(), []);

  return (
    <>
      <Field id={id} label={label}>
        <Input
          id={id}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === 'Enter' && commit()}
          {...inputProps}
        />
      </Field>
      {'error' in parsed && <Alert variant="danger">{parsed.error}</Alert>}
    </>
  );
};
