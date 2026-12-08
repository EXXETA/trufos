import { z } from 'zod';
import { AutomaticHeaderKey, type RequestChanges } from '../collection-model';
import { JSON_MIME_TYPE, TEXT_MIME_TYPE } from '../mime-type';
import { AuthorizationInformation, AuthorizationType } from '../objects/auth';
import { normalizeHeaderKey, TrufosHeader } from '../objects/headers';
import { FormDataBody, RequestBody, RequestBodyType } from '../objects/request';
import { RequestMethod } from '../objects/request-method';
import { parseUrl } from '../objects/url';
import { OPTIONS_WITH_VALUE, SHORT_OPTIONS, SILENT_OPTIONS } from './curl-options';
import { invalidCurlCommand, splitShellWords } from './shell-words';

/** A request parsed from a cURL command, see {@link parseCurlCommand}. */
export interface ParsedCurlCommand {
  /** The parts of the request. All of them are set, so they replace those of a request. */
  request: Required<RequestChanges>;
  /** The content of the text body, if the request has one. */
  textBody?: string;
  /** The options of the command that Trufos does not support and ignored, as they are written. */
  ignoredOptions: string[];
}

/** The program of a cURL command. Firefox copies commands for Windows as `curl.exe`. */
const CURL_PROGRAM = /^curl(\.exe)?$/i;

/**
 * The automatic headers that curl sets itself. A command blanks one out, e.g. `-H 'User-Agent:'`,
 * so curl does not send it, which is how a request that disables it is written as a command.
 */
export const CURL_DEFAULT_HEADERS: ReadonlySet<string> = new Set([
  AutomaticHeaderKey.CONTENT_TYPE,
  AutomaticHeaderKey.USER_AGENT,
]);

type FormField = FormDataBody['fields'][number];

/** An option of a command, with its value if it takes one. A URL is a `url` option. */
interface CurlOption {
  /** The long name of the option, without `--`. */
  name: string;
  /** The option as it is written in the command, e.g. `-X`. */
  written: string;
  value?: string;
  /** Whether the option is turned off with the `--no-` prefix, e.g. `--no-digest`. */
  isNegated?: boolean;
}

/**
 * A value of a data option, e.g. `-d`: text, or a file whose content is sent. Curl joins texts with
 * `&`, but not those of `--json`.
 */
type DataValue = { text: string; isJson: boolean } | { filePath: string; option: string };

/** What the options of a command say about the request, see {@link collectParts}. */
interface CommandParts {
  urls: string[];
  /** The `-X` option, if the command has one, and its value. */
  method?: { written: string; value: string };
  isHead: boolean;
  isGet: boolean;
  isDigest: boolean;
  isGlobOff: boolean;
  /** Whether the command sends data with `--json`, which implies the JSON headers. */
  isJson: boolean;
  user?: string;
  /** The token of `--oauth2-bearer`. */
  bearerToken?: string;
  headers: TrufosHeader[];
  /** The normalized keys of the headers that `-H` sends or removes. */
  headerKeys: Set<string>;
  /** The normalized keys of the automatic headers that the command stops curl from sending. */
  disabledHeaders: string[];
  cookies: string[];
  data: DataValue[];
  fields: FormField[];
  /** The options that Trufos does not support, as they are written. */
  ignored: Set<string>;
}

/** A part of a form field value, see {@link readFormPart}. */
interface FormPart {
  data: string;
  type?: string;
  filename?: string;
  /** The character after the part, e.g. `,` before another file, or empty at the end. */
  separator: string;
}

/** The authorization of a request, see {@link readAuthorization}. */
interface ParsedAuthorization {
  auth: AuthorizationInformation | null;
  /** The normalized key of the header that the authorization takes over, so it is not sent. */
  takenHeader?: string;
}

/** The body of a request, see {@link readBody}. */
interface ParsedBody {
  body: RequestBody;
  /** The content of the text body, if the request has one. */
  textBody?: string;
  /** The normalized key of the content type header that the body takes over, so it is not sent. */
  takenHeader?: string;
}

/**
 * Whether a text is a cURL command rather than a URL: its first word is curl, followed by whitespace,
 * which a URL cannot contain. Comment lines before the command are skipped, like the one that
 * Trufos writes before a command that leaves out the authorization.
 */
