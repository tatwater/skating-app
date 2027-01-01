/**
 * **Which public queries serve what only a signed-in reader may read** (B07-2, D467): a report, a
 * post or a comment on one, a photo's address, a person's name or avatar. The guard
 * (`signedInReads.test.ts`) walks `limitReach`'s call graph from every public `query`.
 *
 * A node **serves a private read** when its own text reads the `reports`, `posts` or `comments`
 * table, fetches a report or a post by id, turns a stored file into an address
 * (`ctx.storage.getUrl(`), or reads a profile's `displayName` or `profileImageUrl`. An `open` one fails
 * if its walk reaches a name or avatar at all; one that withholds who from a signed-out caller is
 * marked `unnamed` instead, and must branch on `signedOut(ctx)`. A person's profile id is not looked
 * for (`createdByUserId` on a hazard list is withheld by hand, and checked by the convex suite). The
 * walk is reachability, as the limits guard's is: a read on a branch never taken still counts.
 */

import type { Node } from './limitReach';

const PRIVATE_READ =
  /\.query\('(?:reports|posts|comments)'\)|\bdb\.get\(\s*(?:args\.)?(?:reportId|postId|report\.postId)\s*\)|\bgetViewableReport\(|\bctx\.storage\.getUrl\(|\.(?:displayName|profileImageUrl)\b/;
/** The part of a private read that is a person: their name or avatar. */
const NAME_READ = /\.(?:displayName|profileImageUrl)\b/;

/** Throws for a caller with no identity, so a signed-out call never reaches the read. */
const SIGNED_IN_ALREADY = /\brequire(?:Capability|Role|Profile|Contributor)\(/;

/**
 * The gate (`lib/signedIn` in convex): the query's own text **branches on** whether the caller is
 * signed out — `if (await signedOut(ctx))`, `(await signedOut(ctx)) ? … : …`, or its answer held in a name the text then tests
 * (`anonymous || …`, `anonymous ? … : …`, `if (anonymous)`). A bare mention, or an answer held and
 * never read, is not a gate.
 */
export function gates(text: string): boolean {
  if (
    /\bif \(\s*await signedOut\(ctx\)\s*\)|\(\s*await signedOut\(ctx\)\s*\)\s*(?:\?|&&|\|\|)/.test(
      text,
    )
  )
    return true;
  for (const m of text.matchAll(/\b(?:const|let) (\w+) = await signedOut\(ctx\);/g)) {
    const name = m[1] as string;
    const rest = text.slice((m.index ?? 0) + m[0].length);
    const tested = new RegExp(
      `\\bif \\(\\s*!?${name}\\b|(?<![\\w.])!?${name}\\s*(?:\\|\\||&&|\\?(?!\\.))`,
    );
    if (tested.test(rest)) return true;
  }
  return false;
}

/** Reads the caller's own profile, so a caller with none (signed out) is answered nothing of anyone's. */
const OWN = /\bgetCurrentProfile\(ctx\)/;

/**
 * - `gated`: answers a signed-out call empty (checked: its handler branches on `signedOut(ctx)`,
 *   {@link gates}; what the branch returns is the convex suite's to check);
 * - `unnamed`: answers a signed-out call in full, without who (checked the same way) — hazards (D3);
 * - `own`: only the caller's own rows (checked: its handler calls `getCurrentProfile(ctx)`);
 * - `open`: stays open, and its walk reaches no name or avatar (checked).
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
    } else if ((rule === 'gated' || 'unnamed' in rule) && !gates(text)) {
      problems.push(
        `${id} is marked ${rule === 'gated' ? 'gated' : 'unnamed'}, but its handler never branches ` +
          'on `signedOut(ctx)`.',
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
 * `usePaginatedQuery(`, `useSpareRead(` (the web's, for a read a page is whole without) or `useQueries`
 * record naming one must go through `useSignedInArgs(` or `useSignedInQueries(` (each app's
 * `lib/signedInArgs.ts`). `text` is one source; `gated` holds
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
    const call = /\b(useQuery|usePaginatedQuery|useSpareRead)\(\s*$/.exec(before);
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

/**
 * **Unknown is never "none"** (B07-2): a gated read answers nothing until Convex says the caller is
 * signed in, so a default that turns that `undefined` into an empty list, a zero, a null or an empty
 * object draws a claim the read never made ("No comments yet", "No recent reports"). Found: a
 * `const name = useQuery(api.<gated>…)`, or `useSpareRead(`, whose name the same file then defaults — `name ?? []`,
 * `?? 0`, `?? null` or `?? {}`, a cast between allowed (`(name as T) ?? []`) — reported as
 * `file#name`; the guard holds the ones that draw no claim, each with why. Not found: a paginated
 * read, a `useQueries` record, a result destructured or renamed before the default.
 */
export function clientDefaults(file: string, text: string, gated: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /\bconst (\w+) = (?:useQuery|useSpareRead)\(\s*api\.(\w+)\.(\w+)\b/g,
  )) {
    if (!gated.has(`${m[2]}.${m[3]}`)) continue;
    const name = m[1] as string;
    const defaulted = new RegExp(
      `(?<![\\w.])${name}(?:\\s+as\\s+[^?]+?)?\\s*\\?\\?\\s*(?:\\[\\]|0\\b|null\\b|\\{\\})`,
    );
    if (defaulted.test(text)) out.push(`${file}#${name}`);
  }
  return out;
}
