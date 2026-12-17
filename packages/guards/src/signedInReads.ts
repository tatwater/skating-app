/**
 * **Which public queries serve what only a signed-in reader may read** (B07-2, Q16): a report, a
 * post or a comment on one, a photo's address, a person's name or avatar. The guard
 * (`signedInReads.test.ts`) walks `limitReach`'s call graph from every public `query`.
 *
 * A node **serves a private read** when its own text reads the `reports`, `posts` or `comments`
 * table, fetches a report or a post by id, turns a stored file into an address
 * (`ctx.storage.getUrl(`), or reads a profile's `displayName` or `profileImageUrl`. An open one may
 * not reach a name or avatar at all, unless it withholds who from a signed-out caller. The walk is
 * reachability, as the limits guard's is: a read on a branch never taken still counts.
 */

import type { Node } from './limitReach';

const PRIVATE_READ =
  /\.query\('(?:reports|posts|comments)'\)|\bdb\.get\(\s*(?:args\.)?(?:reportId|postId|report\.postId)\s*\)|\bgetViewableReport\(|\bctx\.storage\.getUrl\(|\.(?:displayName|profileImageUrl)\b/;
/** The part of a private read that is a person: their name or avatar. */
const NAME_READ = /\.(?:displayName|profileImageUrl)\b/;

/** Throws for a caller with no identity, so a signed-out call never reaches the read. */
const SIGNED_IN_ALREADY = /\brequire(?:Capability|Role|Profile|Contributor)\(/;

/** The gate (`lib/signedIn` in convex): the query's own text asks whether the caller is signed out. */
const GATE = /\bawait signedOut\(ctx\)/;

/** Reads the caller's own profile, so a caller with none (signed out) is answered nothing of anyone's. */
const OWN = /\bgetCurrentProfile\(ctx\)/;

/**
 * - `gated`: answers a signed-out call empty (checked: it asks `signedOut(ctx)`);
 * - `unnamed`: answers a signed-out call in full, without who (checked the same way) — hazards (D3);
 * - `own`: only the caller's own rows (checked: it reads the caller's profile);
 * - `open`: stays open, and reaches no name or avatar (checked).
 */
export type ReadRule = 'gated' | { unnamed: string } | { own: string } | { open: string };

export interface PrivateRead {
  /** The first node on the walk that serves a private read. */
  via: string;
  /** The first node on the walk that reads a name or avatar, if any. */
  name: string | null;
}

/** Every public query whose walk serves a private read. */
export function privateReads(nodes: Map<string, Node>): Map<string, PrivateRead> {
  const out = new Map<string, PrivateRead>();
  for (const node of nodes.values()) {
    if (node.kind !== 'query' || SIGNED_IN_ALREADY.test(node.text)) continue;
    const seen = new Set([node.id]);
    const queue = [node.id];
    let via: string | null = null;
    let name: string | null = null;
    while (queue.length > 0 && name === null) {
      const id = queue.shift() as string;
      const n = nodes.get(id) as Node;
      if (via === null && PRIVATE_READ.test(n.text)) via = id;
      if (NAME_READ.test(n.text)) name = id;
      for (const next of n.calls) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    if (via !== null) out.set(node.id, { via, name });
  }
  return out;
}

/** What is wrong with `rules` against the graph: an empty list is a pass. */
export function readProblems(
  nodes: Map<string, Node>,
  rules: Readonly<Record<string, ReadRule>>,
): string[] {
  const problems: string[] = [];
  const reads = privateReads(nodes);
  for (const [id, { via, name }] of reads) {
    const rule = rules[id];
    const text = (nodes.get(id) as Node).text;
    if (rule === undefined) {
      problems.push(
        `${id} serves a report, a photo address or a name (via ${via}) to anyone: answer a ` +
          'signed-out call empty (`if (await signedOut(ctx)) return …`, convex/lib/signedIn.ts) ' +
          'and mark it gated, or write why it may stay open.',
      );
    } else if ((rule === 'gated' || 'unnamed' in rule) && !GATE.test(text)) {
      problems.push(
        `${id} is marked ${rule === 'gated' ? 'gated' : 'unnamed'}, but its handler never asks \`signedOut(ctx)\`.`,
      );
    } else if (typeof rule === 'object' && 'own' in rule && !OWN.test(text)) {
      problems.push(
        `${id} is marked as the caller's own, but its handler never reads the caller's profile.`,
      );
    } else if (typeof rule === 'object' && 'open' in rule && name !== null) {
      problems.push(
        `${id} stays open but reads a name or avatar (via ${name}): withhold who from a signed-out ` +
          'caller (`signedOut(ctx)`) and mark it unnamed, or gate it.',
      );
    }
  }
  for (const id of Object.keys(rules)) {
    if (!reads.has(id)) problems.push(`${id} has a rule but serves no private read now: drop it.`);
  }
  return problems;
}

/**
 * A client's subscriptions to a gated query that don't wait for sign-in: each `useQuery(`,
 * `usePaginatedQuery(` or `useQueries` record naming one must go through `useSignedInArgs(` or
 * `useSignedInQueries(` (each app's `lib/signedInArgs.ts`). `text` is one source; `gated` holds
 * `module.name`s.
 */
export function clientProblems(file: string, text: string, gated: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const m of text.matchAll(/\bapi\.(\w+)\.(\w+)\b/g)) {
    const name = `${m[1]}.${m[2]}`;
    if (!gated.has(name)) continue;
    const at = m.index ?? 0;
    const before = text.slice(Math.max(0, at - 40), at);
    // A type (`typeof api.x`) or a one-off call after sign-in (`convex.query(api.x, …)`).
    if (/typeof\s+$|\.query\(\s*$/.test(before)) continue;
    const call = /\b(useQuery|usePaginatedQuery)\(\s*$/.exec(before);
    if (call !== null) {
      const args = text.slice(at, at + 400);
      if (!/^[\w.]+\s*,\s*useSignedInArgs\(/.test(args)) {
        problems.push(
          `${file}: ${call[1]}(api.${name}, …) does not wait for sign-in (useSignedInArgs).`,
        );
      }
      continue;
    }
    // A `useQueries` record: the file hands it to `useSignedInQueries(`.
    if (!/\buseSignedInQueries\(/.test(text)) {
      problems.push(`${file}: api.${name} is read without waiting for sign-in.`);
    }
  }
  return problems;
}
