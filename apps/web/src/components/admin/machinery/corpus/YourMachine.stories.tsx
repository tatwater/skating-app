import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectKitMono, must } from '@/components/kit/storyKit';

import { Afterwards } from '../runs/Afterwards';
import { afterwardsView, PAGE_NOW, READ_AT, REGION_RULE } from '../runs/afterwardsFixtures';
import { afterwardsModel } from '../runs/afterwardsModel';
import {
  BOARD_COMMANDS,
  finishedCampaign,
  mergeFailedCampaign,
  stalledCampaign,
  stoppedCampaign,
} from './commandFixtures';
import { copyTextOf } from './machineModel';
import { RunBoard } from './runBoard';
import {
  assembledCampaign,
  boardCampaign,
  finishedPassDoc,
  loadView,
  markedLoadView,
  NOW_MARKED,
  NOW_RUNNING,
  NOW_STALLED,
  ZONE,
} from './runFixtures';

/**
 * Board 6.2's lower two-up: **Your machine** beside *Path* and *Afterwards on Convex*, on the
 * campaign page at the board's 830 × 1630 — a campaign marked at the load (the commands to finish
 * it), the board's stalled one, one the script finished with *retire-absorbed* still required, one
 * with nothing left, one rebuilt from its runs, and one still running (nothing drawn). And **Run it
 * again** under a pass. The commands are core's builders' (stood in by `commandFixtures` until they
 * land); a copy goes to the story's own clipboard (`copied`). Render one beside `machinery-v5.html`.
 */

const meta = {
  title: 'Admin/Machinery/Your machine',
  component: RunBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {
    now: NOW_MARKED,
    campaign: stoppedCampaign(),
    commands: BOARD_COMMANDS,
    afterwards: () => (
      <Afterwards
        model={afterwardsModel(
          afterwardsView('waiting', 'finished'),
          READ_AT,
          PAGE_NOW,
          ZONE,
          REGION_RULE,
        )}
        chartHref="#dashboard"
      />
    ),
  },
} satisfies Meta<typeof RunBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/** A clipboard of the story's own: what each copy put there, in order. */
function clipboard(): { copied: string[]; onCopyCommand: (t: string) => boolean } {
  const copied: string[] = [];
  return {
    copied,
    onCopyCommand: (t) => {
      copied.push(t);
      return true;
    },
  };
}

const stoppedClip = clipboard();

/** What the page's *Copy* holds never has a `#` line: zsh would run it as a command. */
const noCommentLines = (text: string) =>
  text.split('\n').every((l) => !l.trimStart().startsWith('#'));

/** The flags the stopped campaign ran with: an actor, so the script ran (and core prints) the bays. */
const STOPPED_FLAGS = ['--actor=p_teagan', '--apply-sub-areas'];

/** Marked failed at the load: every pass from the load on, in order; *Copy* puts them all. */
export const StoppedMidway: Story = {
  args: {
    onCopyCommand: stoppedClip.onCopyCommand,
    campaign: { ...stoppedCampaign(), flags: STOPPED_FLAGS },
  },
  play: async ({ canvasElement }) => {
    stoppedClip.copied.length = 0;
    const machine = slot(canvasElement, 'your-machine');
    await expect(machine).toHaveAttribute('data-kind', 'commands');
    await expect(slot(machine, 'your-machine-lead')).toHaveTextContent(
      'To finish this campaign, run these in order',
    );
    const commands = [...machine.querySelectorAll('[data-slot="command-line"]')].map(
      (c) => c.textContent,
    );
    await expect(commands[0]).toBe(
      'RUN_CORPUS_PARENT=runcampaign RUN_CORPUS_PASS=load pnpm --filter @skating/etl load .scratch/merge/bodies.ndjson --campaign=a07a-20261012',
    );
    // The load and the five script passes after it (the prominence pass last), then the three by hand.
    await expect(commands).toHaveLength(9);
    // The commands draw in the kit's mono (Martian Mono), never the browser's default code face.
    await expectKitMono(machine);
    // What the page owes beside them; the runs rejoin the campaign, so no note says otherwise.
    const notes = slot(machine, 'your-machine-notes');
    await expect(notes).toHaveTextContent('whatever the merge output on your laptop holds now');
    await expect(notes).toHaveTextContent('isn’t picked up between these passes');
    await expect(notes).not.toHaveTextContent('list on their own');
    await expect(machine).toHaveTextContent('skip it if the merge emitted no sub-areas');
    // *Copy* puts the commands alone, in order, joined to stop at the first that fails.
    const result = BOARD_COMMANDS.resume(
      { campaignId: 'a07a-20261012', flags: STOPPED_FLAGS, runId: 'runcampaign' },
      stoppedCampaign().passes,
    );
    await userEvent.click(within(machine).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(stoppedClip.copied).toEqual([copyTextOf(result.commands)]));
    await expect(noCommentLines(stoppedClip.copied[0] ?? '#')).toBe(true);
    await expect(stoppedClip.copied[0]).toContain(' && \\\n');
    await waitFor(() =>
      expect(within(machine).getByRole('button', { name: /Copied/ })).toBeInTheDocument(),
    );
    // One command's own copy puts that command alone.
    const [first] = within(machine).getAllByRole('button', { name: 'Copy this command' });
    await userEvent.click(must(first));
    await waitFor(() => expect(stoppedClip.copied.at(-1)).toBe(commands[0]));
  },
};

