import { describe, expect, it, vi } from 'vitest';

import { MACHINE_WORDS as W } from '../runs/commandWords';
import { campaignLivenessAt } from '../runs/runModel';
import type { CampaignView } from '../runs/runViews';
import { afterwardsRunOf } from './CampaignView';
import {
  BOARD_COMMANDS,
  finishedCampaign,
  mergeFailedCampaign,
  PRODUCTION_CONSOLE_COMMANDS,
  stalledCampaign,
  stoppedCampaign,
} from './commandFixtures';
import {
  type CommandBuilders,
  campaignMachine,
  copyTextOf,
  coreCommandsOn,
  passMachine,
} from './machineModel';
import {
  assembledCampaign,
  boardCampaign,
  CAMPAIGN_ID,
  finishedPassDoc,
  LOAD_ID,
  loadView,
  markedLoadView,
  NOW_LATE,
  NOW_MARKED,
  NOW_RUNNING,
  NOW_STALLED,
} from './runFixtures';

const at = (view: CampaignView, now: number) =>
  campaignMachine(view, campaignLivenessAt(view, now), BOARD_COMMANDS);

describe('Your machine under a campaign', () => {
  it('draws nothing while the campaign runs on time or is late — it may still be working', () => {
    expect(at(boardCampaign(NOW_RUNNING), NOW_RUNNING)).toEqual({ kind: 'hidden' });
    expect(at(boardCampaign(NOW_LATE), NOW_LATE)).toEqual({ kind: 'hidden' });
  });

  it('asks core with the campaign’s id, its recorded flags, its row id and its passes verbatim', () => {
    const resume = vi.fn(BOARD_COMMANDS.resume);
    const view = stoppedCampaign();
    campaignMachine(view, campaignLivenessAt(view, NOW_MARKED), { ...BOARD_COMMANDS, resume });
    expect(resume).toHaveBeenCalledWith(
      { campaignId: 'a07a-20261012', flags: [], runId: view.row.id },
      view.passes.map((p) => ({ pass: p.pass, by: p.by, state: p.state, skipped: p.skipped })),
    );
  });

  it('a stalled or marked campaign resumes, with the notes the page owes', () => {
    for (const [view, now] of [
      [stalledCampaign(), NOW_STALLED],
      [stoppedCampaign(), NOW_MARKED],
    ] as const) {
      const m = at(view, now);
      if (m.kind !== 'commands') throw new Error(m.kind);
      expect(m.lead).toBe('resume');
      expect(m.notes).toEqual([W.noteMergeOutput, W.noteNoStop]);
      expect(m.reason).toBeNull();
    }
  });

  it('a stop at the merge is the whole script, and says it opens a new campaign row', () => {
    const m = at(mergeFailedCampaign(), NOW_MARKED);
    if (m.kind !== 'commands') throw new Error(m.kind);
    expect(m.lead).toBe('restart');
    expect(m.notes).toEqual([W.noteWholeScript]);
  });

  it('runs that won’t rejoin the campaign are said to list on their own', () => {
    const builders: CommandBuilders = {
      ...BOARD_COMMANDS,
      resume: (c, p) => ({ ...BOARD_COMMANDS.resume(c, p), rejoins: false }),
    };
    const view = stoppedCampaign();
    const m = campaignMachine(view, campaignLivenessAt(view, NOW_MARKED), builders);
    expect(m.kind === 'commands' && m.notes).toContain(W.noteOwnRows);
  });

  it('a finished campaign offers its by-hand passes, then nothing once they’re done', () => {
    const m = at(finishedCampaign({ 'retire-absorbed': 'required' }), NOW_STALLED);
    if (m.kind !== 'commands') throw new Error(m.kind);
    expect(m.lead).toBe('byHand');
    expect(m.notes).toEqual([]);
    expect(
      at(
        finishedCampaign({
          'prune-floor': 'done',
          'seed-standing': 'done',
          'retire-absorbed': 'done',
        }),
        NOW_STALLED,
      ),
    ).toEqual({ kind: 'none', again: false, reason: W.nothingLeft });
  });

  it('a rebuilt campaign shows core’s reason beside the by-hand passes it can still give', () => {
    const view = assembledCampaign();
    const m = at(view, NOW_STALLED);
    if (m.kind !== 'commands') throw new Error(m.kind);
    expect(m.reason).toMatch(/flags weren’t recorded/);
    expect(m.lead).toBe('byHand');
    expect(m.notes).toEqual([]);
  });

  it('script passes held back by core’s reason never read as a script that is done', () => {
    // Flags the script doesn't know: core prints no script pass, and says why.
    const view = { ...stoppedCampaign(), flags: ['--not-a-flag'] };
    const m = at(view, NOW_MARKED);
    if (m.kind !== 'commands') throw new Error(m.kind);
    expect(m.reason).toMatch(/doesn’t know its flag/);
    expect(m.lead).toBe('handOnly');
    expect(W.lead[m.lead]).not.toMatch(/script is done/);
    expect(m.commands.every((c) => !c.command.includes('RUN_CORPUS_PASS='))).toBe(true);
  });

  it('core’s reason when it gives nothing; a campaign with no id says so', () => {
    const none: CommandBuilders = {
      ...BOARD_COMMANDS,
      resume: () => ({
        commands: [],
        flagsRecorded: true,
        reason: 'Its id isn’t safe.',
        rejoins: false,
      }),
    };
    const view = stoppedCampaign();
    expect(campaignMachine(view, campaignLivenessAt(view, NOW_MARKED), none)).toEqual({
      kind: 'none',
      again: false,
      reason: 'Its id isn’t safe.',
    });
    const noId = { ...view, row: { ...view.row, campaignId: null } } as unknown as CampaignView;
    expect(campaignMachine(noId, campaignLivenessAt(noId, NOW_MARKED), BOARD_COMMANDS)).toEqual({
      kind: 'none',
      again: false,
      reason: W.noId,
    });
  });
});