export function isCurlCommand(text: string): boolean {
  const [program, ...rest] = text.replace(/^(\s*#.*\n)*\s*/, '').split(/\s/, 2);
  return rest.length > 0 && CURL_PROGRAM.test(program);
}

/**
 * Parses a cURL command into the parts of a request. The command is split into words like the shell
 * would, see {@link splitShellWords}. Options that only change what curl prints or how it transfers,
 * e.g. `-s` or `-L`, are ignored; other options that Trufos does not support are listed in the
 * result. Files that the command sends are referenced by their path, not read.
 * @param command the command, starting with `curl` or `curl.exe`
 * @returns the parts of the request, see {@link ParsedCurlCommand}
 * @throws {DisplayableError} if the command cannot be parsed, e.g. because a quote is not closed
 */
export function parseCurlCommand(command: string): ParsedCurlCommand {
  const [program, ...args] = splitShellWords(command);
  if (program == null || !CURL_PROGRAM.test(program)) {
    throw invalidCurlCommand('The command does not start with curl.');
  }
  const parts = collectParts(readOptions(args));
  if (parts.data.length > 0 && parts.fields.length > 0) {
    throw invalidCurlCommand(
      'The command sends both data (-d) and a form (-F), which curl refuses.'
    );
  }
  const [url, ...moreUrls] = parts.urls;
  if (url == null) throw invalidCurlCommand('The command has no URL.');
  for (const moreUrl of moreUrls) parts.ignored.add(moreUrl);

  const method = readMethod(parts);
  const { auth, takenHeader: authHeader } = readAuthorization(parts);
  const data = readData(parts);
  const { body, textBody, takenHeader: bodyHeader } = readBody(parts, data);

  // the authorization and the body replace the headers they are read from
  const headers = parts.headers.filter(({ key }) => {
    const normalizedKey = normalizeHeaderKey(key);
    return normalizedKey !== authHeader && normalizedKey !== bodyHeader;
  });
  if (parts.cookies.length > 0) headers.push(header('Cookie', parts.cookies.join('; ')));
  // like curl, --json only adds the headers that -H does not set
  if (parts.isJson && !parts.headerKeys.has('accept')) {
    headers.push(header('Accept', JSON_MIME_TYPE));
  }

  let fullUrl = parts.isGlobOff ? url : url.replace(/\\([[\]{}])/g, '$1');
  if (parts.isGet && data != null && 'text' in data) {
    fullUrl += `${fullUrl.includes('?') ? '&' : '?'}${data.text}`;
  }

  return {
    request: {
      url: parseUrl(fullUrl),
      method,
      headers,
      body,
      auth,
      disabledHeaders: parts.disabledHeaders.length > 0 ? parts.disabledHeaders : null,
    },
    textBody,
    ignoredOptions: [...parts.ignored],
  };
}

/**
 * Reads the options and URLs of a command like curl does. Short options can be grouped (`-sS`) and
 * take their value from the rest of the word (`-XPOST`) or from the next word; long options take it
 * after `=` (`--request=POST`) or from the next word. The `--no-` prefix turns an option off and
 * the `--expand-` prefix is dropped. Every word that is no option is a URL, as is every word after
 * `--`.
 * @throws {DisplayableError} if an option misses its value
 */
function readOptions(args: string[]): CurlOption[] {
  const options: CurlOption[] = [];
  let hasOptions = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const nextValue = (written: string): string => {
      if (i + 1 >= args.length) throw invalidCurlCommand(`The option ${written} needs a value.`);
      return args[++i];
    };

    if (hasOptions && arg === '--') {
      hasOptions = false;
    } else if (hasOptions && arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const written = equals === -1 ? arg : arg.slice(0, equals);
      const name = written.slice(2).replace(/^(no|expand)-/, '');
      let value: string | undefined;
      if (OPTIONS_WITH_VALUE.has(name)) {
        value = equals === -1 ? nextValue(written) : arg.slice(equals + 1);
      }
      options.push({ name, written, value, isNegated: written.startsWith('--no-') });
    } else if (hasOptions && arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const written = `-${arg[j]}`;
        const name = SHORT_OPTIONS.get(arg[j]) ?? written;
        if (OPTIONS_WITH_VALUE.has(name)) {
          const value = j + 1 < arg.length ? arg.slice(j + 1) : nextValue(written);
          options.push({ name, written, value });
          break;
        }
        options.push({ name, written });
      }
    } else {
      options.push({ name: 'url', written: arg, value: arg });
    }
  }
  return options;
}

