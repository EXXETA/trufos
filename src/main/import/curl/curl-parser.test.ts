import { describe, expect, it } from 'vitest';
import { buildCurlCommand } from 'main/export/curl/curl-command';
import { normalizeCollection } from 'shim/collection-model';
import { makeCollection, makeRequest } from 'shim/__mocks__/collection-fixtures';
import { DisplayableError } from 'shim/error/DisplayableError';
import type { ParsedCurlCommand } from 'shim/event-service';
import {
  AuthorizationInformation,
  AuthorizationType,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
} from 'shim/objects/auth';
import { TrufosHeader } from 'shim/objects/headers';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { RequestMethod } from 'shim/objects/request-method';
import { parseUrl } from 'shim/objects/url';
import { parseCurlCommand } from './curl-parser';
import { INVALID_CURL_COMMAND } from './shell-words';

function header(key: string, value: string): TrufosHeader {
  return { key, value, isActive: true };
}

/** The result for `curl https://example.com`, with the given changes. */
function parsed(changes: Partial<ParsedCurlCommand['request']> = {}): ParsedCurlCommand {
  return {
    request: {
      url: parseUrl('https://example.com'),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.NONE },
      auth: null,
      disabledHeaders: null,
      ...changes,
    },
    textBody: undefined,
    ignoredOptions: [],
  };
}

function invalidCommand(description: string): DisplayableError {
  return new DisplayableError(description, INVALID_CURL_COMMAND);
}

