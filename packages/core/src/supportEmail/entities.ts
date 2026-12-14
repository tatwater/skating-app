/**
 * HTML character references, decoded for {@link emailText}: a sane named set and every numeric
 * reference, as a browser would show them. Applied to text only after every tag is gone, so a
 * decoded `&lt;` is a character and never a tag.
 */

/** The named references email actually carries: markup's five, spaces, typography, Latin-1 letters. */
const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  lsaquo: '‹',
  rsaquo: '›',
  hellip: '…',
  bull: '•',
  middot: '·',
  prime: '′',
  Prime: '″',
  dagger: '†',
  Dagger: '‡',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  micro: 'µ',
  para: '¶',
  sect: '§',
  cent: '¢',
  pound: '£',
  euro: '€',
  yen: '¥',
  iexcl: '¡',
  iquest: '¿',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  Agrave: 'À',
  Aacute: 'Á',
  Acirc: 'Â',
  Atilde: 'Ã',
  Auml: 'Ä',
  Aring: 'Å',
  AElig: 'Æ',
  Ccedil: 'Ç',
  Egrave: 'È',
  Eacute: 'É',
  Ecirc: 'Ê',
  Euml: 'Ë',
  Igrave: 'Ì',
  Iacute: 'Í',
  Icirc: 'Î',
  Iuml: 'Ï',
  ETH: 'Ð',
  Ntilde: 'Ñ',
  Ograve: 'Ò',
  Oacute: 'Ó',
  Ocirc: 'Ô',
  Otilde: 'Õ',
  Ouml: 'Ö',
  Oslash: 'Ø',
  Ugrave: 'Ù',
  Uacute: 'Ú',
  Ucirc: 'Û',
  Uuml: 'Ü',
  Yacute: 'Ý',
  THORN: 'Þ',
  szlig: 'ß',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  atilde: 'ã',
  auml: 'ä',
  aring: 'å',
  aelig: 'æ',
  ccedil: 'ç',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  euml: 'ë',
  igrave: 'ì',
  iacute: 'í',
  icirc: 'î',
  iuml: 'ï',
  eth: 'ð',
  ntilde: 'ñ',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  otilde: 'õ',
  ouml: 'ö',
  oslash: 'ø',
  ugrave: 'ù',
  uacute: 'ú',
  ucirc: 'û',
  uuml: 'ü',
  yacute: 'ý',
  thorn: 'þ',
  yuml: 'ÿ',
};

/** The longest name above, so a lookahead for `;` is bounded. */
const LONGEST_NAME = 6;

/**
 * What a browser shows for `&#128;`–`&#159;`: Windows-1252's characters, since a mail program that
 * wrote those numbers meant them (Word's curly quotes are `&#146;`). The five holes are dropped.
 */
const WINDOWS_1252: Readonly<Record<number, number>> = {
  128: 0x20ac,
  130: 0x201a,
  131: 0x0192,
  132: 0x201e,
  133: 0x2026,
  134: 0x2020,
  135: 0x2021,
  136: 0x02c6,
  137: 0x2030,
  138: 0x0160,
  139: 0x2039,
  140: 0x0152,
  142: 0x017d,
  145: 0x2018,
  146: 0x2019,
  147: 0x201c,
  148: 0x201d,
  149: 0x2022,
  150: 0x2013,
  151: 0x2014,
  152: 0x02dc,
  153: 0x2122,
  154: 0x0161,
  155: 0x203a,
  156: 0x0153,
  158: 0x017e,
  159: 0x0178,
};

/** The largest code point; past it a reference names nothing. */
const MAX_CODE_POINT = 0x10ffff;

/**
 * What a numeric reference's value shows as: a control character (C0, DEL, an unmapped C1), a
 * surrogate, zero or anything past U+10FFFF is dropped.
 */
function fromCodePoint(n: number): string {
  if (n >= 0x80 && n <= 0x9f) {
    const mapped = WINDOWS_1252[n];
    return mapped === undefined ? '' : String.fromCodePoint(mapped);
  }
  if (n < 0x20 || n === 0x7f || (n >= 0xd800 && n <= 0xdfff) || n > MAX_CODE_POINT) return '';
  return String.fromCodePoint(n);
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function hexValue(c: number): number {
  if (isDigit(c)) return c - 0x30;
  const lower = c | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : -1;
}

function isAsciiAlnum(c: number): boolean {
  const lower = c | 0x20;
  return isDigit(c) || (lower >= 0x61 && lower <= 0x7a);
}

/**
 * `text` with its character references decoded, in one linear pass. A named reference needs its `;`
 * and must be in the set above, else it is left as typed; a numeric one (`&#39;`, `&#x2019;`) may
 * omit its `;`, as browsers allow.
 */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  let out = '';
  let i = 0;
  for (;;) {
    const amp = text.indexOf('&', i);
    if (amp < 0) break;
    out += text.slice(i, amp);
    i = amp + 1;
    if (text.charCodeAt(i) === 0x23) {
      // `&#…`
      let j = i + 1;
      const hex = (text.charCodeAt(j) | 0x20) === 0x78;
      if (hex) j++;
      const start = j;
      let value = 0;
      for (;;) {
        const c = text.charCodeAt(j);
        const d = hex ? hexValue(c) : isDigit(c) ? c - 0x30 : -1;
        if (d < 0) break;
        value = Math.min(value * (hex ? 16 : 10) + d, MAX_CODE_POINT + 1);
        j++;
      }
      if (j === start) {
        out += '&';
        continue;
      }
      if (text.charCodeAt(j) === 0x3b) j++;
      out += fromCodePoint(value);
      i = j;
      continue;
    }
    let j = i;
    while (j - i <= LONGEST_NAME && isAsciiAlnum(text.charCodeAt(j))) j++;
    const name = text.slice(i, j);
    const decoded =
      text.charCodeAt(j) === 0x3b && Object.hasOwn(NAMED, name) ? NAMED[name] : undefined;
    if (decoded === undefined) {
      out += '&';
      continue;
    }
    out += decoded;
    i = j + 1;
  }
  return out + text.slice(i);
}
