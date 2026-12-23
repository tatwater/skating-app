/**
 * **Which public Convex functions reach a paid or shared service** (B07-2): the call graph the
 * limits guard (`outsideCallLimits.test.ts`) walks.
 *
 * Read as text, like the other guards (`sourceScan`): each source's comments are blanked, its
 * top-level declarations are the graph's nodes, and an edge is one of
 *
 * - a reference to a registered function, `internal.<module>.<name>` or `api.<module>.<name>` —
 *   which is how a mutation schedules an action and an action runs another (`runAfter`, `runAt`,
 *   `runAction`, `runMutation`), so scheduled and action-to-action calls are followed;
 * - a bare identifier naming a top-level declaration of the same file, or a name the file imports
 *   from another convex source (`./lib/x`, `../x`), which is how a helper is followed.
 *
 * A node is a **sink** when its own text sends something out: `fetch(` (an outside service; in
 * `lib/resend.ts` it is mail), `ctx.storage.generateUploadUrl(` / `ctx.storage.store(` (a stored
 * file), or a row in `notificationQueue` (mail its cron sends later, off any person's walk). A node **declares a limit** when its own text calls the limiter (`takeLimit(`,
 * `takeLimitInAction(`, or the action-side mutation `internal.limits.take`) with a quoted action;
 * `countLimit(`, which counts and never refuses, is not a limit.
 *
 * **What it can't see**, said plainly in the guard's docblock too: a function passed through a
 * value it doesn't name (a table of handlers looked up by a key built at runtime, `ctx.runAction`
 * on a reference held in a variable typed elsewhere), a declaration's text that runs past the next
 * top-level declaration's start (the body is cut there), a re-export (`export { x } from`), an
 * `import * as`, a route registered other than by a line starting `http.route({` (in a loop
 * or not) with its `path` first, and mail queued in any table but `notificationQueue` and sent by a cron (a scheduled send
 * is followed; a row a cron picks up later is not). A reached sink on a branch the function never
 * takes still counts: the walk is reachability, not a proof that a call happens, nor that the limit
 * comes before the call.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { CONVEX, sources, uncommented } from './sourceScan';

export type SinkKind = 'outside' | 'mail' | 'storage';

/**
 * Mail sent later: a row in the queue a cron drains into mail (`notificationQueue`, B07-2). The send
 * is the cron's, off any person's walk, so the write that queues it is taken as the sink.
 */
