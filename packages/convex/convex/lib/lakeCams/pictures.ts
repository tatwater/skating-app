'use node';

/**
 * **The newest picture from each kind of picture source** (B10 §2.2, §11.7). Each gives the bytes as
 * sent, still to be cleaned, and never throws: what a source says is a stranger's word.
 */

import {
  type CameraSource,
  type LookFailure,
  MAX_IMAGE_BYTES,
  SAME_HOST_GAP_MS,
} from '@skating/core';
import { type Ask, askFor, type Got } from './request';

type Still = Extract<CameraSource, { kind: 'still' }>;
type Roads = Extract<Still, { from: 'vermont_roads' }>;

export type Picture =
  | {
      ok: true;
      bytes: Uint8Array;
      /** The source's own time for it, from a source whose clock we trust. */
      takenAt?: number;
      movedTo?: string;
      certificateEndsAt?: number;
    }
  | { ok: false; why: LookFailure };

const PICTURE_TIMEOUT_MS = 25_000;
/** A whole state's pictures: 15.7 MB for Vermont. */
const FEED_TIMEOUT_MS = 90_000;
const MAX_FEED_BYTES = 40 * 1024 * 1024;
const MAX_LIST_BYTES = 1024 * 1024;

const ROADS = 'https://nec-por.ne-compass.com/NEC.XmlDataPortal/api/c2c';
const USGS_LIST = 'https://api.waterdata.usgs.gov/nims/v0/cameras';
const USGS_PICTURES = 'https://usgs-nims-images.s3.amazonaws.com/720';

/** Some camera servers don't say what they send. The cleaner reads the file itself either way. */
const maybePicture = (type: string) =>
  type.startsWith('image/') ||
  ['', 'application/octet-stream', 'binary/octet-stream'].includes(type);

type Shared = Pick<Ask, 'standIn' | 'lookup'>;

const askPicture = (url: string, shared: Shared): Promise<Got> =>
  askFor(url, {
    maxBytes: MAX_IMAGE_BYTES,
    timeoutMs: PICTURE_TIMEOUT_MS,
    takes: maybePicture,
    ...shared,
  });

/** An owner's own picture address. Its file time is its server's word, so it isn't passed on. */
export async function addressPicture(url: string, shared: Shared = {}): Promise<Picture> {
  const got = await askPicture(url, shared);
  if (!got.ok) return got;
  const { lastModified: _, ...picture } = got;
  return picture;
}

/** A USGS camera: its list says whether it's public, and when its newest picture was taken. */
export async function usgsPicture(cameraId: string, shared: Shared = {}): Promise<Picture> {
  const id = encodeURIComponent(cameraId);
  const list = await askFor(`${USGS_LIST}?camId=${id}`, {
    maxBytes: MAX_LIST_BYTES,
    timeoutMs: PICTURE_TIMEOUT_MS,
    takes: (type) => type.endsWith('json'),
    ...shared,
  });
  if (!list.ok) return list;
  let camera: { camId?: unknown; hideCam?: unknown; newestImageDT?: unknown } | undefined;
  try {
    const rows: unknown = JSON.parse(new TextDecoder().decode(list.bytes));
    camera = Array.isArray(rows) ? rows.find((r) => r?.camId === cameraId) : undefined;
  } catch {
    return { ok: false, why: 'no_answer' };
  }
  if (camera === undefined || camera.hideCam === true) return { ok: false, why: 'feed_says_off' };
  const got = await askPicture(`${USGS_PICTURES}/${id}/${id}_newest.jpg`, shared);
  if (!got.ok) return got;
  const { lastModified, movedTo: _, ...picture } = got;
  // The older of the two times it gives: every doubt reads as older.
  const times = [Date.parse(String(camera.newestImageDT)), lastModified ?? Number.NaN].filter(
    Number.isFinite,
  );
  return { ...picture, ...(times.length > 0 ? { takenAt: Math.min(...times) } : {}) };
}

const unescaped = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const attribute = (tag: string, name: string): string | null => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? null : unescaped(value);
};
const element = (body: string, name: string): string | null =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1]?.trim() ?? null;

/** The cameras a road feed's status list says are on and may be shown. */
export function camerasOnline(xml: string): Set<string> {
  const online = new Set<string>();
  for (const [, tag = '', body = ''] of xml.matchAll(
    /<cctvStatus(\s[^>]*)>([\s\S]*?)<\/cctvStatus>/g,
  )) {
    const id = attribute(tag, 'id');
    const on = element(body, 'status') === 'Device Online' && element(body, 'blackout') !== 'true';
    if (id !== null && on) online.add(id);
  }
  return online;
}

const OPEN = '<cctvSnapshot ';
const CLOSE = '</cctvSnapshot>';
/** A picture in base64, and the words around it. */
const MAX_ENTRY_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 10_000;

/**
 * **A road feed's pictures, read as they arrive**: only the cameras asked for are ever held, so a
 * state's worth of pictures is never in memory at once.
 */
export class SnapshotReader {
  readonly pictures = new Map<string, Uint8Array>();
  private text = '';
  /** The camera being read, `null` between two. */
  private id: string | null = null;

