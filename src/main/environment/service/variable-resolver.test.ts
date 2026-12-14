import { beforeEach, describe, expect, it } from 'vitest';
import { freeze } from 'immer';
import {
  getAuthorizationHeader,
  getVariableScope,
  resolveVariablesInString,
} from './variable-resolver';
import { UnmatchedVariableError } from 'template-replace-stream';
import { Collection } from 'shim/objects/collection';
import { Folder } from 'shim/objects/folder';
import { makeRequest } from 'shim/__mocks__/collection-fixtures';
import { VariableObject } from 'shim/objects/variables';
import { randomUUID } from 'node:crypto';
import { getSystemVariables } from './system-variable';
import { makeAuthRequestContext } from 'main/network/authentication/__mocks__/auth-request-context';
import { CollectionModel, normalizeCollection } from 'shim/collection-model';
import {
  AuthorizationType,
  BasicAuthorizationInformation,
  BearerAuthorizationInformation,
} from 'shim/objects';

const environmentKey = 'test';
const variableKey = 'var1';
const variableValue = 'some-value';
const collection: Collection = {
  id: randomUUID(),
  type: 'collection',
  title: 'Collection',
  dirPath: '/collection',
  isDefault: false,
  lastModified: 0,
  children: [],
  environments: {
    [environmentKey]: {
      variables: {
        [variableKey]: {
          value: variableValue,
        },
      },
    },
  },
  variables: {},
};