/** Collects what the options of a command say about the request, in the order they are given. */
function collectParts(options: CurlOption[]): CommandParts {
  const parts: CommandParts = {
    urls: [],
    isHead: false,
    isGet: false,
    isDigest: false,
    isGlobOff: false,
    isJson: false,
    headers: [],
    headerKeys: new Set(),
    disabledHeaders: [],
    cookies: [],
    data: [],
    fields: [],
    ignored: new Set(),
  };

  for (const option of options) {
    const { name, written, value = '', isNegated = false } = option;
    let isSupported = true;
    switch (name) {
      case 'url':
        parts.urls.push(value);
        break;
      case 'request':
        parts.method = { written, value };
        break;
      case 'head':
        parts.isHead = !isNegated;
        break;
      case 'get':
        parts.isGet = !isNegated;
        break;
      case 'basic':
        // the default
        break;
      case 'digest':
        parts.isDigest = !isNegated;
        break;
      case 'globoff':
        parts.isGlobOff = !isNegated;
        break;
      case 'user':
        parts.user = value;
        break;
      case 'oauth2-bearer':
        parts.bearerToken = value;
        break;
      case 'header':
        isSupported = readHeader(value, parts);
        break;
      case 'user-agent':
        parts.headers.push(header('User-Agent', value));
        break;
      case 'referer': {
        // `;auto` lets curl set the referer when it follows a redirect
        const referer = value.replace(/;auto$/, '');
        if (referer !== '') parts.headers.push(header('Referer', referer));
        break;
      }
      case 'cookie':
        // without `=`, curl reads the cookies from a file
        isSupported = value.includes('=');
        if (isSupported) parts.cookies.push(value);
        break;
      case 'data':
      case 'data-ascii':
      case 'data-binary':
      case 'json': {
        const isJson = name === 'json';
        parts.isJson ||= isJson;
        parts.data.push(
          value.startsWith('@')
            ? { filePath: value.slice(1), option: written }
            : { text: value, isJson }
        );
        break;
      }
      case 'data-raw':
        parts.data.push({ text: value, isJson: false });
        break;
      case 'data-urlencode': {
        const text = urlEncodeData(value);
        isSupported = text != null;
        if (text != null) parts.data.push({ text, isJson: false });
        break;
      }
      case 'form':
      case 'form-string': {
        const field = readFormField(value, name === 'form-string');
        isSupported = field != null;
        if (field != null) parts.fields.push(field);
        break;
      }
      default:
        isSupported = SILENT_OPTIONS.has(name);
    }
    if (!isSupported) parts.ignored.add(written);
  }
  return parts;
}

function header(key: string, value: string): TrufosHeader {
  return { key, value, isActive: true };
}

/**
 * Reads a header option like curl: `Name: value` sends a header and `Name;` one without value.
 * `Name:` stops curl from sending a header of its own, which matters for the automatic headers that
 * a request can disable.
 * @returns false if Trufos does not support the header, e.g. one read from a file
 */
function readHeader(value: string, parts: CommandParts): boolean {
  const colon = value.indexOf(':');
  if (value.startsWith('@') || colon === 0 || (colon === -1 && !value.endsWith(';'))) return false;
  if (colon === -1) {
    const key = value.slice(0, -1).trim();
    parts.headerKeys.add(normalizeHeaderKey(key));
    parts.headers.push(header(key, ''));
    return true;
  }

  const key = value.slice(0, colon).trim();
  parts.headerKeys.add(normalizeHeaderKey(key));
  const headerValue = value.slice(colon + 1).trim();
  if (headerValue !== '') {
    parts.headers.push(header(key, headerValue));
  } else if (CURL_DEFAULT_HEADERS.has(normalizeHeaderKey(key))) {
    parts.disabledHeaders.push(normalizeHeaderKey(key));
  }
  return true;
}

/** Returns the value of the last header with the given normalized key. */
function findHeader(headers: TrufosHeader[], key: string): string | undefined {
  return headers.findLast((header) => normalizeHeaderKey(header.key) === key)?.value;
}

/**
 * Reads the data of a command. A file is only supported as the only data, as Trufos cannot send a
 * file together with text; otherwise, or if it is read from the standard input, it is ignored.
 * @returns the texts joined like curl joins them, or the file, or undefined if there is no data
 */
