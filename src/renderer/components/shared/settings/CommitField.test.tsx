import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CommitField, type ParseResult } from './CommitField';

const parseEven = (text: string): ParseResult<number> =>
  Number(text) % 2 === 0 ? { value: Number(text) } : { error: 'Enter an even number.' };

function renderField(value: number, onCommit = vi.fn()) {
  const field = (stored: number) => (
    <CommitField
      id="even"
      label="Even"
      value={stored}
      format={String}
      parse={parseEven}
      onCommit={onCommit}
    />
  );
  const { rerender, unmount } = render(field(value));
  return { onCommit, unmount, rerender: (stored: number) => rerender(field(stored)) };
}

const input = () => screen.getByRole('textbox', { name: 'Even' });

describe('CommitField', () => {
  it('commits a valid value once the input loses focus', async () => {
    const { onCommit } = renderField(2);

    await userEvent.clear(input());
    await userEvent.type(input(), '4');
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.tab();

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('commits a valid value on Enter', async () => {
    const { onCommit } = renderField(2);

    await userEvent.clear(input());
    await userEvent.type(input(), '6{Enter}');

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(6);
  });

  it('does not commit an invalid value and says why', async () => {
    const { onCommit } = renderField(2);

    await userEvent.clear(input());
    await userEvent.type(input(), '3{Enter}');

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Enter an even number.');
  });

  it('does not commit the stored value again', async () => {
    const { onCommit } = renderField(2);

    await userEvent.click(input());
    await userEvent.tab();

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('starts over when the stored value changes elsewhere', async () => {
    const { rerender } = renderField(2);
    await userEvent.type(input(), '1');

    rerender(8);

    expect(input()).toHaveProperty('value', '8');
  });

  it('commits a valid value once it is removed, e.g. by closing the dialog', async () => {
    const { onCommit, unmount } = renderField(2);
    await userEvent.clear(input());
    await userEvent.type(input(), '4');

    unmount();

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('does not commit an invalid value once it is removed', async () => {
    const { onCommit, unmount } = renderField(2);
    await userEvent.clear(input());
    await userEvent.type(input(), '3');

    unmount();

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('does not commit a value again once it is removed', async () => {
    const { onCommit, unmount } = renderField(2);
    await userEvent.clear(input());
    await userEvent.type(input(), '4{Enter}');

    unmount();

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('does not commit the old value when the stored value changes elsewhere', async () => {
    const { onCommit, rerender } = renderField(2);

    rerender(8);

    expect(onCommit).not.toHaveBeenCalled();
  });
});
