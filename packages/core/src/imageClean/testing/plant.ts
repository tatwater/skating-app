/**
 * **Planted metadata for the cleaner's tests** (B06-6): every carrier is built in code around a
 * high-entropy token, so a test can say "this token is nowhere in the output" and mean it. No real
 * photograph and no binary carrying real metadata is committed; these are the shapes phones and
 * editors write, filled with the token.
 */

import { be16, be32, concat, latin1 } from '../bytes';

/** A small deterministic generator (mulberry32), so a fixture is the same on every run. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomBytes(n: number, seed: number): Uint8Array<ArrayBuffer> {
  const r = prng(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(r() * 256);
  return out;
}

/** A token no image's own bytes would hold by chance: 24 letters and digits. */
export function makeToken(seed: number): string {
  const r = prng(seed ^ 0x5eed);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = 'TK';
  for (let i = 0; i < 22; i++) s += alphabet[Math.floor(r() * alphabet.length)];
  return s;
}

/** Whether `hay` holds `token` as ASCII, as UTF-16 (either order), or any 12-byte run of it. */
export function holdsToken(hay: Uint8Array, token: string): boolean {
  return tokenAt(hay, token).length > 0;
}

/** Where `hay` holds `token` in any of the forms {@link holdsToken} looks for: `[start, end)` each. */
export function tokenAt(hay: Uint8Array, token: string): [number, number][] {
  const forms = [
    latin1(token),
    latin1(token.slice(0, 12)),
    latin1(token.slice(-12)),
    concat([...token.slice(0, 10)].map((c) => be16(c.charCodeAt(0)))),
    concat([...token.slice(0, 10)].map((c) => Uint8Array.of(c.charCodeAt(0), 0))),
  ];
  const out: [number, number][] = [];
  for (const f of forms) {
    for (let i = indexOf(hay, f); i !== -1; i = indexOf(hay, f, i + 1)) out.push([i, i + f.length]);
  }
  return out;
}

export function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) return from;
  const first = needle[0] as number;
  for (
    let i = hay.indexOf(first, from);
    i !== -1 && i + needle.length <= hay.length;
    i = hay.indexOf(first, i + 1)
  ) {
    let k = 1;
    while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}

/** The four bytes the GPS latitude's first numerator spells, findable in any output. */
export const GPS_RATIONAL = Uint8Array.of(0x47, 0x50, 0x53, 0x21);

type Entry = { tag: number; type: number; count: number; value: Uint8Array };

/**
 * A TIFF block as a camera writes one: IFD0 (orientation, a description, maker and model, a date, a
 * pointer to the EXIF and GPS IFDs), an EXIF IFD (a maker note, a user comment), a GPS IFD (latitude
 * and longitude whose first numerator spells `GPS!`, a processing method), and IFD1 with a thumbnail.
 * Every text and the maker note hold the token. `little` writes it `II` (Intel order).
 */
