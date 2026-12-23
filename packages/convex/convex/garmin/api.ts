/**
 * **Gli's calls to Garmin** (B09 §10): the addresses, this deployment's credentials, the token
 * trades and the three calls made as a person. `index.ts` puts them behind the adapter interface.
 *
 * Nothing here logs. An error says which step failed and the status, never a token, a code, an id or
 * an answer's text.
 */

const AUTHORIZE_URL = 'https://connect.garmin.com/oauth2Confirm';
const TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token';
const USER_URL = 'https://apis.garmin.com/partner-gateway/rest/user';

/** The one permission Gli uses: receiving the person's activities. */
export const ACTIVITY_PERMISSION = 'ACTIVITY_EXPORT';

const TIMEOUT_MS = 10_000;
/** Taken off an access token's life, so one is never used as it runs out. */
const EXPIRY_MARGIN_SECONDS = 600;

/** The app's id and secret, or `null` while either is unset (every deployment but production). */
export function credentials(): { id: string; secret: string } | null {
  const id = process.env.GARMIN_CLIENT_ID?.trim();
  const secret = process.env.GARMIN_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

/** A call Garmin refused: the step and the status, and whether the token itself was refused. */
export class GarminError extends Error {
  constructor(
    step: string,
    readonly status: number,
    /** The code or the refresh token was refused, as an OAuth `invalid_grant`. */
    readonly grantRefused = false,
  ) {
    super(`garmin: ${step} answered ${status}`);
    this.name = 'GarminError';
  }
}

/** Garmin's sign-in page for one connect. */
export function authorizeUrl(args: {
  state: string;
  redirectUri: string;
  codeChallenge?: string;
}): string {
  const app = credentials();
  if (app === null) throw new Error('garmin: not configured');
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: app.id,
    redirect_uri: args.redirectUri,
    state: args.state,
    code_challenge: args.codeChallenge ?? '',
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms, a margin before the token really lapses. */
  tokenExpiresAt: number;
}

/** One trade at the token address: a sign-in's code, or a refresh token, for a new pair. */
async function trade(step: string, grant: Record<string, string>): Promise<Tokens> {
  const app = credentials();
  if (app === null) throw new Error('garmin: not configured');
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: app.id, client_secret: app.secret, ...grant }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new GarminError(step, res.status, body?.error === 'invalid_grant');
  const { access_token, refresh_token, expires_in } = body ?? {};
  if (
    typeof access_token !== 'string' ||
    typeof refresh_token !== 'string' ||
    typeof expires_in !== 'number'
  ) {
    throw new Error(`garmin: ${step} answered without tokens`);
  }
  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    tokenExpiresAt: Date.now() + (expires_in - EXPIRY_MARGIN_SECONDS) * 1000,
  };
}

export function tradeCode(args: {
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<Tokens> {
  return trade('the code trade', {
    grant_type: 'authorization_code',
    code: args.code,
    code_verifier: args.codeVerifier ?? '',
    redirect_uri: args.redirectUri,
  });
}

export function tradeRefresh(refreshToken: string): Promise<Tokens> {
  return trade('the refresh', { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** One call as the person whose access token it carries. */
async function asPerson(
  step: string,
  accessToken: string,
  path: string,
  method: 'GET' | 'DELETE' = 'GET',
): Promise<Response> {
  const res = await fetch(`${USER_URL}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new GarminError(step, res.status);
  return res;
}

/** Garmin's id for the person, which every delivery names them by. */
export async function userId(accessToken: string): Promise<string> {
  const res = await asPerson('the user id', accessToken, 'id');
  const body = (await res.json()) as { userId?: unknown } | null;
  if (typeof body?.userId !== 'string' || body.userId === '') {
    throw new Error('garmin: no user id in the answer');
  }
  return body.userId;
}

/** What the person allows Gli now. */
export async function permissions(accessToken: string): Promise<string[]> {
  const res = await asPerson('the permissions', accessToken, 'permissions');
  const body = (await res.json()) as unknown;
  const list = Array.isArray(body) ? body : (body as { permissions?: unknown } | null)?.permissions;
  if (!Array.isArray(list)) throw new Error('garmin: no permissions in the answer');
  return list.filter((p): p is string => typeof p === 'string');
}

/** End the person's registration with Gli at Garmin. */
export async function deregister(accessToken: string): Promise<void> {
  await asPerson('the deregistration', accessToken, 'registration', 'DELETE');
}
