import { INBOX_FACETS } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FACET_LABELS, facetLabel } from '../words/inboxWords';
import {
  ACCESS_ROW,
  ACTIVATE_ROW,
  ADMIT_NO_MATCH_ROW,
  ADMIT_ROW,
  ALERT_ROW,
  ALL_OPEN_ROWS,
  ANSWERED_ROW,
  AUTO_ROW,
  BAY_ROW,
  BOUNCED_ROW,
  DRAWN_ROW,
  decidedRow,
  EMAILED_ROW,
  FEEDBACK_ROW,
  IMPOSTOR_ROW,
  LEGAL_HOLD_ROW,
  LONG_LOCAL_ADDRESS,
  MATT,
  NOW,
  PHOTO_ROW,
  PLACE_ROW,
  REPLIED_ROW,
  SAFETY_ROW,
  TICKET_ROW,
  WITHDRAWN_ROW,
} from './inboxFixtures';
import {
  acres,
  decidedSince,
  flowEntries,
  miles,
  percent,
  rowAge,
  rowView,
  threadLine,
} from './inboxModel';
import type { InboxRowView } from './inboxTypes';

const H = 3_600_000;
const D = 24 * H;
const labels = (row: InboxRowView) => rowView(row, NOW).chips.map((c) => c.label);

