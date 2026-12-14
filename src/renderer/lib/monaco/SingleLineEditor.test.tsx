import { render, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { KeyCode, type editor } from 'monaco-editor';
import { EditorProps, OnMount } from '@monaco-editor/react';
import { useEffect } from 'react';

// only KeyCode is used at runtime, and monaco itself does not run under jsdom
vi.mock('monaco-editor', () => ({ KeyCode: { Enter: 3 } }));

const addCommand = vi.fn();
const dispose = vi.fn();
const addAction = vi.fn(() => ({ dispose }));

/** Disposes the editor the same way monaco does when the component unmounts. */
let disposeEditor: () => void;
const onDidDispose = vi.fn((listener: () => void) => (disposeEditor = listener));

/** Notifies the component of a model change the same way monaco does after a paste. */
let changeModelContent: () => void;
const onDidChangeModelContent = vi.fn(
  (listener: () => void) => (changeModelContent = listener)
) as unknown as editor.IStandaloneCodeEditor['onDidChangeModelContent'];

const applyEdits = vi.fn();

/** The lines of the model, e.g. ['https://example.com', ''] after pasting a URL with a line break. */
let lines: string[] = [''];
const getModel = () =>
  ({
    getLineCount: () => lines.length,
    getLineMaxColumn: (lineNumber: number) => lines[lineNumber - 1].length + 1,
    applyEdits,
  }) as unknown as editor.ITextModel;

/** Runs a handler of the editor, e.g. `paste` to insert pasted text. */
const trigger = vi.fn();

/** The props that {@link SingleLineEditor} passed to the monaco editor on the last render. */
let editorProps: EditorProps;

/** The editor that was passed to `onMount` on the last mount. */
let mountedEditor: editor.IStandaloneCodeEditor;

// monaco does not run under jsdom, so the editor is replaced by a stub capturing its props
vi.mock('@/lib/monaco/MonacoEditor', () => ({
  default: (props: EditorProps) => {
    editorProps = props;
    useEffect(() => {
      mountedEditor = {
        addCommand,
        addAction,
        onDidDispose,
        onDidChangeModelContent,
        getModel,
        trigger,
      } as unknown as editor.IStandaloneCodeEditor;
      (props.onMount as OnMount)?.(
        mountedEditor,
        {} as Parameters<OnMount>[1] // the component does not use the monaco namespace
      );
    }, []);
    return <div data-testid="monaco-editor" />;
  },
}));

vi.mock('@/lib/monaco/languages', () => ({ Language: { TEXT: 'plaintext' } }));

vi.mock('@/components/shared/settings/monaco-settings', () => ({
  SINGLE_LINE_EDITOR_HEIGHT: 20,
  SINGLE_LINE_EDITOR_OPTIONS: {},
}));

import { SingleLineEditor } from './SingleLineEditor';

describe('SingleLineEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lines = [''];
  });
  afterEach(() => cleanup());

  it('should show the value in a plaintext editor to highlight template variables', () => {
    // Arrange
    render(<SingleLineEditor value="{{ baseUrl }}/users" onChange={vi.fn()} />);

    // Assert
    expect(editorProps.value).toBe('{{ baseUrl }}/users');
    expect(editorProps.language).toBe('plaintext');
  });

  it('should own the model it creates for its path', () => {
    // Arrange
    render(<SingleLineEditor value="" path="trufos:/requests/r1/url" onChange={vi.fn()} />);

    // Assert
    expect(editorProps.path).toBe('trufos:/requests/r1/url');
    // the editor disposes its model on unmount
    expect(editorProps.keepCurrentModel).toBe(false);
  });

  it('should report changes made by the user', () => {
    // Arrange
    const onChange = vi.fn();
    render(<SingleLineEditor value="https://" onChange={onChange} />);

    // Act
    editorProps.onChange?.('https://example.com', {} as editor.IModelContentChangedEvent);

    // Assert
    expect(onChange).toHaveBeenCalledWith('https://example.com');
  });

  it('should report an empty value when the editor is cleared', () => {
    // Arrange
    const onChange = vi.fn();
    render(<SingleLineEditor value="https://" onChange={onChange} />);

    // Act
    editorProps.onChange?.(undefined, {} as editor.IModelContentChangedEvent);

    // Assert
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('should swallow enter unless the suggestion widget is open', () => {
    // Arrange
    render(<SingleLineEditor value="" onChange={vi.fn()} />);

    // Assert
    expect(addAction).toHaveBeenCalledWith(
      expect.objectContaining({
        keybindings: [KeyCode.Enter],
        keybindingContext: '!suggestWidgetVisible',
      })
    );
  });

  it('should register the enter keybinding as an action so that other editors keep line breaks', () => {
    // Arrange
    render(<SingleLineEditor value="" onChange={vi.fn()} />);

    // Assert: addCommand would register the keybinding for all editors, addAction only for this one
    expect(addCommand).not.toHaveBeenCalled();
    expect(addAction).toHaveBeenCalledTimes(1);
  });

  it('should unregister the enter keybinding when the editor is disposed', () => {
    // Arrange
    render(<SingleLineEditor value="" onChange={vi.fn()} />);
    expect(dispose).not.toHaveBeenCalled();

    // Act
    disposeEditor();

    // Assert
    expect(dispose).toHaveBeenCalled();
  });

  it('should join multi line text in the editor back into a single line', () => {
    // Arrange
    render(<SingleLineEditor value="https://example.com" onChange={vi.fn()} />);
    lines = ['https://example.com', ''];

    // Act: the user pasted a URL that ends with a line break
    changeModelContent();

    // Assert
    expect(applyEdits).toHaveBeenCalledWith([
      {
        range: { startLineNumber: 1, startColumn: 20, endLineNumber: 2, endColumn: 1 },
        text: '',
      },
    ]);
  });

  it('should not edit the editor content when it already is a single line', () => {
    // Arrange
    render(<SingleLineEditor value="https://example.com" onChange={vi.fn()} />);
    lines = ['https://example.com'];

    // Act
    changeModelContent();

    // Assert
    expect(applyEdits).not.toHaveBeenCalled();
  });

  describe('paste', () => {
    const text = 'curl https://example.com \\\n  -H "Accept: */*"';

    /** Pastes the text the way monaco does, with the keyboard as well as with its context menu. */
    const paste = () => mountedEditor.trigger('keyboard', 'paste', { text });

    it('should keep pasted text that onPaste handles from monaco', () => {
      // Arrange
      const onPaste = vi.fn(() => true);
      render(<SingleLineEditor value="" onChange={vi.fn()} onPaste={onPaste} />);

      // Act
      paste();

      // Assert: the text still has its line breaks, which monaco would join
      expect(onPaste).toHaveBeenCalledWith(text);
      expect(trigger).not.toHaveBeenCalled();
    });

    it('should let monaco insert pasted text that onPaste does not handle', () => {
      // Arrange
      const onPaste = vi.fn(() => false);
      render(<SingleLineEditor value="" onChange={vi.fn()} onPaste={onPaste} />);

      // Act
      paste();

      // Assert
      expect(onPaste).toHaveBeenCalledWith(text);
      expect(trigger).toHaveBeenCalledWith('keyboard', 'paste', { text });
    });

    it('should let monaco insert pasted text without onPaste', () => {
      // Arrange
      render(<SingleLineEditor value="" onChange={vi.fn()} />);

      // Act
      paste();

      // Assert
      expect(trigger).toHaveBeenCalledWith('keyboard', 'paste', { text });
    });

    it('should pass on other handlers without calling onPaste', () => {
      // Arrange
      const onPaste = vi.fn(() => true);
      render(<SingleLineEditor value="" onChange={vi.fn()} onPaste={onPaste} />);

      // Act
      mountedEditor.trigger('keyboard', 'type', { text: 'a' });

      // Assert
      expect(onPaste).not.toHaveBeenCalled();
      expect(trigger).toHaveBeenCalledWith('keyboard', 'type', { text: 'a' });
    });

    it('should call the latest onPaste, as the editor is only set up once', () => {
      // Arrange
      const first = vi.fn(() => false);
      const latest = vi.fn(() => true);
      const { rerender } = render(<SingleLineEditor value="" onChange={vi.fn()} onPaste={first} />);
      rerender(<SingleLineEditor value="" onChange={vi.fn()} onPaste={latest} />);

      // Act
      paste();

      // Assert
      expect(first).not.toHaveBeenCalled();
      expect(latest).toHaveBeenCalledWith(text);
      expect(trigger).not.toHaveBeenCalled();
    });
  });

  it('should take the editor out of the layout flow so that its parents may shrink', () => {
    // Arrange
    render(<SingleLineEditor value="" onChange={vi.fn()} />);

    // Assert: monaco writes an explicit pixel width onto its own DOM. In the layout flow that width
    // becomes the minimum width of all parents, so they can never shrink again (see #994).
    expect(editorProps.className).toContain('absolute');
  });

  it('should show the error color when invalid', () => {
    // Arrange
    const { container } = render(<SingleLineEditor value="" invalid onChange={vi.fn()} />);

    // Assert
    expect(container.firstElementChild?.className).toContain('border-(--error)');
  });

  it('should not show the error color when valid', () => {
    // Arrange
    const { container } = render(<SingleLineEditor value="" onChange={vi.fn()} />);

    // Assert
    expect(container.firstElementChild?.className).not.toContain('border-(--error)');
  });
});
