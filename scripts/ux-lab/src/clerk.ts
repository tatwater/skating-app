/** Dev's Clerk, through its Backend API. The key stays in the environment; nothing here prints one. */

const API = 'https://api.clerk.com/v1';

function key(): string {
  const value = process.env.CLERK_SECRET_KEY ?? '';
  if (!value.startsWith('sk_test_')) {
    throw new Error('CLERK_SECRET_KEY is not a development key. The lab only ever touches dev.');
  }
  return value;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key()}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = (await res.json().catch(() => null)) as
    | (T & { errors?: { code?: string; message?: string }[] })
    | null;
  if (!res.ok || answer === null) {
    const why = answer?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') ?? 'no answer';
    throw new Error(`Clerk ${method} ${path.split('?')[0]} said ${res.status} (${why})`);
  }
  return answer;
}

export interface ClerkUser {
  id: string;
  first_name: string | null;
  last_name: string | null;
}

export async function findUser(email: string): Promise<ClerkUser | null> {
  const users = await call<ClerkUser[]>('GET', `/users?email_address=${encodeURIComponent(email)}`);
  return users[0] ?? null;
}

export const createUser = (body: Record<string, unknown>) =>
  call<ClerkUser>('POST', '/users', body);

/** A single-use sign-in, good for five minutes. Never logged: whoever holds it is the account. */
export async function signInTicket(userId: string): Promise<string> {
  const { token } = await call<{ token: string }>('POST', '/sign_in_tokens', {
    user_id: userId,
    expires_in_seconds: 300,
  });
  return token;
}