export function plantedTiff(
  orientation: number,
  token: string,
  little = false,
  withThumbnail = true,
): Uint8Array<ArrayBuffer> {
  const w16 = (n: number) => (little ? Uint8Array.of(n & 255, (n >> 8) & 255) : be16(n));
  const w32 = (n: number) =>
    little ? Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255) : be32(n);
  const text = (s: string) => concat([latin1(s), Uint8Array.of(0)]);
  const rational = (parts: number[]) => concat(parts.map(w32));
  const thumbnail = withThumbnail
    ? concat([
        Uint8Array.of(0xff, 0xd8, 0xff, 0xfe),
        be16(token.length + 2),
        latin1(token),
        Uint8Array.of(0xff, 0xd9),
      ])
    : latin1(token);

  // Lay out: header 8, then IFDs and their data, computed in two passes for the offsets.
  const ifd = (entries: Entry[], next: number, at: number): { bytes: Uint8Array; size: number } => {
    let dataAt = at + 2 + 12 * entries.length + 4;
    const table: Uint8Array[] = [w16(entries.length)];
    const data: Uint8Array[] = [];
    for (const e of entries) {
      table.push(w16(e.tag), w16(e.type), w32(e.count));
      if (e.value.length <= 4) {
        const v = new Uint8Array(4);
        v.set(e.value);
        table.push(v);
      } else {
        table.push(w32(dataAt));
        const padded = e.value.length & 1 ? concat([e.value, Uint8Array.of(0)]) : e.value;
        data.push(padded);
        dataAt += padded.length;
      }
    }
    table.push(w32(next));
    const bytes = concat([...table, ...data]);
    return { bytes, size: bytes.length };
  };
  const ascii = (tag: number, s: string): Entry => ({
    tag,
    type: 2,
    count: s.length + 1,
    value: text(s),
  });

  // Sizes first (with zero pointers), then the real layout.
  const build = (exifAt: number, gpsAt: number, ifd1At: number, thumbAt: number) => {
    const ifd0 = ifd(
      [
        { tag: 0x010e, type: 2, count: token.length + 1, value: text(token) },
        ascii(0x010f, `Make ${token}`),
        ascii(0x0110, `Model ${token}`),
        { tag: 0x0112, type: 3, count: 1, value: w16(orientation) },
        ascii(0x0132, '2026:12:14 08:30:00'),
        { tag: 0x8769, type: 4, count: 1, value: w32(exifAt) },
        { tag: 0x8825, type: 4, count: 1, value: w32(gpsAt) },
      ],
      ifd1At,
      8,
    );
    const exif = ifd(
      [
        {
          tag: 0x927c,
          type: 7,
          count: token.length + 8,
          value: concat([latin1('Apple iOS'), latin1(token)]).subarray(0, token.length + 8),
        },
        {
          tag: 0x9286,
          type: 7,
          count: token.length + 8,
          value: concat([latin1('ASCII\0\0\0'), latin1(token)]),
        },
      ],
      0,
      exifAt,
    );
    const gps = ifd(
      [
        { tag: 0x0001, type: 2, count: 2, value: latin1('N\0') },
        {
          tag: 0x0002,
          type: 5,
          count: 3,
          value: concat([GPS_RATIONAL, rational([26843545, 58, 1, 1234, 100])]),
        },
        { tag: 0x0003, type: 2, count: 2, value: latin1('W\0') },
        { tag: 0x0004, type: 5, count: 3, value: rational([93, 1, 15, 1, 4321, 100]) },
        { tag: 0x001b, type: 7, count: token.length, value: latin1(token) },
      ],
      0,
      gpsAt,
    );
    const ifd1 = ifd(
      [
        { tag: 0x0201, type: 4, count: 1, value: w32(thumbAt) },
        { tag: 0x0202, type: 4, count: 1, value: w32(thumbnail.length) },
      ],
      0,
      ifd1At,
    );
    return { ifd0, exif, gps, ifd1 };
  };
  const sizes = build(0, 0, 0, 0);
  const exifAt = 8 + sizes.ifd0.size;
  const gpsAt = exifAt + sizes.exif.size;
  const ifd1At = gpsAt + sizes.gps.size;
  const thumbAt = ifd1At + sizes.ifd1.size;
  const real = build(exifAt, gpsAt, ifd1At, thumbAt);
  return concat([
    latin1(little ? 'II' : 'MM'),
    w16(42),
    w32(8),
    real.ifd0.bytes,
    real.exif.bytes,
    real.gps.bytes,
    real.ifd1.bytes,
    thumbnail,
  ]);
}

/** An XMP packet with GPS and the token, as phones and editors write one. */
export function plantedXmp(token: string): string {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" exif:GPSLatitude="44,58.123N" exif:GPSLongitude="93,15.456W"><dc:description>${token}</dc:description></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
}

/** A Photoshop resource block holding an IPTC caption with the token (the APP13 payload). */
export function plantedIptc(token: string): Uint8Array<ArrayBuffer> {
  const caption = latin1(token);
  let iptc = concat([Uint8Array.of(0x1c, 2, 120), be16(caption.length), caption]);
  if (iptc.length & 1) iptc = concat([iptc, Uint8Array.of(0)]);
  return concat([
    latin1('Photoshop 3.0\0'),
    latin1('8BIM'),
    Uint8Array.of(0x04, 0x04, 0, 0),
    be32(iptc.length),
    iptc,
  ]);
}

/** Options for {@link makeIcc}. */
export type IccSpec = {
  token: string;
  gray?: boolean;
  v4?: boolean;
  /** `curv` with this many points (0 = identity, 1 = gamma), or a `para` of this function type. */
  curve?: { points: number } | { para: number };
  /** Distinct curves per channel (else one shared element). */
  distinctCurves?: boolean;
  chad?: boolean;
  /** The class and connection space, to build profiles the rebuild must refuse. */
  deviceClass?: string;
  pcs?: string;
  /** This many more private tags, each four bytes of its own, to fill the tag table. */
  extraTags?: number;
  /** A `cicp` tag with these four code points. */
  cicp?: readonly [number, number, number, number];
  /** An `A2B0` lookup-table tag (its contents a token, never read). */
  lookupTable?: boolean;
  /** No primaries or curves: a white point alone among the numbers. */
  noMatrix?: boolean;
};

/**
 * A matrix/TRC display profile whose every free-form part holds the token: the header's CMM, maker,
 * model, creator and id; the description and copyright texts; and two private tags. The header's
 * fields take the token padded to 22 characters, so a short token still makes a whole 128-byte
 * header (one shorter made a profile no reader reads, which the rebuild dropped unseen).
 */
