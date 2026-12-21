import { aerialFailedAs, d3Banned } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectKitMono, expectNoSidewaysScroll, must } from '@/components/kit/storyKit';

import { type BoardCalls, WAIT_REFUSED } from '../corpus/runBoard';
import type { AerialBuildPageView, LaneTailView } from '../machineryTypes';
import { AerialBoard, type AerialBoardProps } from './aerialBoard';
import {
  assembleDone,
  assembleLate,
  assembleRefused,
  assembleStarting,
  assembleWriting,
  assembleWritingToday,
  at,
  BETWEEN_NOW,
  BUILT_NOW,
  between,
  buildRow,
  buildView,
  built,
  CAMPAIGN,
  CAPPED_LIST,
  checksFailed,
  earlierTiles,
  LAST_NIGHT_NOW,
  lastNight,
  NO_BUILDS,
  NOW,
  ONE_RUNNING,
  PILOT_CAMPAIGN,
  partial,
  pilot,
  SEVERAL,
  STALLED_NOW,
  selectDone,
  selectRunning,
  selectRunningToday,
  tilesDone,
  tilesFailed,
  tilesLate,
  tilesMarked,
  tilesMarkedThenClosed,
  tilesRound2,
  tilesRunning,
  tilesRunningToday,
  tilesStaleCount,
  tilesStalled,
  tilesWaiting,
  twoAtOnce,
  verifyDone,
  verifyRunning,
} from './aerialFixtures';
import { COUNT_LABELS } from './aerialWords';

/**
 * Machinery › Summer aerial (the founder's ruling: its own entry beside Imagery) in the console's
 * frame at 1440 × 900, on a pinned New York clock (Tue 1 Dec 2026; the build started 13:02): the
 * sidebar, the builds, and the open build in every state the page draws — nothing reported yet,
 * each stage running (with the new record's counts, and as today's stages write them), late,
 * stalled and held, marked and closed beside its mark, failed, refused, checks failed, between
 * stages, built and checked, a stage that ran before the last select, a partial build and a pilot —
 * and the builds list empty, with one, several and more. Each with a four-up (both themes) and a
 * phone's 360 px. There is no Paper board: the phase doc's layouts are the design.
 */
const meta = {
  title: 'Admin/Machinery/Summer aerial',
  component: AerialBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {},
} satisfies Meta<typeof AerialBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const four = { parameters: { fourUp: true } } as const;
const PHONE = 'h-[50rem] w-[22.5rem]';
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const maybe = (root: ParentNode, name: string) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const detailOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-pane="detail"]'));
const bar = (root: ParentNode) => root.querySelector('[data-slot="run-actions"]');
const buttons = (root: HTMLElement, name: RegExp) =>
  within(root).queryAllByRole('button', { name });

/** The tail's lines, as drawn. */
const logLines = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('[data-slot="log-line"]')].map((l) => l.textContent ?? '');

/** The log under the open build is the shown stage's own: its start names that stage's row. */
async function logIsStages(detail: HTMLElement, start: RegExp) {
  const lines = logLines(slot(detail, 'aerial-tail'));
  await expect(lines.length).toBeGreaterThan(1);
  await expect(must(lines[0])).toMatch(start);
  // Never another stage's lines: only tiles beats rounds.
  if (!/tiles /.test(must(lines[0]))) {
    await expect(lines.some((l) => /Round \d/.test(l))).toBe(false);
  }
}

/** The lines a text wraps to, by its words' tops: each line's words, in order. */
function wrappedLines(el: HTMLElement): string[] {
  const text = must(el.firstChild);
  const words: { word: string; top: number }[] = [];
  const value = text.textContent ?? '';
  for (const m of value.matchAll(/\S+/g)) {
    const range = document.createRange();
    range.setStart(text, m.index);
    range.setEnd(text, m.index + m[0].length);
    words.push({ word: m[0], top: Math.round(range.getBoundingClientRect().top) });
  }
  const lines: string[][] = [];
  let top: number | null = null;
  for (const w of words) {
    if (top === null || Math.abs(w.top - top) > 2) {
      lines.push([]);
      top = w.top;
    }
    must(lines.at(-1)).push(w.word);
  }
  return lines.map((l) => l.join(' '));
}

/** Nothing the page says (the builds and the open build) is a claim about the ice (D3). */
async function saysNothingOfIce(root: HTMLElement) {
  for (const pane of ['middle', 'detail']) {
    const el = root.querySelector<HTMLElement>(`[data-pane="${pane}"]`);
    const text = el?.textContent ?? '';
    await expect(d3Banned(text)).toBeNull();
  }
}

/** The sidebar's Summer aerial tail for a build's state. */
function laneTail(view: AerialBuildPageView | null, now: number): LaneTailView {
  if (view === null) return { state: 'never', at: null };
  if (view.phase === 'running') return { state: view.liveness.state, at: now } as LaneTailView;
  // The server's lane (`aerialLaneTailOf`): a refused build, or one whose checks failed, says so by
  // core's one rule; any other failure is failed.
  const failedAs = aerialFailedAs(view.phase);
  if (failedAs !== null) return { state: failedAs, at: now - 20 * 60_000 };
  return { state: view.phase === 'failed' ? 'failed' : 'ok', at: now - 20 * 60_000 };
}

/** The board with one build open, listed beside any others. */
function open(
  view: AerialBuildPageView | null,
  now: number,
  campaign = view?.campaignId ?? CAMPAIGN,
  extra: Partial<AerialBoardProps> = {},
): Partial<AerialBoardProps> {
  return {
    now,
    initialOpen: campaign,
    views: { [campaign]: view },
    builds: { builds: view === null ? [] : [buildRow(view)], more: false },
    tail: laneTail(view, now),
    ...extra,
  };
}

/** A state's three stories: the page (with its play), a four-up, and a phone's width. */
function three(args: Partial<AerialBoardProps>, play?: Story['play']) {
  return {
    page: { args, ...(play !== undefined && { play }) } satisfies Story,
    four: { args, ...four } satisfies Story,
    phone: {
      args: { ...args, className: PHONE },
      play: async ({ canvasElement }) => {
        const page = slot(canvasElement, 'machinery-aerial-page');
        await waitFor(() => expect(page).toHaveAttribute('data-narrow', ''));
        await expectNoSidewaysScroll(page, { except: ['stages-scroll'] });
      },
    } satisfies Story,
  };
}

// ── The builds list ───────────────────────────────────────────────────────────────────────────

