import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { PluginFileSystem, PluginLogger } from 'shim/plugin';
import { vi } from 'vitest';

/** A logger for plugin tests that writes nothing. */
export const testLogger: PluginLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

/** The file system of a plugin for tests, backed by the real one like the host's. */
export const testFileSystem: PluginFileSystem = {
  readdir: fs.readdir,
  stat: fs.stat,
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  writeFile: fs.writeFile,
  async openReadStream(path) {
    const handle = await fs.open(path);
    return Readable.toWeb(handle.createReadStream());
  },
};
