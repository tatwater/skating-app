import { describe, expect, it } from 'vitest';
import { STRAVA_VIEW_LABEL, stravaAccountUrl } from './strava';
import { STRAVA_GATE_WORDS } from './stravaGate';

describe('stravaAccountUrl', () => {
  it('links a numeric athlete id to that athlete’s profile', () => {
    expect(stravaAccountUrl('12345')).toBe('https://www.strava.com/athletes/12345');
  });

  it('falls back to the dashboard for anything else, never building a URL from it', () => {
    for (const id of [null, undefined, '', 'abc', '12/../x', '1 2', '12?x=1']) {
      expect(stravaAccountUrl(id)).toBe('https://www.strava.com/dashboard');
    }
  });

  it('uses Strava’s own link words', () => {
    expect(STRAVA_VIEW_LABEL).toBe('View on Strava');
  });
});

describe('STRAVA_GATE_WORDS', () => {
  it('fills in the counts and names', () => {
    expect(STRAVA_GATE_WORDS.used(3, 10)).toBe('3 of 10 places used');
    expect(STRAVA_GATE_WORDS.fullTitle(10)).toBe('All 10 places are taken');
    expect(STRAVA_GATE_WORDS.refuseFull(10)).toContain('All 10 Strava places');
    expect(STRAVA_GATE_WORDS.invitedReceipt('Sam')).toBe('Sam can connect Strava');
    expect(STRAVA_GATE_WORDS.withdrawnReceipt('Sam')).toBe('Sam can’t connect Strava now');
    expect(STRAVA_GATE_WORDS.historyInvited('Sam')).toBe('Invited Sam to connect Strava');
    expect(STRAVA_GATE_WORDS.historyWithdrawn('Sam')).toBe('Withdrew Sam’s Strava invitation');
  });

  it('never says anything about the ice', () => {
    const all = Object.values(STRAVA_GATE_WORDS)
      .map((w) => (typeof w === 'function' ? (w as (...a: unknown[]) => string)(1, 10) : w))
      .join(' ')
      .toLowerCase();
    for (const word of ['safe', 'skateable', 'good to go', 'ice ']) expect(all).not.toContain(word);
  });
});