describe('parseCurlCommand()', () => {
  it('parses a GET request', () => {
    expect(parseCurlCommand('curl https://example.com')).toEqual(parsed());
  });

  describe('URL', () => {
    it('takes the query parameters from the URL', () => {
      const { request } = parseCurlCommand(`curl --url 'https://example.com/users?id=1&q=a%20b'`);

      expect(request.url).toEqual(parseUrl('https://example.com/users?id=1&q=a%20b'));
    });

    it('takes the first URL and ignores the others', () => {
      const { request, ignoredOptions } = parseCurlCommand('curl https://a.com https://b.com');

      expect(request.url).toEqual(parseUrl('https://a.com'));
      expect(ignoredOptions).toEqual(['https://b.com']);
    });

    it('removes the escapes of the glob patterns of curl unless globbing is off', () => {
      expect(parseCurlCommand(String.raw`curl 'https://x/\{a\}/\[1\]'`).request.url).toEqual(
        parseUrl('https://x/{a}/[1]')
      );
      expect(parseCurlCommand(String.raw`curl -g 'https://x/\[1\]'`).request.url).toEqual(
        parseUrl(String.raw`https://x/\[1\]`)
      );
    });

    it('appends the data to the query with -G', () => {
      const result = parseCurlCommand(
        `curl -G 'https://x/?a=1' -d b=2 --data-urlencode 'c=d e' -d @file.txt`
      );

      expect(result).toEqual({
        ...parsed({ url: parseUrl('https://x/?a=1&b=2&c=d%20e') }),
        ignoredOptions: ['-d'],
      });
    });
  });

  describe('method', () => {
    it.each([
      ['-X put', RequestMethod.PUT],
      ['--request=DELETE', RequestMethod.DELETE],
      ['-sXPATCH', RequestMethod.PATCH],
      ['-I', RequestMethod.HEAD],
      ['--head', RequestMethod.HEAD],
      ['-d a=1', RequestMethod.POST],
      ['-F a=1', RequestMethod.POST],
      ['-G -d a=1', RequestMethod.GET],
      ['-X GET -d a=1', RequestMethod.GET],
    ])('takes the method of %s', (options, method) => {
      expect(parseCurlCommand(`curl ${options} https://example.com`).request.method).toBe(method);
    });

    it('ignores a method that Trufos does not support', () => {
      const { request, ignoredOptions } = parseCurlCommand('curl -X PURGE https://example.com');

      expect(request.method).toBe(RequestMethod.GET);
      expect(ignoredOptions).toEqual(['-X PURGE']);
    });
  });

  describe('headers', () => {
    it('adds the headers', () => {
      const { request } = parseCurlCommand(
        `curl -H 'X-A: 1' --header 'X-B:   two words  ' -H 'X-Empty;' https://example.com`
      );

      expect(request.headers).toEqual([
        header('X-A', '1'),
        header('X-B', 'two words'),
        header('X-Empty', ''),
      ]);
    });

    it('disables the automatic headers that the command removes', () => {
      const { request } = parseCurlCommand(
        `curl -H 'User-Agent:' -H 'content-type:' -H 'X-Other:' https://example.com`
      );

      expect(request.headers).toEqual([]);
      expect(request.disabledHeaders).toEqual(['user-agent', 'content-type']);
    });

    it('ignores headers read from a file and headers without a colon', () => {
      const { request, ignoredOptions } = parseCurlCommand(
        `curl -H @headers.txt -H 'no colon' https://example.com`
      );

      expect(request.headers).toEqual([]);
      expect(ignoredOptions).toEqual(['-H']);
    });

    it('adds the user agent, the referer and the cookies', () => {
      const { request, ignoredOptions } = parseCurlCommand(
        `curl -A agent -e 'https://ref;auto' -b a=1 --cookie b=2 -b cookies.txt https://example.com`
      );

      expect(request.headers).toEqual([
        header('User-Agent', 'agent'),
        header('Referer', 'https://ref'),
        header('Cookie', 'a=1; b=2'),
      ]);
      // without "=", curl reads the cookies from a file
      expect(ignoredOptions).toEqual(['-b']);
    });
  });

  describe('body', () => {
    it('takes a text body with the content type of the command', () => {
      const result = parseCurlCommand(
        `curl -H 'Content-Type: application/json' -d '{"a":1}' https://example.com`
      );

      expect(result).toEqual({
        ...parsed({
          method: RequestMethod.POST,
          body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
        }),
        textBody: '{"a":1}',
      });
    });

    it('joins the data like curl and sends it as form-urlencoded by default', () => {
      const { request, textBody } = parseCurlCommand(
        `curl -d a=1 --data-ascii b=2 --data-raw @c --data-binary d https://example.com`
      );

      expect(textBody).toBe('a=1&b=2&@c&d');
      expect(request.body).toEqual({
        type: RequestBodyType.TEXT,
        mimeType: 'application/x-www-form-urlencoded',
      });
    });

    it('does not put & after empty data, like curl', () => {
      expect(parseCurlCommand(`curl -d '' -d a=1 https://example.com`).textBody).toBe('a=1');
    });

    it('sends JSON with --json, which also sets the content type and accepts JSON', () => {
      const result = parseCurlCommand(`curl --json '{"a":1}' https://example.com`);

      expect(result).toEqual({
        ...parsed({
          method: RequestMethod.POST,
          headers: [header('Accept', 'application/json')],
          body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
        }),
        textBody: '{"a":1}',
      });
    });

    it('joins the data of --json without & and keeps the headers that -H sets', () => {
      const { request, textBody } = parseCurlCommand(
        `curl -H 'Content-Type: application/vnd.api+json' -H 'Accept:' ` +
          `--json '{"a":' --json '1}' https://example.com`
      );

      expect(textBody).toBe('{"a":1}');
      expect(request.headers).toEqual([]);
      expect(request.body).toEqual({
        type: RequestBodyType.TEXT,
        mimeType: 'application/vnd.api+json',
      });
    });

    it('takes a JSON file as the body with --json', () => {
      const { request } = parseCurlCommand('curl --json @/tmp/body.json https://example.com');

      expect(request.headers).toEqual([header('Accept', 'application/json')]);
      expect(request.body).toEqual({
        type: RequestBodyType.FILE,
        filePath: '/tmp/body.json',
        fileName: 'body.json',
        mimeType: 'application/json',
      });
    });

    it('encodes the data of --data-urlencode like curl', () => {
      const { textBody, ignoredOptions } = parseCurlCommand(
        `curl --data-urlencode 'a b' --data-urlencode '=c&d' --data-urlencode "n=it's (x)*!" ` +
          `--data-urlencode m=a@b --data-urlencode @file.txt --data-urlencode name@file=x.txt ` +
          `https://example.com`
      );

      expect(textBody).toBe('a%20b&c%26d&n=it%27s%20%28x%29%2A%21&m=a%40b');
      expect(ignoredOptions).toEqual(['--data-urlencode']);
    });

    it('takes a file as the body if it is the only data', () => {
      const { request, textBody } = parseCurlCommand(
        `curl --data-binary @/tmp/data.bin -H 'Content-Type: image/png' https://example.com`
      );

      expect(textBody).toBeUndefined();
      expect(request.headers).toEqual([]);
      expect(request.body).toEqual({
        type: RequestBodyType.FILE,
        filePath: '/tmp/data.bin',
        fileName: 'data.bin',
        mimeType: 'image/png',
      });
    });

    it('takes the name of a file from a Windows path', () => {
      const { request } = parseCurlCommand(`curl -d '@C:\\Users\\me\\body.json' https://x`);

      expect(request.body).toMatchObject({
        filePath: 'C:\\Users\\me\\body.json',
        fileName: 'body.json',
      });
    });

    it('ignores files read from the standard input or sent together with other data', () => {
      expect(parseCurlCommand('curl -d @- https://example.com').ignoredOptions).toEqual(['-d']);

      const { textBody, ignoredOptions } = parseCurlCommand(
        'curl -d a=1 --data-binary @file https://example.com'
      );
      expect(textBody).toBe('a=1');
      expect(ignoredOptions).toEqual(['--data-binary']);
    });

    it('takes the fields of a form', () => {
      const { request } = parseCurlCommand(
        [
          'curl https://example.com',
          `-H 'Content-Type: multipart/form-data; boundary=x'`,
          `-F name=John`,
          `-F 'note= hello ;type=text/markdown'`,
          `-F 'avatar=@/img/me.png;type=image/png'`,
          `--form 'doc=@"/dir/a;b.pdf";filename="c.pdf"'`,
          `--form-string 'raw=@not-a-file;type=x'`,
        ].join(' ')
      );

      expect(request.method).toBe(RequestMethod.POST);
      expect(request.headers).toEqual([]);
      expect(request.body).toEqual({
        type: RequestBodyType.FORM_DATA,
        fields: [
          {
            key: 'name',
            isActive: true,
            value: { type: RequestBodyType.TEXT, text: 'John', mimeType: 'text/plain' },
          },
          {
            key: 'note',
            isActive: true,
            value: { type: RequestBodyType.TEXT, text: 'hello', mimeType: 'text/markdown' },
          },
          {
            key: 'avatar',
            isActive: true,
            value: {
              type: RequestBodyType.FILE,
              filePath: '/img/me.png',
              fileName: 'me.png',
              mimeType: 'image/png',
            },
          },
          {
            key: 'doc',
            isActive: true,
            value: { type: RequestBodyType.FILE, filePath: '/dir/a;b.pdf', fileName: 'c.pdf' },
          },
          {
            key: 'raw',
            isActive: true,
            value: {
              type: RequestBodyType.TEXT,
              text: '@not-a-file;type=x',
              mimeType: 'text/plain',
            },
          },
        ],
      });
    });

    it('ignores form fields that Trufos does not support', () => {
      const { request, ignoredOptions } = parseCurlCommand(
        `curl -F 'a=<file.txt' -F 'b=@one.txt,two.txt' -F c=@- -F a=1 https://example.com`
      );

      expect(request.body).toMatchObject({ fields: [{ key: 'a' }] });
      expect(ignoredOptions).toEqual(['-F']);
    });
  });

  describe('authorization', () => {
    it.each<[string, AuthorizationInformation]>([
      ['-u user:pa:ss', { type: AuthorizationType.BASIC, username: 'user', password: 'pa:ss' }],
      ['--basic --user user', { type: AuthorizationType.BASIC, username: 'user', password: '' }],
      [
        '--digest -u user:pass',
        { type: AuthorizationType.DIGEST, username: 'user', password: 'pass' },
      ],
    ])('takes the credentials of %s', (options, auth) => {
      const result = parseCurlCommand(`curl ${options} https://example.com`);

      expect(result).toEqual(parsed({ auth }));
    });

    it('takes the token of a Bearer Authorization header', () => {
      const { request } = parseCurlCommand(
        `curl -H 'Authorization: Bearer abc.def' https://example.com`
      );

      expect(request.auth).toEqual({ type: AuthorizationType.BEARER, token: 'abc.def' });
      expect(request.headers).toEqual([]);
    });

    it('keeps other Authorization headers and those sent together with credentials', () => {
      const custom = parseCurlCommand(`curl -H 'Authorization: Token abc' https://example.com`);
      const withUser = parseCurlCommand(
        `curl -u u:p -H 'Authorization: Bearer abc' https://example.com`
      );

      expect(custom.request.auth).toBeNull();
      expect(custom.request.headers).toEqual([header('Authorization', 'Token abc')]);
      expect(withUser.request.auth).toMatchObject({ type: AuthorizationType.BASIC });
      expect(withUser.request.headers).toEqual([header('Authorization', 'Bearer abc')]);
    });

    it.each([
      ['--oauth2-bearer', '--oauth2-bearer abc.def'],
      ['--oauth2-bearer instead of -u, like curl', '-u u:p --oauth2-bearer abc.def'],
    ])('takes the token of %s', (_, options) => {
      const result = parseCurlCommand(`curl ${options} https://example.com`);

      expect(result).toEqual(
        parsed({ auth: { type: AuthorizationType.BEARER, token: 'abc.def' } })
      );
    });
  });

  describe('options', () => {
    it('ignores the options that only change what curl prints or how it transfers', () => {
      const result = parseCurlCommand(
        `curl -sSLk --compressed -v -i -o out.json --no-progress-meter -w '%{http_code}' ` +
          `-m 10 --connect-timeout 5 --fail-with-body https://example.com`
      );

      expect(result).toEqual(parsed());
    });

    it('reports the other options that Trufos does not support and skips their values', () => {
      const result = parseCurlCommand(
        `curl --proxy http://proxy:8080 -x http://p --cert c.pem -4 --cacert ca.pem https://x.com`
      );

      expect(result).toEqual({
        ...parsed({ url: parseUrl('https://x.com') }),
        ignoredOptions: ['--proxy', '-x', '--cert', '-4', '--cacert'],
      });
    });

    it('reads values after = and from the rest of grouped short options', () => {
      const { request, textBody } = parseCurlCommand('curl --data=a=1 -sHX-A:1 https://x');

      expect(textBody).toBe('a=1');
      expect(request.headers).toEqual([header('X-A', '1')]);
    });

    it.each([
      ['--no-get', '-G --no-get -d a=1', { method: RequestMethod.POST }],
      ['--no-head', '-I --no-head', { method: RequestMethod.GET }],
      ['--no-digest', '--digest --no-digest -u u:p', { auth: { type: AuthorizationType.BASIC } }],
    ])('turns off an option with %s', (_, options, expected) => {
      const { request } = parseCurlCommand(`curl ${options} https://example.com`);

      expect(request).toMatchObject(expected);
    });

    it('reads every word after -- as a URL', () => {
      const { request, ignoredOptions } = parseCurlCommand(
        'curl -s -- https://example.com -not-an-option'
      );

      expect(request.url).toEqual(parseUrl('https://example.com'));
      expect(ignoredOptions).toEqual(['-not-an-option']);
    });
  });

  describe('errors', () => {
    it.each([
      ['wget https://example.com', 'The command does not start with curl.'],
      ['', 'The command does not start with curl.'],
      ['curl https://example.com -H', 'The option -H needs a value.'],
      ['curl -s', 'The command has no URL.'],
      ['curl -F novalue https://x', 'The form field "novalue" has no "=".'],
      [
        'curl -d a=1 -F b=2 https://x',
        'The command sends both data (-d) and a form (-F), which curl refuses.',
      ],
      [`curl 'https://example.com`, `The quote ' is not closed.`],
    ])('rejects %j', (command, description) => {
      expect(() => parseCurlCommand(command)).toThrow(invalidCommand(description));
    });

    it('accepts curl.exe', () => {
      expect(parseCurlCommand('curl.exe https://example.com')).toEqual(parsed());
    });
  });

  describe('commands copied from browsers', () => {
    /** The body of the request that the commands below were copied from. */
    const BODY =
      String.raw`{"name":"it's \"quoted\"","path":"C:\\dir","line":"a` +
      '\n' +
      String.raw`b","bang":"wow!"}`;

    // generated with the escape functions of Chrome's NetworkLogView.ts and Firefox's curl.js
    const CHROME_BASH = String.raw`curl --url 'https://example.com/api/items?q=a%20b&tag=\[x\]' \
  -H 'accept: */*' \
  -H 'content-type: application/json' \
  -H 'x-note: say "hi" & 100%' \
  -b 'session=abc; theme=dark' \
  --data-raw $'{"name":"it\'s \\"quoted\\"","path":"C:\\\\dir","line":"a\nb","bang":"wow\u0021"}'`;

    const CHROME_CMD = String.raw`curl --url ^"https://example.com/api/items?q=a^%^20b^&tag=^\[x^\]^" ^
  -H ^"accept: */*^" ^
  -H ^"content-type: application/json^" ^
  -H ^"x-note: say ^"^"hi^"^" ^& 100^%^" ^
  -b ^"session=abc; theme=dark^" ^
  --data-raw ^"^{^"^"name^"^":^"^"it's ^\^\^"^"quoted^\^\^"^"^"^",^"^"path^"^":^"^"C:^\^\^\^\dir^"^",^"^"line^"^":^"^"a^

b^"^",^"^"bang^"^":^"^"wow^!^"^"^}^"`;

    const FIREFOX_POSIX = String.raw`curl 'https://example.com/api/items?q=a%20b&tag=[x]' \
  --globoff \
  -X POST \
  -H 'accept: */*' \
  -H 'content-type: application/json' \
  -H 'x-note: say "hi" & 100%' \
  -H 'Cookie: session=abc; theme=dark' \
  --data-raw $'{"name":"it\'s \\"quoted\\"","path":"C:\\\\dir","line":"a\nb","bang":"wow\041"}'`;

    const FIREFOX_WINDOWS = String.raw`curl.exe ^"https://example.com/api/items?q=a^%^20b^&tag=^[x^]^" ^
  --globoff ^
  -X POST ^
  -H ^"accept: */*^" ^
  -H ^"content-type: application/json^" ^
  -H ^"x-note: say ^\^"hi^\^" ^& 100^%^" ^
  -H ^"Cookie: session=abc; theme=dark^" ^
  --data-raw ^"^{^\^"name^\^":^\^"it's ^\^\^\^"quoted^\^\^\^"^\^",^\^"path^\^":^\^"C:^\^\^\^\dir^\^",^\^"line^\^":^\^"a^

b^\^",^\^"bang^\^":^\^"wow^!^\^"^}^"`;

    it.each([
      ['Chrome (bash)', CHROME_BASH],
      ['Chrome (cmd)', CHROME_CMD],
      ['Firefox (POSIX)', FIREFOX_POSIX],
      ['Firefox (Windows)', FIREFOX_WINDOWS],
    ])('parses the command of %s', (_, command) => {
      expect(parseCurlCommand(command)).toEqual({
        ...parsed({
          url: parseUrl('https://example.com/api/items?q=a%20b&tag=[x]'),
          method: RequestMethod.POST,
          headers: [
            header('accept', '*/*'),
            header('x-note', 'say "hi" & 100%'),
            header('Cookie', 'session=abc; theme=dark'),
          ],
          body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
        }),
        textBody: BODY,
      });
    });
  });

  describe('round trip with buildCurlCommand()', () => {
    it.each<[string, Partial<TrufosRequest>, string?]>([
      [
        'the method and the query parameters',
        { method: RequestMethod.DELETE, url: parseUrl('http://localhost/path?a=1&b=two') },
      ],
      [
        'the headers',
        { headers: [header('X-Api-Key', `it's`), header('Accept', 'application/json')] },
      ],
      [
        'a text body',
        {
          method: RequestMethod.POST,
          body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
        },
        `{"name":"it's"}`,
      ],
      [
        'a file body',
        {
          method: RequestMethod.PUT,
          body: {
            type: RequestBodyType.FILE,
            filePath: `/dir/it's.bin`,
            fileName: `it's.bin`,
            mimeType: 'application/octet-stream',
          },
        },
      ],
      [
        'a form-data body',
        {
          method: RequestMethod.POST,
          body: {
            type: RequestBodyType.FORM_DATA,
            fields: [
              {
                key: 'name',
                isActive: true,
                value: { type: RequestBodyType.TEXT, text: '@not-a-file', mimeType: 'text/plain' },
              },
              {
                key: 'upload',
                isActive: true,
                value: {
                  type: RequestBodyType.FILE,
                  filePath: '/dir/a;b.png',
                  fileName: 'a.png',
                  mimeType: 'image/png',
                },
              },
            ],
          },
        },
      ],
      ['Basic auth', { auth: { type: AuthorizationType.BASIC, username: 'u', password: 'p:w' } }],
      ['Digest auth', { auth: { type: AuthorizationType.DIGEST, username: 'u', password: 'p' } }],
      ['Bearer auth', { auth: { type: AuthorizationType.BEARER, token: 't' } }],
      ['a HEAD request', { method: RequestMethod.HEAD }],
      ['a disabled User-Agent', { disabledHeaders: ['user-agent'] }],
    ])('keeps %s', async (_, changes, textBody) => {
      const request = makeRequest('r', 'col', { body: { type: RequestBodyType.NONE }, ...changes });
      const model = normalizeCollection(makeCollection('col', [request]));

      const command = await buildCurlCommand(model, request, {}, textBody);

      expect(parseCurlCommand(command)).toEqual({
        ...parsed({ url: parseUrl('http://localhost'), ...changes }),
        textBody,
      });
    });

    it('reads the command of an OAuth 2.0 request after the comment that leaves it out', async () => {
      const request = makeRequest('r', 'col', {
        body: { type: RequestBodyType.NONE },
        auth: {
          type: AuthorizationType.OAUTH2,
          method: OAuth2Method.CLIENT_CREDENTIALS,
          issuerUrl: '',
          clientId: 'id',
          clientSecret: 'secret',
          tokenUrl: 'http://localhost/token',
          scope: '',
          clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.BASIC_AUTH,
        },
      });
      const model = normalizeCollection(makeCollection('col', [request]));

      const command = await buildCurlCommand(model, request, {});

      expect(command).toMatch(/^# /);
      expect(parseCurlCommand(command)).toEqual(parsed({ url: parseUrl('http://localhost') }));
    });
  });
});
