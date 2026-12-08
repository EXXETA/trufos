import { describe, expect, it } from 'vitest';
import { DisplayableError } from 'shim/error/DisplayableError';
import { INVALID_CURL_COMMAND, splitShellWords } from './shell-words';

describe('splitShellWords()', () => {
  describe('POSIX shell', () => {
    it('splits the command at blanks', () => {
      expect(splitShellWords('curl  -X\tPOST   https://example.com ')).toEqual([
        'curl',
        '-X',
        'POST',
        'https://example.com',
      ]);
    });

    it('keeps everything in single quotes as it is', () => {
      expect(splitShellWords(`curl 'a b $HOME \\n "x"'`)).toEqual(['curl', 'a b $HOME \\n "x"']);
    });

    it('resolves only the escapes of quotes, backslashes, $ and backticks in double quotes', () => {
      expect(splitShellWords('curl "say \\"hi\\" \\\\ \\$x \\` \\q $HOME"')).toEqual([
        'curl',
        'say "hi" \\ $x ` \\q $HOME',
      ]);
    });

    it('resolves escapes outside of quotes', () => {
      expect(splitShellWords(`curl a\\ b \\'c \\"d`)).toEqual(['curl', 'a b', `'c`, '"d']);
    });

    it('resolves the escapes of ANSI-C quoted strings', () => {
      expect(splitShellWords(`curl $'it\\'s\\n\\t\\\\ \\x41\\041\\u00e9\\U0001F600 \\z'`)).toEqual([
        'curl',
        `it's\n\t\\ A!é😀 \\z`,
      ]);
    });

    it('joins quoted and unquoted parts of a word', () => {
      expect(splitShellWords(`curl a'b'"c"$'d'e`)).toEqual(['curl', 'abcde']);
    });

    it('keeps empty quoted words', () => {
      expect(splitShellWords(`curl '' ""`)).toEqual(['curl', '', '']);
    });

    it('keeps variables as they are written', () => {
      expect(splitShellWords('curl $URL "${HOST}/x"')).toEqual(['curl', '$URL', '${HOST}/x']);
    });

    it.each([
      ['bash', 'curl \\\n  -H a \\\n  b'],
      ['bash with blanks after the backslash', 'curl \\  \n  -H a \\\t\n  b'],
      ['bash with Windows line breaks', 'curl \\\r\n  -H a \\\r\n  b'],
      ['PowerShell', 'curl `\n  -H a `\n  b'],
    ])('removes the line continuations of %s', (_, command) => {
      expect(splitShellWords(command)).toEqual(['curl', '-H', 'a', 'b']);
    });

    it('removes line continuations in double quotes but not in single quotes', () => {
      expect(splitShellWords(`curl "a\\\nb" 'c\\\nd'`)).toEqual(['curl', 'ab', 'c\\\nd']);
    });

    it('ignores comments', () => {
      expect(
        splitShellWords('# copied from the docs\ncurl https://example.com/#top # here')
      ).toEqual(['curl', 'https://example.com/#top']);
    });

    it.each([
      ['a pipe', 'curl https://example.com | jq .'],
      ['a semicolon', 'curl https://example.com ;\ncurl https://other.com'],
      ['a redirection', 'curl https://example.com > out.json'],
      ['a redirection of errors', 'curl https://example.com 2>/dev/null'],
      ['2>&1', 'curl https://example.com 2>&1 | jq .'],
      ['&&', 'curl https://example.com && echo done'],
      ['a line break', 'curl https://example.com\ncurl https://other.com'],
    ])('reads only the first command, which ends at %s', (_, command) => {
      expect(splitShellWords(command)).toEqual(['curl', 'https://example.com']);
    });

    it('does not take a quoted ^ for the escape of the Windows command prompt', () => {
      expect(splitShellWords(`curl https://example.com -d '{"re":"^"}' -d 'a^\nb'`)).toEqual([
        'curl',
        'https://example.com',
        '-d',
        '{"re":"^"}',
        '-d',
        'a^\nb',
      ]);
    });

    it('keeps quoted and escaped operators', () => {
      expect(splitShellWords(`curl 'a|b' "c;d" e\\&f`)).toEqual(['curl', 'a|b', 'c;d', 'e&f']);
    });

    it('skips blank lines before the command', () => {
      expect(splitShellWords('\n\n  curl x')).toEqual(['curl', 'x']);
    });

    it.each([
      ['single quote', `curl 'https://example.com`, `'`],
      ['double quote', `curl "https://example.com`, `"`],
      ['ANSI-C quote', `curl $'https://example.com\\'`, `$'`],
    ])('throws if a %s is not closed', (_, command, quote) => {
      expect(() => splitShellWords(command)).toThrow(
        new DisplayableError(`The quote ${quote} is not closed.`, INVALID_CURL_COMMAND)
      );
    });
  });

  describe('Windows command prompt', () => {
    it('resolves the ^ escapes and the quotes of the arguments', () => {
      expect(splitShellWords('curl ^"https://example.com/?a=1^&b=2^" -H ^"x: ^<y^>^"')).toEqual([
        'curl',
        'https://example.com/?a=1&b=2',
        '-H',
        'x: <y>',
      ]);
    });

    it('removes the line continuations', () => {
      expect(splitShellWords('curl ^"a^" ^\n  -H ^"b^" ^\r\n  c')).toEqual([
        'curl',
        'a',
        '-H',
        'b',
        'c',
      ]);
    });

    it('recognizes a command over several lines that quotes like the command prompt', () => {
      expect(
        splitShellWords('curl -X POST ^\n  -H "Accept: */*" ^\n  "https://example.com/?a=1&b=2"')
      ).toEqual(['curl', '-X', 'POST', '-H', 'Accept: */*', 'https://example.com/?a=1&b=2']);
    });

    it('keeps the line break that browsers escape with ^ and a second line break', () => {
      expect(splitShellWords('curl ^"a^\n\nb^"')).toEqual(['curl', 'a\nb']);
    });

    it('resolves "" (Chrome) and \\" (Firefox) to a quote', () => {
      expect(splitShellWords('curl ^"say ^"^"hi^"^"^" ^"say ^\\^"hi^\\^"^"')).toEqual([
        'curl',
        'say "hi"',
        'say "hi"',
      ]);
    });

    it('resolves the doubled backslashes of browsers', () => {
      expect(splitShellWords('curl ^"C:^\\^\\dir^\\^\\^" ^"a\\b^"')).toEqual([
        'curl',
        'C:\\dir\\',
        'a\\b',
      ]);
    });

    it('keeps the percent signs that browsers escape', () => {
      expect(splitShellWords('curl ^"a^%^20b 100^%^"')).toEqual(['curl', 'a%20b 100%']);
    });

    it('keeps ^ in quotes that the command prompt sees', () => {
      expect(splitShellWords('curl ^"c^" "a^b"')).toEqual(['curl', 'c', 'a^b']);
    });

    it.each([
      ['&', 'curl ^"a^" &\r\ncurl ^"b^"'],
      ['a redirection of errors', 'curl ^"a^" 2>nul'],
    ])('reads only the first command, which ends at %s', (_, command) => {
      expect(splitShellWords(command)).toEqual(['curl', 'a']);
    });

    it('throws if a quote is not closed', () => {
      expect(() => splitShellWords('curl ^"https://example.com')).toThrow(
        new DisplayableError('The quote " is not closed.', INVALID_CURL_COMMAND)
      );
    });
  });
});
