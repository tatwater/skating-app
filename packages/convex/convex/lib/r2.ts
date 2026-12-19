/**
 * The imagery bucket, as the live job reads and writes it (A06i §5).
 *
 * **Reads go through the public archive URL** (`IMAGERY_ARCHIVE_URL`, the same base the clients
 * use): a manifest, the mask sidecar, the search plan. **Listing and writing need the S3 API**, signed
 * with R2 keys — a public custom domain cannot list a prefix, and the index is the one object this
 * job writes. Signing is `aws4fetch`: SigV4 on WebCrypto, which Convex's runtime has.
 */

import { AwsClient } from 'aws4fetch';
import {
  hostNamesProduction,
  isBucketName,
  PRODUCTION_IMAGERY_NAME,
  r2EndpointOrigin,
  refusedProductionNames,
} from './deployment';

/** One read, at most — a hung request must not hold a run's lease to the action limit. */
const TIMEOUT_MS = 30_000;

export interface R2Config {
  client: AwsClient;
  /** The checked origin of `R2_ENDPOINT` (`lib/deployment`'s `r2EndpointOrigin`): no path, no slash. */
  endpoint: string;
  bucket: string;
  /** The public base the apps read from, without a trailing slash. */
  publicBase: string;
}

/**
 * The config from the environment, or why not: the names of what is missing; `invalid` — `R2_BUCKET`
 * not a strict bucket name, or `R2_ENDPOINT` anything but R2's account host or a loopback stand-in,
 * as an exact origin (both go into every request's URL); or `productionNames` — the bucket is
 * production's (`R2_BUCKET`, or its default), or the endpoint's host names it, on a deployment that
 * doesn't write shared data (B07 §2.3, D465). Each refused before anything is signed or written.
 * Names only, never a value. Every request is then built from the checked origin ({@link bucketUrl}).
 */
export function r2ConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
):
  | { ok: true; config: R2Config }
  | { ok: false; missing: string[]; invalid?: string[]; productionNames?: string[] } {
  const required = [
    'IMAGERY_ARCHIVE_URL',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_ENDPOINT',
  ] as const;
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) return { ok: false, missing };
  const bucket = env.R2_BUCKET || PRODUCTION_IMAGERY_NAME;
  const endpoint = r2EndpointOrigin(env.R2_ENDPOINT as string);
  const invalid = [
    ...(endpoint === null ? ['R2_ENDPOINT'] : []),
    ...(isBucketName(bucket) ? [] : ['R2_BUCKET']),
  ];
  if (endpoint === null || invalid.length > 0) return { ok: false, missing: [], invalid };
  // An endpoint whose host names production's bucket would reach it whatever `R2_BUCKET` says: refused
  // wherever production's names are (the endpoint's shape already refuses a bucket-first host; this
  // holds if that rule is ever loosened).
  const productionNames = refusedProductionNames(
    {
      R2_BUCKET: bucket,
      ...(hostNamesProduction(endpoint) ? { R2_ENDPOINT: PRODUCTION_IMAGERY_NAME } : {}),
    },
    env,
  );
  if (productionNames.length > 0) return { ok: false, missing: [], productionNames };
  return {
    ok: true,
    config: {
      client: new AwsClient({
        accessKeyId: env.R2_ACCESS_KEY_ID as string,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY as string,
        service: 's3',
        region: 'auto',
        // aws4fetch retries a 5xx ten times with doubling backoff — ~100 s of an action's ten minutes
        // spent on one dead request. Two is enough to ride out a blip; the next poll retries the rest.
        retries: 2,
      }),
      endpoint,
      bucket,
      publicBase: (env.IMAGERY_ARCHIVE_URL as string).replace(/\/+$/, ''),
    },
  };
}

/**
 * **The bucket this deployment's imagery is in**, by name only, for the console's rclone lines
 * (D474): `R2_BUCKET`, or production's when unset, by {@link r2ConfigFromEnv}'s own rule, and
 * `null` wherever that config would refuse the name: not strictly a bucket's name, or production's
 * on a deployment that may not use it. So production's console (on production's own host) names
 * production's bucket, set or unset; dev's names production's only while dev still writes the
 * shared data (until the handover), and after it only dev's own `R2_BUCKET`, never a fallback to
 * production's; a backend with no tier, or a rehearsal stating production off production's host,
 * names production's never. A bucket name is no secret; nothing else of the environment is read.
 */
export function imageryBucketOf(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const bucket = env.R2_BUCKET || PRODUCTION_IMAGERY_NAME;
  if (!isBucketName(bucket)) return null;
  return refusedProductionNames({ R2_BUCKET: bucket }, env).length === 0 ? bucket : null;
}

/** One page of a ListObjectsV2 response. XML by regex: the shape is fixed and tiny. */
export function parseListObjects(xml: string): {
  /** Each object's key and ETag — the ETag changes when the object is overwritten. */
  objects: ListedObject[];
  truncated: boolean;
  next: string | null;
} {
  const decodeXml = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const blocks = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)];
  const parsedObjects = blocks.flatMap((m) => {
    const block = m[1] as string;
    const key = /<Key>([^<]*)<\/Key>/.exec(block)?.[1];
    if (key === undefined) return [];
    const etag = /<ETag>([^<]*)<\/ETag>/.exec(block)?.[1];
    return [
      {
        key: decodeXml(key),
        ...(etag ? { etag: decodeXml(etag).replace(/^"|"$/g, '') } : {}),
      },
    ];
  });
  const objects = parsedObjects;
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1];
  return { objects, truncated, next: next ? decodeXml(next) : null };
}

export interface ListedObject {
  key: string;
  etag?: string;
}

