import { describe, expect, it } from 'vitest';
import { toScriptHeaders } from './script-http';

describe('toScriptHeaders()', () => {
  it('should keep an array only for a header with several values', () => {
    expect(
      toScriptHeaders({ accept: ['application/json'], 'set-cookie': ['a=1', 'b=2'], host: 'x' })
    ).toEqual({ accept: 'application/json', 'set-cookie': ['a=1', 'b=2'], host: 'x' });
  });

  it('should drop headers without a value', () => {
    expect(toScriptHeaders({ empty: undefined, none: [], accept: 'a' })).toEqual({ accept: 'a' });
  });
});
