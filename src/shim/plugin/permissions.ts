import type { PluginPermission, PluginPermissionScope } from './manifest';

// Not re-exported from `shim/plugin`: a helper of the app, not part of the plugin API.

/**
 * @param permissions the permissions a plugin declares
 * @param scope the scope to look for
 * @returns whether one of the permissions is of the given scope, whatever its value
 */
export function declares(
  permissions: readonly PluginPermission[],
  scope: PluginPermissionScope
): boolean {
  return permissions.some((permission) => permission.scope === scope);
}
