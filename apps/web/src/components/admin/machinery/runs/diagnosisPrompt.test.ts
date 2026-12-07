import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LogLine } from '@/components/kit/log';

const toasts = vi.fn();
vi.mock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const {
  copyCommand,
  copyFromLog,
  DIAGNOSIS_FAILURES,
  DIAGNOSIS_LINES,
  diagnosisPrompt,
  PROMPT_WORDS,
  scrubForPrompt,
} = await import('./diagnosisPrompt');
type Facts = import('./diagnosisPrompt').DiagnosisFacts;

const FACTS: Facts = {
  what: 'the load pass of the corpus campaign a07a-20261012',
  where: 'my laptop (scripts/etl), recording to the dev deployment',
  state: 'stalled · 40 min quiet · started 13:26',
  error: null,
  failures: [{ key: 'nhd/3290011', reason: 'load: self-intersects after simplify' }],
  failuresTotal: 3,
  counts: [{ name: 'Updated', value: 9_412 }],
  check: ['The terminal: Is the process alive?'],
};

const LINES: LogLine[] = [
  { time: '13:26:04', word: 'start', text: 'Run started · full canonical · dev' },
  { time: '13:31:18', word: 'flush', text: 'inserted=0 updated=9,412' },
];

describe('the prompt', () => {
  it('reads as one plain-text ask, in order, ending on the question', () => {
    expect(diagnosisPrompt(FACTS, LINES)).toMatchInlineSnapshot(`
      "I run a data pipeline for a lake-mapping app, and one of its runs needs a second look.
      Here is what its admin console shows about it.

      What ran: the load pass of the corpus campaign a07a-20261012
      Where: my laptop (scripts/etl), recording to the dev deployment
      State: stalled · 40 min quiet · started 13:26
      Error: none recorded

      Failures (the first 1 of 3):
      - nhd/3290011: load: self-intersects after simplify

      Counts:
      - Updated: 9,412

      What the console suggests checking:
      - The terminal: Is the process alive?

      Its log (2 lines, oldest first):
      13:26:04  start  Run started · full canonical · dev
      13:31:18  flush  inserted=0 updated=9,412

      What most likely went wrong, and what should I run next?"
    `);
  });

  it('says what wasn’t recorded rather than leaving a gap', () => {
    const text = diagnosisPrompt(
      { ...FACTS, failures: [], failuresTotal: 0, counts: [], check: [] },
      [],
    );
    expect(text).toContain('Failures: none recorded');
    expect(text).toContain('Counts: none recorded');
    expect(text).toContain('Log: no lines were recorded.');
    expect(text).not.toContain('What the console suggests');
    // Failures counted but none kept with details.
    expect(diagnosisPrompt({ ...FACTS, failures: [], failuresTotal: 5 }, [])).toContain(
      'Failures: 5, none of them kept with their details',
    );
    // A failure with neither key nor reason.
    expect(
      diagnosisPrompt({ ...FACTS, failures: [{ key: null, reason: ' ' }], failuresTotal: 1 }, []),
    ).toContain('- no detail kept');
  });

  it('keeps the newest 200 lines and the first 20 failures', () => {
    const lines = Array.from({ length: 250 }, (_, i) => ({ text: `line ${i}` }));
    const failures = Array.from({ length: 30 }, (_, i) => ({ key: `k/${i}`, reason: 'r' }));
    const text = diagnosisPrompt({ ...FACTS, failures, failuresTotal: 900 }, lines);
    expect(text).toContain(`The last ${DIAGNOSIS_LINES} lines of its log (of 250 loaded`);
    expect(text).not.toContain('line 49\n');
    expect(text).toContain('line 50\n');
    expect(text).toContain('line 249\n');
    expect(text).toContain(`Failures (the first ${DIAGNOSIS_FAILURES} of 900):`);
    expect(text).toContain('k/19:');
    expect(text).not.toContain('k/20:');
    // A total under what was sent is never printed as fewer.
    expect(diagnosisPrompt({ ...FACTS, failuresTotal: 0 }, [])).toContain('Failures (1):');
  });

  it('carries no decision numbers, no sections, and no word about ice in its own words', () => {
    const bare = diagnosisPrompt(
      {
        what: 'x',
        where: 'y',
        state: 'z',
        error: null,
        failures: [],
        failuresTotal: 0,
        counts: [],
        check: [],
      },
      [],
    );
    expect(bare).not.toMatch(/\bD\d+\b|§|\bphase\b/i);
    expect(bare).not.toMatch(/\bice\b|safe|skat|condition/i);
  });
});