/** 14:12 — the board: stalled at the load, still running on the row, the commands already drawn. */
export const Stalled: Story = {
  args: { now: NOW_STALLED, campaign: stalledCampaign() },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    // The comment is prose beside the command, never a `#` line.
    await expect(slot(machine, 'command-comment')).toHaveTextContent(
      'Loads the bodies from the last merge on this machine. An upsert, safe to rerun.',
    );
    await expect(slot(machine, 'command-comment').textContent?.startsWith('#')).toBe(false);
    // Beside Path and Afterwards, in one row.
    await expect(slot(canvasElement, 'machine-and-path')).toContainElement(
      slot(canvasElement, 'afterwards'),
    );
  },
};

/** Marked at the merge: the whole script again, and the new campaign row it opens. */
export const MergeFailed: Story = {
  args: { campaign: mergeFailedCampaign() },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(slot(machine, 'your-machine-lead')).toHaveTextContent(
      'run the whole script again',
    );
    await expect(slot(machine, 'your-machine-notes')).toHaveTextContent(
      'opens a new campaign row under the same id',
    );
    await expect(slot(machine, 'command-line')).toHaveTextContent(
      'scripts/etl/run-corpus.sh a07a-20261012',
    );
  },
};

/** Resumed runs that won't rejoin the campaign: the page says they'll list on their own. */
export const NotRejoining: Story = {
  args: {
    commands: {
      ...BOARD_COMMANDS,
      resume: (c, p) => ({ ...BOARD_COMMANDS.resume(c, p), rejoins: false }),
    },
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'your-machine-notes')).toHaveTextContent(
      'These runs will list on their own',
    );
  },
};

/** On time: nothing to resume, so the section isn't drawn; Path and Afterwards take the row. */
export const StillRunning: Story = {
  args: { now: NOW_RUNNING, campaign: boardCampaign(NOW_RUNNING) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="your-machine"]')).toBeNull();
    await expect(slot(canvasElement, 'path')).toBeVisible();
  },
};

/** The script finished; *retire-absorbed* is required (first), the two other by-hand passes not run. */
export const FinishedRetireRequired: Story = {
  args: { now: NOW_STALLED, campaign: finishedCampaign({ 'retire-absorbed': 'required' }) },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(slot(machine, 'your-machine-lead')).toHaveTextContent('The script is done.');
    await expect(machine.querySelectorAll('[data-slot="command"]')).toHaveLength(3);
    await expect(slot(machine, 'command-line')).toHaveTextContent('retire-absorbed');
    await expect(machine.querySelector('[data-slot="your-machine-notes"]')).toBeNull();
  },
};

/** Finished, every by-hand pass done: one plain line, nothing to copy. */
export const FinishedNothingLeft: Story = {
  args: {
    now: NOW_STALLED,
    campaign: finishedCampaign({
      'prune-floor': 'done',
      'seed-standing': 'done',
      'retire-absorbed': 'done',
    }),
  },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(machine).toHaveAttribute('data-kind', 'none');
    await expect(slot(machine, 'your-machine-none')).toHaveTextContent('Nothing left to run');
    await expect(within(machine).queryByRole('button', { name: 'Copy' })).toBeNull();
  },
};

