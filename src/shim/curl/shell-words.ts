import { DisplayableError } from '../error/DisplayableError';

/** The characters that end a command in a POSIX shell, unless they are quoted or escaped. */
const POSIX_COMMAND_END = new Set([';', '&', '|', '<', '>', '\n']);

/** The characters that end a command in the Windows command prompt, unless they are escaped. */
const CMD_COMMAND_END = new Set(['&', '|', '<', '>', '\n']);

/** The characters that an ANSI-C quoted string `$'…'` escapes by a letter, e.g. `\n`. */
const ANSI_C_LETTER_ESCAPES: ReadonlyMap<string, string> = new Map([
  ['a', '\x07'],
  ['b', '\b'],
  ['e', '\x1b'],
  ['E', '\x1b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
  ['\\', '\\'],
  ["'", "'"],
  ['"', '"'],
  ['?', '?'],
]);

/** The escape sequences of an ANSI-C quoted string `$'…'`. Others keep their backslash. */
const ANSI_C_ESCAPE =
  /\\(?:([abeEfnrtv\\'"?])|([0-7]{1,3})|x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8}))/g;

/** Returns the error about a cURL command that cannot be read, e.g. because a quote is not closed. */
export function invalidCurlCommand(description: string): DisplayableError {
  return new DisplayableError(description, 'Invalid cURL Command');
}

/** Collects the words of a command, see {@link splitShellWords}. */
class WordCollector {
  readonly words: string[] = [];
  /** The word being read, or undefined between words. An empty quoted word is an empty string. */
  private word: string | undefined;

  append(text: string): void {
    this.word = (this.word ?? '') + text;
  }

  end(): void {
    if (this.word !== undefined) this.words.push(this.word);
    this.word = undefined;
  }

  /** Drops the word being read if it is the file descriptor of a redirection, e.g. `2` of `2>`. */
  dropFileDescriptor(): void {
    if (this.word !== undefined && /^\d+$/.test(this.word)) this.word = undefined;
  }

  /** Whether no word is being read, e.g. after whitespace. */
  get isBetweenWords(): boolean {
    return this.word === undefined;
  }

  /** Whether the command has no word yet, so a line break or an operator does not end it. */
  get isEmpty(): boolean {
    return this.word === undefined && this.words.length === 0;
  }
}

/**
 * Splits a command line into its words the way the shell does that runs it. A command for the
 * Windows command prompt, as browsers copy it with "Copy as cURL (cmd)", is recognized by the `^`
 * escapes of its first line; any other command is read like a POSIX shell (bash, zsh) reads it. Line continuations,
 * including the backtick of PowerShell, are removed. Only the first command is read: it ends at the
 * first line break, `&`, `|`, `<` or `>` (and `;` in a POSIX shell) that is neither quoted nor
 * escaped. Variables are not expanded but kept as they are written.
 * @param command the command line
 * @returns the words, the program first
 * @throws {DisplayableError} if a quote is not closed
 */
export function splitShellWords(command: string): string[] {
  const text = command.replace(/\r\n?/g, '\n');
  return isCmdSyntax(text) ? splitCmdWords(text) : splitPosixWords(text);
}

/**
 * Whether a command is written for the Windows command prompt, judged by its first line: browsers
 * quote the first argument after the program with `^"`, and a command over several lines ends them
 * with `^`. A `^` elsewhere, e.g. in a quoted value of a POSIX command, is no sign of it.
 */
function isCmdSyntax(text: string): boolean {
  const firstLine = text.trimStart().split('\n', 1)[0];
  return /^\S+\s+(--url\s+)?\^"/.test(firstLine) || /\s\^$/.test(firstLine);
}

/**
 * Splits a command for a POSIX shell into its words. Single quotes keep everything as it is, double
 * quotes only resolve the escapes of `"`, `\`, `$` and the backtick, and `$'…'` resolves the ANSI-C
 * escapes, e.g. `\n`. `#` at the start of a word comments out the rest of its line.
 */
function splitPosixWords(text: string): string[] {
  const words = new WordCollector();
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' || c === '`') {
      // a line continuation, also with blanks before the line break, which are easily copied along
      const continuation = /^[ \t]*\n/.exec(text.slice(i + 1));
      if (continuation != null) {
        i += 1 + continuation[0].length;
      } else if (c === '\\') {
        if (i + 1 < text.length) words.append(text[i + 1]);
        i += 2;
      } else {
        words.append(c);
        i++;
      }
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) throw invalidCurlCommand("The quote ' is not closed.");
      words.append(text.slice(i + 1, end));
      i = end + 1;
    } else if (c === '$' && text[i + 1] === "'") {
      i = readAnsiCQuoted(text, i + 2, words);
    } else if (c === '"') {
      i = readDoubleQuoted(text, i + 1, words);
    } else if (c === '#' && words.isBetweenWords) {
      // the line break after the comment ends the command, unless the comment comes before it
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
    } else if (c === ' ' || c === '\t') {
      words.end();
      i++;
    } else if (POSIX_COMMAND_END.has(c)) {
      if (c === '<' || c === '>') words.dropFileDescriptor();
      words.end();
      if (!words.isEmpty) break;
      i++;
    } else {
      words.append(c);
      i++;
    }
  }
  words.end();
  return words.words;
}

/**
 * Reads the rest of an ANSI-C quoted string `$'…'`.
 * @param text the command
 * @param start the index after the opening `$'`
 * @param words receives the content
 * @returns the index after the closing quote
 */
function readAnsiCQuoted(text: string, start: number, words: WordCollector): number {
  let end = start;
  while (end < text.length && text[end] !== "'") end += text[end] === '\\' ? 2 : 1;
  if (end >= text.length) throw invalidCurlCommand("The quote $' is not closed.");
  words.append(
    text
      .slice(start, end)
      .replace(
        ANSI_C_ESCAPE,
        (escape, letter?: string, octal?: string, hex2?: string, hex4?: string, hex8?: string) => {
          if (letter != null) return ANSI_C_LETTER_ESCAPES.get(letter) ?? escape;
          if (octal != null) return String.fromCharCode(parseInt(octal, 8) & 0xff);
          const codePoint = parseInt(hex2 ?? hex4 ?? hex8 ?? '', 16);
          return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : escape;
        }
      )
  );
  return end + 1;
}

/**
 * Reads the rest of a double quoted string. A backslash only escapes `"`, `\`, `$`, the backtick
 * and a line break, which it removes.
 * @param text the command
 * @param start the index after the opening quote
 * @param words receives the content
 * @returns the index after the closing quote
 */
function readDoubleQuoted(text: string, start: number, words: WordCollector): number {
  let content = '';
  let i = start;
  for (;;) {
    if (i >= text.length) throw invalidCurlCommand('The quote " is not closed.');
    const c = text[i];
    if (c === '"') break;
    const next = text[i + 1];
    if (c === '\\' && next === '\n') {
      i += 2;
    } else if (c === '\\' && next != null && '"\\$`'.includes(next)) {
      content += next;
      i += 2;
    } else {
      content += c;
      i++;
    }
  }
  words.append(content);
  return i + 1;
}

/**
 * Splits a command for the Windows command prompt into its words. Like there, the command prompt
 * resolves its `^` escapes first, and the program then splits the command line into its arguments.
 */
function splitCmdWords(text: string): string[] {
  return splitArguments(readCmdCommandLine(text));
}

/**
 * Reads the command line that the command prompt passes to the program. Outside double quotes, `^`
 * escapes the next character, also `"`, which then does not start a quoted string. `^` before a
 * line break continues the command on the next line and escapes its first character, which is how
 * browsers keep line breaks in a value.
 */
function readCmdCommandLine(text: string): string {
  let line = '';
  let isQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isQuoted) {
      // the command prompt ends the command at the line break, the quote stays open
      if (c === '\n') break;
      if (c === '"') isQuoted = false;
      line += c;
    } else if (c === '^') {
      if (text[i + 1] === '\n') i++;
      i++;
      line += text[i] ?? '';
    } else if (CMD_COMMAND_END.has(c)) {
      if (line.trim() !== '') {
        // the handle of a redirection like `2>nul` is no part of the command
        if (c === '<' || c === '>') line = line.replace(/(\s)\d$/, '$1');
        break;
      }
    } else {
      if (c === '"') isQuoted = true;
      line += c;
    }
  }
  return line;
}

/**
 * Splits a command line into arguments the way browsers write them when they copy a command for the
 * Windows command prompt. Whitespace separates them outside double quotes. Within them, `""` is a
 * quote (Chrome). A backslash escapes a quote (Firefox) or another backslash: browsers double every
 * backslash, even those that the C runtime of the program would keep as they are.
 * @throws {DisplayableError} if a quote is not closed
 */
function splitArguments(line: string): string[] {
  const words = new WordCollector();
  let isQuoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const next = line[i + 1];
    if (c === '\\' && (next === '\\' || next === '"')) {
      words.append(next);
      i++;
    } else if (c === '"') {
      if (isQuoted && line[i + 1] === '"') {
        words.append('"');
        i++;
      } else {
        isQuoted = !isQuoted;
        words.append('');
      }
    } else if (!isQuoted && /\s/.test(c)) {
      words.end();
    } else {
      words.append(c);
    }
  }
  if (isQuoted) throw invalidCurlCommand('The quote " is not closed.');
  words.end();
  return words.words;
}
