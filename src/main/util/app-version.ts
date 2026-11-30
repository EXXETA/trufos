import { app } from 'electron';

/** Set at build time by `src/main/vite.config.mts`. */
declare const __DEV_BUILD_COMMIT__: string | null;

/**
 * Appends the commit of a development build as semver build metadata, e.g. `1.0.0+b7dcdf2`.
 * @param version the version of the app
 * @param commit the commit of a development build, or `null` for a release
 */
export function formatDisplayVersion(version: string, commit: string | null): string {
  return commit == null ? version : `${version}+${commit}`;
}

/**
 * The version of the app as shown to the user. Unlike `app.getVersion()`, it identifies the commit
 * of a development build.
 */
export function getDisplayVersion(): string {
  return formatDisplayVersion(app.getVersion(), __DEV_BUILD_COMMIT__);
}
