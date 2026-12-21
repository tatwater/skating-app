import { RUN_SILENT_MS, START_WAIT_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { REFRESH_TABLES } from '../rulings/tableRulings';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { dispatchWorkflow, REFRESH_REFUSALS } from './devRefresh';
import { DEV_HOST, PROD_HOST, resetTierLog } from './lib/deployment';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/**
 * **Dev's refresh from production** (B07 §5): the press, the workflow's steps, the page's read and
 * the banner's one value — refused off dev at every door, and a run that ends without the workflow
 * closing it never holds the button for good.
 */

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

type T = ReturnType<typeof convexTest>;

async function person(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  status: 'active' | 'suspended' = 'active',
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `Name of ${subject}`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const onDev = () => {
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_HOST}`);
};
const onProduction = () => {
  vi.stubEnv('DEPLOYMENT_TIER', 'production');
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${PROD_HOST}`);
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetTierLog();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onDev();
  vi.stubEnv('REFRESH_DISPATCH_TOKEN', 'github_pat_test');
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const RUN_URL = 'https://github.com/tatwater/skating-app/actions/runs/123456';

/** A run pressed by `who` and picked up by the workflow. */
async function running(t: T, who: { as: ReturnType<T['withIdentity']> }) {
  const { run } = await who.as.action(api.devRefresh.start, {});
  expect(await t.mutation(internal.devRefresh.begin, { run, githubRunUrl: RUN_URL })).toEqual({
    go: true,
    host: DEV_HOST,
  });
  return run;
}

const rowOf = (t: T, run: Id<'devRefreshRuns'>) => t.run((ctx) => ctx.db.get(run));

/** A count for every refreshed table, `n` unless `except` says otherwise. */
const everyTable = (n: number, except: Record<string, number> = {}) =>
  Object.fromEntries([...REFRESH_TABLES].map((table) => [table, except[table] ?? n]));

describe('the press', () => {
  test('any staff member starts one on dev: a requested row, and GitHub asked to run it', async () => {
    const t = convexTest(schema, modules);
    const mod = await person(t, 'mod', 'moderator');
    const { run } = await mod.as.action(api.devRefresh.start, {});
    const row = await rowOf(t, run);
    expect(row).toMatchObject({ requestedBy: mod.id, state: 'requested' });
    expect(row?.tables.map((x: { table: string }) => x.table)).toEqual([...REFRESH_TABLES].sort());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.github.com/repos/tatwater/skating-app/actions/workflows/refresh-dev.yml/dispatches',
    );
    expect(JSON.parse(String(init.body))).toEqual({ ref: 'main', inputs: { run } });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer github_pat_test');
  });

  test('a member is refused, and nothing is written or sent', async () => {
    const t = convexTest(schema, modules);
    const member = await person(t, 'member', 'member');
    await expect(member.as.action(api.devRefresh.start, {})).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query('devRefreshRuns').collect())).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('refused on production, and with no tier: the server never starts one there', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    onProduction();
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.notDev,
    );
    vi.stubEnv('DEPLOYMENT_TIER', '');
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.notDev,
    );
    // Dev's tier stated on production's own host is a contradiction, so no tier: refused too.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    vi.stubEnv('CONVEX_CLOUD_URL', `https://${PROD_HOST}`);
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.notDev,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('refused without the token, before anything is written', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    vi.stubEnv('REFRESH_DISPATCH_TOKEN', '');
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.noToken,
    );
    expect(await t.run((ctx) => ctx.db.query('devRefreshRuns').collect())).toEqual([]);
  });

  test('GitHub refusing (or not answering) closes the row at starting, said in the toast', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    fetchMock.mockResolvedValueOnce(new Response('{"message":"Server Error"}', { status: 500 }));
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.github,
    );
    const [row] = await t.run((ctx) => ctx.db.query('devRefreshRuns').collect());
    expect(row).toMatchObject({ state: 'failed', step: 'starting' });
    // Not the token's fault, so no reason is kept.
    expect(row?.refusal).toBeUndefined();
    // The button is free again at once, and a network failure reads the same.
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(
      REFRESH_REFUSALS.github,
    );
  });

  test('GitHub turning the token down (a lapsed one answers 401) is kept on the row for the page', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const mod = await person(t, 'mod', 'moderator');
    fetchMock.mockResolvedValueOnce(new Response('{"message":"Bad credentials"}', { status: 401 }));
    const refused = admin.as.action(api.devRefresh.start, {});
    await expect(refused).rejects.toThrow(REFRESH_REFUSALS.token);
    // The toast says what happened and where the steps are, and never the token.
    expect(REFRESH_REFUSALS.token).not.toContain('github_pat_test');
    await refused.catch((e: unknown) => expect(String(e)).not.toContain('github_pat_test'));
    const [row] = await t.run((ctx) => ctx.db.query('devRefreshRuns').collect());
    expect(row).toMatchObject({ state: 'failed', step: 'starting', refusal: 'token' });
    // Any staff member who opens the page reads it, so the steps stay up after the toast.
    const status = await mod.as.query(api.devRefresh.status, {});
    expect(status).toMatchObject({ configured: true, run: { state: 'failed', refusal: 'token' } });
    expect(JSON.stringify(status)).not.toContain('github_pat_test');
    // A press made without its permission (403) reads the same; the next press that starts clears
    // it, since the page reads the newest run.
    fetchMock.mockResolvedValueOnce(
      new Response('{"message":"Resource not accessible by personal access token"}', {
        status: 403,
      }),
    );
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(REFRESH_REFUSALS.token);
    await admin.as.action(api.devRefresh.start, {});
    const after = await mod.as.query(api.devRefresh.status, {});
    expect(after).toMatchObject({ run: { state: 'requested' } });
    expect(after.available && after.run !== null && 'refusal' in after.run).toBe(false);
  });

  test('a second press while one holds the button is refused', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    await admin.as.action(api.devRefresh.start, {});
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(REFRESH_REFUSALS.busy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('a press GitHub never picked up frees the button after its wait, and is closed by the next', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 17, 12));
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const { run: first } = await admin.as.action(api.devRefresh.start, {});
    vi.setSystemTime(Date.now() + START_WAIT_MS);
    const { run: second } = await admin.as.action(api.devRefresh.start, {});
    expect(await rowOf(t, first)).toMatchObject({ state: 'failed', step: 'starting' });
    expect(await rowOf(t, second)).toMatchObject({ state: 'requested' });
    // The first's workflow, queued late, finds a newer press and does nothing.
    expect(
      await t.mutation(internal.devRefresh.begin, { run: first, githubRunUrl: RUN_URL }),
    ).toMatchObject({ go: false });
  });

  test('a run silent past its clock frees the button, and is closed on the step it reached', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 17, 12));
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const run = await running(t, admin);
    await t.mutation(internal.devRefresh.step, { run, step: 'importing' });
    const heard = (await rowOf(t, run))?.updatedAt as number;
    vi.setSystemTime(heard + RUN_SILENT_MS - 10);
    await expect(admin.as.action(api.devRefresh.start, {})).rejects.toThrow(REFRESH_REFUSALS.busy);
    vi.setSystemTime(heard + RUN_SILENT_MS);
    await admin.as.action(api.devRefresh.start, {});
    expect(await rowOf(t, run)).toMatchObject({ state: 'failed', step: 'importing' });
    // Its runner, if it ever speaks again, can't write over the next run.
    await expect(t.mutation(internal.devRefresh.step, { run, step: 'seeding' })).rejects.toThrow(
      'isn’t running',
    );
  });
});