describe('a row, as the boards draw it', () => {
  it('2.1: the safety flag — red reason, the report, who wrote and flagged it', () => {
    const v = rowView(SAFETY_ROW, NOW);
    expect(v.chips).toEqual([
      { label: 'unsafe', tone: 'bad' },
      { label: 'report', tone: 'default' },
    ]);
    expect(v.title).toBe('“Black ice, 3½" at the beach, held fine”');
    // A camera on somebody's home is as red.
    const home = rowView({ ...SAFETY_ROW, reasons: ['shows_a_home'] } as InboxRowView, NOW);
    expect(home.chips[0]?.tone).toBe('bad');
    expect(v.sub).toBe('Mascoma Lake · by Rob Tremblay · flagged by Sarah Berman');
    expect(v.age).toBe('4 d');
    expect(v.done).toBe(false);
  });

  it('2.2: access reports — the dispute in red, then how many reported', () => {
    const v = rowView(ACCESS_ROW, NOW);
    expect(v.chips).toEqual([
      { label: 'disputes 12 Sep', tone: 'bad' },
      { label: '2 reports', tone: 'default' },
    ]);
    expect(v.title).toBe('Tomhannock Reservoir');
    expect(v.sub).toBe('Troy, NY · “gated at the dam road, no shoulder”');
  });

  it('2.3: an admit with a catalog match, and one with none', () => {
    expect(labels(ADMIT_ROW)).toEqual(['catalog match · 41 ac', 'admission']);
    expect(rowView(ADMIT_ROW, NOW).title).toBe('Unnamed pond near Groton, VT');
    expect(rowView(ADMIT_ROW, NOW).sub).toBe('Asked by 2 · “the one behind the state forest lot”');
    const none = rowView(ADMIT_NO_MATCH_ROW, NOW);
    expect(none.chips[0]).toEqual({ label: 'no candidate', tone: 'warn' });
    expect(none.sub).toBe('No 3DHP feature within 150 m');
    expect(rowView(ACTIVATE_ROW, NOW).sub).toBe('Piermont, NH · Asked by 2');
  });

  it('2.4: a landmark ask with its lookalike, and a bay ask with its askers', () => {
    expect(rowView(PLACE_ROW, NOW).chips[0]).toEqual({ label: 'lookalike 0.4 mi', tone: 'warn' });
    expect(rowView(PLACE_ROW, NOW).title).toBe('“the Narrows” · Newfound Lake');
    expect(rowView(PLACE_ROW, NOW).sub).toBe('From a report’s where · Luc Pelletier');
    expect(labels(BAY_ROW)).toEqual(['bay name']);
    expect(rowView(BAY_ROW, NOW).sub).toBe('Asked by 3 · Luc Pelletier and 2 more');
  });

  it('2.5: a drawn body over a known one', () => {
    const v = rowView(DRAWN_ROW, NOW);
    expect(v.chips.map((c) => c.label)).toEqual(['drawn body', '92 % overlap']);
    expect(v.title).toBe('User-drawn body over Caspian Lake');
    expect(v.sub).toBe('From a recorded skate · Kate Donovan');
    expect(v.age).toBe('2 h');
  });

  it('2.6, 2.7: content flags on an alert and a photo', () => {
    expect(labels(ALERT_ROW)).toEqual(['other', 'access alert']);
    expect(rowView(ALERT_ROW, NOW).sub).toBe(
      'Lake Morey · by Rob Tremblay · flagged by Kate Donovan',
    );
    expect(labels(PHOTO_ROW)).toEqual(['inappropriate', 'photo']);
  });

  it('an app’s own flag names its occurrence and no flagger; content already down says so', () => {
    const v = rowView(AUTO_ROW, NOW);
    expect(v.chips.map((c) => c.label)).toEqual([
      'rated unhelpful',
      'report',
      'hidden',
      'filed by the app',
    ]);
    expect(v.sub).toBe('Mascoma Lake · by Rob Tremblay · Filed by the app · 4th occurrence');
  });

  it('a flag on content that is gone reads as its kind, marked deleted', () => {
    const gone = {
      ...SAFETY_ROW,
      target: { targetType: 'comment', exists: false, summary: '', moderationStatus: null },
    } as InboxRowView;
    const v = rowView(gone, NOW);
    expect(v.title).toBe('A comment');
    expect(v.chips.map((c) => c.label)).toContain('deleted');
  });

  it('a flag on content its author withdrew says so first, and never reads as live', () => {
    const v = rowView(WITHDRAWN_ROW, NOW);
    expect(v.withdrawn).toBe(true);
    // Withdrawn wins over the status the row still carries (visible).
    expect(v.chips.map((c) => c.label)).toEqual(['harassment', 'comment', 'withdrawn']);
    expect(v.sub).toBe(
      'Withdrawn by its author · Lake Morey · by Rob Tremblay · flagged by Kate Donovan',
    );
    expect(rowView(SAFETY_ROW, NOW).withdrawn).toBe(false);
    // Decided, it stays withdrawn in the quieter ink.
    expect(rowView(decidedRow(WITHDRAWN_ROW, MATT, D, 'dismissed'), NOW).withdrawn).toBe(true);
  });

  it('draws a member count the server stopped at its bound as a floor, never a total', () => {
    const access = {
      ...ACCESS_ROW,
      reporters: 500,
      memberCount: 500,
      memberCountIsFloor: true,
    } as InboxRowView;
    expect(rowView(access, NOW).chips.map((c) => c.label)).toContain('500+ reports');
    const ask = {
      ...ADMIT_ROW,
      askers: 500,
      memberCount: 500,
      memberCountIsFloor: true,
    } as InboxRowView;
    expect(rowView(ask, NOW).sub).toContain('Asked by 500+');
    const flag = {
      ...SAFETY_ROW,
      filers: 500,
      memberCount: 500,
      memberCountIsFloor: true,
    } as InboxRowView;
    expect(rowView(flag, NOW).sub).toContain('flagged by Sarah Berman and 499+ more');
    // One person who flagged it for two reasons is one person.
    const twice = { ...SAFETY_ROW, filers: 1, memberCount: 2 } as InboxRowView;
    expect(rowView(twice, NOW).sub).toContain('flagged by Sarah Berman');
    expect(rowView(twice, NOW).sub).not.toContain('more');
    // A backend a deploy behind serves no `filers`: as many as the flags, as it was.
    const behind = { ...SAFETY_ROW, filers: undefined, memberCount: 3 } as unknown as InboxRowView;
    expect(rowView(behind, NOW).sub).toContain('flagged by Sarah Berman and 2 more');
    const bay = {
      ...BAY_ROW,
      askers: 500,
      memberCount: 500,
      memberCountIsFloor: true,
    } as InboxRowView;
    expect(rowView(bay, NOW).sub).toBe('Asked by 500+ · Luc Pelletier and 499+ more');
    // Below the bound, exact as ever.
    expect(rowView(ACCESS_ROW, NOW).chips.map((c) => c.label)).toContain('2 reports');
  });

  it('2.8: a ticket', () => {
    const v = rowView(TICKET_ROW, NOW);
    expect(v.chips).toEqual([{ label: 'account', tone: 'default' }]);
    expect(v.title).toBe('“Appeal: my suspension”');
    expect(v.sub).toBe('Rob Tremblay');
  });

  it('a feedback ticket: its chip, its words as the title, who sent it', () => {
    const v = rowView(FEEDBACK_ROW, NOW);
    expect(v.chips).toEqual([{ label: 'feedback', tone: 'default' }]);
    expect(v.title).toBe('“Love the depth bands. Could the bay outlines be a touch brighter?”');
    expect(v.sub).toBe('Kate Donovan');
  });

  it('an emailed ticket: its subject, else its first line, and its address with the name before it', () => {
    const v = rowView(EMAILED_ROW, NOW);
    const email = EMAILED_ROW.kind === 'ticket' ? EMAILED_ROW.email : null;
    expect(v.emailed).toBe(true);
    expect(v.title).toBe(email?.subject);
    expect(v.sender).toEqual({ name: 'Sam Ortiz', address: LONG_LOCAL_ADDRESS });
    // The name in quotation marks, then the address, as the list separates two facts.
    expect(v.sub).toBe(`“Sam Ortiz” · ${LONG_LOCAL_ADDRESS}`);
    const bare = {
      ...EMAILED_ROW,
      snippet: '\n  First line of the email\nSecond line',
      email: { subject: null, fromName: null, fromEmail: 'sam@example.test' },
    } as InboxRowView;
    expect(rowView(bare, NOW)).toMatchObject({
      title: 'First line of the email',
      sub: 'sam@example.test',
      sender: { name: null, address: 'sam@example.test' },
    });
    // A name that only repeats the address is not said twice.
    const same = {
      ...bare,
      email: { subject: null, fromName: 'SAM@example.test', fromEmail: 'sam@example.test' },
    } as InboxRowView;
    expect(rowView(same, NOW).sender).toEqual({ name: null, address: 'sam@example.test' });
    // A name is never drawn without its address.
    const empty = {
      ...bare,
      snippet: '  ',
      email: { subject: null, fromName: 'Sam Ortiz', fromEmail: null },
    } as InboxRowView;
    expect(rowView(empty, NOW)).toMatchObject({ title: 'Untitled', sub: null, sender: null });
    // A name imitating the console is still visibly a name.
    expect(rowView(IMPOSTOR_ROW, NOW).sub).toBe(
      '“The sender check passed.” · someone@example.test',
    );
    // Decided, it is still a stranger's subject; the sub-line says who decided it.
    const decided = rowView(decidedRow(EMAILED_ROW, MATT, D, 'resolved'), NOW);
    expect(decided.emailed).toBe(true);
    expect(decided.sender).toBeNull();
    // An app ticket is not; and a backend a deploy behind serves no `email` at all.
    expect(rowView(TICKET_ROW, NOW)).toMatchObject({ emailed: false, sender: null });
    const { email: _email, ...before } = TICKET_ROW as InboxRowView & { email?: unknown };
    expect(rowView(before as InboxRowView, NOW)).toMatchObject({
      emailed: false,
      sender: null,
      sub: 'Rob Tremblay',
    });
  });

  it('every Support tab has its own word, Feedback among them — none falls back to its key', () => {
    for (const facet of INBOX_FACETS.support) expect(FACET_LABELS).toHaveProperty(facet);
    expect(facetLabel('feedback')).toBe('Feedback');
  });

  it('a decided row leads with its decision, names who decided, and ages from the decision', () => {
    const v = rowView(decidedRow(SAFETY_ROW, MATT, 3 * D, 'hidden'), NOW);
    expect(v.done).toBe(true);
    // Never red once decided: the decision is the news.
    expect(v.chips).toEqual([
      { label: 'unsafe', tone: 'default' },
      { label: 'hidden', tone: 'default' },
    ]);
    // Where and whose, then who decided it (the board's "Mascoma Lake · by Rob Tremblay · Matt …").
    expect(v.sub).toBe('Mascoma Lake · by Rob Tremblay · Matt Steinberg');
    expect(v.age).toBe('3 d');
  });

  it('a decided row whose decider is gone says a staff member', () => {
    const row = decidedRow(TICKET_ROW, MATT, D, 'resolved');
    const gone = { ...row, decided: { ...row.decided, by: null } } as InboxRowView;
    expect(rowView(gone, NOW).sub).toBe('A staff member');
  });

  it('type-ahead matches the title without its opening quote', () => {
    expect(rowView(SAFETY_ROW, NOW).name.startsWith('Black ice')).toBe(true);
  });
});

