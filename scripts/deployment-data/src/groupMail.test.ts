/**
 * **`read-group-mail`**, over a CLI stood in for (no deployment is contacted). The query's own text is
 * run against `convex-test`, a fresh execution for each page, so the index, the paging and the group's
 * name are proven, not only the loop around them. No function module is loaded, so the convex suite's
 * harness has nothing to transform here; one `.paginate()` a query is asserted on the text instead.
 * Every person and message is invented.
 */

import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import schema from '@skating/convex/schema';
import { convexTest } from 'convex-test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  formatGroupMail,
  GROUP_MAIL_PAGE_ROWS,
  groupMailQuery,
  parseGroupMailPage,
  readGroupMail,
  sinceMs,
} from './groupMail';
import { type CliRunner, PROBE } from './preflight';
import { tempDir } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());
const path = () => join(dir, `mail${n++}.jsonl`);

const NAME = 'happy-animal-123';
const JULY = Date.UTC(2026, 6, 1);
type Answer = { code: number; stdout: string; stderr: string };
const ok = (value: unknown): Answer => ({
  code: 0,
  stdout: `${JSON.stringify(value, null, 2)}\n`,
  stderr: '',
});

/** A CLI that answers the probe as `type`/`name`, and each query with `answer`. */
function fakeCli(answer: (query: string) => Promise<Answer>, type = 'prod', name = NAME) {
  const seen: { args: readonly string[]; files: string[] }[] = [];
  const run: CliRunner = async (args, cwd) => {
    seen.push({ args, files: await readdir(cwd) });
    if (args[0] === 'env') {
      return {
        code: 0,
        stdout: '',
        stderr: `✖ Environment variable "${PROBE}" not found (on ${type} deployment ${name})\n`,
      };
    }
    return answer(args[args.indexOf('--inline-query') + 1] as string);
  };
  return { run, seen };
}
const never = () =>
  fakeCli(async () => {
    throw new Error('never asked');
  });

/** An archive of `rows` messages a minute apart from July 1, as the backend would answer about it. */
async function archive(rows: number) {
  // No function is called, so the one module named is only what tells it where the root is.
  const t = convexTest(schema, { './_generated/api.js': async () => ({}) });
  await t.run(async (ctx) => {
    const groupId = await ctx.db.insert('skatingGroups', {
      name: 'Example Skaters',
      address: 'skaters@example.com',
      states: ['VT'],
      test: true,
      active: true,
      updatedAt: 0,
    });
    // Inserted newest first: the order in the file is the index's, not the insertion's.
    for (let i = rows - 1; i >= 0; i--) {
      const stored = i % 3 !== 2;
      await ctx.db.insert('groupMail', {
        emailId: `em_${i}`,
        receivedAt: JULY + i * 60_000,
        status: stored ? 'stored' : 'capped',
        attempts: 1,
        ...(i % 3 !== 1 ? { groupId, matchedBy: 'recipient' as const } : {}),
        ...(stored
          ? {
              fromName: 'Pat Example',
              fromEmail: 'pat@example.com',
              senderKey: 'pat@example.com',
              subject: `Ice ${i}`,
              text: 'Two inches…\n"black" ice',
              headers: { sender: 'skaters@example.com' },
            }
          : {}),
      });
    }
  });
  const evaluate = async (query: string) => {
    const body = new Function('ctx', `return (async () => { ${query} })();`);
    return ok(await t.run((ctx) => body(ctx)));
  };
  return evaluate;
}

