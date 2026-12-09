import { createWriteStream, openAsBlob } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { z } from 'zod';
import {
  BlobReader,
  ERR_BAD_FORMAT,
  ERR_ENCRYPTED,
  ERR_EOCDR_NOT_FOUND,
  ERR_INVALID_PASSWORD,
  ERR_UNSAFE_FILENAME,
  type FileEntry,
  TextWriter,
  ZipReader,
} from 'main/util/zip';
import { getInfoFileName, SECRETS_FILE_NAME } from 'main/persistence/constants';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { SecretService } from 'main/persistence/service/secret-service';
import { DisplayableError } from 'shim/error/DisplayableError';
import { ZIP_PASSWORD_OPTION } from 'shim/option';
import type { ImportOptions } from 'shim/import';
import type { ImportWarning } from 'shim/plugin';
import { writeImportedCollection } from './import-directory';
import type { Importer } from './importer';

const secretService = SecretService.instance;

/** The info file at the root of a collection archive. */
const COLLECTION_INFO_FILE_NAME = getInfoFileName('collection');

/** The part of a collection info file needed before the collection is written. Every version has it. */
const CollectionTitle = z.object({ title: z.string() });

/** The secrets of a node as the ZIP export writes them: plaintext JSON, see `serializeCollection()`. */
const PlaintextSecrets = z.record(z.string(), z.unknown());

/** The errors of zip.js the user can act on, with what to show them. */
const ZIP_ERRORS = new Map<string, { title: string; description: string }>([
  [
    ERR_ENCRYPTED,
    {
      title: 'Password Required',
      description: 'The archive is encrypted. Enter its password to import it.',
    },
  ],
  [
    ERR_INVALID_PASSWORD,
    { title: 'Wrong Password', description: 'The password of the archive is wrong.' },
  ],
  [ERR_BAD_FORMAT, { title: 'Invalid Archive', description: 'The file is not a ZIP archive.' }],
  [
    ERR_EOCDR_NOT_FOUND,
    { title: 'Invalid Archive', description: 'The file is not a ZIP archive.' },
  ],
  [
    ERR_UNSAFE_FILENAME,
    {
      title: 'Invalid Archive',
      description: 'The archive contains a file outside of the collection.',
    },
  ],
]);

/**
 * Imports a collection archive written by the ZIP exporter. The archive is unzipped as it is into
 * a new directory, see `writeImportedCollection()`, so the collection keeps its IDs and title. It
 * is read with random access from the file and every entry is streamed to disk, never buffering the
 * whole archive. An encrypted archive needs the `password` option, see `BUILT_IN_IMPORTERS`.
 *
 * The secrets in the archive are plaintext JSON and are encrypted while unzipping. Secrets that are
 * not, e.g. of a collection directory zipped by hand, are encrypted already, possibly with the key
 * of another machine. They are skipped with a warning.
 */
export class ZipImporter implements Importer {
  public async importCollection(
    srcFilePath: string,
    targetDirPath: string,
    { settings }: ImportOptions,
    reportWarning: (warning: ImportWarning) => void
  ): Promise<string> {
    const reader = new ZipReader(new BlobReader(await openAsBlob(srcFilePath)), {
      password: settings[ZIP_PASSWORD_OPTION] || undefined,
      // rejects absolute paths and `..` when reading the entries, so no file is written outside of
      // the collection directory. It is the default, but this importer relies on it.
      filenameValidation: 'balanced',
    });
    try {
      const entries = (await reader.getEntries()).filter(
        (entry): entry is FileEntry => !entry.directory
      );
      // reading the info file first checks the password before anything is written
      const { title } = CollectionTitle.parse(JSON.parse(await this.readInfoFile(entries)));
      return await writeImportedCollection(targetDirPath, title, async (dirPath) => {
        for (const entry of entries) await this.extract(entry, dirPath, reportWarning);
        // validates the collection without loading it, so its IDs cannot clash with the open one's
        await PersistenceService.instance.walkCollection(dirPath);
      });
    } catch (error) {
      const known = error instanceof Error ? ZIP_ERRORS.get(error.message) : undefined;
      throw known === undefined
        ? error
        : new DisplayableError(known.description, known.title, error);
    } finally {
      await reader.close();
    }
  }

  private async readInfoFile(entries: FileEntry[]) {
    const entry = entries.find(({ filename }) => filename === COLLECTION_INFO_FILE_NAME);
    if (entry === undefined) {
      throw new DisplayableError(
        `The archive is not a Trufos collection: there is no ${COLLECTION_INFO_FILE_NAME} at its root.`,
        'Invalid Archive'
      );
    }
    return await entry.getData(new TextWriter());
  }

  private async extract(
    entry: FileEntry,
    dirPath: string,
    reportWarning: (warning: ImportWarning) => void
  ) {
    const filePath = path.join(dirPath, entry.filename);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if (path.basename(filePath) === SECRETS_FILE_NAME) {
      await this.extractSecrets(entry, filePath, reportWarning);
    } else {
      await entry.getData(Writable.toWeb(createWriteStream(filePath)));
    }
  }

  /** Encrypts the plaintext secrets of the entry into the given file. */
  private async extractSecrets(
    entry: FileEntry,
    filePath: string,
    reportWarning: (warning: ImportWarning) => void
  ) {
    // the secrets of a node are small, and they have to be in memory to be encrypted
    const secrets = PlaintextSecrets.safeParse(parseJson(await entry.getData(new TextWriter())));
    if (secrets.success) {
      await secretService.writeJson(filePath, secrets.data);
    } else {
      reportWarning({
        message: 'Skipped secrets that are not in plain text',
        filePath: entry.filename,
      });
    }
  }
}

/** Parses the given JSON, or returns undefined if it is not valid JSON. */
function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
