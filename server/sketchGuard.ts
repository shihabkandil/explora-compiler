/**
 * The online compiler only builds plain Arduino programs. GCC can read files from the server's
 * disk while compiling (`#include "/any/file"`, `asm(".incbin ...")`), and the compile log and
 * the .hex go back to the user, so anything that names or reads a file is refused.
 *
 * Allowed preprocessor use: `#include <Library.h>` (a library header by name), #define / #undef,
 * #if / #ifdef / #ifndef / #elif / #else / #endif, #error / #warning. No inline assembly,
 * no _Pragma / #pragma, no token pasting (##, which could build `asm`), no raw strings.
 */

const NOT_ALLOWED = (what: string) => `${what[0].toUpperCase()}${what.slice(1)} isn't allowed in Playground programs.`;

const DIRECTIVES = new Set(['include', 'define', 'undef', 'if', 'ifdef', 'ifndef', 'elif', 'else', 'endif', 'error', 'warning']);
const HEADER = /^<[A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)*\.(?:h|hpp)>$/;
const BANNED_WORDS = /\b(?:asm|__asm|__asm__|_Pragma|__has_include|__has_include_next|incbin)\b/;
const MAX_SKETCH = 256 * 1024;

/**
 * Split the source into what the compiler sees as code: comments become spaces, string and
 * character literals become "" / ''. Returns null when the source can't be read safely
 * (an unfinished comment or literal).
 */
function lex(src: string): { code: string; withStrings: string } | null {
  let code = '';
  let withStrings = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      code += ' ';
      withStrings += ' ';
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) return null;
      const nl = src.slice(i, end + 2).replace(/[^\n]/g, '');
      code += ' ' + nl;
      withStrings += ' ' + nl;
      i = end + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\n') return null;
        j += src[j] === '\\' ? 2 : 1;
      }
      if (j >= src.length) return null;
      code += c + c;
      withStrings += src.slice(i, j + 1);
      i = j + 1;
    } else {
      code += c;
      withStrings += c;
      i++;
    }
  }
  return { code, withStrings };
}

/** Why this sketch may not be compiled, or null when it is fine. */
export function checkSketch(source: string): string | null {
  if (source.length > MAX_SKETCH) return NOT_ALLOWED('programs this large');
  // Line continuations are joined before anything else, exactly like the preprocessor does.
  const src = source.replace(/\\\r?\n/g, '');
  if (/\?\?[=/]/.test(src)) return NOT_ALLOWED('"??=" and "??/" trigraphs');
  if (/(?:^|[^A-Za-z0-9_])(?:u8|u|U|L)?R"/.test(src)) return NOT_ALLOWED('raw strings (R"...")');
  const lexed = lex(src);
  if (!lexed) return NOT_ALLOWED('an unfinished comment, string or character');
  const { code, withStrings } = lexed;
  if (/%:|<%|%>/.test(code)) return NOT_ALLOWED('digraphs (%: is another way to write #)');
  if (code.includes('##')) return NOT_ALLOWED('token pasting (##)');
  const banned = code.match(BANNED_WORDS);
  if (banned) return NOT_ALLOWED(`"${banned[0]}"`);

  const codeLines = code.split('\n');
  const fullLines = withStrings.split('\n');
  for (let n = 0; n < codeLines.length; n++) {
    const line = codeLines[n].trim();
    if (!line.startsWith('#')) {
      if (line.includes('#')) return NOT_ALLOWED('"#" outside a directive');
      continue;
    }
    const m = /^#\s*([A-Za-z_]\w*)?(.*)$/.exec(line)!;
    const name = m[1] ?? '';
    if (!name) continue; // a lone "#" is a null directive
    if (!DIRECTIVES.has(name)) return NOT_ALLOWED(`#${name}`);
    if (name === 'include') {
      const arg = /^#\s*include\s*(.*)$/.exec(fullLines[n].trim())?.[1].trim() ?? '';
      if (!HEADER.test(arg)) return NOT_ALLOWED(`#include ${arg.slice(0, 60)} (only library headers like <Servo.h>)`);
    } else if (name === 'define' && m[2].includes('#')) {
      return NOT_ALLOWED('"#" inside a #define');
    }
  }
  return null;
}