describe('Run it again under a pass', () => {
  it('hidden while the pass runs, and on a run that is no pass', () => {
    expect(passMachine(loadView(NOW_RUNNING), BOARD_COMMANDS)).toEqual({ kind: 'hidden' });
    const notAPass = loadView(NOW_MARKED, {
      doc: { ...finishedPassDoc(), kind: 'dedup_resolve', label: 'dedup' },
    });
    expect(passMachine(notAPass, BOARD_COMMANDS)).toEqual({ kind: 'hidden' });
  });

  it('asks with the campaign id, its parent campaign’s recorded flags, and the row to rejoin', () => {
    const pass = vi.fn(BOARD_COMMANDS.pass);
    passMachine(markedLoadView(), { ...BOARD_COMMANDS, pass });
    expect(pass).toHaveBeenCalledWith('load', {
      campaignId: 'a07a-20261012',
      flags: [],
      runId: 'runcampaign',
    });
  });

  it('a load run again says it reads the merge output as it is now; a prune says nothing', () => {
    const load = passMachine(markedLoadView(), BOARD_COMMANDS);
    if (load.kind !== 'commands') throw new Error(load.kind);
    expect(load.notes).toEqual([W.noteMergeOutput]);
    const prune = passMachine(
      { ...loadView(NOW_MARKED, { doc: finishedPassDoc() }), parent: null },
      BOARD_COMMANDS,
    );
    if (prune.kind !== 'commands') throw new Error(prune.kind);
    expect(prune.notes).toEqual([]);
  });

  it('builds the pass’s command with the campaign’s flags, as the campaign ran it', () => {
    const v = markedLoadView();
    if (v.parent === null) throw new Error('fixture');
    const subAreas = {
      ...v,
      doc: { ...v.doc, campaignPass: 'load-sub-areas' },
      parent: {
        id: v.parent.id,
        title: 'a07a-20261012',
        flags: ['--actor=user_2x', '--apply-sub-areas'],
      },
    };
    const m = passMachine(subAreas, BOARD_COMMANDS);
    if (m.kind !== 'commands') throw new Error(m.kind);
    expect(m.commands[0]?.command).toBe(
      'RUN_CORPUS_PARENT=runcampaign RUN_CORPUS_PASS=load-sub-areas pnpm --filter @skating/etl load-sub-areas .scratch/merge/sub-areas.ndjson --campaign=a07a-20261012 --actor=user_2x --apply',
    );
    const merge = passMachine(
      {
        ...subAreas,
        doc: { ...v.doc, campaignPass: 'merge' },
        parent: { ...subAreas.parent, flags: ['--refresh'] },
      },
      BOARD_COMMANDS,
    );
    if (merge.kind !== 'commands') throw new Error(merge.kind);
    expect(merge.commands[0]?.command).toMatch(/ merge --campaign=a07a-20261012 --refresh$/);
  });

  it('core’s refusal is shown, never a best-effort command; its flags are pointed to', () => {
    const v = markedLoadView();
    if (v.parent === null) throw new Error('fixture');
    const parent = v.parent;
    const subAreas = { ...v, doc: { ...v.doc, campaignPass: 'load-sub-areas' } };
    // The campaign ran without an --actor=: the script skipped the bays, so there's nothing to rerun.
    expect(passMachine(subAreas, BOARD_COMMANDS)).toEqual({
      kind: 'none',
      again: true,
      reason: 'The campaign skipped it (no --actor given).',
    });
    // A rebuilt parent: its flags truly weren't recorded, and core says so.
    expect(
      passMachine({ ...subAreas, parent: { ...parent, flags: null } }, BOARD_COMMANDS),
    ).toEqual({
      kind: 'none',
      again: true,
      reason: 'This campaign’s flags weren’t recorded, so its passes can’t be filled in.',
    });
    // No campaign row over a script pass (a rebuilt campaign's old pass, a per-state load from
    // run-canonical.sh): no command, even for a pass that reads no flag — the plan's load reads the
    // whole merge, which may not be what that run read.
    for (const p of ['load-sub-areas', 'load', 'merge', 'landmarks']) {
      expect(
        passMachine(
          { ...subAreas, doc: { ...v.doc, campaignPass: p }, parent: null },
          BOARD_COMMANDS,
        ),
      ).toEqual({ kind: 'none', again: true, reason: W.notLinked });
    }
    const perState = passMachine(
      { ...v, doc: { ...v.doc, campaignPass: undefined, campaignId: undefined }, parent: null },
      BOARD_COMMANDS,
    );
    expect(perState).toEqual({ kind: 'none', again: true, reason: W.notLinked });
    const refuse: CommandBuilders = {
      ...BOARD_COMMANDS,
      pass: () => ({
        command: null,
        reason: 'Its campaign id isn’t safe to paste into a terminal.',
      }),
    };
    expect(passMachine(v, refuse)).toEqual({
      kind: 'none',
      again: true,
      reason: 'Its campaign id isn’t safe to paste into a terminal.',
    });
  });
});