describe('the workflow’s steps', () => {
  test('a whole run: begin, steps, counts before, imported and after, finish', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const run = await running(t, admin);
    expect(await rowOf(t, run)).toMatchObject({
      state: 'running',
      step: 'counting',
      githubRunUrl: RUN_URL,
    });
    await t.mutation(internal.devRefresh.counts, {
      run,
      phase: 'before',
      counts: { waterBodies: 10, weatherDays: 3 },
    });
    expect(await t.mutation(internal.devRefresh.step, { run, step: 'importing' })).toEqual({
      host: DEV_HOST,
    });
    expect(
      await t.mutation(internal.devRefresh.counts, {
        run,
        phase: 'imported',
        counts: everyTable(5, { waterBodies: 12, weatherDays: 2 }),
      }),
    ).toBeNull();
    // The weather archive's crons are marked `production`, and this dev doesn't write the shared
    // data: weatherDays moving is a difference dev's jobs don't explain. The library queue's drain
    // runs everywhere: its count falling is theirs.
    expect(
      await t.mutation(internal.devRefresh.counts, {
        run,
        phase: 'after',
        counts: everyTable(5, { waterBodies: 12, weatherDays: 0, bodyLibraryQueue: 1 }),
      }),
    ).toEqual({
      devJobs: ['bodyLibraryQueue'],
      unexplained: ['weatherDays'],
      emptied: ['weatherDays'],
    });
    expect(
      await t.mutation(internal.devRefresh.finish, { run, outcome: 'succeeded', seed: 'refiled' }),
    ).toEqual({ closed: true, host: DEV_HOST, unexplained: ['weatherDays'] });
    const row = await rowOf(t, run);
    expect(row).toMatchObject({
      state: 'succeeded',
      step: 'importing',
      seed: 'refiled',
      devJobs: ['bodyLibraryQueue'],
      unexplained: ['weatherDays'],
    });
    expect(row?.finishedAt).toBeTypeOf('number');
    expect(row?.tables.find((x: { table: string }) => x.table === 'waterBodies')).toEqual({
      table: 'waterBodies',
      before: 10,
      imported: 12,
      after: 12,
    });
    expect(row?.tables.find((x: { table: string }) => x.table === 'weatherDays')).toEqual({
      table: 'weatherDays',
      before: 3,
      imported: 2,
      after: 0,
    });
    // Closed: no step writes to it again, and a second close leaves it as it is.
    await expect(t.mutation(internal.devRefresh.step, { run, step: 'seeding' })).rejects.toThrow(
      'isn’t running',
    );
    expect(await t.mutation(internal.devRefresh.finish, { run, outcome: 'failed' })).toEqual({
      closed: false,
      host: DEV_HOST,
      unexplained: [],
    });
    expect(await rowOf(t, run)).toMatchObject({ state: 'succeeded' });
  });

  test('a table’s move is dev’s own jobs only while one of its crons runs here, by its mark', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const after = everyTable(5, { weatherDays: 7, putIns: 6, weatherCache: 0 });
    // Dev's `production` crons never run here (the old switch, left set, changes nothing), so the
    // move in `weatherDays` is not dev's jobs': it needs a look, as `putIns`'s does.
    for (const oldSwitch of ['', 'until-cutover']) {
      vi.stubEnv('DEV_WRITES_SHARED_DATA', oldSwitch);
      const later = await running(t, admin);
      await t.mutation(internal.devRefresh.counts, {
        run: later,
        phase: 'imported',
        counts: everyTable(5, { weatherCache: 0 }),
      });
      expect(
        await t.mutation(internal.devRefresh.counts, { run: later, phase: 'after', counts: after }),
      ).toEqual({ devJobs: [], unexplained: ['putIns', 'weatherDays'], emptied: [] });
      await t.mutation(internal.devRefresh.finish, { run: later, outcome: 'succeeded' });
    }
    // A table counted before the import but never after: a look, not dev's jobs.
    const partial = await running(t, admin);
    await t.mutation(internal.devRefresh.counts, {
      run: partial,
      phase: 'imported',
      counts: everyTable(5),
    });
    const { weatherCache: _left, ...missing } = everyTable(5);
    expect(
      await t.mutation(internal.devRefresh.counts, {
        run: partial,
        phase: 'after',
        counts: missing,
      }),
    ).toMatchObject({ unexplained: ['weatherCache'] });
    const status = await admin.as.query(api.devRefresh.status, {});
    expect(status).toMatchObject({ run: { devJobs: [], unexplained: ['weatherCache'] } });
  });

  test('a close finds the row where begin left it: one still waiting, or unknown, is left alone', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const { run } = await admin.as.action(api.devRefresh.start, {});
    expect(await t.mutation(internal.devRefresh.finish, { run, outcome: 'failed' })).toEqual({
      closed: false,
      host: DEV_HOST,
      unexplained: [],
    });
    expect(await rowOf(t, run)).toMatchObject({ state: 'requested' });
    expect(
      await t.mutation(internal.devRefresh.finish, { run: 'nope', outcome: 'failed' }),
    ).toMatchObject({ closed: false });
    // Begun, then the step failed before it said so: the close finds it running and closes it.
    await t.mutation(internal.devRefresh.begin, { run, githubRunUrl: RUN_URL });
    expect(await t.mutation(internal.devRefresh.finish, { run, outcome: 'failed' })).toMatchObject({
      closed: true,
    });
    expect(await rowOf(t, run)).toMatchObject({ state: 'failed', step: 'counting' });
  });

  test('begin refuses a press older than the start wait: the page already says nothing changed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const pressAndBeginAfter = async (wait: number) => {
      vi.setSystemTime(Date.UTC(2026, 11, 17, 12));
      const t = convexTest(schema, modules);
      const admin = await person(t, 'admin', 'admin');
      const { run } = await admin.as.action(api.devRefresh.start, {});
      vi.setSystemTime(Date.UTC(2026, 11, 17, 12) + wait);
      const answer = await t.mutation(internal.devRefresh.begin, { run, githubRunUrl: RUN_URL });
      return { answer, row: await rowOf(t, run) };
    };
    const late = await pressAndBeginAfter(START_WAIT_MS);
    expect(late.answer).toMatchObject({ go: false });
    expect(late.row).toMatchObject({ state: 'requested' });
    expect((await pressAndBeginAfter(START_WAIT_MS - 1)).answer).toMatchObject({ go: true });
  });

  test('a count for a table outside the refresh set is refused', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const run = await running(t, admin);
    await expect(
      t.mutation(internal.devRefresh.counts, { run, phase: 'before', counts: { profiles: 1 } }),
    ).rejects.toThrow('profiles isn’t in the refresh set');
  });

  test('begin takes only the newest requested row; an unknown id or a run URL elsewhere is not kept', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    expect(
      await t.mutation(internal.devRefresh.begin, { run: 'not-an-id', githubRunUrl: RUN_URL }),
    ).toMatchObject({ go: false });
    const { run } = await admin.as.action(api.devRefresh.start, {});
    expect(
      await t.mutation(internal.devRefresh.begin, {
        run,
        githubRunUrl: 'https://evil.example/tatwater/skating-app/actions/runs/1',
      }),
    ).toMatchObject({ go: true });
    expect((await rowOf(t, run))?.githubRunUrl).toBeUndefined();
    // Begun once: a second begin (a re-run of the same workflow) doesn't take it again.
    expect(
      await t.mutation(internal.devRefresh.begin, { run, githubRunUrl: RUN_URL }),
    ).toMatchObject({ go: false });
  });

  test('who answered: the host of the deployment that took the call, or nothing', async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(internal.devRefresh.answering, {})).toEqual({ host: DEV_HOST });
    vi.stubEnv('CONVEX_CLOUD_URL', `https://${PROD_HOST}`);
    expect(await t.query(internal.devRefresh.answering, {})).toEqual({ host: PROD_HOST });
    vi.stubEnv('CONVEX_CLOUD_URL', 'not a url');
    expect(await t.query(internal.devRefresh.answering, {})).toEqual({ host: '' });
  });

  test('every step refuses off dev; begin and the seed operator answer nothing there', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const run = await running(t, admin);
    onProduction();
    await expect(t.mutation(internal.devRefresh.step, { run, step: 'reading' })).rejects.toThrow(
      REFRESH_REFUSALS.notDev,
    );
    await expect(
      t.mutation(internal.devRefresh.counts, { run, phase: 'after', counts: {} }),
    ).rejects.toThrow(REFRESH_REFUSALS.notDev);
    await expect(
      t.mutation(internal.devRefresh.finish, { run, outcome: 'succeeded' }),
    ).rejects.toThrow(REFRESH_REFUSALS.notDev);
    expect(await t.query(internal.devRefresh.seedOperator, { run })).toBeNull();
    expect(
      await t.mutation(internal.devRefresh.begin, { run, githubRunUrl: RUN_URL }),
    ).toMatchObject({ go: false });
  });

  test('the seed is filed as the person who pressed, only when they are an active admin', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'user_admin', 'admin');
    const run = await running(t, admin);
    expect(await t.query(internal.devRefresh.seedOperator, { run })).toEqual({
      clerkUserId: 'user_admin',
    });
    await t.mutation(internal.devRefresh.finish, { run, outcome: 'canceled' });
    // Closed: nobody to file it as.
    expect(await t.query(internal.devRefresh.seedOperator, { run })).toBeNull();
    const mod = await person(t, 'user_mod', 'moderator');
    const modRun = await running(t, mod);
    expect(await t.query(internal.devRefresh.seedOperator, { run: modRun })).toBeNull();
    expect(await t.query(internal.devRefresh.seedOperator, { run: 'nope' })).toBeNull();
  });
});