/**
 * **The one way a signed request's URL is made**: the checked origin, the bucket, and `key` (none:
 * the bucket itself, for a listing). Parsed, then held to what was checked — the endpoint's origin,
 * a path inside the bucket, no query or fragment of the key's making — so a key with `../`, a `?` or a
 * `#` can never move a request to another bucket or object. Throws, naming nothing, when it would.
 */
export function bucketUrl(config: Pick<R2Config, 'endpoint' | 'bucket'>, key?: string): URL {
  const base = `/${config.bucket}`;
  const refuse = () => new Error('R2: a request would leave its bucket');
  // A backslash is a path separator to the parser, a `?` or `#` ends the path, a control character
  // is stripped: each would make the request's key another than the one asked for.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses.
  if (key !== undefined && /[\u0000-\u001f\u007f\\?#]/.test(key)) throw refuse();
  const url = new URL(`${config.endpoint}${base}${key === undefined ? '' : `/${key}`}`);
  const inBucket = key === undefined ? url.pathname === base : url.pathname.startsWith(`${base}/`);
  // The parser folds `.` and `..` segments (`%2e` spelled or not): a key it folded has fewer.
  const whole = key === undefined || url.pathname.split('/').length === 2 + key.split('/').length;
  if (
    url.origin !== config.endpoint ||
    !inBucket ||
    !whole ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw refuse();
  }
  return url;
}

/** The most pages a listing may follow — a season is ~15 pages of 1,000; this is a loop guard. */
const MAX_LIST_PAGES = 100;

/** Every object under `prefix`, with its ETag. */
export async function listObjects(config: R2Config, prefix: string): Promise<ListedObject[]> {
  const objects: ListedObject[] = [];
  let token: string | null = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const url = bucketUrl(config);
    url.search = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' }).toString();
    if (token) url.searchParams.set('continuation-token', token);
    const res = await config.client.fetch(url.toString(), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`R2 list ${prefix}: ${res.status} ${res.statusText}`);
    const parsed = parseListObjects(await res.text());
    objects.push(...parsed.objects);
    if (!parsed.truncated || !parsed.next) return objects;
    token = parsed.next;
  }
  throw new Error(`R2 list ${prefix}: still truncated after ${MAX_LIST_PAGES} pages`);
}

/** Write one JSON object, as `rclone copyto` would — no cache headers of our own. */
export async function putJson(config: R2Config, key: string, body: unknown): Promise<void> {
  // R2 refuses a PUT without a Content-Length (`411 Length Required`), and Convex's fetch sends a
  // string body chunked without one — so send bytes and state the length ourselves.
  const bytes = new TextEncoder().encode(`${JSON.stringify(body)}\n`);
  const res = await config.client.fetch(bucketUrl(config, key).toString(), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(bytes.byteLength) },
    // An 8 MB season index is seconds of upload; a minute is a stall, not a slow link.
    signal: AbortSignal.timeout(2 * TIMEOUT_MS),
    body: bytes,
  });
  if (!res.ok) throw new Error(`R2 put ${key}: ${res.status} ${res.statusText}`);
}

/**
 * Read an object as JSON through the signed endpoint — the bucket itself, past any CDN cache — or
 * `null` on a 404. For what must be current: a recut manifest read through a cache could be the
 * old one, stored against the new ETag, and never read again.
 */
export async function getJson<T>(config: R2Config, key: string): Promise<T | null> {
  // Signed, then sent once: the caller already retries what it cannot read (the index's retry
  // wait), so the client's own 5xx retries would only stretch a dead read.
  const signed = await config.client.sign(bucketUrl(config, key).toString());
  const res = await fetch(signed, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 get ${key}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

/**
 * Read an object as text through the signed endpoint, or `null` on a 404 — a cut attempt's log
 * (B01-8b, D348), which lives under `logs/` only until the pump copies it into Convex. At most
 * `maxChars` are kept: past that, the first quarter and the last three quarters, around one line
 * saying how much was cut, so a runaway log can't exhaust the action's memory and its end survives.
 */
export async function getText(
  config: R2Config,
  key: string,
  maxChars = 4 * 1024 * 1024,
): Promise<string | null> {
  const signed = await config.client.sign(bucketUrl(config, key).toString());
  const res = await fetch(signed, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 get ${key}: ${res.status} ${res.statusText}`);
  const text = await res.text();
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars / 4);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n[${text.length - maxChars} characters of this log were cut before it was read]\n${text.slice(text.length - tail)}`;
}

/** Delete one object, signed. A 404 is already gone, which is what was asked. */
export async function deleteObject(config: R2Config, key: string): Promise<void> {
  const signed = await config.client.sign(bucketUrl(config, key).toString(), {
    method: 'DELETE',
  });
  const res = await fetch(signed, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.ok || res.status === 404) return;
  throw new Error(`R2 delete ${key}: ${res.status} ${res.statusText}`);
}

/**
 * Whether an object exists, asked of the bucket itself with a signed HEAD, sent once — past any CDN,
 * which may have cached the 404 from before the object was written.
 */
export async function exists(config: R2Config, key: string): Promise<boolean> {
  const signed = await config.client.sign(bucketUrl(config, key).toString(), {
    method: 'HEAD',
  });
  const res = await fetch(signed, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`R2 head ${key}: ${res.status} ${res.statusText}`);
  return true;
}

/** Read a public object as JSON, or `null` on a 404. */
export async function getPublicJson<T>(config: R2Config, key: string): Promise<T | null> {
  const res = await fetch(`${config.publicBase}/${key}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`archive ${key}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

/** Whether a public object exists — a manifest is how a cut proves it landed. */
export async function publicExists(config: R2Config, key: string): Promise<boolean> {
  const res = await fetch(`${config.publicBase}/${key}`, {
    method: 'HEAD',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`archive HEAD ${key}: ${res.status} ${res.statusText}`);
  return true;
}