const noBuilds = three(
  { builds: NO_BUILDS, tail: { state: 'never', at: null } },
  async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'aerial-no-builds')).toHaveTextContent(
      'Summer aerial builds you start from your laptop are listed here as they run',
    );
    await expect(maybe(canvasElement, 'aerial-builds-end')).toBeNull();
    // The detail column is empty, not *No build open*.
    await expect(maybe(canvasElement, 'aerial-detail-none')).toBeNull();
    // The lane sits beside Imagery, Local, and has never run.
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const names = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    const aerial = names.findIndex((t) => t.startsWith('Summer aerial'));
    await expect(aerial).toBe(names.findIndex((t) => t.startsWith('Imagery')) + 1);
    await expect(must(names[aerial])).toContain('Local');
    await expect(must(names[aerial])).toContain('not run');
    await saysNothingOfIce(canvasElement);
  },
);
/** No build has ever reported: what the entry is for, promising nothing. */
export const NoBuilds: Story = noBuilds.page;
export const NoBuildsFourUp: Story = { name: 'No builds · four-up', ...noBuilds.four };
export const NoBuildsPhone: Story = { name: 'No builds · phone', ...noBuilds.phone };

const oneBuild = three({ builds: ONE_RUNNING() }, async ({ canvasElement }) => {
  const rows = within(canvasElement).getAllByRole('option');
  await expect(rows).toHaveLength(1);
  await expect(must(rows[0])).toHaveTextContent(CAMPAIGN);
  await expect(must(rows[0])).toHaveTextContent('running');
  await expect(must(rows[0])).toHaveTextContent('whole region');
  await expect(must(rows[0])).toHaveTextContent('Tiles running · Started 13:02');
  await expect(slot(canvasElement, 'aerial-builds-end')).toHaveTextContent('All 1');
  await expect(slot(canvasElement, 'aerial-detail-none')).toHaveTextContent('No build open');
});
/** One build, tiles running, none open yet. */
export const OneBuild: Story = oneBuild.page;
export const OneBuildFourUp: Story = { name: 'One build · four-up', ...oneBuild.four };
export const OneBuildPhone: Story = { name: 'One build · phone', ...oneBuild.phone };

const several = three({ builds: SEVERAL() }, async ({ canvasElement }) => {
  const rows = within(canvasElement).getAllByRole('option');
  await expect(
    rows.map((r) => r.querySelector('[data-slot="run-row-title"]')?.textContent),
  ).toEqual([CAMPAIGN, PILOT_CAMPAIGN, 'naip-20260601']);
  await expect(must(rows[1])).toHaveTextContent('pilot');
  await expect(must(rows[2])).toHaveTextContent('built');
  await expect(slot(canvasElement, 'aerial-builds-end')).toHaveTextContent('All 3');
});
/** Several: tiles running, a pilot, last June's build. */
export const SeveralBuilds: Story = several.page;
export const SeveralBuildsFourUp: Story = { name: 'Several builds · four-up', ...several.four };
export const SeveralBuildsPhone: Story = { name: 'Several builds · phone', ...several.phone };

const capped = three({ builds: CAPPED_LIST() }, async ({ canvasElement }) => {
  await expect(within(canvasElement).getAllByRole('option')).toHaveLength(10);
  await expect(slot(canvasElement, 'aerial-builds-end')).toHaveTextContent('The newest 10');
});
/** Ten listed and more past them: the end says *The newest 10*, never *All*. */
export const BuildsCapped: Story = capped.page;
export const BuildsCappedFourUp: Story = { name: 'Builds capped · four-up', ...capped.four };

/** A build of every state the list draws, each under its own id. */
const EVERY_STATE = () => ({
  builds: [
    tilesRunning().view,
    tilesStalled(),
    checksFailed(),
    assembleRefused(),
    tilesFailed(),
    between(),
    built(),
  ].map((v, i) => ({ ...buildRow(v), campaignId: `naip-202612${String(9 - i).padStart(2, '0')}` })),
  more: false,
});