function readData(parts: CommandParts): DataValue | undefined {
  let text: string | undefined;
  for (const value of parts.data) {
    if ('text' in value) {
      // like curl, `&` separates a text from the data before it, unless there is none or it is JSON
      const joined = text ?? '';
      text = joined === '' || value.isJson ? joined + value.text : `${joined}&${value.text}`;
    } else if (value.filePath !== '-' && parts.data.length === 1 && !parts.isGet) {
      return value;
    } else {
      parts.ignored.add(value.option);
    }
  }
  return text == null ? undefined : { text, isJson: parts.isJson };
}

/**
 * Returns the body of the request: the data, unless `-G` sends it in the query, or the fields of a
 * form. The data is sent with the content type of the command, which the body takes over. The HTTP
 * client sets the content type of form data, including its boundary, so the body takes over a
 * `multipart/form-data` one.
 */
function readBody(parts: CommandParts, data: DataValue | undefined): ParsedBody {
  const contentType = findHeader(parts.headers, AutomaticHeaderKey.CONTENT_TYPE);
  const takenHeader = AutomaticHeaderKey.CONTENT_TYPE;
  if (parts.fields.length > 0) {
    const body: RequestBody = { type: RequestBodyType.FORM_DATA, fields: parts.fields };
    return /^multipart\/form-data\b/i.test(contentType ?? '') ? { body, takenHeader } : { body };
  }
  if (data == null || parts.isGet) return { body: { type: RequestBodyType.NONE } };

  // the content type that curl sends data with if the command does not set one
  const mimeType =
    contentType ?? (parts.isJson ? JSON_MIME_TYPE : 'application/x-www-form-urlencoded');
  if ('text' in data) {
    return { body: { type: RequestBodyType.TEXT, mimeType }, textBody: data.text, takenHeader };
  }
  const { filePath } = data;
  return {
    body: { type: RequestBodyType.FILE, filePath, fileName: getFileName(filePath), mimeType },
    takenHeader,
  };
}

/**
 * Encodes the value of `--data-urlencode` like curl, which looks for the first `=` or `@`:
 * `content` and `=content` send the encoded content, `name=content` the name and the encoded
 * content.
 * @returns the data, or undefined if it is read from a file (`@path` or `name@path`)
 */
function urlEncodeData(value: string): string | undefined {
  const separator = /[=@]/.exec(value);
  if (separator == null) return urlEncode(value);
  if (separator[0] === '@') return undefined;
  const name = value.slice(0, separator.index);
  const content = urlEncode(value.slice(separator.index + 1));
  return name === '' ? content : `${name}=${content}`;
}

/** URL-encodes a text like curl: everything except letters, digits and `-._~`. */
function urlEncode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Reads the value of a form option like curl does (`src/tool_formparse.c`): `name=text` is a text
 * field and `name=@path` a file field. Both may be followed by `;type=…`, files also by
 * `;filename=…`; a value that contains `;` or `,` is quoted. `--form-string` takes the value as it
 * is.
 * @param value the value of the option
 * @param isLiteral whether the value is taken as it is
 * @returns the field, or undefined if Trufos does not support it, e.g. text read from a file
 * (`name=<path`), several files or nested parts
 * @throws {DisplayableError} if the value has no `=`
 */
function readFormField(value: string, isLiteral: boolean): FormField | undefined {
  const equals = value.indexOf('=');
  if (equals === -1) throw invalidCurlCommand(`The form field "${value}" has no "=".`);
  const key = value.slice(0, equals);
  const content = value.slice(equals + 1);
  if (isLiteral) {
    return {
      key,
      isActive: true,
      value: { type: RequestBodyType.TEXT, text: content, mimeType: TEXT_MIME_TYPE },
    };
  }
  if (/^[<()]/.test(content)) return undefined;

  if (content.startsWith('@')) {
    const { data, type, filename, separator } = readFormPart(content.slice(1), ',');
    if (separator === ',' || data === '-') return undefined;
    return {
      key,
      isActive: true,
      value: {
        type: RequestBodyType.FILE,
        filePath: data,
        fileName: filename ?? getFileName(data),
        mimeType: type,
      },
    };
  }

  const { data, type } = readFormPart(content, '');
  return {
    key,
    isActive: true,
    value: {
      type: RequestBodyType.TEXT,
      text: data,
      mimeType: type ?? TEXT_MIME_TYPE,
    },
  };
}

/**
 * Reads a part of a form field value: its data, followed by parameters like `;type=…`. Parameters
 * other than the type and the file name are skipped.
 * @param text the value, without the name of the field and a leading `@`
 * @param endChar the character that ends the part besides the end of the text, `,` for files
 */
