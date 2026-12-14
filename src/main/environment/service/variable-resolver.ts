import { Readable } from 'node:stream';
import { TemplateReplaceStream } from 'template-replace-stream';
import { VariableObject } from 'shim/objects/variables';
import { getSystemVariable, getSystemVariables } from './system-variable';
import { AuthorizationInformation, AuthorizationInformationNoInherit } from 'shim/objects';
import { createAuthStrategy } from 'main/network/authentication/auth-strategy-factory';
import { AuthRequestContext } from 'main/network/authentication/auth-strategy';
import { CollectionModel, getVariableMaps, type SentHeader } from 'shim/collection-model';

/*
 * Resolves the variables (the ones that can be used in the request body, headers, etc.) and the
 * authorization of a request. The variables come from a {@link VariableScope}, which is read from
 * one state of the model, so whoever resolves several values of one request with the same scope
 * resolves them all from the same state.
 */

/** The variables a request, folder or collection uses, read from one state of the model. */
export interface VariableScope {
  /**
   * Returns the variable a key resolves to. The more specific one wins:
   * 1. Folder variables, the innermost folder first
   * 2. Environment variables
   * 3. Collection variables
   * 4. System variables
   * @param key The key of the variable.
   * @returns The variable, or undefined if it is not defined.
   */
  get(key: string): VariableObject | undefined;

  /** Returns all variables, each key once with the variable it resolves to, see {@link get}. */
  entries(): [string, VariableObject][];
}

/**
 * Returns the variables a request, folder or collection uses, see {@link VariableScope}.
 * @param model The model to read the variables from.
 * @param ownerId The ID of the request, folder or collection. A request uses the variables of its
 * folders, a folder its own and those of its parents.
 */
export function getVariableScope(model: CollectionModel, ownerId: string): VariableScope {
  const variables = new Map<string, VariableObject>();
  for (const map of getVariableMaps(model, ownerId)) {
    for (const [key, variable] of Object.entries(map)) {
      // the most specific variable comes first and wins
      if (!variables.has(key)) variables.set(key, variable);
    }
  }
  return {
    // system variables are read on every use, as some of them change with every use
    get: (key) => variables.get(key) ?? getSystemVariable(key),
    entries: () => [...variables, ...getSystemVariables().filter(([key]) => !variables.has(key))],
  };
}

/**
 * Returns what a template variable is replaced with: its value, `{{name}}` for a secret one that is
 * kept, or undefined if it is not defined.
 */
function getVariableValue(
  scope: VariableScope,
  { keepSecrets = false }: Pick<ResolveVariablesOptions, 'keepSecrets'> = {}
) {
  return (key: string) => {
    const variable = scope.get(key);
    return keepSecrets && variable?.secret === true ? `{{${key}}}` : variable?.value;
  };
}

/**
 * Replaces any `{{ $someVariable }}` template variables in the given stream with their values.
 *
 * @param scope The variables to resolve.
 * @param stream The stream to replace the variables in.
 * @returns The stream with the variables replaced.
 */
export function resolveVariablesInStream(scope: VariableScope, stream: Readable): Readable {
  return stream.pipe(new TemplateReplaceStream(getVariableValue(scope)));
}

/** How the variables are resolved, e.g. by {@link resolveVariablesInString}. */
export interface ResolveVariablesOptions {
  /**
   * If true, an {@link UnmatchedVariableError} is thrown when the string references a variable that
   * is not defined, instead of leaving the template in place.
   */
  throwOnUndefinedVariable?: boolean;
  /**
   * If true, secret variables are not resolved but written as `{{name}}`, e.g. to show a request
   * without revealing its secrets.
   */
  keepSecrets?: boolean;
}

/**
 * Replaces any `{{ $someVariable }}` template variables in the given string with their values.
 *
 * @param scope The variables to resolve.
 * @param string The string to replace the variables in.
 * @param options How the variables are resolved, see {@link ResolveVariablesOptions}.
 * @returns The string with the variables replaced.
 */
export function resolveVariablesInString(
  scope: VariableScope,
  string: string,
  { throwOnUndefinedVariable = false, keepSecrets = false }: ResolveVariablesOptions = {}
): Promise<string> {
  return TemplateReplaceStream.replaceStringAsync(
    string,
    getVariableValue(scope, { keepSecrets }),
    {
      throwOnUnmatchedTemplate: throwOnUndefinedVariable,
    }
  );
}

/**
 * Replaces the template variables in the values of the inherited and own headers a request sends.
 * Automatic headers are final, see `resolveHeaders()`.
 *
 * @param scope The variables to resolve.
 * @param headers The headers the request sends.
 * @param options How the variables are resolved, see {@link ResolveVariablesOptions}.
 * @returns The headers with the variables replaced.
 */
export async function resolveVariablesInHeaders(
  scope: VariableScope,
  headers: SentHeader[],
  options: ResolveVariablesOptions = {}
): Promise<SentHeader[]> {
  return await Promise.all(
    headers.map(async (header) =>
      header.isAutomatic || header.value == null
        ? header
        : { ...header, value: await resolveVariablesInString(scope, header.value, options) }
    )
  );
}

/**
 * Returns a copy of the authorization with the variables resolved in its top-level string fields.
 * Nested objects, i.e. the retrieved OAuth tokens, are deliberately kept as they are: they come from
 * the token endpoint and hold no templates. (An earlier version resolved them recursively.)
 *
 * @param scope The variables to resolve.
 * @param auth The authorization to resolve the variables in.
 * @param options How the variables are resolved, see {@link ResolveVariablesOptions}.
 */
export async function resolveVariablesInAuth<T extends AuthorizationInformation>(
  scope: VariableScope,
  auth: T,
  options: ResolveVariablesOptions = {}
): Promise<T> {
  const resolved = { ...auth };
  for (const [key, value] of Object.entries(auth)) {
    if (typeof value === 'string') {
      Object.assign(resolved, { [key]: await resolveVariablesInString(scope, value, options) });
    }
  }
  return resolved;
}

/**
 * Returns the authorization header for the given authorization. An inherited authorization has to
 * be resolved first, see `resolveAuthorization()`.
 * @param scope The variables to resolve.
 * @param auth The authorization information to get the header for.
 * @param context Information about the request being sent, used by strategies
 * that sign the request (OAuth 1.0) or answer a challenge (Digest).
 * @returns The authorization header as a string, or undefined if no authorization is set.
 */
export async function getAuthorizationHeader(
  scope: VariableScope,
  auth: AuthorizationInformationNoInherit | undefined,
  context: AuthRequestContext
): Promise<string | undefined> {
  if (auth == null) return;
  const resolved = await resolveVariablesInAuth(scope, auth);
  return await createAuthStrategy(resolved).getAuthHeader(context);
}
