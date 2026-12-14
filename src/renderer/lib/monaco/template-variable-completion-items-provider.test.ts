import { RendererEventService } from '@/services/event/renderer-event-service';
import { TemplateVariableCompletionItemsProvider } from './template-variable-completion-items-provider';
import { VariableMap } from 'shim/objects/variables';
import { IRange, languages, Position } from 'monaco-editor';
import { mockModel } from '@/__mocks__/monaco-util';
import { vi, describe, it, expect } from 'vitest';
import { requestIdOf } from './models';

vi.mock('@/services/event/renderer-event-service', () => ({
  RendererEventService: {
    instance: {
      getVariables: vi.fn(),
    },
  },
}));

// the URI of the mocked models is not read, every model belongs to the request r1 by default
vi.mock('./models', () => ({ requestIdOf: vi.fn(() => 'r1') }));

vi.mock('monaco-editor', () => ({
  languages: {
    CompletionItemKind: {
      Variable: 12,
      Function: 3,
    },
    CompletionTriggerKind: {
      TriggerCharacter: 2,
      Invoke: 3,
    },
  },
  editor: {
    createModel: vi.fn(),
  },
  Uri: {
    parse: vi.fn(),
  },
}));

const completionItemsProvider = new TemplateVariableCompletionItemsProvider();

describe('TemplateVariableCompletionItemsProvider', () => {
  // Arrange
  const variables: VariableMap = {
    variable: { value: '123' },
    $randomUuid: {
      description: 'Description 2',
      value: '321',
    },
  };
  const variablesArray = Object.entries(variables);
  vi.mocked(RendererEventService.instance.getVariables).mockResolvedValue(variablesArray);

  it("provides completion items if the current position is directly after '{{'", async () => {
    // Arrange
    const model = mockModel({
      some: 321,
      value: `{{this is untouched`,
    });
    const position = { lineNumber: 3, column: 15 } as Position;
    const expectedRange: IRange = {
      startLineNumber: position.lineNumber,
      startColumn: position.column,
      endLineNumber: position.lineNumber,
      endColumn: position.column,
    };

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.TriggerCharacter,
      triggerCharacter: '{',
    });

    // Assert
    expect(suggestions).toHaveLength(variablesArray.length);
    expect(suggestions[0].label).toBe(variablesArray[0][0]);
    expect(suggestions[0].kind).toBe(languages.CompletionItemKind.Variable);
    expect(suggestions[0].insertText).toBe(`${variablesArray[0][0]}}}`);
    expect(suggestions[0].range).toEqual(expectedRange);

    expect(suggestions[1].label).toBe(variablesArray[1][0]);
    expect(suggestions[1].kind).toBe(languages.CompletionItemKind.Function);
    expect(suggestions[1].insertText).toBe(`${variablesArray[1][0]}}}`);
    expect(suggestions[1].range).toEqual(expectedRange);
    expect(RendererEventService.instance.getVariables).toHaveBeenCalledWith('r1');
  });

  it("provides completion items if the current position is directly after '{{' and before '}}'", async () => {
    // Arrange
    const model = mockModel({ value: `{{}} nonsense` });
    const position = { lineNumber: 2, column: 15 } as Position;
    const expectedRange: IRange = {
      startLineNumber: position.lineNumber,
      startColumn: position.column,
      endLineNumber: position.lineNumber,
      endColumn: position.column,
    };

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.TriggerCharacter,
      triggerCharacter: '{',
    });

    // Assert
    expect(suggestions).toHaveLength(variablesArray.length);
    expect(suggestions[0].range).toEqual(expectedRange);
  });

  it("provides completion items if the current position is directly after '{{' and before '}}' having spaces", async () => {
    // Arrange
    const model = mockModel({ value: `{{  }} test` });
    const position = { lineNumber: 2, column: 15 } as Position;
    const expectedRange: IRange = {
      startLineNumber: position.lineNumber,
      startColumn: position.column,
      endLineNumber: position.lineNumber,
      endColumn: position.column,
    };

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.TriggerCharacter,
      triggerCharacter: '{',
    });

    // Assert
    expect(suggestions).toHaveLength(variablesArray.length);
    expect(suggestions[0].range).toEqual(expectedRange);
  });

  it("does not provide completion items if the current position is not directly after '{{'", async () => {
    // Arrange
    const model = mockModel({
      some: 321,
      value: `{}`,
    });
    const position = { lineNumber: 3, column: 14 } as Position;

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.TriggerCharacter,
      triggerCharacter: '{',
    });

    // Assert
    expect(suggestions).toHaveLength(0);
  });

  it('provides completion items for manual invocation at an existing template variable', async () => {
    // Arrange
    const model = mockModel({ value: `{{ word }} blah` });
    const position = { lineNumber: 2, column: 17 } as Position; // after 'w' in 'word'
    const expectedRange: IRange = {
      startLineNumber: position.lineNumber,
      startColumn: position.column - 1,
      endLineNumber: position.lineNumber,
      endColumn: position.column + 3,
    };

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.Invoke,
    });

    // Assert
    expect(suggestions).toHaveLength(variablesArray.length);
    expect(suggestions[0].range).toEqual(expectedRange);
    expect(suggestions[0].insertText).toBe(variablesArray[0][0]);
  });

  it('provides completion items for manual invocation at an existing template variable without closing brackets', async () => {
    // Arrange
    const model = mockModel({ value: `{{ word blah` });
    const position = { lineNumber: 2, column: 16 } as Position; // before 'w' in 'word'
    const expectedRange: IRange = {
      startLineNumber: position.lineNumber,
      startColumn: position.column,
      endLineNumber: position.lineNumber,
      endColumn: position.column + 4, // 4 is the length of 'word'
    };

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.Invoke,
    });

    // Assert
    expect(suggestions).toHaveLength(variablesArray.length);
    expect(suggestions[0].range).toEqual(expectedRange);
    expect(suggestions[0].insertText).toBe(variablesArray[0][0] + '}}');
  });

  it('provides no completion items for a model of no request', async () => {
    // Arrange
    vi.mocked(requestIdOf).mockReturnValueOnce(undefined);
    const model = mockModel({ value: `{{` });
    const position = { lineNumber: 2, column: 15 } as Position;

    // Act
    const { suggestions } = await completionItemsProvider.provideCompletionItems(model, position, {
      triggerKind: languages.CompletionTriggerKind.TriggerCharacter,
      triggerCharacter: '{',
    });

    // Assert
    expect(suggestions).toEqual([]);
  });
});
