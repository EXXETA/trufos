import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProgram, getPreEmitDiagnostics } from 'typescript';
import { generateScriptingApiDeclarations } from './scripting-api-declarations';

const FIXTURE = path.join(__dirname, '__fixtures__', 'scripting-api.ts');
const SCRIPTING = path.join(__dirname, '..', 'src', 'shim', 'scripting.ts');

describe('generateScriptingApiDeclarations()', () => {
  it('should declare the API and the types it references, without exporting them', () => {
    // Act
    const declarations = generateScriptingApiDeclarations(FIXTURE);

    // Assert
    expect(declarations).toContain('declare const api:');
    expect(declarations).toContain('interface Referenced {');
    expect(declarations).toContain('type Nested =');
    expect(declarations).toContain('/** Referenced by the API. */');
    expect(declarations).not.toContain('export ');
  });

  it('should not declare types the API does not reference', () => {
    // Act
    const declarations = generateScriptingApiDeclarations(FIXTURE);

    // Assert
    expect(declarations).not.toContain('Unrelated');
    expect(declarations).not.toContain('GlobalScriptingApi');
  });

  it('should generate valid global declarations for the scripting API', async () => {
    // Arrange
    const dirPath = await mkdtemp(path.join(tmpdir(), 'trufos-declarations-'));
    try {
      const filePath = path.join(dirPath, 'api.d.ts');
      await writeFile(filePath, generateScriptingApiDeclarations(SCRIPTING));
      const usagePath = path.join(dirPath, 'usage.ts');
      await writeFile(
        usagePath,
        `export async function use(request: ScriptRequest): Promise<string> {
          return trufos.version + (await request.text());
        }`
      );

      // Act
      const program = createProgram([filePath, usagePath], { strict: true, noEmit: true });

      // Assert
      expect(getPreEmitDiagnostics(program).map(({ messageText }) => messageText)).toEqual([]);
    } finally {
      await rm(dirPath, { recursive: true, force: true });
    }
  });
});
