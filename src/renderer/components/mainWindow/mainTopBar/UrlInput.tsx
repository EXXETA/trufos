import { useResolvedString } from '@/hooks/useResolvedString';
import { SingleLineEditor } from '@/lib/monaco/SingleLineEditor';
import { useStateDerived } from '@/util/react-util';
import { FC, useCallback } from 'react';
import { buildUrl, isUrlValid, parseUrl, TrufosURL, urlsEqual } from 'shim/objects/url';

interface UrlInputProps {
  url: TrufosURL;
  onChange: (url: TrufosURL) => void;
  /** Called instead of inserting the text when a cURL command is pasted. */
  onPasteCurlCommand?: (command: string) => void;
}

/**
 * Whether a text is a cURL command rather than a URL. A URL cannot start with `curl `, as it
 * contains no whitespace. Firefox copies commands for Windows as `curl.exe`, and Trufos puts a
 * comment before the command if it leaves out the authorization.
 */
function isCurlCommand(text: string): boolean {
  return /^(\s*#.*\n)*\s*curl(\.exe)?\s/i.test(text);
}

export const UrlInput: FC<UrlInputProps> = ({ url, onChange, onPasteCurlCommand }) => {
  const [inputValue, setInputValue] = useStateDerived(url, buildUrl);
  const resolvedUrl = useResolvedString(inputValue);

  // while the variables are being resolved, the URL is assumed to be valid to avoid flickering
  const isValid = resolvedUrl === undefined || isUrlValid(resolvedUrl);

  const handleChange = useCallback(
    (newValue: string) => {
      setInputValue(newValue);
      const newUrl = parseUrl(newValue);
      if (!urlsEqual(url, newUrl)) onChange(newUrl);
    },
    [url, onChange]
  );

  const handlePaste = useCallback(
    (text: string) => {
      if (onPasteCurlCommand == null || !isCurlCommand(text)) return false;
      onPasteCurlCommand(text);
      return true;
    },
    [onPasteCurlCommand]
  );

  return (
    <SingleLineEditor
      value={inputValue}
      invalid={!isValid}
      ariaLabel="URL"
      className="bg-background-secondary relative w-full grow rounded-l-none"
      onChange={handleChange}
      onPaste={handlePaste}
    />
  );
};