export function makeIcc(spec: IccSpec): Uint8Array<ArrayBuffer> {
  const { token } = spec;
  const fields = token.padEnd(22, '.');
  const xyz = (x: number, y: number, z: number) =>
    concat([latin1('XYZ '), be32(0), be32(x), be32(y), be32(z)]);
  const curve = (seed: number): Uint8Array => {
    const c = spec.curve ?? { points: 1 };
    if ('para' in c) {
      const counts = [1, 3, 4, 5, 7][c.para] ?? 1;
      const params: Uint8Array[] = [];
      for (let i = 0; i < counts; i++) params.push(be32(0x00010000 + seed * 977 + i * 31));
      return concat([latin1('para'), be32(0), be16(c.para), be16(0), ...params]);
    }
    const pts: Uint8Array[] = [];
    for (let i = 0; i < c.points; i++)
      pts.push(
        be16(
          c.points === 1
            ? 0x0233 + seed
            : Math.min(65535, Math.round((i / (c.points - 1)) ** 2.2 * 65535) + seed),
        ),
      );
    return concat([latin1('curv'), be32(0), be32(c.points), ...pts]);
  };
  const desc = spec.v4
    ? concat([
        latin1('mluc'),
        be32(0),
        be32(1),
        be32(12),
        latin1('enUS'),
        be32(token.length * 2),
        be32(28),
        ...[...token].map((ch) => be16(ch.charCodeAt(0))),
      ])
    : concat([
        latin1('desc'),
        be32(0),
        be32(token.length + 1),
        latin1(token),
        Uint8Array.of(0),
        new Uint8Array(79),
      ]);
  const cprt = concat([latin1('text'), be32(0), latin1(`Copyright ${token}`), Uint8Array.of(0)]);
  const tags: [string, Uint8Array][] = [
    ['desc', desc],
    ['cprt', cprt],
    ['wtpt', xyz(0xf351, 0x10000, 0x116cc)],
  ];
  if (spec.gray) tags.push(['kTRC', curve(0)]);
  else if (!spec.noMatrix) {
    tags.push(
      ['rXYZ', xyz(0x6fa2, 0x38f5, 0x0390)],
      ['gXYZ', xyz(0x6299, 0xb785, 0x18da)],
      ['bXYZ', xyz(0x24a0, 0x0f84, 0xb6cf)],
    );
    const shared = curve(0);
    tags.push(
      ['rTRC', spec.distinctCurves ? curve(1) : shared],
      ['gTRC', spec.distinctCurves ? curve(2) : shared],
      ['bTRC', spec.distinctCurves ? curve(3) : shared],
    );
  }
  if (spec.chad) {
    const m = [0x10c42, 0x5de, -0x325, 0x7a8, 0xfd8e, -0x26d, -0x2be, 0x4f3, 0xc0aa].map((n) =>
      be32(n >>> 0),
    );
    tags.push(['chad', concat([latin1('sf32'), be32(0), ...m])]);
  }
  if (spec.cicp) tags.push(['cicp', concat([latin1('cicp'), be32(0), Uint8Array.from(spec.cicp)])]);
  if (spec.lookupTable) tags.push(['A2B0', concat([latin1('mft2'), be32(0), latin1(token)])]);
  tags.push([
    'dmnd',
    concat([latin1('desc'), be32(0), be32(token.length + 1), latin1(token), Uint8Array.of(0)]),
  ]);
  tags.push(['priv', concat([latin1('priv'), be32(0), latin1(token)])]);
  for (let k = 0; k < (spec.extraTags ?? 0); k++) {
    tags.push([`x${String(k).padStart(3, '0')}`, be32(k)]);
  }

  const tableSize = 4 + 12 * tags.length;
  let at = 128 + tableSize;
  const table: Uint8Array[] = [be32(tags.length)];
  const body: Uint8Array[] = [];
  for (const [sig, data] of tags) {
    table.push(latin1(sig), be32(at), be32(data.length));
    const padded = data.length % 4 ? concat([data, new Uint8Array(4 - (data.length % 4))]) : data;
    body.push(padded);
    at += padded.length;
  }
  const t4 = latin1(fields.slice(2, 6));
  const header = concat([
    be32(at),
    t4, // preferred CMM
    Uint8Array.of(spec.v4 ? 4 : 2, spec.v4 ? 0x40 : 0x10, 0, 0),
    latin1(spec.deviceClass ?? 'mntr'),
    latin1(spec.gray ? 'GRAY' : 'RGB '),
    latin1(spec.pcs ?? 'XYZ '),
    Uint8Array.of(0x07, 0xea, 0, 12, 0, 14, 0, 8, 0, 30, 0, 0), // a date
    latin1('acsp'),
    latin1('APPL'),
    be32(0),
    latin1(fields.slice(6, 10)), // maker
    latin1(fields.slice(10, 14)), // model
    latin1(fields.slice(14, 22)), // attributes
    be32(1),
    be32(0xf6d6),
    be32(0x10000),
    be32(0xd32d),
    latin1(fields.slice(18, 22)), // creator
    latin1(fields.slice(2, 18)), // profile id
    new Uint8Array(28),
  ]);
  return concat([header, ...table, ...body]);
}
