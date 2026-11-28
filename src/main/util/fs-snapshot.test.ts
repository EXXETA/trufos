import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { openFileSnapshot } from './fs-util';

// memfs closes a file handle once a stream of it ends, regardless of `autoClose`, so file snapshots
// are tested on the real file system
vi.unmock('node:fs');
vi.unmock('node:fs/promises');

describe('openFileSnapshot', () => {
  let dirPath: string;

  beforeEach(async () => {
    dirPath = await fs.mkdtemp(path.join(tmpdir(), 'trufos-snapshot-'));
  });

  afterEach(async () => {
    await fs.rm(dirPath, { recursive: true, force: true });
  });

  it('should stream the file as it was opened, as often as asked, even after it is replaced', async () => {
    // Arrange
    const filePath = path.join(dirPath, 'body.txt');
    await fs.writeFile(filePath, 'before', 'utf8');
    const snapshot = await openFileSnapshot(filePath);

    // Act
    await fs.writeFile(`${filePath}.tmp`, 'after', 'utf8');
    await fs.rename(`${filePath}.tmp`, filePath);
    const first = await text(snapshot!.stream());
    const second = await text(snapshot!.stream());
    await snapshot!.close();

    // Assert
    expect([first, second]).toEqual(['before', 'before']);
  });

  it('should have the size of the file as it was opened', async () => {
    // Arrange
    const filePath = path.join(dirPath, 'size.txt');
    await fs.writeFile(filePath, 'äb', 'utf8');
    const snapshot = await openFileSnapshot(filePath);

    // Act
    await fs.writeFile(`${filePath}.tmp`, 'longer', 'utf8');
    await fs.rename(`${filePath}.tmp`, filePath);
    await snapshot!.close();

    // Assert
    expect(snapshot!.size).toBe(3);
  });

  it('should return undefined for a missing file', async () => {
    await expect(openFileSnapshot(path.join(dirPath, 'missing.txt'))).resolves.toBeUndefined();
  });
});