const linesOf = async (file: string) =>
  (await readFile(file, 'utf8'))
    .trimEnd()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('read-group-mail', () => {
  test('proves the deployment, then reads every page in order; rows without text are kept', async () => {
    const out = path();
    const total = 2 * GROUP_MAIL_PAGE_ROWS + 1;
    const { run, seen } = fakeCli(await archive(total));
    const read = await readGroupMail(NAME, 'production', out, null, run);

    expect(seen.map((c) => c.args.slice(0, 4))).toEqual([
      ['env', 'get', PROBE, '--deployment'],
      ...Array.from({ length: 3 }, () => ['run', '--deployment', NAME, '--inline-query']),
    ]);
    // From the empty folder each time, so no env file can choose the deployment.
    for (const c of seen) expect(c.files).toEqual(['package.json']);

    const lines = await linesOf(out);
    expect(lines.map((l) => l.receivedAt)).toEqual(
      Array.from({ length: total }, (_, i) => JULY + i * 60_000),
    );
    expect(lines[0]).toEqual({
      receivedAt: JULY,
      status: 'stored',
      group: 'Example Skaters',
      fromName: 'Pat Example',
      fromEmail: 'pat@example.com',
      subject: 'Ice 0',
      text: 'Two inches…\n"black" ice',
      headers: { sender: 'skaters@example.com' },
    });
    expect(lines[1]).toMatchObject({ status: 'stored', group: null });
    expect(lines[2]).toEqual({
      receivedAt: JULY + 120_000,
      status: 'capped',
      group: 'Example Skaters',
    });
    expect(existsSync(`${out}.partial`)).toBe(false);
    // Its owner's alone.
    expect((await stat(out)).mode & 0o077).toBe(0);

    const report = formatGroupMail(read);
    expect(report).toEqual([
      `read the group archive of prod deployment ${NAME}: 81 messages`,
      'by status',
      '  capped: 27',
      '  stored: 54',
      'by group',
      '  Example Skaters: 54',
      '  no group: 27',
    ]);
    expect(report.join('\n')).not.toMatch(/Pat|@|Ice \d|inches/);
  });

  test('--since keeps only what arrived from that midnight on, on every page', async () => {
    const out = path();
    const { run } = fakeCli(await archive(60));
    // Ten minutes in: not a date anyone can type, but the bound is what is under test.
    const read = await readGroupMail(NAME, 'production', out, JULY + 10 * 60_000, run);
    expect(read.rows).toBe(50);
    expect((await linesOf(out))[0]?.receivedAt).toBe(JULY + 10 * 60_000);
  });

  test('an empty archive is an empty file and no counts', async () => {
    const out = path();
    const { run } = fakeCli(await archive(0));
    const read = await readGroupMail(NAME, 'production', out, null, run);
    expect(read).toMatchObject({ type: 'prod', name: NAME, rows: 0 });
    expect(await readFile(out, 'utf8')).toBe('');
  });

  test('refuses before asking anything: an output or a partial there, a name it can’t prove', async () => {
    const cli = never();
    const there = path();
    await writeFile(there, 'mine');
    await expect(readGroupMail(NAME, 'production', there, null, cli.run)).rejects.toThrow(
      `refused: ${there} already exists`,
    );
    expect(await readFile(there, 'utf8')).toBe('mine');
    const left = path();
    await writeFile(`${left}.partial`, 'another run');
    await expect(readGroupMail(NAME, 'production', left, null, cli.run)).rejects.toThrow(
      'is left from an earlier run',
    );
    expect(await readFile(`${left}.partial`, 'utf8')).toBe('another run');
    await expect(readGroupMail('prod', 'production', path(), null, cli.run)).rejects.toThrow(
      'name the deployment by its own name',
    );
    expect(cli.seen).toHaveLength(0);
  });

  test('another deployment, or another tier, answering: nothing is read', async () => {
    for (const [type, name] of [
      ['prod', 'other-animal-9'],
      ['dev', NAME],
    ] as const) {
      const out = path();
      const { run, seen } = fakeCli(async () => ok({}), type, name);
      await expect(readGroupMail(NAME, 'production', out, null, run)).rejects.toThrow(
        'nothing was done',
      );
      expect(seen).toHaveLength(1);
      expect(existsSync(`${out}.partial`)).toBe(false);
    }
  });

  test('a run that fails partway leaves no file at all, and quotes nobody', async () => {
    const good = await archive(GROUP_MAIL_PAGE_ROWS + 5);
    const second: [Answer, string][] = [
      [
        { code: 1, stdout: '', stderr: 'Error: Query failed: "pat@example.com wrote"' },
        'convex run failed (exit 1): Error: Query failed: …',
      ],
      [
        { code: 0, stdout: '{ "page": [ "pat@example.com', stderr: '' },
        'the CLI’s answer isn’t a page of the archive; nothing of it is shown',
      ],
      [
        { code: 0, stdout: '', stderr: 'Ignoring `--deployment` and using a deploy key' },
        'the CLI ignored the deployment named and chose one from its environment; nothing was done',
      ],
    ];
    for (const [answer, message] of second) {
      const out = path();
      let asked = 0;
      const { run } = fakeCli(async (q) => (asked++ === 0 ? good(q) : answer));
      const error = await readGroupMail(NAME, 'production', out, null, run).catch((e: Error) => e);
      expect((error as Error).message).toBe(message);
      expect(asked).toBe(2);
      expect(existsSync(out)).toBe(false);
      expect(existsSync(`${out}.partial`)).toBe(false);
    }
  });

  test('pages that stop moving on are refused, never read forever', async () => {
    const out = path();
    const { run, seen } = fakeCli(async () => ok({ page: [], done: false, cursor: 'same' }));
    await expect(readGroupMail(NAME, 'production', out, null, run)).rejects.toThrow(
      'stopped moving on',
    );
    expect(seen).toHaveLength(3);
    expect(existsSync(`${out}.partial`)).toBe(false);
  });

  test('a file that appears meanwhile is never replaced', async () => {
    const out = path();
    const { run } = fakeCli(async () => {
      await writeFile(out, 'theirs');
      return ok({ page: [], done: true, cursor: 'end' });
    });
    await expect(readGroupMail(NAME, 'production', out, null, run)).rejects.toThrow(
      'appeared while reading',
    );
    expect(await readFile(out, 'utf8')).toBe('theirs');
    // And another run's partial, taken between the check and the start, is left to it.
    const raced = path();
    const other: CliRunner = async (args, cwd) => {
      await writeFile(`${raced}.partial`, 'theirs');
      return never().run(args, cwd);
    };
    await expect(readGroupMail(NAME, 'production', raced, null, other)).rejects.toThrow(
      'is left from an earlier run',
    );
    expect(await readFile(`${raced}.partial`, 'utf8')).toBe('theirs');
  });
});

