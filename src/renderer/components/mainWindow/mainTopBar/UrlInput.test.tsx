import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { parseUrl } from 'shim/objects/url';

// monaco does not run under jsdom, so the editor is replaced by a plain input here. Its own
// behavior is covered by SingleLineEditor.test.tsx.
vi.mock('@/lib/monaco/SingleLineEditor', () => ({
  SingleLineEditor: ({
    value,
    onChange,
    invalid,
    onPaste,
  }: {
    value: string;
    onChange: (value: string) => void;
    invalid?: boolean;
    onPaste?: (text: string) => boolean;
  }) => (
    <input
      value={value}
      data-invalid={invalid}
      onChange={(event) => onChange(event.target.value)}
      onPaste={(event) => {
        if (onPaste?.(event.clipboardData.getData('text/plain'))) event.preventDefault();
      }}
    />
  ),
}));

/** Stands in for the variable resolution of the main process. Defaults to a string without variables. */
let resolve: (string: string) => string | null | undefined;

vi.mock('@/hooks/useResolvedString', () => ({
  useResolvedString: (string: string) => resolve(string),
}));

import { UrlInput } from './UrlInput';

describe('UrlInput', () => {
  beforeEach(() => {
    resolve = (string) => string;
  });

  it('should display the initial URL', () => {
    // Arrange
    const url = parseUrl('https://example.com');
    const onChangeMock = vi.fn();
    const { getByDisplayValue } = render(<UrlInput url={url} onChange={onChangeMock} />);

    // Assert
    expect(getByDisplayValue('https://example.com')).toBeDefined();
  });

  it('should call onChange when URL is modified', async () => {
    // Arrange
    const user = userEvent.setup();
    const url = parseUrl('https://example.com');
    const onChangeMock = vi.fn();
    const { getByRole } = render(<UrlInput url={url} onChange={onChangeMock} />);

    // Act
    const input = getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'https://newurl.com');

    // Assert
    expect(onChangeMock).toHaveBeenCalled();
    expect(onChangeMock).toHaveBeenCalledWith(parseUrl('https://newurl.com'));
  });

  it('should mark invalid URLs', async () => {
    // Arrange
    const user = userEvent.setup();
    const url = parseUrl('https://example.com');
    const { getByRole } = render(<UrlInput url={url} onChange={vi.fn()} />);

    // Act
    const input = getByRole('textbox') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, 'not-a-valid-url');

    // Assert
    expect(input.dataset.invalid).toBe('true');
  });

  it('should accept a URL with variables that resolves to a valid URL', async () => {
    // Arrange
    const user = userEvent.setup();
    resolve = () => 'https://api.example.com/users';
    const { getByRole } = render(<UrlInput url={parseUrl('')} onChange={vi.fn()} />);

    // Act
    const input = getByRole('textbox') as HTMLInputElement;
    await user.type(input, '{{{{ baseUrl }}/users');

    // Assert
    expect(input.value).toBe('{{ baseUrl }}/users');
    expect(input.dataset.invalid).toBe('false');
  });

  it('should reject a URL with variables that resolves to an invalid URL', async () => {
    // Arrange
    const user = userEvent.setup();
    resolve = () => '/users';
    const { getByRole } = render(<UrlInput url={parseUrl('')} onChange={vi.fn()} />);

    // Act
    const input = getByRole('textbox') as HTMLInputElement;
    await user.type(input, '{{{{ basePath }}/users');

    // Assert
    expect(input.dataset.invalid).toBe('true');
  });

  it('should reject a URL with an undefined variable', async () => {
    // Arrange
    const user = userEvent.setup();
    resolve = () => null;
    const { getByRole } = render(<UrlInput url={parseUrl('')} onChange={vi.fn()} />);

    // Act
    const input = getByRole('textbox') as HTMLInputElement;
    await user.type(input, '{{{{ missing }}/users');

    // Assert
    expect(input.dataset.invalid).toBe('true');
  });

  it('should not mark the URL as invalid while the variables are being resolved', () => {
    // Arrange
    resolve = () => undefined;

    // Act
    const { getByRole } = render(
      <UrlInput url={parseUrl('{{ baseUrl }}/users')} onChange={vi.fn()} />
    );

    // Assert
    expect((getByRole('textbox') as HTMLInputElement).dataset.invalid).toBe('false');
  });

  it('should handle URLs with query parameters', async () => {
    // Arrange
    const user = userEvent.setup();
    const url = parseUrl('https://api.example.com/users');
    const onChangeMock = vi.fn();
    const { getByRole } = render(<UrlInput url={url} onChange={onChangeMock} />);

    // Act
    const input = getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'https://api.example.com/users?id=123&name=test');

    // Assert
    expect(onChangeMock).toHaveBeenCalled();
    const lastCall = onChangeMock.mock.calls[onChangeMock.mock.calls.length - 1][0];
    expect(lastCall.base).toBe('https://api.example.com/users');
    expect(lastCall.query).toHaveLength(2);
    expect(lastCall.query[0]).toEqual({ key: 'id', value: '123', isActive: true });
    expect(lastCall.query[1]).toEqual({ key: 'name', value: 'test', isActive: true });
  });

  it.each([
    ['curl', "curl 'https://api.example.com/users' \\\n  -H 'Accept: application/json'"],
    ['curl.exe', 'curl.exe ^"https://api.example.com/users^" ^\n  -H ^"Accept: */*^"'],
    ['curl after blanks', "\n  curl -X POST 'https://api.example.com/users'"],
    ['CURL', 'CURL https://api.example.com/users'],
    [
      'curl after a comment',
      "# The OAuth 2.0 authorization is not included.\ncurl -X GET 'https://api.example.com/users'",
    ],
  ])('should import a pasted %s command instead of inserting it', async (_, command) => {
    // Arrange
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    const onPasteCurlCommand = vi.fn();
    const { getByRole } = render(
      <UrlInput
        url={parseUrl('https://example.com')}
        onChange={onChangeMock}
        onPasteCurlCommand={onPasteCurlCommand}
      />
    );
    const input = getByRole('textbox') as HTMLInputElement;

    // Act
    await user.click(input);
    await user.paste(command);

    // Assert
    expect(onPasteCurlCommand).toHaveBeenCalledExactlyOnceWith(command);
    expect(onChangeMock).not.toHaveBeenCalled();
    expect(input.value).toBe('https://example.com');
  });

  it('should insert other pasted text, even if it starts with curl', async () => {
    // Arrange
    const user = userEvent.setup();
    const onChangeMock = vi.fn();
    const onPasteCurlCommand = vi.fn();
    const { getByRole } = render(
      <UrlInput
        url={parseUrl('')}
        onChange={onChangeMock}
        onPasteCurlCommand={onPasteCurlCommand}
      />
    );

    // Act
    await user.click(getByRole('textbox'));
    await user.paste('curl.example.com/users');

    // Assert
    expect(onPasteCurlCommand).not.toHaveBeenCalled();
    expect(onChangeMock).toHaveBeenCalledWith(parseUrl('curl.example.com/users'));
  });
});