describe('variable-resolver', () => {
  let model: CollectionModel;

  beforeEach(() => {
    model = normalizeCollection(structuredClone(collection), [], environmentKey);
  });

  const environment = () => model.collection.environments[environmentKey];

  it('entries() should return all currently available variables', () => {
    // Arrange
    const systemVariables = getSystemVariables();

    // Act
    const variables = getVariableScope(model, model.collection.id).entries();

    // Assert
    expect(variables).toEqual([
      ...Object.entries(collection.environments[environmentKey].variables),
      ...Object.entries(collection.variables),
      ...systemVariables,
    ]);
  });

  it('get() should skip the environments if none is selected', () => {
    // Arrange
    model.selectedEnvironmentKey = undefined;

    // Act & Assert
    expect(getVariableScope(model, model.collection.id).get(variableKey)).toBeUndefined();
  });

  it('get() should return the first matching variable by the given key', () => {
    // Arrange
    const [key, systemVariable] = getSystemVariables()[0];
    const collectionVariable: VariableObject = { value: randomUUID() };
    const environmentVariable: VariableObject = { value: randomUUID() };
    model.collection.variables[key] = collectionVariable;
    environment().variables[key] = environmentVariable;

    // Act
    let result = getVariableScope(model, model.collection.id).get(key);

    // Assert
    expect(result).toEqual(environmentVariable);

    // Arrange
    delete environment().variables[key];

    // Act
    result = getVariableScope(model, model.collection.id).get(key);

    // Assert
    expect(result).toEqual(collectionVariable);

    // Arrange
    delete model.collection.variables[key];

    // Act
    result = getVariableScope(model, model.collection.id).get(key);

    // Assert
    expect(result).toEqual(systemVariable);
  });

  it('resolveVariablesInString() should replace all variable placeholders with their values', async () => {
    // Arrange
    const template = `Replacing {{ ${variableKey} }}`;

    // Act
    const result = await resolveVariablesInString(
      getVariableScope(model, model.collection.id),
      template
    );

    // Assert
    expect(result).toBe(`Replacing ${variableValue}`);
  });

  it('getAuthorizationHeader() should return undefined when auth is undefined', async () => {
    // Act
    const result = await getAuthorizationHeader(
      getVariableScope(model, model.collection.id),
      undefined,
      makeAuthRequestContext()
    );

    // Assert
    expect(result).toBeUndefined();
  });

  it('getAuthorizationHeader() should substitute variables for Basic auth credentials', async () => {
    // Arrange
    environment().variables.varUser = { value: 'user1' };
    environment().variables.varPass = { value: 'pass1' };
    const auth: BasicAuthorizationInformation = {
      type: AuthorizationType.BASIC,
      username: '{{ varUser }}',
      password: '{{ varPass }}',
    };
    const expected = `Basic ${Buffer.from('user1:pass1').toString('base64')}`;

    // Act
    const result = await getAuthorizationHeader(
      getVariableScope(model, model.collection.id),
      auth,
      makeAuthRequestContext()
    );

    // Assert
    expect(result).toBe(expected);
  });

  it('getAuthorizationHeader() should not modify the frozen collection auth', async () => {
    // Arrange
    model.collection.auth = { type: AuthorizationType.BEARER, token: '{{ var1 }}' };
    model = freeze(model, true);

    // Act
    const result = await getAuthorizationHeader(
      getVariableScope(model, model.collection.id),
      model.collection.auth,
      makeAuthRequestContext()
    );

    // Assert
    expect(result).toBe(`Bearer ${variableValue}`);
    expect(model.collection.auth).toEqual({ type: AuthorizationType.BEARER, token: '{{ var1 }}' });
  });

  it('getAuthorizationHeader() should substitute variables inside Bearer token', async () => {
    // Arrange
    environment().variables.varToken = { value: 'abc123' };
    const auth: BearerAuthorizationInformation = {
      type: AuthorizationType.BEARER,
      token: 'prefix-{{ varToken }}-suffix',
    };
    const expected = 'Bearer prefix-abc123-suffix';

    // Act
    const result = await getAuthorizationHeader(
      getVariableScope(model, model.collection.id),
      auth,
      makeAuthRequestContext()
    );

    // Assert
    expect(result).toBe(expected);
  });

  describe('folder variables', () => {
    const outerId = randomUUID();
    const innerId = randomUUID();

    beforeEach(() => {
      const inner: Folder = {
        id: innerId,
        parentId: outerId,
        type: 'folder',
        lastModified: 0,
        title: 'Inner',
        variables: { shared: { value: 'inner' } },
        children: [],
      };
      const outer: Folder = {
        id: outerId,
        parentId: collection.id,
        type: 'folder',
        lastModified: 0,
        title: 'Outer',
        variables: { shared: { value: 'outer' }, [variableKey]: { value: 'outer' } },
        children: [inner],
      };
      const nested = structuredClone(collection);
      nested.variables = { shared: { value: 'collection' }, onlyCollection: { value: 'c' } };
      nested.children = [outer];
      model = normalizeCollection(nested, [], environmentKey);
    });

    it('override the environment and the collection, inner folders override outer ones', () => {
      expect(getVariableScope(model, innerId).get('shared')).toEqual({ value: 'inner' });
      expect(getVariableScope(model, outerId).get('shared')).toEqual({ value: 'outer' });
      expect(getVariableScope(model, model.collection.id).get('shared')).toEqual({
        value: 'collection',
      });
      expect(getVariableScope(model, innerId).get(variableKey)).toEqual({ value: 'outer' });
      expect(getVariableScope(model, model.collection.id).get(variableKey)).toEqual({
        value: variableValue,
      });
      expect(getVariableScope(model, innerId).get('onlyCollection')).toEqual({ value: 'c' });
    });

    it('are resolved in strings for the given folder', async () => {
      await expect(
        resolveVariablesInString(getVariableScope(model, innerId), `{{shared}}-{{${variableKey}}}`)
      ).resolves.toBe('inner-outer');
    });

    it('apply to the requests inside the folder and to the folder itself, by their IDs', () => {
      model.requests.set('request', makeRequest('request', innerId));

      expect(getVariableScope(model, 'request').get('shared')).toEqual({ value: 'inner' });
      expect(getVariableScope(model, outerId).get('shared')).toEqual({ value: 'outer' });
      expect(getVariableScope(model, model.collection.id).get('shared')).toEqual({
        value: 'collection',
      });
    });

    it('are listed once per key with the variable that applies', () => {
      const variables = new Map(getVariableScope(model, innerId).entries());

      expect(variables.get('shared')).toEqual({ value: 'inner' });
      expect(variables.get(variableKey)).toEqual({ value: 'outer' });
      expect(variables.get('onlyCollection')).toEqual({ value: 'c' });
      const keys = getVariableScope(model, innerId)
        .entries()
        .map(([key]) => key);
      expect(keys).toEqual([...new Set(keys)]);
    });
  });

  describe('resolveVariablesInString() undefined variable handling', () => {
    it('should not throw for undefined variables by default', async () => {
      await expect(
        resolveVariablesInString(getVariableScope(model, model.collection.id), 'a/{{ missing }}/b')
      ).resolves.toContain('missing');
    });

    it('should throw an UnmatchedVariableError naming the variable when enabled', async () => {
      await expect(
        resolveVariablesInString(
          getVariableScope(model, model.collection.id),
          'a/{{ missing }}/b',
          {
            throwOnUndefinedVariable: true,
          }
        )
      ).rejects.toBeInstanceOf(UnmatchedVariableError);
      await expect(
        resolveVariablesInString(
          getVariableScope(model, model.collection.id),
          'a/{{ missing }}/b',
          {
            throwOnUndefinedVariable: true,
          }
        )
      ).rejects.toHaveProperty('variableName', 'missing');
    });

    it('should not throw when enabled and all variables are defined', async () => {
      await expect(
        resolveVariablesInString(
          getVariableScope(model, model.collection.id),
          `{{ ${variableKey} }}`,
          {
            throwOnUndefinedVariable: true,
          }
        )
      ).resolves.toBe(variableValue);
    });
  });

  describe('resolveVariablesInString() with keepSecrets', () => {
    it('resolves the variables but keeps secret and undefined ones as templates', async () => {
      environment().variables.token = { value: 'hidden', secret: true };

      await expect(
        resolveVariablesInString(
          getVariableScope(model, model.collection.id),
          `{{ ${variableKey} }}/{{ token }}/{{missing}}/{{ $timestampUnix }}`,
          { keepSecrets: true }
        )
      ).resolves.toMatch(
        new RegExp(`^${variableValue}/\\{\\{token\\}\\}/\\{\\{missing\\}\\}/\\d+$`)
      );
    });

    it('does not report a kept secret as undefined', async () => {
      environment().variables.token = { value: 'hidden', secret: true };

      await expect(
        resolveVariablesInString(getVariableScope(model, model.collection.id), '{{ token }}', {
          keepSecrets: true,
          throwOnUndefinedVariable: true,
        })
      ).resolves.toBe('{{token}}');
    });
  });
});
