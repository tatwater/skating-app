/**
 * **Which public queries serve what only a signed-in reader may read** (B07-2, Q16): a report, a
 * post or a comment on one, a photo's address, a person's name or avatar. The guard
 * (`signedInReads.test.ts`) walks `limitReach`'s call graph from every public `query`.
 *
 * A node **serves a private read** when its own text reads the `reports`, `posts` or `comments`
 * table, fetches a report or a post by id, turns a stored file into an address
 * (`ctx.storage.getUrl(`), or reads a profile's `displayName` or `profileImageUrl`. The walk is
 * reachability, as the limits guard's is: a read on a branch never taken still counts.
 */

import type { Node } from './limitReach';

const PRIVATE_READ =
  /\.query\('(?:reports|posts|comments)'\)|\bdb\.get\(\s*(?:args\.)?(?:reportId|postId|report\.postId)\s*\)|\bgetViewableReport\(|\bctx\.storage\.getUrl\(|\.(?:displayName|profileImageUrl)\b/;

/** Throws for a caller with no identity, so a signed-out call never reaches the read. */
const SIGNED_IN_ALREADY = /\brequire(?:Capability|Role|Profile|Contributor)\(/;

/** The gate (`lib/signedIn` in convex): the query's own text answers a signed-out call empty. */
const GATE = /\bawait signedOut\(ctx\)/;

/** `gated`: answers signed-out callers empty (checked); else a written reason it may stay open. */
export type ReadRule = 'gated' | { open: string };

/** Every public query whose walk serves a private read, with the first node that does. */
export function privateReads(nodes: Map<string, Node>): Map<string, string> {
  const out = new Map<string, string>();
  for (const node of nodes.values()) {
    if (node.kind !== 'query' || SIGNED_IN_ALREADY.test(node.text)) continue;
    const seen = new Set([node.id]);
    const queue = [node.id];
    while (queue.length > 0) {
      const id = queue.shift() as string;
      const n = nodes.get(id) as Node;
      if (PRIVATE_READ.test(n.text)) {
        out.set(node.id, id);
        break;
      }
      for (const next of n.calls) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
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
  for (const [id, via] of reads) {
    const rule = rules[id];
    if (rule === undefined) {
      problems.push(
        `${id} serves a report, a photo address or a name (via ${via}) to anyone: answer a ` +
          'signed-out call empty (`if (await signedOut(ctx)) return …`, convex/lib/signedIn.ts) ' +
          'and mark it gated, or write why it may stay open.',
      );
    } else if (rule === 'gated' && !GATE.test((nodes.get(id) as Node).text)) {
      problems.push(`${id} is marked gated, but its handler never asks \`signedOut(ctx)\`.`);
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
