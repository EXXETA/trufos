import { RequestMethod } from 'shim/objects/request-method';
import { HttpMethodSelect } from './mainTopBar/HttpMethodSelect';
import { UrlInput } from './mainTopBar/UrlInput';
import { SendButton } from './mainTopBar/SendButton';
import { selectRequest, useCollectionActions, useCollectionStore } from '@/state/collectionStore';
import { SaveIcon, EraserIcon } from 'lucide-react';
import { TrufosURL } from 'shim/objects/url';
import { IconButton } from '@/components/ui/icon-button';
import { useHotkeys } from '@/hooks/hotKeys/useHotkey';
import { HOTKEYS } from '@/hooks/hotKeys/hotkeys';
import { useSendRequest, useSaveRequest } from '@/hooks/request/useRequestActions';
import { selectIsCommandPaletteOpen, useViewStore } from '@/state/viewStore';

export function MainTopBar() {
  const { updateRequest, discardChanges, importCurlCommand } = useCollectionActions();
  const request = useCollectionStore(selectRequest)!;
  const { url, method } = request;
  const { sendRequest } = useSendRequest();
  const { saveRequest } = useSaveRequest();
  const isCommandPaletteOpen = useViewStore(selectIsCommandPaletteOpen);

  const handleUrlChange = (url: TrufosURL) => updateRequest({ url });
  const handleHttpMethodChange = (method: RequestMethod) => updateRequest({ method });
  const handleCurlCommandPaste = (command: string) => void importCurlCommand(command);

  // Disabled while the Command Palette is open — it owns these same shortcuts then, performing
  // the action and closing itself; see CommandPalette.tsx's own useHotkeys call.
  useHotkeys(
    [
      { keys: HOTKEYS.saveRequest, handler: saveRequest },
      { keys: HOTKEYS.sendRequest, handler: sendRequest },
    ],
    { skipFormElements: false, enabled: !isCommandPaletteOpen }
  );

  return (
    <div className="mb-6 flex items-center gap-6">
      <div className="relative flex w-full">
        <HttpMethodSelect selectedHttpMethod={method} onHttpMethodChange={handleHttpMethodChange} />
        <UrlInput
          // every request gets its own editor, which owns the model of its URL
          key={request.id}
          requestId={request.id}
          url={url}
          onChange={handleUrlChange}
          onPasteCurlCommand={handleCurlCommandPaste}
        />
      </div>

      <IconButton disabled={!request?.draft} onClick={discardChanges} aria-label="Discard changes">
        <EraserIcon />
      </IconButton>

      <IconButton disabled={!request?.draft} onClick={saveRequest} aria-label="Save request">
        <SaveIcon />
      </IconButton>

      <SendButton />
    </div>
  );
}