function readFormPart(text: string, endChar: string): FormPart {
  const data = readFormWord(text, skipBlanks(text, 0), endChar);
  const part: FormPart = { data: data.word, separator: '' };
  let i = data.end;
  while (text[i] === ';') {
    i = skipBlanks(text, i + 1);
    const parameter = text.slice(i).toLowerCase();
    if (parameter.startsWith('type=')) {
      const start = skipBlanks(text, i + 'type='.length);
      part.type = /^[^()<>@,;:\\"[\]?=\r\n ]*/.exec(text.slice(start))?.[0];
      i = findFormSeparator(text, start, endChar);
    } else if (parameter.startsWith('filename=')) {
      const filename = readFormWord(text, skipBlanks(text, i + 'filename='.length), endChar);
      part.filename = filename.word;
      i = filename.end;
    } else {
      i = readFormWord(text, i, endChar).end;
    }
  }
  part.separator = text[i] ?? '';
  return part;
}

/**
 * Reads a word of a form field value: a quoted one, in which `\` escapes `"` and `\`, or one that
 * ends before the next `;` or the end character, without its trailing blanks. Like curl, a word
 * whose quote is not closed is read as if it was not quoted.
 * @returns the word and the index of the character after it
 */
function readFormWord(text: string, start: number, endChar: string): { word: string; end: number } {
  if (text[start] === '"') {
    let word = '';
    for (let i = start + 1; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && (text[i + 1] === '\\' || text[i + 1] === '"')) {
        word += text[++i];
      } else if (c === '"') {
        // curl ignores anything between the quote and the next separator
        return { word, end: findFormSeparator(text, i + 1, endChar) };
      } else {
        word += c;
      }
    }
  }
  const end = findFormSeparator(text, start, endChar);
  return { word: text.slice(start, end).replace(/[ \t]+$/, ''), end };
}

/** Returns the index of the next `;` or end character, or the length of the text. */
function findFormSeparator(text: string, start: number, endChar: string): number {
  let i = start;
  while (i < text.length && text[i] !== ';' && text[i] !== endChar) i++;
  return i;
}

function skipBlanks(text: string, start: number): number {
  let i = start;
  while (text[i] === ' ' || text[i] === '\t') i++;
  return i;
}

/** Returns the name of a file from its path, which may use `/` or `\` as separator. */
function getFileName(filePath: string): string {
  return filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1);
}

/**
 * Returns the method of the request: the one of `-X`, or the one curl uses without it. A method
 * that Trufos does not support is ignored.
 */
function readMethod(parts: CommandParts): RequestMethod {
  let inferred = RequestMethod.GET;
  if (parts.isHead) inferred = RequestMethod.HEAD;
  else if (!parts.isGet && (parts.data.length > 0 || parts.fields.length > 0)) {
    inferred = RequestMethod.POST;
  }
  if (parts.method == null) return inferred;

  const method = z.enum(RequestMethod).safeParse(parts.method.value.toUpperCase());
  if (method.success) return method.data;
  parts.ignored.add(`${parts.method.written} ${parts.method.value}`);
  return inferred;
}

/**
 * Returns the authorization of the request: the token of `--oauth2-bearer`, which curl sends
 * instead of the credentials of `-u`, the credentials of `-u`, or the token of an
 * `Authorization: Bearer …` header, which the authorization takes over.
 */
function readAuthorization(parts: CommandParts): ParsedAuthorization {
  if (parts.bearerToken != null) {
    return { auth: { type: AuthorizationType.BEARER, token: parts.bearerToken } };
  }
  if (parts.user != null) {
    const colon = parts.user.indexOf(':');
    return {
      auth: {
        type: parts.isDigest ? AuthorizationType.DIGEST : AuthorizationType.BASIC,
        username: colon === -1 ? parts.user : parts.user.slice(0, colon),
        password: colon === -1 ? '' : parts.user.slice(colon + 1),
      },
    };
  }
  const bearer = /^Bearer\s+(\S.*)$/i.exec(
    findHeader(parts.headers, AutomaticHeaderKey.AUTHORIZATION) ?? ''
  );
  if (bearer == null) return { auth: null };
  return {
    auth: { type: AuthorizationType.BEARER, token: bearer[1] },
    takenHeader: AutomaticHeaderKey.AUTHORIZATION,
  };
}
