/** The two facts a camera leaves in a JPEG that an app may read: when, and where. Written by hand: it is one small block. */

export interface Shot {
  /** The camera's clock, `2026-12-27 13:05:00`, and its zone, `-05:00`. */
  taken?: { clock: string; offset: string };
  place?: { lat: number; lng: number };
}

type Field = { tag: number; type: 1 | 2 | 3 | 4 | 5; count: number; data: Buffer };

const ascii = (tag: number, text: string): Field => {
  const data = Buffer.from(`${text}\0`, 'latin1');
  return { tag, type: 2, count: data.length, data };
};
const long = (tag: number, value: number): Field => {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(value);
  return { tag, type: 4, count: 1, data };
};
const degrees = (tag: number, value: number): Field => {
  const v = Math.abs(value);
  const d = Math.floor(v);
  const m = Math.floor((v - d) * 60);
  const s = Math.round(((v - d) * 60 - m) * 60 * 10_000);
  const data = Buffer.alloc(24);
  for (const [i, n] of [d, 1, m, 1, s, 10_000].entries()) data.writeUInt32LE(n, i * 4);
  return { tag, type: 5, count: 3, data };
};

/** One directory at `at` (from the TIFF header), its long values straight after it. */
function directory(fields: Field[], at: number): Buffer {
  const sorted = [...fields].sort((a, b) => a.tag - b.tag);
  const head = Buffer.alloc(2 + sorted.length * 12 + 4);
  head.writeUInt16LE(sorted.length, 0);
  const tail: Buffer[] = [];
  let free = at + head.length;
  for (const [i, f] of sorted.entries()) {
    const o = 2 + i * 12;
    head.writeUInt16LE(f.tag, o);
    head.writeUInt16LE(f.type, o + 2);
    head.writeUInt32LE(f.count, o + 4);
    if (f.data.length <= 4) f.data.copy(head, o + 8);
    else {
      const padded = Buffer.concat([f.data, Buffer.alloc(f.data.length % 2)]);
      head.writeUInt32LE(free, o + 8);
      tail.push(padded);
      free += padded.length;
    }
  }
  return Buffer.concat([head, ...tail]);
}

export function withExif(jpeg: Buffer, shot: Shot): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('That is not a JPEG.');
  const exif: Field[] = [];
  const gps: Field[] = [];
  const first: Field[] = [ascii(0x010f, 'UX Lab'), ascii(0x0110, 'Test camera')];
  if (shot.taken) {
    const clock = shot.taken.clock.replace(/-/g, ':');
    first.push(ascii(0x0132, clock));
    exif.push(ascii(0x9003, clock), ascii(0x9004, clock), ascii(0x9011, shot.taken.offset));
  }
  if (shot.place) {
    const { lat, lng } = shot.place;
    gps.push(
      { tag: 0, type: 1, count: 4, data: Buffer.from([2, 3, 0, 0]) },
      ascii(1, lat < 0 ? 'S' : 'N'),
      degrees(2, lat),
      ascii(3, lng < 0 ? 'W' : 'E'),
      degrees(4, lng),
    );
  }
  // The first directory's size doesn't depend on the pointers' values, so it is laid out twice.
  const pointers = (exifAt: number, gpsAt: number) => [
    ...first,
    ...(exif.length > 0 ? [long(0x8769, exifAt)] : []),
    ...(gps.length > 0 ? [long(0x8825, gpsAt)] : []),
  ];
  const exifAt = 8 + directory(pointers(0, 0), 8).length;
  const exifPart = exif.length > 0 ? directory(exif, exifAt) : Buffer.alloc(0);
  const gpsAt = exifAt + exifPart.length;
  const gpsPart = gps.length > 0 ? directory(gps, gpsAt) : Buffer.alloc(0);
  const body = Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]),
    directory(pointers(exifAt, gpsAt), 8),
    exifPart,
    gpsPart,
  ]);
  const marker = Buffer.from([0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), marker, body, jpeg.subarray(2)]);
}
