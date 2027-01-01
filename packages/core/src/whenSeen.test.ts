import { describe, expect, it } from 'vitest';
import { diffContentBlocks } from './contentRevision';
import { openPostSheet, type PostSheet, postRefusals, updateReport } from './postSheet';
import {
  FUTURE_REPORT_MESSAGE,
  futureReportMessage,
  minimumSetMessage,
  reportErrorWords,
  STALE_REPORT_MESSAGE,
  staleReportMessage,
} from './report';
import { sheetReducer, sheetSkateStart, toReportInput } from './reportSheet';
import { caretLabel } from './sheetTimeline';
import type { ObservedFrom } from './types';
import { seenMoment, seenOffIce, seenQuestion } from './whenSeen';

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const HOUR = 3_600_000;
const LOOKS: ObservedFrom[] = ['shore', 'secondhand'];

/** A lake, with how they saw it said, and a skate's times where they gave them. */
function sheet(from: ObservedFrom | undefined, end?: number, start?: number): PostSheet {
  const post = openPostSheet('page', { waterBodyId: 'b1', bodyName: 'Goose Pond' }, NOW, () => 'r');
  return updateReport(post, 'r', (r) => {
    let s = r.sheet;
    if (from !== undefined)
      s = sheetReducer(s, { type: 'select', field: 'observedFrom', key: from, value: from });
    if (end !== undefined) {
      const value = { ms: end, precision: 'minute' as const };
      s = sheetReducer(s, { type: 'select', field: 'endTime', key: 'chosen', value });
    }
    if (start !== undefined)
      s = sheetReducer(s, { type: 'setScalar', key: 'skateStartTime', value: start });
    return { ...r, sheet: s };
  });
}
const report = (post: PostSheet) => post.reports[0] as PostSheet['reports'][number];

describe('the time a report is of', () => {
  it('is when they got off the ice, unless they said they weren’t on it', () => {
    expect([undefined, 'on_ice' as const, ...LOOKS].map(seenOffIce)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(seenMoment(undefined)).toBe('you got off the ice');
    expect(LOOKS.map(seenMoment)).toEqual(['you looked', 'it was seen']);
  });

  it('is asked for in those words, and only the time’s words change', () => {
    expect(minimumSetMessage(['endTime'])).toBe(
      'Before this can post, add when you got off the ice.',
    );
    expect(minimumSetMessage(['endTime', 'howWasIt'], 'shore')).toBe(
      'Before this can post, add when you looked and how it was.',
    );
    expect(minimumSetMessage(['endTime'], 'secondhand')).toBe(
      'Before this can post, add when it was seen.',
    );
  });

  it('asks what was seen of somebody who only heard, and what they saw of anybody who looked', () => {
    expect([undefined, 'on_ice' as const, ...LOOKS].map(seenQuestion)).toEqual([
      'What did you see?',
      'What did you see but not skate?',
      'What did you see?',
      'What was seen?',
    ]);
    const rest = ' — an ice or surface chip, a thickness, or a hazard of your own.';
    expect(minimumSetMessage(['observation'], 'shore')).toBe(
      `Before this can post, add one thing you saw${rest}`,
    );
    expect(minimumSetMessage(['observation'], 'secondhand')).toBe(
      `Before this can post, add one thing that was seen${rest}`,
    );
  });

  it('is refused in those words, by the sheet and the server alike', () => {
    expect([staleReportMessage('on_ice'), futureReportMessage(undefined)]).toEqual([
      STALE_REPORT_MESSAGE,
      FUTURE_REPORT_MESSAGE,
    ]);
    const noTime = [{ field: 'skateEndTime', message: 'must be a valid time' }];
    expect(reportErrorWords(noTime)).toBe('Say when you got off the ice.');
    for (const from of LOOKS)
      for (const words of [
        staleReportMessage(from),
        futureReportMessage(from),
        minimumSetMessage(['endTime'], from),
        reportErrorWords(noTime, from),
        ...postRefusals(sheet(from), NOW).map((r) => r.message),
        ...postRefusals(sheet(from, NOW + 5 * HOUR), NOW).map((r) => r.message),
      ])
        expect(words).not.toMatch(/ice\.|off|end time/);
  });

  it('is one time: a start given before they said so stays on the sheet and out of the report', () => {
    const [start, end] = [NOW - 3 * HOUR, NOW - HOUR];
    const look = sheet('shore', end, start);
    expect(sheetSkateStart(report(look).sheet)).toBeUndefined();
    expect(toReportInput(report(look).sheet)).toMatchObject({ skateEndTime: end });
    expect(toReportInput(report(look).sheet)).not.toHaveProperty('skateStartTime');
    const back = updateReport(look, 'r', (r) => ({
      ...r,
      sheet: sheetReducer(r.sheet, {
        type: 'select',
        field: 'observedFrom',
        key: 'on_ice',
        value: 'on_ice',
      }),
    }));
    expect(toReportInput(report(back).sheet).skateStartTime).toBe(start);
  });

  it('is never held to a start nobody can see', () => {
    // On the ice the two are backward, and refused; for a look there's only the one.
    const backward = (from: ObservedFrom) =>
      postRefusals(sheet(from, NOW - 2 * HOUR, NOW - HOUR), NOW).flatMap((r) => r.gaps);
    // All but how it was, which nobody is asked of a look.
    expect(backward('shore')).toEqual(backward('on_ice').filter((g) => g !== 'howWasIt'));
    expect(backward('shore')).not.toContain('endTime');
  });

  it('is said as seen on the ruler and in a report’s history', () => {
    expect(caretLabel('end', NOW, 'UTC')).toBe('END 4:52');
    expect(caretLabel('end', NOW, 'UTC', true)).toBe('SEEN 4:52');
    const label = (observedFrom: ObservedFrom) =>
      diffContentBlocks({ observedFrom, skateEndTime: 1 }, { observedFrom, skateEndTime: NOW })[0]
        ?.label;
    expect([label('on_ice'), label('shore')]).toEqual(['Off the ice', 'Seen']);
  });
});
