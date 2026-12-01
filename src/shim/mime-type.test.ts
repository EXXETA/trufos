import { describe, expect, it } from 'vitest';
import { mimeTypeEssence, mimeTypeSyntax } from './mime-type';

describe('mimeTypeEssence', () => {
  it('removes the parameters, whitespace and casing', () => {
    expect(mimeTypeEssence(' Application/JSON; charset=utf-8')).toBe('application/json');
  });
});

describe('mimeTypeSyntax', () => {
  it.each([
    ['application/json', 'json'],
    ['text/json', 'json'],
    ['application/vnd.api+json; charset=utf-8', 'json'],
    ['application/xml', 'xml'],
    ['TEXT/XML', 'xml'],
    ['image/svg+xml', 'xml'],
  ])('recognises %s as %s', (mimeType, syntax) => {
    expect(mimeTypeSyntax(mimeType)).toBe(syntax);
  });

  it.each(['text/plain', 'text/html', 'application/x-www-form-urlencoded', 'constructor'])(
    'recognises no syntax in %s',
    (mimeType) => {
      expect(mimeTypeSyntax(mimeType)).toBeUndefined();
    }
  );
});