/**
 * August's campaign, pieced together from its runs: its flags were never recorded, so the script's
 * passes can't be filled in (said plainly), and its by-hand passes are still there to copy.
 */
export const Reconstructed: Story = {
  args: { now: NOW_STALLED, campaign: assembledCampaign() },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(slot(machine, 'your-machine-reason')).toHaveTextContent(
      'flags weren’t recorded, so its passes can’t be filled in',
    );
    await expect(slot(machine, 'your-machine-lead')).toHaveTextContent('by-hand passes');
    await expect(machine.querySelectorAll('[data-slot="command"]')).toHaveLength(3);
  },
};

const againClip = clipboard();

/** The load's own page once marked: *Run it again*, the command alone on the clipboard. */
export const RunItAgain: Story = {
  args: {
    onCopyCommand: againClip.onCopyCommand,
    now: NOW_MARKED,
    campaign: undefined,
    run: markedLoadView(),
  },
  play: async ({ canvasElement }) => {
    againClip.copied.length = 0;
    const machine = slot(canvasElement, 'your-machine');
    await expect(within(machine).getByRole('heading', { name: 'Run it again' })).toBeVisible();
    const command = slot(machine, 'command-line').textContent ?? '';
    await expect(command).toContain('RUN_CORPUS_PARENT=runcampaign');
    await userEvent.click(within(machine).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(againClip.copied).toEqual([command]));
    await expect(noCommentLines(againClip.copied[0] ?? '#')).toBe(true);
  },
};

/**
 * A pass whose command needs its campaign's flags, with no campaign row linked to read them from:
 * the page says so, no command.
 */
export const RunItAgainNeedsFlags: Story = {
  args: {
    now: NOW_MARKED,
    campaign: undefined,
    run: (() => {
      const v = markedLoadView();
      return { ...v, doc: { ...v.doc, campaignPass: 'load-sub-areas' }, parent: null };
    })(),
  },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(machine).toHaveAttribute('data-kind', 'none');
    await expect(slot(machine, 'your-machine-none')).toHaveTextContent(
      'isn’t tied to a recorded campaign',
    );
    await expect(machine.querySelector('[data-slot="command-line"]')).toBeNull();
  },
};

/** A prune run on its own, under no campaign. */
function aloneDoc() {
  const { campaignId: _campaign, ...doc } = finishedPassDoc();
  return doc;
}

/** A pass run on its own (no campaign): the command alone, no note. */
export const RunItAgainAlone: Story = {
  args: {
    now: NOW_MARKED,
    campaign: undefined,
    run: { ...loadView(NOW_MARKED, { doc: aloneDoc() }), parent: null },
  },
  play: async ({ canvasElement }) => {
    const machine = slot(canvasElement, 'your-machine');
    await expect(machine.querySelector('[data-slot="your-machine-notes"]')).toBeNull();
    await expect(slot(machine, 'command-line')).toHaveTextContent(
      'pnpm --filter @skating/etl prune-floor',
    );
  },
};

/** A running pass: nothing to run again yet. */
export const RunningPass: Story = {
  args: { now: NOW_RUNNING, campaign: undefined, run: loadView(NOW_RUNNING) },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="your-machine"]')).toBeNull();
  },
};

/** A phone's width: the two-up stacks, and the commands wrap rather than push the page sideways. */
export const Narrow: Story = {
  args: { narrow: true },
  play: async ({ canvasElement }) => {
    const pane = slot(canvasElement, 'story-run-pane');
    const scroll = slot(canvasElement, 'inbox-inspector-scroll');
    await expect(scroll.scrollWidth).toBe(pane.clientWidth);
  },
};

/** Both surfaces, both modes: the marked campaign. */
export const FourUp: Story = {
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll('[data-theme-scope] [data-slot="your-machine"]'),
    ).toHaveLength(4);
  },
};

/** Both surfaces, both modes: *Run it again*. */
export const RunItAgainFourUp: Story = {
  args: { now: NOW_MARKED, campaign: undefined, run: markedLoadView() },
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll('[data-theme-scope] [data-slot="your-machine"]'),
    ).toHaveLength(4);
  },
};