describe('the campaign’s Afterwards follows its load', () => {
  it('names the load, open while its row is, since the campaign row’s kind never asks', () => {
    expect(afterwardsRunOf(boardCampaign(NOW_RUNNING))).toEqual({ runId: LOAD_ID, open: true });
    expect(afterwardsRunOf(stalledCampaign())).toEqual({ runId: LOAD_ID, open: true });
    expect(afterwardsRunOf(stoppedCampaign())).toEqual({ runId: LOAD_ID, open: false });
    expect(afterwardsRunOf(finishedCampaign())).toEqual({ runId: LOAD_ID, open: false });
  });

  it('before the load has a run, the campaign row, open while the campaign is', () => {
    expect(afterwardsRunOf(mergeFailedCampaign())).toEqual({ runId: CAMPAIGN_ID, open: false });
    const early = boardCampaign(NOW_RUNNING);
    const noLoad = {
      ...early,
      passes: early.passes.map((p) => (p.pass === 'load' ? { ...p, run: null } : p)),
    };
    expect(afterwardsRunOf(noLoad)).toEqual({ runId: CAMPAIGN_ID, open: true });
  });
});

describe('the copy text and the shapes', () => {
  it('joins the commands alone so the first failure stops the rest — never a # line', () => {
    const text = copyTextOf([
      { comment: 'first', command: 'a --x' },
      { comment: 'second', command: 'b' },
    ]);
    expect(text).toBe('a --x && \\\nb');
    expect(text.split('\n').some((l) => l.trimStart().startsWith('#'))).toBe(false);
  });
});