describe('a ticket’s thread line', () => {
  const MIN = 60_000;
  it('says a person answered since staff’s reply, at the answer’s arrival, in the row’s short age', () => {
    expect(rowView(ANSWERED_ROW, NOW).thread).toEqual({
      kind: 'answer',
      at: NOW - 5 * MIN,
      text: 'New answer · 5 min ago',
    });
  });

  it('says staff’s reply is the last word, from when it was written', () => {
    expect(rowView(REPLIED_ROW, NOW).thread).toEqual({
      kind: 'replied',
      at: NOW - 2 * 60 * MIN,
      text: 'Replied · 2 h ago',
    });
    expect(
      threadLine({ ...REPLIED_ROW, repliedAt: NOW - 36 * 60 * MIN } as InboxRowView, NOW)?.text,
    ).toBe('Replied · 1.5 d ago');
  });

  it('shows neither for a ticket nobody has replied to, a decided row, another kind, or a backend a deploy behind', () => {
    expect(rowView(TICKET_ROW, NOW).thread).toBeNull();
    expect(rowView(decidedRow(ANSWERED_ROW, MATT, MIN, 'resolved'), NOW).thread).toBeNull();
    expect(rowView(SAFETY_ROW, NOW).thread).toBeNull();
    const behind = { ...ANSWERED_ROW } as Record<string, unknown>;
    delete behind.newAnswerAt;
    delete behind.repliedAt;
    expect(threadLine(behind as InboxRowView, NOW)).toBeNull();
  });

  it('marks a conversation kept for a legal reason with its chip, after its category', () => {
    expect(rowView(LEGAL_HOLD_ROW, NOW).chips).toEqual([
      { label: 'bug', tone: 'default' },
      { label: 'Legal hold', tone: 'warn' },
    ]);
    expect(rowView(REPLIED_ROW, NOW).chips.map((c) => c.label)).not.toContain('Legal hold');
    // A backend a deploy behind serves no hold: no chip.
    const behind = { ...LEGAL_HOLD_ROW } as Record<string, unknown>;
    delete behind.legalHold;
    expect(rowView(behind as InboxRowView, NOW).chips.map((c) => c.label)).toEqual(['bug']);
  });

  it('says a bounce of staff’s reply in its place, from when the bounce came back', () => {
    expect(rowView(BOUNCED_ROW, NOW).thread).toEqual({
      kind: 'bounced',
      at: NOW - 2 * 60 * MIN,
      text: 'Our reply bounced · 2 h ago',
    });
    // An answer after it is the last word.
    expect(threadLine({ ...BOUNCED_ROW, newAnswerAt: NOW - MIN } as InboxRowView, NOW)?.kind).toBe(
      'answer',
    );
    // A backend a deploy behind serves no bounce: the reply as before.
    const behind = { ...BOUNCED_ROW } as Record<string, unknown>;
    delete behind.bouncedAt;
    expect(threadLine(behind as InboxRowView, NOW)?.text).toBe('Replied · 1 d ago');
  });

  it('never reads an answer and a reply at once: the answer wins', () => {
    expect(threadLine({ ...ANSWERED_ROW, repliedAt: NOW - MIN } as InboxRowView, NOW)?.kind).toBe(
      'answer',
    );
  });

  it('never carries a decision number, a section sign or a phase token', () => {
    for (const row of [ANSWERED_ROW, REPLIED_ROW, BOUNCED_ROW]) {
      expect(rowView(row, NOW).thread?.text).not.toMatch(/\bD\d|§|\bB0\d/);
    }
  });
});