  constructor(private readonly wanted: ReadonlySet<string>) {}

  /** Takes the next of it. `false` once every camera asked for has been read. */
  read(chunk: Buffer): boolean {
    this.text += chunk.toString('latin1');
    while (this.step());
    return this.pictures.size < this.wanted.size;
  }

  private step(): boolean {
    if (this.id === null) {
      const from = this.text.indexOf(OPEN);
      // A tag may be split between two chunks.
      if (from < 0) return this.keep(this.text.slice(-OPEN.length));
      const to = this.text.indexOf('>', from);
      if (to < 0) return this.keep(this.text.slice(from, from + 10_000));
      const id = attribute(this.text.slice(from, to), 'id');
      this.text = this.text.slice(to + 1);
      if (id !== null && this.wanted.has(id) && !this.pictures.has(id)) this.id = id;
      return true;
    }
    const end = this.text.indexOf(CLOSE);
    if (end < 0) {
      // Longer than any picture we'd keep: leave this one and look for the next.
      if (this.text.length > MAX_ENTRY_CHARS) this.id = null;
      return false;
    }
    const base64 = element(this.text.slice(0, end), 'snippet') ?? '';
    this.pictures.set(this.id, new Uint8Array(Buffer.from(base64, 'base64')));
    this.id = null;
    this.text = this.text.slice(end + CLOSE.length);
    return true;
  }

  private keep(text: string): false {
    this.text = text;
    return false;
  }
}

/**
 * Several cameras of one road network, from one visit. Its short status list first: the pictures are
 * 15.7 MB, and aren't asked for when none of ours is on. Its own times aren't passed on: they are when
 * the feed was put together, not when a picture was taken.
 */
export async function roadPictures(
  netId: string,
  ids: readonly string[],
  shared: Shared = {},
): Promise<Map<string, Picture>> {
  const answer = (why: LookFailure) =>
    new Map(ids.map((id) => [id, { ok: false, why } as Picture]));
  const url = (type: string) => `${ROADS}?networks=${encodeURIComponent(netId)}&dataTypes=${type}`;
  const xml = (type: string) => type.endsWith('xml');
  const status = await askFor(url('cctvStatusData'), {
    maxBytes: MAX_LIST_BYTES,
    timeoutMs: PICTURE_TIMEOUT_MS,
    takes: xml,
    ...shared,
  });
  if (!status.ok) return answer(status.why);
  const online = camerasOnline(new TextDecoder().decode(status.bytes));
  const pictures = answer('feed_says_off');
  const wanted = new Set(ids.filter((id) => online.has(id)));
  if (wanted.size === 0) return pictures;
  const reader = new SnapshotReader(wanted);
  const feed = await askFor(url('cctvSnapshotData'), {
    maxBytes: MAX_FEED_BYTES,
    timeoutMs: FEED_TIMEOUT_MS,
    takes: xml,
    sink: (chunk) => reader.read(chunk),
    ...shared,
  });
  for (const id of wanted) {
    const bytes = reader.pictures.get(id);
    // What arrived whole before the feed broke off is as good as the rest.
    if (bytes !== undefined) pictures.set(id, { ok: true, bytes });
    else if (!feed.ok) pictures.set(id, { ok: false, why: feed.why });
  }
  return pictures;
}

/** Every picture one visit answers for, in the order given. */
export async function picturesOf(
  sources: readonly Still[],
  shared: Shared = {},
): Promise<Picture[]> {
  const roads = sources.filter((s): s is Roads => s.from === 'vermont_roads');
  const netId = roads[0]?.netId;
  const fromRoads =
    netId === undefined
      ? new Map<string, Picture>()
      : await roadPictures(
          netId,
          roads.map((r) => r.id),
          shared,
        );
  const pictures: Picture[] = [];
  for (const source of sources) {
    if (source.from === 'vermont_roads') pictures.push(fromRoads.get(source.id) as Picture);
    else if (source.from === 'usgs') pictures.push(await usgsPicture(source.cameraId, shared));
    else pictures.push(await addressPicture(source.url, shared));
  }
  return pictures;
}

/**
 * Keeps two requests to one owner's server apart. Feeds and USGS are built to be asked and aren't held
 * to it.
 */
export class HostGap {
  private readonly lastAt = new Map<string, number>();
  constructor(
    private readonly wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    private readonly clock = Date.now,
  ) {}

  /** Waits until this camera's host has been left alone long enough. Returns whether it waited. */
  async ready(source: Still): Promise<boolean> {
    const since = this.clock() - (this.lastAt.get(hostOf(source)) ?? Number.NEGATIVE_INFINITY);
    if (source.from !== 'address' || since >= SAME_HOST_GAP_MS) return false;
    await this.wait(SAME_HOST_GAP_MS - Math.max(0, since));
    return true;
  }

  asked(source: Still): void {
    this.lastAt.set(hostOf(source), this.clock());
  }
}

const hostOf = (source: Still): string =>
  source.from === 'address' && URL.canParse(source.url)
    ? new URL(source.url).hostname
    : source.from;