describe('only on the console of the deployment it ran on (D474)', () => {
  it('a dev campaign on production’s console: no command, only where it ran', () => {
    const view = stoppedCampaign();
    expect(
      campaignMachine(view, campaignLivenessAt(view, NOW_MARKED), PRODUCTION_CONSOLE_COMMANDS),
    ).toEqual({
      kind: 'none',
      again: false,
      reason: 'This campaign ran on dev, so you’ll resume it from dev’s console.',
    });
    expect(passMachine(markedLoadView(), PRODUCTION_CONSOLE_COMMANDS)).toEqual({
      kind: 'none',
      again: true,
      reason: 'This pass ran on dev, so you’ll run it again from dev’s console.',
    });
  });

  it('a production campaign on production’s console: every command carries --prod', () => {
    const base = stoppedCampaign();
    const view = { ...base, flags: ['--prod'] };
    const m = campaignMachine(
      view,
      campaignLivenessAt(view, NOW_MARKED),
      PRODUCTION_CONSOLE_COMMANDS,
    );
    if (m.kind !== 'commands') throw new Error(m.kind);
    for (const c of m.commands) expect(c.command.split(' ')).toContain('--prod');
    // …and on dev's console, none: it is resumed where it ran.
    expect(campaignMachine(view, campaignLivenessAt(view, NOW_MARKED), BOARD_COMMANDS)).toEqual({
      kind: 'none',
      again: false,
      reason: 'This campaign ran on production, so you’ll resume it from production’s console.',
    });
  });

  /**
   * A by-hand pass of a production campaign, run from its printed line: its row has the campaign's
   * id and `isProd`, and no parent (the script sets no `RUN_CORPUS_PARENT` for a by-hand pass).
   */
  const prodHandPass = () => ({
    ...loadView(NOW_MARKED, {
      doc: {
        ...finishedPassDoc(),
        // As its printed line writes it: no RUN_CORPUS_PASS, so the pass is read by its kind.
        kind: 'absorbed_retire',
        label: 'retire-absorbed',
        deployment: 'prod:diligent-guanaco-965',
        isProd: true,
      },
    }),
    parent: null,
  });

  it('a by-hand pass with no parent reads where it ran off its own row, as its campaign does', () => {
    const view = prodHandPass();
    // On production's console: run again with --prod, never "ran on dev".
    const here = passMachine(view, PRODUCTION_CONSOLE_COMMANDS);
    if (here.kind !== 'commands') throw new Error(here.kind);
    expect(here.commands[0]?.command).toBe(
      'pnpm --filter @skating/etl retire-absorbed --campaign=a07a-20260809 --prod',
    );
    // On dev's console (the row copied there by a refresh): none, the same refusal its campaign's
    // page gives there.
    expect(passMachine(view, BOARD_COMMANDS)).toEqual({
      kind: 'none',
      again: true,
      reason: 'This pass ran on production, so you’ll run it again from production’s console.',
    });
    // On a console that can't tell: none.
    expect(passMachine(view, coreCommandsOn('unknown'))).toEqual({
      kind: 'none',
      again: true,
      reason: 'This console can’t tell which deployment it’s on, so it offers no commands to copy.',
    });
    // A dev campaign's by-hand pass: on dev's console only, with no --prod.
    const devView = { ...view, doc: { ...view.doc, isProd: false, deployment: 'dev' } };
    const dev = passMachine(devView, BOARD_COMMANDS);
    if (dev.kind !== 'commands') throw new Error(dev.kind);
    expect(dev.commands[0]?.command).not.toContain('--prod');
    expect(passMachine(devView, PRODUCTION_CONSOLE_COMMANDS)).toMatchObject({ kind: 'none' });
  });

  it('asks core with the pass’s own tier when it has no parent, and alone when it has no campaign', () => {
    const pass = vi.fn(BOARD_COMMANDS.pass);
    const view = prodHandPass();
    passMachine(view, { ...BOARD_COMMANDS, pass });
    expect(pass).toHaveBeenLastCalledWith('retire-absorbed', {
      campaignId: 'a07a-20260809',
      flags: ['--prod'],
    });
    const alone = { ...view, doc: { ...view.doc, campaignId: undefined } };
    passMachine(alone, { ...BOARD_COMMANDS, pass });
    expect(pass).toHaveBeenLastCalledWith('retire-absorbed', 'production');
  });

  it('a pass run on its own: offered only where its row ran, --prod on production’s', () => {
    const view = prodHandPass();
    const alone = { ...view, doc: { ...view.doc, campaignId: undefined } };
    const here = passMachine(alone, PRODUCTION_CONSOLE_COMMANDS);
    if (here.kind !== 'commands') throw new Error(here.kind);
    expect(here.commands[0]?.command).toBe('pnpm --filter @skating/etl retire-absorbed --prod');
    expect(passMachine(alone, BOARD_COMMANDS)).toEqual({
      kind: 'none',
      again: true,
      reason: 'This pass ran on production, so you’ll run it again from production’s console.',
    });
    const devAlone = { ...alone, doc: { ...alone.doc, isProd: false, deployment: 'dev' } };
    expect(passMachine(devAlone, PRODUCTION_CONSOLE_COMMANDS)).toEqual({
      kind: 'none',
      again: true,
      reason: 'This pass ran on dev, so you’ll run it again from dev’s console.',
    });
    const devHere = passMachine(devAlone, BOARD_COMMANDS);
    if (devHere.kind !== 'commands') throw new Error(devHere.kind);
    expect(devHere.commands[0]?.command).toBe('pnpm --filter @skating/etl retire-absorbed');
  });
});
