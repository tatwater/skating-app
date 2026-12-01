import { describe, expect, it } from 'vitest';

import { type DrawnOn, movedUnder } from './drawnOn';

/** What the Names and Classes inspectors read of a task moving under its lever (Co38, Co40). */
describe('movedUnder', () => {
  const drawn: DrawnOn<string> = { value: 'The Basin', evidence: 'e1', opensOn: 'The Basin' };
  const cases: [string, DrawnOn<string>, boolean, ReturnType<typeof movedUnder>][] = [
    ['nothing moved', drawn, false, null],
    ['renamed', { ...drawn, value: 'Lake Auburn' }, false, 'value'],
    [
      'renamed and refreshed: the rename says it',
      { ...drawn, value: 'X', evidence: 'e2' },
      true,
      'value',
    ],
    ['new evidence, no pick', { ...drawn, evidence: 'e2' }, false, 'refreshed'],
    ['new evidence, a pick made', { ...drawn, evidence: 'e2' }, true, 'refreshed'],
    ['the default moved, no pick', { ...drawn, opensOn: 'Lake Auburn' }, false, 'refreshed'],
    ['the default moved, a pick made', { ...drawn, opensOn: 'Lake Auburn' }, true, null],
    ['evidence appeared where none was', { ...drawn, evidence: null }, false, 'refreshed'],
  ];
  it.each(cases)('%s', (_name, now, picked, want) => {
    expect(movedUnder(drawn, now, picked)).toBe(want);
  });
});
