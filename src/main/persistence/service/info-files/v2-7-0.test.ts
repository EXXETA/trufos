import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FolderInfoFile, InfoFileMigrator, VERSION } from './v2-7-0';
import { FolderInfoFile as OldFolderInfoFile, VERSION as OLD_VERSION } from './v2-6-0';
import { AuthorizationType } from 'shim/objects/auth';

describe('InfoFileMigrator v2.7.0', () => {
  const migrator = new InfoFileMigrator();

  it('migrates by bumping the version', async () => {
    // Arrange
    const old: OldFolderInfoFile = {
      id: randomUUID(),
      title: 'Folder',
      version: OLD_VERSION.string,
      auth: { type: AuthorizationType.BEARER, token: 'token' },
      headers: [{ key: 'X-Test', value: 'test', isActive: true }],
    };

    // Act
    const migrated = await migrator.migrate(structuredClone(old), 'folder', 'folder.json');

    // Assert
    expect(migrated).toEqual({ ...old, version: VERSION.string });
    await expect(migrated).toBeOfSchemaAsync(FolderInfoFile);
  });

  it('accepts variables on folders', async () => {
    // Arrange
    const folder = {
      id: randomUUID(),
      title: 'Folder',
      version: VERSION.string,
      variables: {
        baseUrl: { value: 'https://example.com' },
        token: { value: 'secret', secret: true, description: 'The token' },
      },
    };

    // Act & Assert
    await expect(folder).toBeOfSchemaAsync(FolderInfoFile);
  });
});
