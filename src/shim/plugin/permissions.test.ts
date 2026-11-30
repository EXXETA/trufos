import { describe, expect, it } from 'vitest';
import { PluginFileArea, PluginPermissionScope } from './manifest';
import { declares } from './permissions';

describe('declares', () => {
  const permissions = [
    { scope: PluginPermissionScope.FS, value: PluginFileArea.PICK },
    { scope: PluginPermissionScope.SECRETS },
  ] as const;

  it('finds a permission of the scope whatever its value', () => {
    expect(declares(permissions, PluginPermissionScope.FS)).toBe(true);
    expect(declares(permissions, PluginPermissionScope.SECRETS)).toBe(true);
  });

  it('finds no permission of another scope', () => {
    expect(declares(permissions, PluginPermissionScope.COLLECTION)).toBe(false);
    expect(declares([], PluginPermissionScope.SECRETS)).toBe(false);
  });
});
