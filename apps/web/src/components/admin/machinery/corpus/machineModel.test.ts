import { describe, expect, it, vi } from 'vitest';

import { MACHINE_WORDS as W } from '../runs/commandWords';
import {
  BOARD_COMMANDS,
  finishedCampaign,
  mergeFailedCampaign,
  stalledCampaign,
  stoppedCampaign,
} from './commandFixtures';
import {
  type CommandBuilders,
  campaignMachine,
  copyTextOf,
  normalizePass,
  normalizeResume,
  passMachine,
} from './machineModel';
import {
  assembledCampaign,
  boardCampaign,
  finishedPassDoc,
  loadView,
  markedLoadView,
  NOW_LATE,
  NOW_MARKED,
  NOW_RUNNING,
  NOW_STALLED,
} from './runFixtures';
import { campaignLivenessAt } from './runModel';
import type { CampaignView } from './runViews';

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

  it('asks with the campaign id, no flags (this page has none), and the campaign row to rejoin', () => {
    const pass = vi.fn(BOARD_COMMANDS.pass);
    passMachine(markedLoadView(), { ...BOARD_COMMANDS, pass });
    expect(pass).toHaveBeenCalledWith('load', {
      campaignId: 'a07a-20261012',
      flags: null,
      runId: 'run_campaign',
    });
  });

  it('core’s refusal is shown, never a best-effort command; its flags are pointed to', () => {
    const v = markedLoadView();
    const m = passMachine(
      { ...v, doc: { ...v.doc, campaignPass: 'load-sub-areas' } },
      BOARD_COMMANDS,
    );
    expect(m).toEqual({ kind: 'none', again: true, reason: W.flagsElsewhere });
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

describe('the copy text and the shapes', () => {
  it('joins the commands alone so the first failure stops the rest — never a # line', () => {
    const text = copyTextOf([
      { comment: 'first', command: 'a --x' },
      { comment: 'second', command: 'b' },
    ]);
    expect(text).toBe('a --x && \\\nb');
    expect(text.split('\n').some((l) => l.trimStart().startsWith('#'))).toBe(false);
  });

  it('reads either shape of core’s answers', () => {
    expect(normalizeResume({ commands: [], flagsRecorded: false })).toEqual({
      commands: [],
      flagsRecorded: false,
      reason: null,
      rejoins: false,
    });
    expect(normalizePass({ comment: 'c', command: 'x' })).toEqual({
      command: { comment: 'c', command: 'x' },
      reason: null,
    });
    expect(normalizePass({ comment: '', command: '' })).toEqual({
      command: null,
      reason: W.noCommand,
    });
    expect(normalizePass({ command: { comment: 'c', command: 'x' }, reason: null })).toEqual({
      command: { comment: 'c', command: 'x' },
      reason: null,
    });
    expect(normalizePass({ command: null, reason: 'no' })).toEqual({ command: null, reason: 'no' });
    expect(normalizePass({ command: null })).toEqual({ command: null, reason: W.noCommand });
  });
});
