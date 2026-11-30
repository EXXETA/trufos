import { describe, expect, it } from 'vitest';
import { formatDisplayVersion } from './app-version';

describe('formatDisplayVersion()', () => {
  it('should return the version of a release unchanged', () => {
    expect(formatDisplayVersion('1.0.0', null)).toBe('1.0.0');
  });

  it('should append the commit of a development build as build metadata', () => {
    expect(formatDisplayVersion('1.0.0', 'b7dcdf2')).toBe('1.0.0+b7dcdf2');
  });
});
