import { useResolvedString } from '@/hooks/useResolvedString';
import { urlUri } from '@/lib/monaco/models';
import { SingleLineEditor } from '@/lib/monaco/SingleLineEditor';
import { useStateDerived } from '@/util/react-util';
import { FC, useCallback } from 'react';
import { isCurlCommand } from 'shim/curl/curl-parser';
import { buildUrl, isUrlValid, parseUrl, TrufosURL, urlsEqual } from 'shim/objects/url';

interface UrlInputProps {
  /** The request whose URL is edited. Its variables are resolved in the URL. */
  requestId: string;
  url: TrufosURL;
  onChange: (url: TrufosURL) => void;
  /** Called instead of inserting the text when a cURL command is pasted. */
  onPasteCurlCommand?: (command: string) => void;
}

export const UrlInput: FC<UrlInputProps> = ({ requestId, url, onChange, onPasteCurlCommand }) => {
  const [inputValue, setInputValue] = useStateDerived(url, buildUrl);
  const resolvedUrl = useResolvedString(requestId, inputValue);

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
      path={urlUri(requestId).toString()}
      className="bg-background-secondary relative w-full grow rounded-l-none"
      onChange={handleChange}
      onPaste={handlePaste}
    />
  );
};
