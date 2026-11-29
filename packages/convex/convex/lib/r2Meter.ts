/**
 * **R2's stored bytes, read from Cloudflare's GraphQL Analytics API** (B01-8f, the founder's ruling 7).
 *
 * Inert until both env vars are set on the deployment ({@link R2_METER_ENV}): no row, no error, no
 * failed job. The token is read-only — an account API token with **Account › Account Analytics ›
 * Read** on the one account, nothing else (`plans/05-accounts-and-credentials.md` § 2a). The read is
 * one GraphQL request a rollup tick (four a day): `r2StorageAdaptiveGroups` over the last day, each
 * bucket's newest sample of `payloadSize + metadataSize` (the dataset's storage aggregation is `max`;
 * a query spans at most 31 days), summed over the account's buckets, and set as the day's reading —
 * a level, so the day keeps its latest reading.
 *
 * It runs from the six-hourly *roll up operator metrics* tick's fan-out (`analyticsRollup.ts`), never
 * a cron of its own, and only when {@link r2MeterConfig} answers.
 */

/** The two Convex env var names the R2 meter reads. Both set, or it does nothing. */
export const R2_METER_ENV = {
  accountId: 'CLOUDFLARE_ACCOUNT_ID',
  token: 'CLOUDFLARE_ANALYTICS_TOKEN',
} as const;

/** Cloudflare's GraphQL Analytics endpoint. */
export const R2_GRAPHQL_URL = 'https://api.cloudflare.com/client/v4/graphql';

/**
 * The one query, Cloudflare's own storage example widened: each bucket's stored size per sample over
 * the last day (`max`, the dataset's storage aggregation, within a sample), newest first. The parse
 * keeps each bucket's **newest** sample and sums them — the day's latest reading, never the most
 * bytes seen in the window.
 *
 * **Unverified until the founder creates the token**: Cloudflare's docs list `bucketName` among the
 * dataset's fields and filter on it, but their example groups by `datetime` alone and shows no reply.
 * If `bucketName` isn't accepted as a dimension, Cloudflare answers with errors and nothing is recorded
 * (one plain log line), never a wrong number: grouping by `datetime` alone would `max` across buckets
 * where storage must be summed.
 */
export const R2_STORAGE_QUERY = `query R2Storage($accountTag: string!, $startDate: Time, $endDate: Time) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      r2StorageAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $startDate, datetime_leq: $endDate }
        orderBy: [datetime_DESC]
      ) {
        max { payloadSize metadataSize }
        dimensions { bucketName datetime }
      }
    }
  }
}`;

export interface R2MeterConfig {
  accountId: string;
  token: string;
}

/** The meter's config from the env, or `null` (unset or blank: the meter does nothing). */
export function r2MeterConfig(
  env: Record<string, string | undefined> = process.env,
): R2MeterConfig | null {
  const accountId = env[R2_METER_ENV.accountId]?.trim();
  const token = env[R2_METER_ENV.token]?.trim();
  if (!accountId || !token) return null;
  return { accountId, token };
}

/** The query's own `limit`: an answer holding this many groups may have been cut short. */
const R2_GROUP_LIMIT = 1000;

/** A non-negative safe integer from a GraphQL number (or its decimal string), else `null`. */
function wholeOf(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * The account's stored bytes from one answer to {@link R2_STORAGE_QUERY}: per bucket its newest
 * group's `payloadSize + metadataSize`, summed — the level stored across the account at its latest
 * sample. Parsed defensively against the documented shape (`data.viewer.accounts[0]
 * .r2StorageAdaptiveGroups[]`, each `{ max: { payloadSize, metadataSize }, dimensions: { bucketName,
 * datetime } }`; GraphQL's top-level `errors`), and **all or nothing**: `null` — nothing is recorded —
 * for an answer with any error, not exactly one account, no groups, a group that is malformed in any
 * field, as many groups as the query's limit (it may have been cut short), or a sum past
 * `Number.MAX_SAFE_INTEGER`. A partial answer would record an undercount as if it were the level.
 */
export function r2StoredBytesOf(answer: unknown): number | null {
  const root = recordOf(answer);
  if (root === null) return null;
  const errors = root.errors;
  if (errors !== undefined && errors !== null && !(Array.isArray(errors) && errors.length === 0)) {
    return null;
  }
  const accounts = recordOf(recordOf(root.data)?.viewer)?.accounts;
  if (!Array.isArray(accounts) || accounts.length !== 1) return null;
  const groups = recordOf(accounts[0])?.r2StorageAdaptiveGroups;
  if (!Array.isArray(groups) || groups.length === 0 || groups.length >= R2_GROUP_LIMIT) return null;
  const newest = new Map<string, { at: number; bytes: number }>();
  for (const group of groups) {
    const g = recordOf(group);
    const max = recordOf(g?.max);
    const dims = recordOf(g?.dimensions);
    const payload = wholeOf(max?.payloadSize);
    const metadata = wholeOf(max?.metadataSize);
    const bucket = dims?.bucketName;
    const at = typeof dims?.datetime === 'string' ? Date.parse(dims.datetime) : Number.NaN;
    if (payload === null || metadata === null || typeof bucket !== 'string' || bucket === '') {
      return null;
    }
    if (!Number.isFinite(at)) return null;
    const seen = newest.get(bucket);
    if (seen === undefined || at > seen.at) newest.set(bucket, { at, bytes: payload + metadata });
  }
  let total = 0;
  for (const { bytes } of newest.values()) total += bytes;
  return Number.isSafeInteger(total) ? total : null;
}