describe('nothing secret or personal leaves in it', () => {
  const HOSTILE = [
    'https://api.example.com/v1/forecast?apikey=SEKRIT123&lat=44',
    'https://user:hunter2@host.example.com/path',
    'Authorization: Bearer abc.def.ghi-SEKRIT',
    'token=SEKRITTOKEN',
    'CONVEX_DEPLOY_KEY=dev:happy-otter-123|SEKRITVALUE',
    'export CLERK_SECRET_KEY="sk_test_SEKRITkey"',
    'sk_live_SEKRIT51Habc',
    'ghp_SEKRIT0123456789abcdefghij',
    'xoxb-1234-SEKRIT',
    'AKIAIOSFODNN7SEKRIT1',
    'AIzaSyD-SEKRIT_0123456789abcdefg',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJTRUtSSVQifQ.SEKRITsig',
    'mail teagan.atwater@example.com',
    'open /Users/teagan/Code/skating/.scratch/merge/run.log',
    'open /home/teagan/skating',
    'C:\\Users\\teagan\\skating',
    '--actor=k17SEKRITprofile',
    'profile jh7a2b9c4d5e6f7g8h9j0k1m2n3p4q5r',
  ];
  const SECRETS = /SEKRIT|hunter2|teagan|jh7a2b9c4d5e6f7g8h9j0k1m2n3p4q5r/i;

  it.each(HOSTILE)('scrubs %s', (hostile) => {
    expect(scrubForPrompt(hostile)).not.toMatch(SECRETS);
  });

  it('scrubs every field and every line', () => {
    const all = HOSTILE.join(' ');
    const text = diagnosisPrompt(
      {
        what: all,
        where: all,
        state: all,
        error: all,
        failures: [{ key: all, reason: all }],
        failuresTotal: 1,
        counts: [{ name: all, value: 1 }],
        check: [all],
      },
      HOSTILE.map((h) => ({ time: '12:00:00', word: 'warn', text: h })),
    );
    expect(text).not.toMatch(SECRETS);
  });

  it('keeps what a run names: source keys, granule ids, campaign ids, counts', () => {
    for (const keep of [
      'nhd/3290011',
      'osm/way/52215',
      'S1A_IW_GRDH_1SDV_20261012T225104',
      'a07a-20261012',
      'inserted=0 updated=9,412',
      'https://happy-otter-123.convex.cloud',
      'HTTP 503',
      // Real-looking Imagery lines: granule ids of each mission, the pinned image, a digest.
      '[cut-granule] S2C_18TXP_20260215_0_L2A: 2 tiles, 31% clear',
      'S1A_IW_GRDH_1SDV_20260115T225959_20260115T230024_062345_07CBA1_ABCD',
      'LC09_L2SP_014030_20260115_20260116_02_T1',
      'HLS.S30.T18TXP.2026015T153619.v2.0',
      'image registry.fly.io/skating-imagery:deployment-01JD7Q8ZK3M4N5P6R7S8T9V0WX',
      'pulled registry.fly.io/skating-imagery@sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      'manifest sha1:2fd4e1c67a2d28fced849ee1bb76e7391b93eb12',
      // Real-looking Corpus lines.
      '[load] batch 41/60: inserted=0 updated=412 skipped=3',
      'failed nhd/120200030004 (area 0.4 ac below the floor)',
    ]) {
      expect(scrubForPrompt(keep)).toBe(keep);
    }
  });

  it('keeps a digest or a deployment tag only in its own shape', () => {
    // A token dressed as a digest isn't one: not lowercase hex.
    expect(scrubForPrompt('sha256:SEKRITabc0123456789ABCDEFGHIJ')).not.toMatch(/SEKRIT/);
    // A deployment tag that isn't a ULID, or a ULID without its label.
    expect(scrubForPrompt(':deployment-SEKRITabcdefghijklmnop12345')).not.toMatch(/SEKRIT/);
    expect(scrubForPrompt('token 01JD7Q8ZK3M4N5P6R7S8T9V0WX')).not.toMatch(/01JD7Q8ZK3/);
    // An R2-style hex secret on its own is hidden.
    expect(
      scrubForPrompt('key 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'),
    ).toBe('key …');
  });

  it('never lets a planted token through, wherever it sits in a line', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9]{24,40}$/).filter((t) => /\d/.test(t) && /[A-Za-z]/.test(t)),
        fc.string({ maxLength: 30 }),
        fc.string({ maxLength: 30 }),
        (token, before, after) => {
          const text = diagnosisPrompt(FACTS, [{ text: `${before} ${token} ${after}` }]);
          return !text.includes(token);
        },
      ),
    );
  });

  it('never lets an e-mail address through', () => {
    fc.assert(
      fc.property(fc.emailAddress(), (email) => {
        return !diagnosisPrompt({ ...FACTS, error: `from ${email} today` }, []).includes(email);
      }),
    );
  });
});

describe('the copy', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    toasts.mockReset();
    writeText.mockReset();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
  });
  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('puts the prompt on the clipboard, and says it went nowhere else', async () => {
    writeText.mockResolvedValue(undefined);
    await expect(copyFromLog('the prompt', 'prompt')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('the prompt');
    expect(toasts).toHaveBeenCalledWith({
      title: PROMPT_WORDS.copied,
      description: PROMPT_WORDS.copiedBody,
    });
    expect(PROMPT_WORDS.copiedBody).toMatch(/didn’t send it anywhere/);
  });

  it('copies the log quietly', async () => {
    writeText.mockResolvedValue(undefined);
    await copyFromLog('lines', 'log');
    expect(toasts).not.toHaveBeenCalled();
  });

  it('toasts a refused clipboard — never inline', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await expect(copyFromLog('x', 'prompt')).resolves.toBe(false);
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ tone: 'bad' }));
  });

  it('copies a command quietly, and resolves that it landed', async () => {
    writeText.mockResolvedValue(undefined);
    await expect(copyCommand('pnpm install')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('pnpm install');
    expect(toasts).not.toHaveBeenCalled();
  });

  it('toasts a command’s refused copy, and resolves that it didn’t land', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await expect(copyCommand('pnpm install')).resolves.toBe(false);
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ title: PROMPT_WORDS.copyFailed, tone: 'bad' }),
    );
  });

  it('toasts a browser with no clipboard at all', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await expect(copyFromLog('x', 'problems')).resolves.toBe(false);
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ title: PROMPT_WORDS.copyFailed }),
    );
  });
});