describe('what the page and the banner read', () => {
  test('the page: the newest run with its starter, counts and run link; the viewer’s seed line', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const mod = await person(t, 'mod', 'moderator');
    expect(await mod.as.query(api.devRefresh.status, {})).toEqual({
      available: true,
      configured: true,
      refilesSeed: false,
      run: null,
    });
    const run = await running(t, admin);
    const status = await admin.as.query(api.devRefresh.status, {});
    expect(status).toMatchObject({
      available: true,
      refilesSeed: true,
      run: {
        id: run,
        state: 'running',
        step: 'counting',
        requestedBy: 'Name of admin',
        githubRunUrl: RUN_URL,
      },
    });
    // A starter dev no longer holds reads as nobody, never an error.
    await t.run((ctx) => ctx.db.delete(admin.id));
    expect(await mod.as.query(api.devRefresh.status, {})).toMatchObject({
      run: { requestedBy: null },
    });
    vi.stubEnv('REFRESH_DISPATCH_TOKEN', '');
    expect(await mod.as.query(api.devRefresh.status, {})).toMatchObject({ configured: false });
  });

  test('the page reads nothing off dev, and refuses a member', async () => {
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const member = await person(t, 'member', 'member');
    onProduction();
    expect(await admin.as.query(api.devRefresh.status, {})).toEqual({ available: false });
    await expect(member.as.query(api.devRefresh.status, {})).rejects.toThrow();
  });

  test('the banner: when the newest succeeded run finished; null before one, and off dev', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 17, 12));
    const t = convexTest(schema, modules);
    const admin = await person(t, 'admin', 'admin');
    const last = async () => (await t.query(api.deployment.current, {})).lastRefreshedAt;
    expect(await last()).toBeNull();
    const first = await running(t, admin);
    await t.mutation(internal.devRefresh.finish, { run: first, outcome: 'succeeded' });
    const firstDone = (await rowOf(t, first))?.finishedAt;
    expect(await last()).toBe(firstDone);
    vi.setSystemTime(Date.now() + 60_000);
    const second = await running(t, admin);
    await t.mutation(internal.devRefresh.finish, { run: second, outcome: 'failed' });
    // A failed run is not a refresh: the banner keeps the last one that worked.
    expect(await last()).toBe(firstDone);
    onProduction();
    expect(await last()).toBeNull();
  });
});

