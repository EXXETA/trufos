import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { computeSourceFingerprint } from './source-fingerprint';

describe('computeSourceFingerprint()', () => {
  let root: string;

  /** Writes a file of the repository, creating its directory. */
  async function write(file: string, content: string): Promise<void> {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'trufos-fingerprint-'));
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    await write('src/main/app.ts', 'app');
    await write('src/main/app.test-helpers.ts', 'helpers');
    await write('tools/scripting-api-declarations.ts', 'generator');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('should not change when a helper of the tests changes', async () => {
    // Arrange
    const before = computeSourceFingerprint(root);

    // Act
    await write('src/main/app.test-helpers.ts', 'changed helpers');

    // Assert
    expect(computeSourceFingerprint(root)).toBe(before);
  });

  it('should change when the generator of the scripting API declarations changes', async () => {
    // Arrange
    const before = computeSourceFingerprint(root);

    // Act
    await write('tools/scripting-api-declarations.ts', 'changed generator');

    // Assert
    expect(computeSourceFingerprint(root)).not.toBe(before);
  });

  it('should change when a bundled source changes', async () => {
    // Arrange
    const before = computeSourceFingerprint(root);

    // Act
    await write('src/main/app.ts', 'changed app');

    // Assert
    expect(computeSourceFingerprint(root)).not.toBe(before);
  });
});