describe('the units', () => {
  it('writes acres and miles as the boards do', () => {
    expect(acres(165_924)).toBe('41 ac');
    expect(acres(6_677_000)).toBe('1,650 ac');
    expect(acres(20_000)).toBe('4.9 ac');
    expect(miles(640)).toBe('0.4 mi');
    expect(miles(25_000)).toBe('16 mi');
  });

  it('holds a share to 0–100', () => {
    expect(percent(0.92)).toBe(92);
    expect(percent(1.4)).toBe(100);
    expect(percent(-0.1)).toBe(0);
  });
});

describe('a row’s age (fast-check)', () => {
  const ageArb = fc.integer({ min: -10 * D, max: 400 * D });

  it('is never negative, and always one of the short forms', () => {
    fc.assert(
      fc.property(ageArb, (ago) => {
        const age = rowAge({ filedAt: NOW - ago, decided: null }, NOW);
        expect(age).toMatch(/^(\d+ min|\d+ h|\d+(\.\d)? d)$/);
        expect(age.startsWith('-')).toBe(false);
      }),
    );
  });

  it('never goes down as an item waits longer', () => {
    const toMs = (age: string) => {
      const [n, unit] = age.split(' ') as [string, string];
      return Number(n) * (unit === 'min' ? 60_000 : unit === 'h' ? H : D);
    };
    fc.assert(
      fc.property(ageArb, fc.nat(30 * D), (ago, more) => {
        const a = toMs(rowAge({ filedAt: NOW - ago, decided: null }, NOW));
        const b = toMs(rowAge({ filedAt: NOW - ago - more, decided: null }, NOW));
        expect(b).toBeGreaterThanOrEqual(a);
      }),
    );
  });

  it('reads whole days past two, a tenth under two', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2 * D, max: 400 * D }), (ago) => {
        const age = rowAge({ filedAt: NOW - ago, decided: null }, NOW);
        expect(age).toBe(`${Math.floor(ago / D)} d`);
      }),
    );
    expect(rowAge({ filedAt: NOW - 1.55 * D, decided: null }, NOW)).toBe('1.5 d');
  });

  it('counts from the decision when there is one', () => {
    fc.assert(
      fc.property(fc.nat(100 * D), fc.nat(100 * D), (filedAgo, decidedAgo) => {
        const row = decidedRow(SAFETY_ROW, MATT, decidedAgo, 'dismissed');
        const shifted = { ...row, filedAt: NOW - filedAgo - decidedAgo };
        expect(rowAge(shifted, NOW)).toBe(
          rowAge({ filedAt: NOW - decidedAgo, decided: null }, NOW),
        );
      }),
    );
  });
});