describe('the dispatch', () => {
  const answering = (status: number, headers: Record<string, string> = {}, body = 'nope') =>
    vi.fn(async () => new Response(status === 204 ? null : body, { status, headers }));

  test('the dispatch is a 2xx, the token turned down, or nothing', async () => {
    expect(await dispatchWorkflow('t', 'r', answering(204))).toBe('started');
    expect(await dispatchWorkflow('t', 'r', answering(422))).toBe('failed');
    expect(await dispatchWorkflow('t', 'r', answering(404))).toBe('failed');
    expect(await dispatchWorkflow('t', 'r', answering(500))).toBe('failed');
    const offline = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await dispatchWorkflow('t', 'r', offline)).toBe('failed');
  });

  test('401 and 403 turn the token down; a 403 that is a rate limit does not', async () => {
    expect(await dispatchWorkflow('t', 'r', answering(401))).toBe('tokenRefused');
    expect(await dispatchWorkflow('t', 'r', answering(403))).toBe('tokenRefused');
    expect(await dispatchWorkflow('t', 'r', answering(403, { 'x-ratelimit-remaining': '0' }))).toBe(
      'failed',
    );
    expect(await dispatchWorkflow('t', 'r', answering(403, { 'retry-after': '60' }))).toBe(
      'failed',
    );
    expect(
      await dispatchWorkflow('t', 'r', answering(403, { 'x-ratelimit-remaining': '4999' })),
    ).toBe('tokenRefused');
    // A secondary rate limit can come with neither header; GitHub's message names it.
    const secondary = JSON.stringify({
      message: 'You have exceeded a secondary rate limit. Please wait a few minutes.',
    });
    expect(await dispatchWorkflow('t', 'r', answering(403, {}, secondary))).toBe('failed');
    const noAccess = JSON.stringify({
      message: 'Resource not accessible by personal access token',
    });
    expect(await dispatchWorkflow('t', 'r', answering(403, {}, noAccess))).toBe('tokenRefused');
  });
});
