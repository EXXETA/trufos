import {
  SINGLE_LINE_EDITOR_HEIGHT,
  SINGLE_LINE_EDITOR_OPTIONS,
} from '@/components/shared/settings/monaco-settings';
import { Language } from '@/lib/monaco/languages';
import MonacoEditor from '@/lib/monaco/MonacoEditor';
import { cn } from '@/lib/utils';
import { OnMount } from '@monaco-editor/react';
import { KeyCode, type editor as monacoEditor } from 'monaco-editor';
import { useEffect, useRef } from 'react';

/**
 * Swallows the line break, but keeps enter usable for accepting a variable suggestion.
 *
 * This must be registered via `addAction` instead of `addCommand`: monaco holds the keybindings of
 * all editors in one global service, and only `addAction` scopes them to the editor they are added
 * to. Otherwise the multi line editors lose their line breaks as well.
 */
const IGNORE_LINE_BREAK_ACTION: monacoEditor.IActionDescriptor = {
  id: 'trufos.ignoreLineBreak',
  label: 'Ignore Line Break',
  keybindings: [KeyCode.Enter],
  keybindingContext: '!suggestWidgetVisible',
  run: () => {},
};

/**
 * Joins all lines of the editor back into a single one. Enter is swallowed, but line breaks still
 * enter the model via paste and drag and drop, and stripping them from the reported value alone
 * does not remove them from the editor.
 */
const joinLines = (editor: monacoEditor.ICodeEditor) => {
  const model = editor.getModel();
  if (model == null) return;
  const lineCount = model.getLineCount();
  if (lineCount === 1) return;

  // deleting the ends of the lines keeps the cursor in place, unlike replacing the whole content
  const edits: monacoEditor.IIdentifiedSingleEditOperation[] = [];
  for (let lineNumber = 1; lineNumber < lineCount; lineNumber++) {
    edits.push({
      range: {
        startLineNumber: lineNumber,
        startColumn: model.getLineMaxColumn(lineNumber),
        endLineNumber: lineNumber + 1,
        endColumn: 1,
      },
      text: '',
    });
  }
  model.applyEdits(edits);
};

/** Returns the text of the payload that monaco pastes, see {@link interceptPaste}. */
const getPastedText = (payload: unknown): string | undefined => {
  if (typeof payload !== 'object' || payload == null || !('text' in payload)) return undefined;
  return typeof payload.text === 'string' ? payload.text : undefined;
};

/**
 * Lets a callback handle pasted text before monaco inserts it. Monaco has no event for that, but
 * every paste ends in the `paste` handler of the editor's `trigger`: one with the keyboard, and
 * one with "Paste" of its context menu, which reads the clipboard itself instead of firing a DOM
 * paste event.
 * @param onPaste returns true if it handled the text, which is then not inserted
 */
const interceptPaste = (
  editor: monacoEditor.ICodeEditor,
  onPaste: (text: string) => boolean
): void => {
  const trigger = editor.trigger.bind(editor);
  editor.trigger = (source, handlerId, payload: unknown) => {
    const text = handlerId === 'paste' ? getPastedText(payload) : undefined;
    if (text !== undefined && onPaste(text)) return;
    trigger(source, handlerId, payload);
  };
};

interface SingleLineEditorProps {
  /** The text to show in the editor. */
  value: string;

  /** Called with the new text whenever the user changes it. */
  onChange: (value: string) => void;

  /** Whether to mark the editor with the error color. */
  invalid?: boolean;

  /** The label announced by screen readers. */
  ariaLabel?: string;

  /**
   * Called with the pasted text before it is inserted, including its line breaks. If it returns
   * true, the text was handled otherwise and is not inserted.
   */
  onPaste?: (text: string) => boolean;

  /** The URI of the model, e.g. to tell the template variable providers whose variables it uses. */
  path?: string;

  className?: string;
}

/**
 * A single line text input backed by monaco. In contrast to a plain HTML input, it highlights
 * template variables and shows their current value on hover, just like the request body editor.
 *
 * Line breaks are removed from the editor itself, so the reported value never contains any.
 */
export function SingleLineEditor({
  value,
  onChange,
  invalid,
  ariaLabel,
  onPaste,
  path,
  className,
}: SingleLineEditorProps) {
  // the editor is set up once on mount, so it reads the latest callback from here
  const onPasteRef = useRef(onPaste);
  useEffect(() => {
    onPasteRef.current = onPaste;
  }, [onPaste]);

  const handleMount: OnMount = (editor) => {
    const action = editor.addAction(IGNORE_LINE_BREAK_ACTION);
    editor.onDidDispose(() => action.dispose());
    editor.onDidChangeModelContent(() => joinLines(editor));
    interceptPaste(editor, (text) => onPasteRef.current?.(text) ?? false);
  };

  return (
    <div
      className={cn(
        'border-border bg-background focus-within:border-accent-secondary flex h-10 items-center overflow-hidden rounded-full border px-3',
        { 'border-(--error)': invalid },
        className
      )}
    >
      <MonacoEditor
        height={SINGLE_LINE_EDITOR_HEIGHT}
        className="absolute h-full"
        language={Language.TEXT}
        path={path}
        // the editor creates its model from its text, so it disposes it as well
        keepCurrentModel={false}
        value={value}
        options={{ ...SINGLE_LINE_EDITOR_OPTIONS, ariaLabel }}
        loading={null}
        onMount={handleMount}
        onChange={(newValue = '') => onChange(newValue)}
      />
    </div>
  );
}
