import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { expect, test } from '../fixtures/trufos-app';
import { stubDirectoryPicker } from '../helpers/main-process';
import { sidebarItem } from '../helpers/ui';

const POSTMAN_COLLECTION = path.resolve(
  __dirname,
  '..',
  'fixtures',
  'data',
  'postman-collection.json'
);

test('imports a Postman collection and opens it', async ({ trufos }, testInfo) => {
  const { app, window } = trufos;

  const targetDir = testInfo.outputPath('imported-collection');
  await mkdir(targetDir, { recursive: true });
  await stubDirectoryPicker(app, targetDir);

  await window.getByRole('button', { name: 'Default Collection' }).click();
  await window.getByRole('menuitem', { name: 'Import Collection' }).click();

  const dialog = window.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Postman' }).click();

  // The source picker delegates to a hidden file input, the target picker to a native directory
  // dialog that `stubDirectoryPicker` already answered.
  await dialog.locator('input[type="file"]').setInputFiles(POSTMAN_COLLECTION);
  await dialog.getByRole('button', { name: /Select directory for new collection/ }).click();
  await dialog.getByPlaceholder('Name of the new collection').fill('Imported Collection');

  await dialog.getByRole('button', { name: 'Complete Import' }).click();

  await expect(window.getByRole('button', { name: 'Imported Collection' })).toBeVisible();
  await expect(sidebarItem(window, 'Imported Request')).toBeVisible();
  await expect(window.getByText('Imported Folder')).toBeVisible();
});

const HAR_FILE = path.resolve(__dirname, '..', 'fixtures', 'data', 'capture.har');

test('imports a HAR file with a folder per host', async ({ trufos }, testInfo) => {
  const { app, window } = trufos;

  const targetDir = testInfo.outputPath('imported-har');
  await mkdir(targetDir, { recursive: true });
  await stubDirectoryPicker(app, targetDir);

  await window.getByRole('button', { name: 'Default Collection' }).click();
  await window.getByRole('menuitem', { name: 'Import Collection' }).click();

  const dialog = window.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'HAR' }).click();
  await dialog.locator('input[type="file"]').setInputFiles(HAR_FILE);
  await dialog.getByRole('button', { name: /Select directory for new collection/ }).click();
  await dialog.getByPlaceholder('Name of the new collection').fill('Captured Traffic');

  await dialog.getByRole('button', { name: 'Complete Import' }).click();

  await expect(window.getByRole('button', { name: 'Captured Traffic' })).toBeVisible();
  await window.getByText('api.example.com').click();
  await expect(sidebarItem(window, 'GET /users')).toBeVisible();
});

const EXAMPLE_COLLECTION = path.resolve(__dirname, '..', '..', 'examples', 'collection');

/** Zips the files of the given directory into an archive like the ZIP export writes it. */
async function zipDirectory(dirPath: string, zipPath: string, password?: string) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { password });
  for (const entry of await readdir(dirPath, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const filePath = path.join(entry.parentPath, entry.name);
    const filename = path.relative(dirPath, filePath).split(path.sep).join('/');
    await writer.add(filename, new Uint8ArrayReader(await readFile(filePath)));
  }
  await writeFile(zipPath, await writer.close());
}

test('imports an encrypted ZIP archive and opens it', async ({ trufos }, testInfo) => {
  const { app, window } = trufos;

  const archive = testInfo.outputPath('collection.zip');
  await zipDirectory(EXAMPLE_COLLECTION, archive, 'secret');
  const targetDir = testInfo.outputPath('imported-zip');
  await mkdir(targetDir, { recursive: true });
  await stubDirectoryPicker(app, targetDir);

  await window.getByRole('button', { name: 'Default Collection' }).click();
  await window.getByRole('menuitem', { name: 'Import Collection' }).click();

  const dialog = window.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'ZIP' }).click();
  await dialog.locator('input[type="file"]').setInputFiles(archive);
  await dialog.getByRole('button', { name: /Select directory for new collection/ }).click();
  // the archive keeps its title
  await expect(dialog.getByPlaceholder('Name of the new collection')).toHaveCount(0);
  await dialog.getByLabel('Password (if encrypted)').fill('secret');

  await dialog.getByRole('button', { name: 'Complete Import' }).click();

  await expect(window.getByRole('button', { name: 'New Collection' })).toBeVisible();
  await expect(sidebarItem(window, 'Echo')).toBeVisible();
});