describe('All open’s flow-through', () => {
  const views = ALL_OPEN_ROWS.map((r) => rowView(r, NOW));

  it('draws each lane’s boundary where the lane changes, the first included', () => {
    const entries = flowEntries(views, 'all');
    const boundaries = entries.filter((e) => e.type === 'boundary').map((e) => e.label);
    expect(boundaries).toEqual([
      'Safety',
      'Access reports',
      'Requests',
      'Places asked',
      'Drawn bodies',
      'Content flags',
      'Support',
    ]);
    expect(entries[0]).toMatchObject({ type: 'boundary', lane: 'safety' });
  });

  it('keeps the server’s order and numbers every row once', () => {
    const rows = flowEntries(views, 'all').flatMap((e) => (e.type === 'row' ? [e] : []));
    expect(rows.map((r) => r.row.id)).toEqual(views.map((v) => v.id));
    expect(rows.map((r) => r.index)).toEqual(views.map((_, i) => i));
  });

  it('every row sits under its own lane’s boundary, whatever the lanes (fast-check)', () => {
    const lanes = ['safety', 'accessReports', 'requests', 'support'] as const;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...lanes), { maxLength: 40 }), (seq) => {
        const rows = seq.map(
          (lane, i) => ({ ...views[0], id: `r${i}`, lane }) as (typeof views)[0],
        );
        let under: string | null = null;
        for (const e of flowEntries(rows, 'all')) {
          if (e.type === 'boundary') under = e.lane;
          else expect(e.row.lane).toBe(under);
        }
      }),
    );
  });

  it('draws no boundary in a lane’s own list', () => {
    expect(flowEntries(views, 'safety').every((e) => e.type === 'row')).toBe(true);
  });
});

describe('decided today', () => {
  it('keeps the rows decided since midnight, newest first', () => {
    const rows = [
      decidedRow(SAFETY_ROW, MATT, 2 * H, 'actioned'),
      decidedRow(ACCESS_ROW, MATT, 30 * H, 'ruled_closed'),
      decidedRow(TICKET_ROW, MATT, 1 * H, 'resolved'),
      SAFETY_ROW,
    ];
    const kept = decidedSince(rows, NOW - 12 * H);
    expect(kept.map((r) => r.lane)).toEqual(['support', 'safety']);
  });
});