describe('the query and its inputs', () => {
  test('one paginated read of the index; the cursor goes in as a JSON string', () => {
    const plain = groupMailQuery(null, null);
    expect(plain.match(/\.paginate\(/g)).toHaveLength(1);
    expect(plain).toContain('.withIndex("by_received")');
    expect(plain).toContain('cursor: null');
    const hostile = '" }); throw 1; //\n';
    expect(groupMailQuery(JULY, hostile)).toContain(`cursor: ${JSON.stringify(hostile)}`);
    expect(groupMailQuery(JULY, null)).toContain(`q.gte("receivedAt", ${JULY})`);
  });

  test('--since is a real date, or refused', () => {
    expect(sinceMs(undefined)).toBeNull();
    expect(sinceMs('2026-07-01')).toBe(JULY);
    for (const bad of [
      '',
      '2026-7-1',
      '2026-02-30',
      '2026-13-01',
      '2026-07-01T00:00',
      '0) || (1',
    ]) {
      expect(() => sinceMs(bad), bad).toThrow('--since is a date like');
    }
  });

  test('an answer of any other shape is refused', () => {
    const row = { receivedAt: 1, status: 'stored', group: null };
    expect(
      parseGroupMailPage(JSON.stringify({ page: [row], done: true, cursor: 'c' })).page,
    ).toEqual([row]);
    for (const bad of [
      null,
      [],
      { page: {}, done: true, cursor: 'c' },
      { page: [null], done: true, cursor: 'c' },
      { page: [{ ...row, status: 1 }], done: true, cursor: 'c' },
      { page: [{ ...row, group: 7 }], done: true, cursor: 'c' },
      { page: [row], done: 'yes', cursor: 'c' },
      { page: [row], done: false },
    ]) {
      expect(() => parseGroupMailPage(JSON.stringify(bad))).toThrow('nothing of it is shown');
    }
  });
});
