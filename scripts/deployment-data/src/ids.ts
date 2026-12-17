/**
 * Convex document ids: Crockford-lowercase base32 of a varint table number, 16 bytes of internal id,
 * and a little-endian Fletcher-16 footer over the two (version 0). Read from Convex's own
 * `id-encoding` package as the local backend ships it (2026-12-17). The table number is how a ZIP
 * says which table a row belongs to, and how the seed finds a profile id inside an `any` field.
 */

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const VALUE = new Map([...ALPHABET].map((c, i) => [c, i]));
const MIN_LENGTH = 31;
const MAX_LENGTH = 37;

function decodeBase32(text: string): Uint8Array | null {
  const out = new Uint8Array(Math.floor((text.length * 5) / 8));
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (const c of text) {
    const v = VALUE.get(c);
    if (v === undefined) return null;
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      if (n < out.length) out[n++] = (acc >> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

function encodeBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let acc = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}

function fletcher16(bytes: Uint8Array): number {
  let a = 0;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 256;
    b = (b + a) % 256;
  }
  return (b << 8) | a;
}

/** The table number of a Convex id, or null when the text is not one (checksum included). */
export function tableNumberOf(id: string): number | null {
  if (id.length < MIN_LENGTH || id.length > MAX_LENGTH) return null;
  const bytes = decodeBase32(id);
  if (bytes === null) return null;
  let n = 0;
  let read = 0;
  for (;;) {
    if (read >= 5 || read >= bytes.length) return null;
    const x = bytes[read] as number;
    n |= (x & 0x7f) << (read * 7);
    read++;
    if (x < 0x80) break;
  }
  if (bytes.length !== read + 18) return null;
  const footer = (bytes[read + 16] as number) | ((bytes[read + 17] as number) << 8);
  if (fletcher16(bytes.subarray(0, read + 16)) !== footer) return null;
  return n >>> 0;
}

/** An id for a table number and 16 bytes of internal id: for fixtures and property tests. */
export function encodeId(tableNumber: number, internalId: Uint8Array): string {
  if (internalId.length !== 16) throw new Error('an internal id is 16 bytes');
  const prefix: number[] = [];
  let n = tableNumber >>> 0;
  while (n >= 0x80) {
    prefix.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  prefix.push(n);
  const body = Uint8Array.from([...prefix, ...internalId]);
  const check = fletcher16(body);
  return encodeBase32(Uint8Array.from([...body, check & 0xff, check >> 8]));
}
