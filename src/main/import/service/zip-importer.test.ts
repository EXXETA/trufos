import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { text } from 'node:stream/consumers';
import { safeStorage } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from 'main/util/zip';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { SECRETS_FILE_NAME } from 'main/persistence/constants';
import { ZipExporter } from 'main/export/service/zip-exporter';
import {
  createPersistedCollection,
  NO_EXPORT_OPTIONS,
} from 'main/export/service/export.test-helpers';
import { ZIP_PASSWORD_OPTION } from 'shim/option';
import type { ExportOptions, ImportWarning } from 'shim/plugin';
import { ZipImporter } from './zip-importer';
import { NO_IMPORT_OPTIONS } from './import.test-helpers';

const persistenceService = PersistenceService.instance;
const importer = new ZipImporter();

let archivePath: string;
let targetDirPath: string;

beforeEach(async () => {
  archivePath = path.join(await fs.mkdtemp(path.join(tmpdir(), 'zip-import-')), 'export.zip');
  targetDirPath = await fs.mkdtemp(path.join(tmpdir(), 'zip-import-target-'));
});

/** Exports a new collection with one request into {@link archivePath}. */
async function exportCollection(options: ExportOptions = NO_EXPORT_OPTIONS) {
  const persisted = await createPersistedCollection();
  await new ZipExporter().exportCollection(persisted.collection.dirPath, archivePath, options);
  return persisted;
}

/** Reads the text files of the archive at {@link archivePath}. */
async function readArchive(): Promise<Record<string, string>> {
  const reader = new ZipReader(new Uint8ArrayReader(await fs.readFile(archivePath)));
  try {
    const files: Record<string, string> = {};
    for (const entry of await reader.getEntries()) {
      if (!entry.directory) files[entry.filename] = await entry.getData(new TextWriter());
    }
    return files;
  } finally {
    await reader.close();
  }
}

/** Replaces the archive at {@link archivePath} with one of the given files. */
async function writeArchive(files: Record<string, string | Uint8Array>) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [filename, data] of Object.entries(files)) {
    await writer.add(
      filename,
      new Uint8ArrayReader(typeof data === 'string' ? new TextEncoder().encode(data) : data)
    );
  }
  await fs.writeFile(archivePath, await writer.close());
}

function importArchive(password?: string, reportWarning = vi.fn<(w: ImportWarning) => void>()) {
  const options =
    password === undefined
      ? NO_IMPORT_OPTIONS
      : { ...NO_IMPORT_OPTIONS, settings: { [ZIP_PASSWORD_OPTION]: password } };
  return importer.importCollection(archivePath, targetDirPath, options, reportWarning);
}

describe('ZipImporter', () => {
  it('unzips an exported collection with its IDs and content', async () => {
    const { collection, request } = await exportCollection();
    const reportWarning = vi.fn();

    const dirPath = await importArchive(undefined, reportWarning);

    expect(dirPath).toBe(targetDirPath);
    const imported = await persistenceService.walkCollection(dirPath);
    expect(imported.id).toBe(collection.id);
    expect(imported.title).toBe(collection.title);
    const [importedRequest] = imported.children;
    expect(importedRequest).toMatchObject({ id: request.id, title: request.title });
    if (importedRequest.type !== 'request') throw new Error('expected the request');
    expect(await text((await importedRequest.getBodyContent())!)).toBe('hello world');
    expect(reportWarning).not.toHaveBeenCalled();
  });

  it('unzips into a subdirectory named after the collection if the target directory is used', async () => {
    await exportCollection();
    await fs.writeFile(path.join(targetDirPath, 'other-file.txt'), '');

    expect(await importArchive()).toBe(path.join(targetDirPath, 'my-collection'));
  });

  it('encrypts the plaintext secrets of the archive', async () => {
    const { collection } = await exportCollection();
    collection.variables = { token: { value: 's3cr3t', secret: true } };
    await persistenceService.saveCollectionInfo(collection);
    await new ZipExporter().exportCollection(collection.dirPath, archivePath, {
      ...NO_EXPORT_OPTIONS,
      includeSecrets: true,
    });
    const encrypt = vi.spyOn(safeStorage, 'encryptStringAsync');

    const dirPath = await importArchive();

    expect(encrypt).toHaveBeenCalledWith(expect.stringContaining('s3cr3t'));
    const imported = await persistenceService.walkCollection(dirPath);
    expect(imported.variables.token).toEqual({ value: 's3cr3t', secret: true });
  });

  it('skips secrets that are not in plain text with a warning', async () => {
    await exportCollection();
    await writeArchive({
      ...(await readArchive()),
      [SECRETS_FILE_NAME]: new Uint8Array([0x76, 0x31, 0x30, 0xff, 0x00]),
    });
    const reportWarning = vi.fn();

    const dirPath = await importArchive(undefined, reportWarning);

    expect(reportWarning).toHaveBeenCalledWith({
      message: 'Skipped secrets that are not in plain text',
      filePath: SECRETS_FILE_NAME,
    });
    expect(await fs.readdir(dirPath)).not.toContain(SECRETS_FILE_NAME);
    await expect(persistenceService.walkCollection(dirPath)).resolves.toBeDefined();
  });

  describe('encrypted archives', () => {
    beforeEach(async () => {
      await exportCollection({ ...NO_EXPORT_OPTIONS, settings: { [ZIP_PASSWORD_OPTION]: 'pw' } });
    });

    it('unzips the archive with its password', async () => {
      const dirPath = await importArchive('pw');

      await expect(persistenceService.walkCollection(dirPath)).resolves.toMatchObject({
        title: 'my collection',
      });
    });

    it('asks for the password if none is given', async () => {
      await expect(importArchive()).rejects.toMatchObject({ title: 'Password Required' });
      expect(await fs.readdir(targetDirPath)).toEqual([]);
    });

    it('refuses a wrong password', async () => {
      await expect(importArchive('wrong')).rejects.toMatchObject({ title: 'Wrong Password' });
      expect(await fs.readdir(targetDirPath)).toEqual([]);
    });
  });

  it('refuses a file that is not a ZIP archive', async () => {
    await fs.writeFile(archivePath, 'not a zip');

    await expect(importArchive()).rejects.toMatchObject({ title: 'Invalid Archive' });
  });

  it('refuses an archive without a collection at its root', async () => {
    await writeArchive({ 'collection/collection.json': '{}' });

    await expect(importArchive()).rejects.toMatchObject({ title: 'Invalid Archive' });
    expect(await fs.readdir(targetDirPath)).toEqual([]);
  });

  it('refuses a file outside of the collection', async () => {
    await exportCollection();
    await writeArchive({ ...(await readArchive()), '../outside.txt': 'evil' });

    await expect(importArchive()).rejects.toMatchObject({ title: 'Invalid Archive' });
    expect(await fs.readdir(targetDirPath)).toEqual([]);
    expect(await fs.readdir(path.dirname(targetDirPath))).not.toContain('outside.txt');
  });

  it('removes what was unzipped if the collection is invalid', async () => {
    await writeArchive({ 'collection.json': JSON.stringify({ title: 'broken' }) });

    await expect(importArchive()).rejects.toThrow();
    expect(await fs.readdir(targetDirPath)).toEqual([]);
  });
});