const QUEUED_MAIL = /\bctx\.db\.insert\(\s*'notificationQueue'/;

export interface Node {
  /** `file.ts#name`, the file relative to `convex/`. */
  id: string;
  file: string;
  name: string;
  /** The registration kind for a registered function, else `null` (a helper). */
  kind: string | null;
  text: string;
  /** Edges: the ids this node's text names. */
  calls: string[];
  sinks: SinkKind[];
  /** The limiter actions its own text takes. */
  limits: string[];
}

const REGISTERED =
  /^export const (\w+) = (query|mutation|action|internalQuery|internalMutation|internalAction|httpAction)\(/;
const DECLARATION = /^(?:export )?(?:const|let|async function\*?|function\*?) (\w+)/gm;
/**
 * An HTTP route (`http.ts`): public, named by its method and path — a quoted path, or the constant or function
 * that holds one (`GET EMAIL_IMAGE_PATH`). Missing a route would fold its handler into the node
 * before it, under that node's rule.
 */
const ROUTE =
  /^\s*http\.route\(\{\s*path(?:Prefix)?:\s*(?:'([^']+)'|([A-Za-z_]\w*)(?:\([^()]*\))?),\s*method:\s*'(\w+)'/gm;
const IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'/g;
const REFERENCE = /\b(?:internal|api)\.(\w+)\.(\w+)\b/g;
const LIMIT_CALL = /\b(?:takeLimit|takeLimitInAction)\(\s*[\w.]+\s*,[^)]*?'(\w+)'/g;
const ACTION_LIMIT = /internal\.limits\.take\b[\s\S]{0,200}?action:\s*'(\w+)'/g;

function resolveImport(fromFile: string, spec: string, known: Set<string>): string | null {
  const base = join(dirname(fromFile), spec);
  for (const candidate of [`${base}.ts`, join(base, 'index.ts')]) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}

/** The graph over every non-test convex source. */
export function buildGraph(root: string = CONVEX): Map<string, Node> {
  const files = sources(root).map((p) => relative(root, p));
  const known = new Set(files);
  const nodes = new Map<string, Node>();
  const parsed = files.map((file) => {
    const text = uncommented(readFileSync(resolve(root, file), 'utf8'));
    const starts = [
      ...[...text.matchAll(DECLARATION)].map((m) => ({
        name: m[1] as string,
        at: m.index ?? 0,
        route: false,
      })),
      ...[...text.matchAll(ROUTE)].map((m) => ({
        name: `${m[3]} ${m[1] ?? m[2]}`,
        at: m.index ?? 0,
        route: true,
      })),
    ].sort((a, b) => a.at - b.at);
    const imports = new Map<string, string>();
    for (const m of text.matchAll(IMPORT)) {
      const target = resolveImport(file, m[2] as string, known);
      if (target === null) continue;
      for (const part of (m[1] as string).split(',')) {
        const bits = part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/);
        const imported = bits[0]?.trim();
        const local = (bits[1] ?? bits[0])?.trim();
        if (imported && local) imports.set(local, `${target}#${imported}`);
      }
    }
    return { file, text, starts, imports };
  });
  for (const { file, text, starts } of parsed) {
    starts.forEach((s, i) => {
      const end = starts[i + 1]?.at ?? text.length;
      const body = text.slice(s.at, end);
      const reg = REGISTERED.exec(body);
      const kind = s.route ? 'httpRoute' : reg ? (reg[2] as string) : null;
      const sinks = new Set<SinkKind>();
      if (/\bfetch\(/.test(body)) sinks.add(file === join('lib', 'resend.ts') ? 'mail' : 'outside');
      if (/\bctx\.storage\.(?:generateUploadUrl|store)\(/.test(body)) sinks.add('storage');
      if (QUEUED_MAIL.test(body)) sinks.add('mail');
      const limits = [
        ...[...body.matchAll(LIMIT_CALL)].map((m) => m[1] as string),
        ...[...body.matchAll(ACTION_LIMIT)].map((m) => m[1] as string),
      ];
      nodes.set(`${file}#${s.name}`, {
        id: `${file}#${s.name}`,
        file,
        name: s.name,
        kind,
        text: body,
        calls: [],
        sinks: [...sinks],
        limits,
      });
    });
  }
  for (const { file, starts, imports } of parsed) {
    // A registered function is reached through `internal.`/`api.`, never by its bare name: a bare
    // name of one (a sibling's `args` reused, say) is not a call.
    const local = new Set(
      starts.filter((s) => nodes.get(`${file}#${s.name}`)?.kind === null).map((s) => s.name),
    );
    for (const s of starts) {
      const node = nodes.get(`${file}#${s.name}`) as Node;
      const calls = new Set<string>();
      // The body after its own name, so a declaration doesn't name itself.
      const body = s.route ? node.text : node.text.slice(node.text.indexOf(s.name) + s.name.length);
      for (const m of body.matchAll(REFERENCE)) {
        const id = `${m[1]}.ts#${m[2]}`;
        if (nodes.has(id)) calls.add(id);
      }
      for (const m of body.matchAll(/(?<![\w$.'"`])([A-Za-z_$][\w$]*)\b/g)) {
        const name = m[1] as string;
        if (name === s.name) continue;
        if (local.has(name)) calls.add(`${file}#${name}`);
        else {
          const target = imports.get(name);
          if (target !== undefined && nodes.get(target)?.kind === null) calls.add(target);
        }
      }
      node.calls = [...calls];
    }
  }
  return nodes;
}

/** The public kinds: what a client (or anyone holding the address) can call. */
export const PUBLIC_KINDS = new Set(['mutation', 'action', 'httpAction', 'httpRoute']);

export interface Reach {
  id: string;
  sinks: SinkKind[];
  /** One path from the function to a sink, for the failure message. */
  path: string[];
  /** Every limiter action taken anywhere in the walk. */
  limits: string[];
  /** Every node the walk reached, the function's own included. */
  reached: string[];
}

/** Every public function that reaches a sink, with what it reaches and the limits on its way. */
export function publicReach(nodes: Map<string, Node>): Reach[] {
  const out: Reach[] = [];
  for (const node of nodes.values()) {
    if (node.kind === null || !PUBLIC_KINDS.has(node.kind)) continue;
    const seen = new Map<string, string | null>([[node.id, null]]);
    const queue = [node.id];
    const sinks = new Set<SinkKind>();
    const limits = new Set<string>();
    let firstSink: string | null = null;
    while (queue.length > 0) {
      const id = queue.shift() as string;
      const n = nodes.get(id) as Node;
      for (const s of n.sinks) sinks.add(s);
      for (const l of n.limits) limits.add(l);
      if (n.sinks.length > 0 && firstSink === null) firstSink = id;
      for (const next of n.calls) {
        if (seen.has(next)) continue;
        seen.set(next, id);
        queue.push(next);
      }
    }
    if (sinks.size === 0 || firstSink === null) continue;
    const path: string[] = [];
    for (let at: string | null = firstSink; at !== null; at = seen.get(at) ?? null)
      path.unshift(at);
    out.push({
      id: node.id,
      sinks: [...sinks].sort(),
      path,
      limits: [...limits].sort(),
      reached: [...seen.keys()],
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * How a public function that reaches a sink answers for it — one of:
 *
 * - `limit`: the person's limit it takes (`LIMITS` in core's `rateLimits.ts`), found on its walk;
 * - `staff`: console staff only — its own handler, or a helper of its own file it calls, gates on
 *   `requireCapability(` or `requireRole(` (every capability is staff's; D217);
 * - `bounded`: an older bound of its own, named by a token (`by`) the walk's text must hold;
 * - `exempt`: a written reason, and nothing checked.
 */
export type Rule =
  | { limit: string }
  | { staff: string }
  | { bounded: string; by: string }
  | { exempt: string };

const STAFF_GATE = /\brequire(?:Capability|Role)\(/;

/** What is wrong with `rules` against the graph: an empty list is a pass. */
export function ruleProblems(
  nodes: Map<string, Node>,
  rules: Readonly<Record<string, Rule>>,
): string[] {
  const problems: string[] = [];
  const reaches = publicReach(nodes);
  const reaching = new Set(reaches.map((r) => r.id));
  for (const r of reaches) {
    const rule = rules[r.id];
    const via = r.path.join(' → ');
    if (rule === undefined) {
      problems.push(
        `${r.id} reaches ${r.sinks.join(', ')} (${via}) and declares no limit: take one ` +
          '(LIMITS in packages/core/src/rateLimits.ts) or write its exemption in the guard.',
      );
      continue;
    }
    if ('limit' in rule && !r.limits.includes(rule.limit)) {
      problems.push(
        `${r.id} is declared under the '${rule.limit}' limit, but nothing on its walk takes it` +
          (r.limits.length > 0 ? ` (it takes ${r.limits.join(', ')}).` : '.'),
      );
    }
    if ('staff' in rule) {
      const own = nodes.get(r.id) as Node;
      const gated =
        STAFF_GATE.test(own.text) ||
        own.calls.some(
          (c) => c.startsWith(`${own.file}#`) && STAFF_GATE.test(nodes.get(c)?.text ?? ''),
        );
      if (!gated) {
        problems.push(
          `${r.id} is declared staff-only, but neither it nor its own file’s helpers gate on a capability.`,
        );
      }
    }
    if ('bounded' in rule && !r.reached.some((id) => nodes.get(id)?.text.includes(rule.by))) {
      problems.push(`${r.id}'s bound is '${rule.by}', which its walk never reaches.`);
    }
  }
  for (const id of Object.keys(rules)) {
    if (!reaching.has(id)) {
      problems.push(
        `${id} has a rule but no longer reaches a sink (or no longer exists): drop it.`,
      );
    }
  }
  return problems;
}