const everyState = three({ builds: EVERY_STATE() }, async ({ canvasElement }) => {
  const rows = within(canvasElement).getAllByRole('option');
  await expect(rows).toHaveLength(7);
  // Every row one height: the chips never take a second line.
  const heights = rows.map((r) => r.getBoundingClientRect().height);
  for (const h of heights) await expect(Math.abs(h - must(heights[0]))).toBeLessThan(0.5);
  for (const r of rows) {
    const chips = slot(r, 'run-row-chips');
    const box = chips.getBoundingClientRect();
    const state = slot(r, 'run-row-state').getBoundingClientRect();
    // The state chip always shows, on the one line.
    await expect(state.top).toBeGreaterThanOrEqual(box.top - 0.5);
    await expect(state.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
    // The scope chip shows whole or not at all: short of room it gives way, never half-cut.
    const kind = slot(r, 'run-row-kind').getBoundingClientRect();
    const shown = kind.bottom <= box.bottom + 0.5;
    const gone = kind.top >= box.bottom - 0.5;
    await expect(shown || gone).toBe(true);
  }
  // Checks failed's two chips don't fit the column: its scope gives way, its state stays.
  const checks = must(rows[2]);
  await expect(slot(checks, 'run-row-state')).toHaveTextContent('checks failed');
  await expect(slot(checks, 'run-row-kind').getBoundingClientRect().top).toBeGreaterThanOrEqual(
    slot(checks, 'run-row-chips').getBoundingClientRect().bottom - 0.5,
  );
  // Where both fit, both show.
  const running = must(rows[0]);
  await expect(slot(running, 'run-row-kind').getBoundingClientRect().bottom).toBeLessThanOrEqual(
    slot(running, 'run-row-chips').getBoundingClientRect().bottom + 0.5,
  );
});
/** Every state in the list: one row height, the scope chip giving way where the state's is long. */
export const BuildsEveryState: Story = { name: 'Builds · every state', ...everyState.page };
export const BuildsEveryStateFourUp: Story = {
  name: 'Builds · every state · four-up',
  ...everyState.four,
};
export const BuildsEveryStatePhone: Story = {
  name: 'Builds · every state · phone',
  ...everyState.phone,
};

// ── Nothing reported, and stages running ──────────────────────────────────────────────────────

const nothing = three(
  open(null, NOW, CAMPAIGN, { builds: NO_BUILDS }),
  async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-title')).toHaveTextContent(CAMPAIGN);
    await expect(slot(detail, 'run-state')).toHaveTextContent('Nothing reported yet');
    await expect(slot(detail, 'aerial-nothing')).toHaveTextContent(
      `Nothing has reported under ${CAMPAIGN} yet.`,
    );
    await expect(slot(detail, 'aerial-your-machine')).toHaveTextContent(
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN}`,
    );
    await saysNothingOfIce(canvasElement);
  },
);
/** The printed link opened before select's row: nothing yet, and the command to carry on. */
export const NothingReported: Story = nothing.page;
export const NothingReportedFourUp: Story = { name: 'Nothing reported · four-up', ...nothing.four };
export const NothingReportedPhone: Story = { name: 'Nothing reported · phone', ...nothing.phone };

const selecting = three(open(selectRunning(), at(13, 8)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Running');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('4,200 of 9,800');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('Scoring thumbnails');
  await expect(maybe(detail, 'aerial-fly')).toBeNull();
  // Select's long steps, unbeaten, are a first-run watch item.
  const watch = [...detail.querySelectorAll<HTMLElement>('[data-slot="aerial-watch"]')];
  await expect(watch.map((w) => w.dataset.key)).toEqual(['select-steps']);
});
/** Select running, its thumbnails scored (the new record's count). */
export const SelectRunning: Story = selecting.page;
export const SelectRunningFourUp: Story = { name: 'Select running · four-up', ...selecting.four };
export const SelectRunningPhone: Story = { name: 'Select running · phone', ...selecting.phone };

/** Select running as today's stage writes it: no count yet, *not reported yet*, never 0. */
export const SelectRunningToday: Story = {
  name: 'Select running · today’s record',
  args: open(selectRunningToday(), at(13, 8)),
  play: async ({ canvasElement }) => {
    const stat = slot(detailOf(canvasElement), 'stat-headline');
    await expect(stat).toHaveTextContent('Not reported yet');
    await expect(stat).not.toHaveTextContent(/\b0\b/);
  },
};

const tiles = three(open(tilesRunning().view, NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-kicker')).toHaveTextContent(
    'Summer aerial build · whole region · dev',
  );
  await expect(slot(detail, 'run-state')).toHaveTextContent('Running');
  await expect(slot(detail, 'stat-stages')).toHaveTextContent('1 done · tiles running · 2 to go');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('1,204 of 1,764');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('Round 1');
  await expect(slot(detail, 'stat-elapsed')).toHaveTextContent('Started 13:02');
  await expect(slot(detail, 'heartbeat')).toHaveTextContent('Reports about every 10 min');
  await expect(slot(detail, 'aerial-fly')).toHaveTextContent(
    '23 of this build’s Machines were up at 16:06, as your laptop last counted.',
  );
  await expect(slot(detail, 'aerial-fly')).toHaveTextContent('can add a few on top');
  const rows = [...detail.querySelectorAll<HTMLElement>('[data-slot="stage-row"]')];
  await expect(rows.map((r) => r.dataset.stage)).toEqual(['select', 'tiles', 'assemble', 'verify']);
  await expect(must(rows[1])).toHaveTextContent('Running');
  await expect(must(rows[2])).toHaveTextContent('Not started');
  // What to watch: the three tiles checks, each copyable where it has a command.
  const watch = [...detail.querySelectorAll<HTMLElement>('[data-slot="aerial-watch"]')];
  await expect(watch.map((w) => w.dataset.key)).toEqual([
    'planetary-computer',
    'fly-api',
    'slowest-tile',
  ]);
  await expect(must(watch[0])).toHaveTextContent('fly logs --app skating-imagery-dev');
  await expect(slot(detail, 'aerial-outcome')).toHaveTextContent('Outcome so far');
  await logIsStages(detail, /Run started · tiles naip-20261201/);
  // Your machine: core's lines, the stop line last; no Copy-all.
  const machine = slot(detail, 'aerial-your-machine');
  await expect(machine).toHaveTextContent('--stage tiles');
  await expect(machine).toHaveTextContent('xargs -r -n1 fly machine stop');
  await expect(within(machine).queryByRole('button', { name: /^Copy$/ })).toBeNull();
  // Every command and path draws in the kit's mono, never the browser's default code face.
  await expectKitMono(machine);
  await expectKitMono(slot(detail, 'aerial-what-to-watch'));
  // On time: no bar, no What to check, no Stop anywhere.
  await expect(bar(canvasElement)).toBeNull();
  await expect(maybe(detail, 'aerial-what-to-check')).toBeNull();
  await expect(buttons(canvasElement, /^Stop/)).toHaveLength(0);
  await saysNothingOfIce(canvasElement);
});
/** Tiles running, round 1: §11.4's first layout. */
export const TilesRunning: Story = tiles.page;
export const TilesRunningFourUp: Story = { name: 'Tiles running · four-up', ...tiles.four };
export const TilesRunningPhone: Story = { name: 'Tiles running · phone', ...tiles.phone };

/** Dev's console after the handover with no `FLY_APP`: the server names no app, so no Fly line. */
export const TilesRunningNoFlyApp: Story = {
  name: 'Tiles running · no Fly app named',
  args: open({ ...tilesRunning().view, flyApp: null }, NOW),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(detail).toHaveTextContent('scripts/aerial/run-aerial.sh');
    await expect(detail).not.toHaveTextContent(/\bfly (machine|logs)\b/);
    await expect(detail).not.toHaveTextContent(/--app skating-imagery\b/);
  },
};

const round2 = three(open(tilesRound2().view, NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('1,740 of 1,764');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('Round 2');
  await expect(slot(detail, 'aerial-fly')).toHaveTextContent('6 of this build’s Machines');
});
/** Round 2: the tail of retries, six Machines up. */
export const TilesRound2: Story = { name: 'Tiles round 2', ...round2.page };
export const TilesRound2FourUp: Story = { name: 'Tiles round 2 · four-up', ...round2.four };

/**
 * Tiles running, the heartbeat fresh, but Fly's listing failing since 15:20: the Fly line gives the
 * last count with its own time, never the heartbeat's.
 */
export const TilesStaleCount: Story = {
  name: 'Tiles running · an old Machines count',
  args: open(tilesStaleCount().view, NOW),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'aerial-fly')).toHaveTextContent(
      'Your laptop last counted at 15:20: 23 of this build’s Machines were up then.',
    );
    await expect(slot(detail, 'aerial-fly')).not.toHaveTextContent('16:06');
  },
};
export const TilesStaleCountLight: Story = {
  ...TilesStaleCount,
  name: 'Tiles running · an old Machines count · light',
  globals: { surface: 'admin', mode: 'light' },
};

/** Tiles as today's stage writes it: landed, no round, no Machines count — so not counted yet. */
export const TilesRunningToday: Story = {
  name: 'Tiles running · today’s record',
  args: open(tilesRunningToday(), NOW),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'stat-headline')).toHaveTextContent('Round: not reported yet');
    await expect(slot(detail, 'aerial-fly')).toHaveTextContent(
      'Your laptop hasn’t counted this build’s Machines yet.',
    );
  },
};

const asmStart = three(open(assembleStarting(), at(18, 16)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('Not reported yet');
  await expect(slot(detail, 'aerial-fly')).toHaveTextContent('The assembler runs on one Machine.');
  const watch = [...detail.querySelectorAll<HTMLElement>('[data-slot="aerial-watch"]')];
  await expect(watch.map((w) => w.dataset.key)).toEqual([
    'assembler-start',
    'assembler-pace',
    'unfinished-uploads',
  ]);
});
/** Assemble open, before the Machine's first beat. */
export const AssembleStarting: Story = asmStart.page;
export const AssembleStartingFourUp: Story = {
  name: 'Assemble starting · four-up',
  ...asmStart.four,
};

const asmWriting = three(open(assembleWriting(), at(19, 2)), async ({ canvasElement }) => {
  const stat = slot(detailOf(canvasElement), 'stat-headline');
  await expect(stat).toHaveTextContent('112 of 262 GB');
  await expect(stat).toHaveTextContent('Zoom 17 · 46 MB/s, about 54 m to go');
});
/** Assemble writing with a measured rate (time left only from it). */
export const AssembleWriting: Story = asmWriting.page;
export const AssembleWritingFourUp: Story = {
  name: 'Assemble writing · four-up',
  ...asmWriting.four,
};
export const AssembleWritingPhone: Story = {
  name: 'Assemble writing · phone',
  ...asmWriting.phone,
};

/** Assemble writing as today's stage writes it: no rate, so no time left. */
export const AssembleWritingToday: Story = {
  name: 'Assemble writing · today’s record',
  args: open(assembleWritingToday(), at(19, 2)),
  play: async ({ canvasElement }) => {
    const stat = slot(detailOf(canvasElement), 'stat-headline');
    await expect(stat).toHaveTextContent('Write rate after two beats five minutes apart');
    await expect(stat).not.toHaveTextContent('to go');
  },
};

const verifying = three(open(verifyRunning(), at(20, 5)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'stat-headline')).toHaveTextContent('3 of 5');
  await expect(slot(detail, 'stat-headline')).toHaveTextContent(
    'Tile counts: 1,150 of 1,764 work tiles read',
  );
  await expect(maybe(detail, 'aerial-fly')).toBeNull();
  // Verify's own log: its flushes, no tiles rounds.
  await logIsStages(detail, /Run started · verify naip-20261201/);
  await expect(logLines(detail).some((l) => l.includes('countsWorkTilesRead=1150'))).toBe(true);
});
/** Verify running: three checks in, the counts check part-way. */
export const VerifyRunning: Story = verifying.page;
export const VerifyRunningFourUp: Story = { name: 'Verify running · four-up', ...verifying.four };

// ── Quiet: late, stalled, held ────────────────────────────────────────────────────────────────

const late = three(open(tilesLate(), NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Late · 34 min quiet');
  await expect(slot(detail, 'run-state')).toHaveAttribute('data-tone', 'warn');
  await waitFor(() => expect(bar(canvasElement)).not.toBeNull());
  await expect(buttons(canvasElement, /Mark failed/).length).toBeGreaterThan(0);
  await expect(buttons(canvasElement, /Wait 30 minutes/)).toHaveLength(0);
  await expect(slot(detail, 'aerial-what-to-check')).toHaveTextContent(
    'scripts/aerial/.scratch/run-naip-20261201.log',
  );
  await expect(slot(detail, 'aerial-mark-line')).toHaveTextContent(
    'It doesn’t stop your laptop’s run or any Fly Machine',
  );
});
/** Tiles late: amber, *Mark failed* alone. */
export const TilesLate: Story = late.page;
export const TilesLateFourUp: Story = { name: 'Tiles late · four-up', ...late.four };

const stalled = three(open(tilesStalled(), STALLED_NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Stalled · 2 h quiet');
  await expect(slot(detail, 'heartbeat')).toHaveAttribute('data-state', 'stalled');
  // The tail ends in the page's own stalled line, from the last heartbeat.
  const lines = [...detail.querySelectorAll('[data-slot="log-line"]')];
  await expect(lines.at(-1)).toHaveTextContent(/stalled\s+no flush since 16:10:00/);
  // The laptop's last count, two hours old: said as the last count, with its own time.
  await expect(slot(detail, 'aerial-fly')).toHaveTextContent(
    'Your laptop last counted at 16:10: 23 of this build’s Machines were up then.',
  );
  await expect(must(detail.querySelector('[data-stage="tiles"]'))).toHaveTextContent('Stalled');
  await waitFor(() => expect(bar(canvasElement)).not.toBeNull());
  await expect(buttons(canvasElement, /Mark failed/).length).toBeGreaterThan(0);
  await expect(buttons(canvasElement, /Wait 30 minutes/).length).toBeGreaterThan(0);
  await expect(buttons(canvasElement, /^Stop/)).toHaveLength(0);
  await expect(slot(detail, 'aerial-refuses-before')).toBeVisible();
  await expect(maybe(detail, 'aerial-relay')).toBeNull();
});
/** Tiles stalled: the laptop slept at 16:10; the action bar with *Mark failed* and *Wait*. */
export const TilesStalled: Story = stalled.page;
export const TilesStalledFourUp: Story = { name: 'Tiles stalled · four-up', ...stalled.four };
export const TilesStalledPhone: Story = { name: 'Tiles stalled · phone', ...stalled.phone };

/** Held by *Wait 30 minutes*: amber, the wait's note, *Mark failed* alone. */
export const TilesWaiting: Story = {
  args: open(tilesWaiting(), STALLED_NOW),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-state')).toHaveTextContent('Waiting until 18:42');
    await expect(slot(detail, 'run-waiting')).toHaveTextContent('Teagan Atwater');
    await waitFor(() => expect(bar(canvasElement)).not.toBeNull());
    await expect(buttons(canvasElement, /Wait 30 minutes/)).toHaveLength(0);
  },
};
export const TilesWaitingFourUp: Story = {
  name: 'Tiles waiting · four-up',
  args: open(tilesWaiting(), STALLED_NOW),
  ...four,
};

const asmLate = three(open(assembleLate(), at(19, 30)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Late · 25 min quiet');
  await expect(slot(detail, 'aerial-relay')).toHaveTextContent('Wake the laptop first');
});
/** Assemble late with the laptop asleep: the relay's quiet, said as such. */
export const AssembleLate: Story = asmLate.page;
export const AssembleLateFourUp: Story = { name: 'Assemble late · four-up', ...asmLate.four };

// ── Ended: marked, failed, refused, checks failed ─────────────────────────────────────────────

const marked = three(open(tilesMarked(), at(18, 25)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Marked failed · 18:20');
  await expect(slot(detail, 'aerial-marked')).toHaveTextContent('Teagan Atwater');
  await expect(slot(detail, 'aerial-marked')).toHaveTextContent(
    'Your laptop’s run and any Fly Machine went on regardless',
  );
  await expect(slot(detail, 'aerial-marked')).not.toHaveTextContent('weather');
  await expect(maybe(detail, 'loader-finish')).toBeNull();
  await expect(bar(canvasElement)).toBeNull();
  await expect(maybe(detail, 'aerial-fly')).toBeNull();
});
/** Tiles marked failed by hand. */
export const TilesMarked: Story = marked.page;
export const TilesMarkedFourUp: Story = { name: 'Tiles marked · four-up', ...marked.four };

/** Tiles marked failed by someone whose profile isn't on this deployment: said in words. */
export const TilesMarkedByAGoneProfile: Story = {
  name: 'Tiles marked by a profile not here',
  args: (() => {
    const view = tilesMarked();
    const mark = must(view.marked);
    return open(
      { ...view, marked: { ...mark, by: { ...mark.by, name: '', avatarUrl: null } } },
      at(18, 25),
    );
  })(),
  play: async ({ canvasElement }) => {
    const note = slot(detailOf(canvasElement), 'aerial-marked');
    await expect(note).toHaveTextContent('Someone who isn’t on this deployment');
    await expect(note.querySelector('[data-slot="person-name"]')).toBeNull();
  },
};

/** …and the laptop's own close beside the mark once it woke. */
export const TilesMarkedThenClosed: Story = {
  name: 'Tiles marked, then its own close',
  args: open(tilesMarkedThenClosed(), at(19, 5)),
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'loader-finish')).toHaveTextContent(
      'The laptop later closed the stage itself: succeeded',
    );
  },
};
export const TilesMarkedThenClosedFourUp: Story = {
  name: 'Tiles marked, then its own close · four-up',
  args: open(tilesMarkedThenClosed(), at(19, 5)),
  ...four,
};

const failed = three(open(tilesFailed(), at(18, 40)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Failed');
  await expect(slot(detail, 'aerial-never-landed')).toHaveTextContent(
    '12 work tiles never landed: 11/602/745, 11/603/745, 11/598/741, 11/611/737, 11/602/750 and 7 more.',
  );
  await expect(slot(detail, 'aerial-never-landed')).toHaveTextContent(
    'work tiles that landed stay landed',
  );
  await expect(must(detail.querySelector('[data-stage="tiles"]'))).toHaveTextContent('2 runs');
  await expect(slot(detail, 'aerial-outcome')).toHaveTextContent('Outcome of tiles');
  await expect(slot(detail, 'aerial-your-machine')).toHaveTextContent('--stage tiles');
});
/** Tiles failed after three rounds, on its second run. */
export const TilesFailed: Story = failed.page;
export const TilesFailedFourUp: Story = { name: 'Tiles failed · four-up', ...failed.four };
export const TilesFailedPhone: Story = { name: 'Tiles failed · phone', ...failed.phone };

const refused = three(open(assembleRefused(), at(21, 20)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  // One word for one state: the badge, the Ended stat and the stage's row all say Refused.
  await expect(slot(detail, 'run-state')).toHaveTextContent(/^Refused$/);
  await expect(slot(detail, 'heartbeat')).toHaveTextContent('Refused');
  await expect(slot(detail, 'heartbeat')).not.toHaveTextContent(/failed/i);
  await expect(must(detail.querySelector('[data-stage="assemble"]'))).toHaveTextContent('Refused');
  await expect(slot(detail, 'stat-stages')).toHaveTextContent('assemble refused');
  // The reason as a sentence: capitalized, its period, in the page's prose — not a quote's italic.
  await expect(slot(detail, 'aerial-failure')).toHaveTextContent('The assembler refused');
  const reason = slot(detail, 'aerial-failure-reason');
  await expect(reason).toHaveTextContent(
    /^This image’s assembler writes .* nothing was read or written\.$/,
  );
  await expect(getComputedStyle(reason).fontStyle).toBe('normal');
  await expect(slot(detail, 'aerial-failure').querySelector('blockquote')).toBeNull();
  // The stages line wraps between its parts, never inside one: no word alone on its last line.
  const parts = ['2 done', 'assemble refused', '1 to go'];
  for (const line of wrappedLines(slot(detail, 'stat-stages-line'))) {
    const pieces = line
      .replace(/^·\s*|\s*·$/g, '')
      .split(' · ')
      .map((p) => p.trim());
    for (const piece of pieces) await expect(parts, line).toContain(piece);
  }
  // Assemble's own log: its start, and its close with the refusal.
  await logIsStages(detail, /Run started · assemble naip-20261201/);
  await expect(must(logLines(detail).at(-1))).toMatch(/Failed: this image’s assembler/);
  // After a failed assembly, the unfinished uploads are worth a look.
  const watch = [...detail.querySelectorAll<HTMLElement>('[data-slot="aerial-watch"]')];
  await expect(watch.map((w) => w.dataset.key)).toEqual(['unfinished-uploads']);
});
/** Assemble refused: the Machine's assembler can't be read by this laptop. */
export const AssembleRefused: Story = {
  ...refused.page,
  play: async (ctx) => {
    await refused.page.play?.(ctx);
    // The sidebar says it in the same word (D370), never *failed*.
    const nav = within(ctx.canvasElement).getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('button', { name: /^Summer aerial/ });
    await expect(lane).toHaveTextContent('refused');
    await expect(lane).not.toHaveTextContent('failed');
  },
};
export const AssembleRefusedFourUp: Story = { name: 'Assemble refused · four-up', ...refused.four };

/** Dev's console after the handover: the unfinished uploads' lines name dev's own bucket. */
export const AssembleRefusedDevBucket: Story = {
  name: 'Assemble refused · dev’s own bucket',
  args: open({ ...assembleRefused(), imageryBucket: 'gli-imagery-dev' }, at(21, 20)),
  play: async ({ canvasElement }) => {
    const watch = slot(detailOf(canvasElement), 'aerial-watch');
    await expect(watch).toHaveTextContent(
      'rclone backend list-multipart-uploads r2:gli-imagery-dev',
    );
    await expect(watch).toHaveTextContent(
      'rclone backend cleanup r2:gli-imagery-dev -o max-age=1h',
    );
    await expect(watch).not.toHaveTextContent(/r2:skating-imagery\b/);
  },
};

/** A bucket the server couldn't name: the uploads keep spawn.sh's check, and no rclone line. */
export const AssembleRefusedNoBucket: Story = {
  name: 'Assemble refused · no bucket named',
  args: open({ ...assembleRefused(), imageryBucket: null }, at(21, 20)),
  play: async ({ canvasElement }) => {
    const watch = slot(detailOf(canvasElement), 'aerial-watch');
    await expect(watch).toHaveTextContent('scripts/aerial/spawn.sh status');
    await expect(watch).not.toHaveTextContent('rclone');
  },
};

const checks = three(open(checksFailed(), at(20, 30)), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  // One word for one state (D370): the badge, verify's row and the sidebar's lane (the checks stat
  // stands where the Ended stat would).
  await expect(slot(detail, 'run-state')).toHaveTextContent(/^Checks failed$/);
  await expect(must(detail.querySelector('[data-stage="verify"]'))).toHaveTextContent(
    'Checks failed',
  );
  await expect(slot(detail, 'stat-stages')).toHaveTextContent('verify failed its checks');
  const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
  const lane = within(nav).getByRole('button', { name: /^Summer aerial/ });
  await expect(lane).toHaveTextContent('checks failed');
  await expect(slot(detail, 'stat-checks')).toHaveTextContent('3 of 5');
  await expect(slot(detail, 'aerial-checks')).toHaveTextContent('3 problems');
  await expect(slot(detail, 'aerial-checks')).toHaveTextContent(
    'scripts/aerial/.scratch/naip-20261201/report/index.html',
  );
  await expect(maybe(detail, 'aerial-afterwards')).toBeNull();
});
/** Verify's checks failed: the failing checks' counts in red, the report's path, no Afterwards. */
export const ChecksFailed: Story = checks.page;
export const ChecksFailedFourUp: Story = { name: 'Checks failed · four-up', ...checks.four };
export const ChecksFailedPhone: Story = { name: 'Checks failed · phone', ...checks.phone };

// ── Between, built, and the edges ─────────────────────────────────────────────────────────────

const betweenStages = three(open(between(), BETWEEN_NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Nothing running');
  await expect(slot(detail, 'aerial-between')).toHaveTextContent(
    'Tiles finished at 18:02, 47 min ago, and assemble hasn’t started.',
  );
  // The Ended stat speaks the table's word for the finished stage, never the row's raw status.
  await expect(slot(detail, 'heartbeat')).toHaveTextContent('Done');
  await expect(slot(detail, 'heartbeat')).not.toHaveTextContent(/succeeded/i);
  await expect(must(detail.querySelector('[data-stage="tiles"]'))).toHaveTextContent('Done');
  await expect(bar(canvasElement)).toBeNull();
  const lines = [
    ...slot(detail, 'aerial-your-machine').querySelectorAll('[data-slot="command-line"]'),
  ];
  await expect(must(lines[0])).toHaveTextContent(`run-aerial.sh ${CAMPAIGN}`);
  await expect(must(lines[0])).not.toHaveTextContent('--stage');
});
/** Between stages: no verdict, *Your machine* with carry on first. */
export const Between: Story = betweenStages.page;
export const BetweenFourUp: Story = { name: 'Between · four-up', ...betweenStages.four };

const builtAndChecked = three(open(built(), BUILT_NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent('Built and checked');
  await expect(slot(detail, 'stat-stages')).toHaveTextContent('4 done');
  await expect(slot(detail, 'stat-size')).toHaveTextContent('262');
  await expect(slot(detail, 'stat-checks')).toHaveTextContent('5 of 5');
  const after = slot(detail, 'aerial-afterwards');
  await expect(slot(after, 'aerial-archive')).toHaveTextContent(
    'dev/naip/naip-summer-20261201.pmtiles · 262 GB',
  );
  await expect(after).toHaveTextContent('8,712,450');
  await expect(slot(after, 'aerial-flown')).toHaveTextContent('2 Jun 2018 – 14 Aug 2025');
  await expect(slot(after, 'aerial-off-season')).toHaveTextContent(
    '86 cells · 6 with no summer flight · 80 turned',
  );
  await expect(slot(after, 'aerial-maps-not-yet')).toHaveTextContent(
    'The console’s maps don’t draw this archive yet.',
  );
  await expect(maybe(detail, 'aerial-your-machine')).toBeNull();
  // Verify's own log, the shown stage's (a built page has no Ended stat: Size, Took and Checks).
  await logIsStages(detail, /Run started · verify naip-20261201/);
  await saysNothingOfIce(canvasElement);
});
/** Built and checked: the archive, its flights, the off-season cells, the report. */
export const Built: Story = { name: 'Built and checked', ...builtAndChecked.page };
export const BuiltFourUp: Story = { name: 'Built and checked · four-up', ...builtAndChecked.four };
export const BuiltPhone: Story = { name: 'Built and checked · phone', ...builtAndChecked.phone };

/** Select re-run after tiles: tiles *Ran before the last select*, between stages. */
export const EarlierStage: Story = {
  name: 'A stage that ran before the last select',
  args: open(earlierTiles(), at(17, 30)),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(must(detail.querySelector('[data-stage="tiles"]'))).toHaveTextContent(
      'Ran before the last select',
    );
    await expect(must(detail.querySelector('[data-stage="select"]'))).toHaveTextContent('2 runs');
  },
};
export const EarlierStageFourUp: Story = {
  name: 'A stage that ran before the last select · four-up',
  args: open(earlierTiles(), at(17, 30)),
  ...four,
};

/** A partial build (`--states NH,VT`). */
export const Partial: Story = {
  args: open(partial(), NOW),
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'run-kicker')).toHaveTextContent(
      'Summer aerial build · partial · NH, VT · dev',
    );
  },
};
export const PartialFourUp: Story = {
  name: 'Partial · four-up',
  args: open(partial(), NOW),
  ...four,
};

/** A pilot: its name from its rows, its commands carrying `--pilot`. */
export const Pilot: Story = {
  args: open(pilot(), NOW, PILOT_CAMPAIGN),
  play: async ({ canvasElement }) => {
    const detail = detailOf(canvasElement);
    await expect(slot(detail, 'run-kicker')).toHaveTextContent('pilot north');
    await expect(slot(detail, 'aerial-your-machine')).toHaveTextContent('--pilot north');
    // The pilot's own tiles log, never the region's.
    await logIsStages(detail, /Run started · tiles naip-pilot-20261127 \(pilot north\)/);
    await expect(logLines(detail).some((l) => l.includes('of 1,764'))).toBe(false);
  },
};
export const PilotFourUp: Story = {
  name: 'Pilot · four-up',
  args: open(pilot(), NOW, PILOT_CAMPAIGN),
  ...four,
};

/** A `?run=` that isn't a summer aerial stage row here. */
export const MissingRun: Story = {
  args: { builds: ONE_RUNNING(), initialOpen: 'missing' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'aerial-detail-missing')).toHaveTextContent(
      'That run isn’t part of a summer aerial build here.',
    );
  },
};

// ── The writes ────────────────────────────────────────────────────────────────────────────────

const STALLED_VIEW = tilesStalled();
const stalledTilesId = must(STALLED_VIEW.currentRunId);

/** *Wait 30 minutes* sends the open stage's row; its receipt's Undo runs the inverse. */
export const WaitAndUndo: Story = {
  args: {
    ...open(STALLED_VIEW, STALLED_NOW),
    calls: { marks: [], waits: [], undone: [] } satisfies BoardCalls,
  },
  play: async ({ canvasElement, args }) => {
    const calls = args.calls as BoardCalls;
    const [wait] = await waitFor(() => {
      const found = buttons(canvasElement, /Wait 30 minutes/);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    await userEvent.click(must(wait));
    await waitFor(() => expect(calls.waits.map((w) => w.runId)).toEqual([stalledTilesId]));
    // The wait counts thirty minutes from the page's clock, and the page holds the stall beside
    // its receipt, as the read would.
    await expect(calls.waits.map((w) => w.now)).toEqual([STALLED_NOW]);
    const detail = detailOf(canvasElement);
    await waitFor(() => expect(slot(detail, 'run-state')).toHaveTextContent('Waiting until 18:45'));
    await expect(slot(detail, 'run-waiting')).toHaveTextContent('Teagan Atwater');
    // The list says the same as the page: its row is waited on too.
    const row = () => slot(must(within(canvasElement).getAllByRole('option')[0]), 'run-row-state');
    await expect(row()).toHaveTextContent('waiting');
    const undo = await within(document.body).findByRole('button', { name: /Undo/ });
    await userEvent.click(undo);
    await waitFor(() => expect(calls.undone).toEqual(['act_wait']));
    // Undone: stalled again.
    await waitFor(() => expect(slot(detail, 'run-state')).toHaveTextContent('Stalled'));
    await expect(maybe(detail, 'run-waiting')).toBeNull();
    await expect(row()).toHaveTextContent('stalled');
  },
};

/** *Mark failed* asks why; it lands on the open stage's row, and its Undo reopens it. */
export const MarkAndUndo: Story = {
  args: {
    ...open(STALLED_VIEW, STALLED_NOW),
    calls: { marks: [], waits: [], undone: [] } satisfies BoardCalls,
  },
  play: async ({ canvasElement, args }) => {
    const calls = args.calls as BoardCalls;
    const [mark] = await waitFor(() => {
      const found = buttons(canvasElement, /Mark failed/);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    await userEvent.click(must(mark));
    const dialog = await within(document.body).findByRole('alertdialog');
    const confirm = must(dialog.querySelector<HTMLElement>('[data-slot="alert-dialog-action"]'));
    await userEvent.type(within(dialog).getByRole('textbox'), 'Laptop slept');
    await waitFor(() => expect(confirm).not.toHaveAttribute('data-disabled'));
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(calls.marks).toEqual([{ runId: stalledTilesId, reason: 'Laptop slept' }]),
    );
    const undo = await within(document.body).findByRole('button', { name: /Undo/ });
    await userEvent.click(undo);
    await waitFor(() => expect(calls.undone).toEqual(['act_mark']));
  },
};

/** A refused write is a toast naming the stage, never a disabled button. */
export const WaitRefused: Story = {
  args: { ...open(STALLED_VIEW, STALLED_NOW), refuse: true },
  play: async ({ canvasElement }) => {
    const [wait] = await waitFor(() => {
      const found = buttons(canvasElement, /Wait 30 minutes/);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    await expect(must(wait)).toBeEnabled();
    await userEvent.click(must(wait));
    await expect(
      (await within(document.body).findAllByText(/Not waited on · tiles naip-20261201/)).length,
    ).toBeGreaterThan(0);
    // The server's own words for a Wait refused, never a mark's.
    await expect(within(document.body).getAllByText(WAIT_REFUSED).length).toBeGreaterThan(0);
    await expect(within(document.body).queryByText(/nothing to mark/)).toBeNull();
  },
};

/** A viewer without `machinery.enrichment`: the page, no bar. */
export const ReadOnly: Story = {
  args: { ...open(STALLED_VIEW, STALLED_NOW), readOnly: true },
  play: async ({ canvasElement }) => {
    await expect(slot(detailOf(canvasElement), 'run-state')).toHaveTextContent('Stalled');
    await expect(bar(canvasElement)).toBeNull();
  },
};

// ── Outcome: every count a stage writes ──────────────────────────────────────────────────────

/** Every count the label map names, plus the patterned ones, on one closed verify row. */
const EVERY_COUNT = Object.fromEntries([
  ...Object.keys(COUNT_LABELS).map((k, i) => [k, 1000 + i]),
  ['itemsNY', 4120],
  ['zoom17Tiles', 6_500_000],
  ['zoom17', 6_500_000],
  ['writeSeconds', 5_460],
  ['indexesSeconds', 92],
]);

/** *Outcome* with every count named: each label a person's words, each on one line. */
export const OutcomeEveryCount: Story = {
  name: 'Outcome · every count',
  args: open(
    buildView(
      [
        selectDone(),
        tilesDone(),
        assembleDone(),
        verifyDone({ counts: { ...EVERY_COUNT, machinesUpAt: at(16, 6) } }),
      ],
      BUILT_NOW,
    ),
    BUILT_NOW,
  ),
  play: async ({ canvasElement }) => {
    const outcome = slot(detailOf(canvasElement), 'aerial-outcome');
    const labels = [...outcome.querySelectorAll<HTMLElement>('dt')];
    await expect(labels.length).toBeGreaterThan(Object.keys(COUNT_LABELS).length / 2);
    for (const dt of labels) {
      const words = must(dt.textContent);
      // One line: every word's box starts on the first's.
      await expect(
        wrappedLines(must(dt.querySelector<HTMLElement>('*') ?? dt)),
        words,
      ).toHaveLength(1);
      // Never a raw key: no camel-cased run like "Spotreads" or "Counts work tiles read".
      await expect(words).not.toMatch(/spotreads|counts work tiles|work tiles read read/i);
    }
    await expect(outcome).toHaveTextContent('Bad spot reads');
    await expect(outcome).toHaveTextContent('Frames in NY');
    await expect(outcome).toHaveTextContent('Zoom 17 tiles');
  },
};

// ── An attempt left open (D370) ─────────────────────────────────────────────────────────────────

/**
 * **Last night's build** (30 Nov 2026): the first launch was stopped with a Ctrl-C a second into
 * select, its row never closed; the re-run built and verified the whole archive. The killed select
 * is abandoned — a later select started after it went quiet and succeeded — so the build reads *Built
 * and checked*, the lane *ok*, and the old row is listed under Select as *Abandoned*, saying why. No
 * bar until it is picked; picked, *Mark failed* alone (tidying), never *Wait*.
 */
const lastNightStory = three(open(lastNight(), LAST_NIGHT_NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent(/^Built and checked$/);
  await expect(slot(detail, 'aerial-build')).toHaveAttribute('data-phase', 'built');
  const attempts = [...detail.querySelectorAll<HTMLElement>('[data-slot="stage-attempt"]')];
  await expect(attempts).toHaveLength(1);
  const killed = must(attempts[0]);
  await expect(killed).toHaveTextContent('Earlier run');
  await expect(killed).toHaveTextContent('Abandoned');
  await expect(killed).toHaveTextContent('Left open when a later run finished');
  await expect(killed).toHaveAttribute('data-tone', 'dim');
  // It sits under Select, right after it.
  await expect(must(killed.previousElementSibling)).toHaveAttribute('data-stage', 'select');
  // Nothing prompts for it: no bar, and the lane is quiet.
  await expect(bar(canvasElement)).toBeNull();
  const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
  await expect(within(nav).getByRole('button', { name: /^Summer aerial/ })).toHaveTextContent(/ok/);
  await saysNothingOfIce(canvasElement);
});
export const LastNight: Story = {
  name: 'An attempt left open · built and checked',
  ...lastNightStory.page,
};
export const LastNightLight: Story = {
  name: 'An attempt left open · built and checked · light',
  ...lastNightStory.page,
  globals: { surface: 'admin', mode: 'light' },
};
export const LastNightFourUp: Story = {
  name: 'An attempt left open · four-up',
  ...lastNightStory.four,
};
export const LastNightPhone: Story = {
  name: 'An attempt left open · phone',
  ...lastNightStory.phone,
};

/** Picked in *Stages*: the abandoned run shows in the tail, and the bar offers *Mark failed* alone. */
const pickAbandoned: Story['play'] = async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  const killed = must(detail.querySelector<HTMLElement>('[data-slot="stage-attempt"]'));
  await userEvent.click(killed);
  await waitFor(() => expect(bar(canvasElement)).not.toBeNull());
  const actions = must(bar(canvasElement)) as HTMLElement;
  await expect(buttons(actions, /Mark failed/)).toHaveLength(1);
  await expect(buttons(actions, /Wait/)).toHaveLength(0);
  await expect(killed).toHaveAttribute('data-selected');
  // Still built and checked: picking it changes what is shown, not the build.
  await expect(slot(detail, 'run-state')).toHaveTextContent(/^Built and checked$/);
  // Its log is history (it writes nothing more), and so is what it counted.
  await expect(slot(detail, 'aerial-tail')).toHaveTextContent(/^Log/);
  await expect(slot(detail, 'aerial-outcome')).not.toHaveTextContent(/so far/i);
};
export const LastNightPicked: Story = {
  name: 'An attempt left open · picked, Mark failed',
  args: open(lastNight(), LAST_NIGHT_NOW),
  play: pickAbandoned,
};
export const LastNightPickedLight: Story = {
  name: 'An attempt left open · picked, Mark failed · light',
  args: open(lastNight(), LAST_NIGHT_NOW),
  globals: { surface: 'admin', mode: 'light' },
  play: pickAbandoned,
};

/**
 * **Two processes at once** (the guard): the old select beat after the re-run started, so it is
 * never let go — the build reads stalled by select's own gap though everything after it succeeded,
 * and the bar acts on it.
 */
const twoAtOnceStory = three(open(twoAtOnce(), LAST_NIGHT_NOW), async ({ canvasElement }) => {
  const detail = detailOf(canvasElement);
  await expect(slot(detail, 'run-state')).toHaveTextContent(/^Stalled · /);
  const held = must(detail.querySelector<HTMLElement>('[data-slot="stage-attempt"]'));
  await expect(held).toHaveTextContent('Stalled');
  await expect(held).not.toHaveTextContent('Abandoned');
  await expect(held).toHaveAttribute('data-tone', 'bad');
  const actions = must(bar(canvasElement)) as HTMLElement;
  await expect(buttons(actions, /Mark failed/)).toHaveLength(1);
  await expect(buttons(actions, /Wait/)).toHaveLength(1);
  const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
  await expect(within(nav).getByRole('button', { name: /^Summer aerial/ })).toHaveTextContent(
    'stalled',
  );
});
export const TwoAtOnce: Story = {
  name: 'Two processes at once · held',
  ...twoAtOnceStory.page,
};
export const TwoAtOnceLight: Story = {
  name: 'Two processes at once · held · light',
  ...twoAtOnceStory.page,
  globals: { surface: 'admin', mode: 'light' },
};
export const TwoAtOnceFourUp: Story = {
  name: 'Two processes at once · four-up',
  ...twoAtOnceStory.four,
};
