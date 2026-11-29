/**
 * **R2's stored bytes, read from Cloudflare's GraphQL Analytics API** (B01-8f, the founder's ruling 7).
 *
 * Inert until both env vars are set on the deployment ({@link R2_METER_ENV}): no row, no error, no
 * failed job. The token is read-only — an account API token with **Account › Account Analytics ›
 * Read** on the one account, nothing else (`plans/05-accounts-and-credentials.md` § 2a). The read is
 * one GraphQL request a day at most: `r2StorageAdaptiveGroups`, the `max` of `payloadSize` and
 * `metadataSize` per bucket over the last day (the dataset's storage aggregation is `max`; a query
 * spans at most 31 days), summed over the account's buckets.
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

/** The one query: every bucket's largest stored size in a window (Cloudflare's own example, widened). */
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

/**
 * The account's stored bytes from one answer: per bucket its newest group's
 * `payloadSize + metadataSize`, summed; `null` for an answer with errors or no groups (nothing is
 * recorded). PLACEHOLDER: the meters builder lands it; until then it reads nothing.
 */
export function r2StoredBytesOf(_answer: unknown): number | null {
  return null;
}
