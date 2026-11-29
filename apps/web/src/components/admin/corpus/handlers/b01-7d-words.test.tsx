import {
  BODY_FEATURE_TYPE_LABELS,
  D3_BANNED,
  D3_MUST_CATCH,
  D3_MUST_PASS,
  HAZARD_TYPE_LABELS,
  PASS_NAME,
  PATTERN_NOTE_PLACEHOLDER,
} from '@skating/core';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { LANE_COUNTS } from '../../bodies/bodiesFixtures';
import { FOLD_WORDS, HAZARDS_WORDS, type WordsContext } from '../../body/tabs/hazards/hazardsWords';
import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { OverviewHome } from '../../overview/OverviewHome';
import { HOME, NOW as HOME_NOW } from '../../overview/overviewFixtures';
import { overviewStatus } from '../../overview/overviewStatus';
import { actionLabel } from '../../shell/actionLabels';
import { CorpusLanes } from '../CorpusLanes';
import { BOARD_LANES } from '../corpusBoardFixtures';
import type { CorpusRowView } from '../corpusTypes';
import { TaskTable } from '../list/TaskTable';
import { lanesWithPass, PASS_STATE_NAMES, PASS_STATES } from '../pass/passFixtures';
import { passGroupShape } from '../pass/passGroup';
import { passGroupView } from '../pass/passModel';
import { PASS_WORDS } from '../pass/passWords';
import { sidebarLanes } from '../useCorpusSidebar';
import { FeaturesInspector } from './Features/FeaturesInspector';
import { DEMOTED_ITEMS, FEATURE_ITEMS, FEATURES_NOW } from './Features/featuresFixtures';
import { PROMOTION_MAP_WORDS } from './Promotion/PromotionHandler';
import { PromotionInspector } from './Promotion/PromotionInspector';
import {
  PROMOTION_BOARD_ROWS,
  PROMOTION_DECIDED_ROWS,
  PROMOTION_ITEMS,
  PROMOTION_NOW,
} from './Promotion/promotionFixtures';
import { PROMOTION_WORDS } from './Promotion/promotionWords';
import { RECURRENCE_MAP_WORDS } from './Recurrence/RecurrenceHandler';
import { RecurrenceInspector } from './Recurrence/RecurrenceInspector';
import {
  RECURRENCE_BOARD_ROWS,
  RECURRENCE_ITEMS,
  RECURRENCE_NOW,
  rowOf as recurrenceRow,
} from './Recurrence/recurrenceFixtures';
import { RECURRENCE_WORDS } from './Recurrence/recurrenceWords';

/**
 * **D3 over every word B01-7d's web says** — the Pre-Season Pass's group, Recurrence and Promotion
 * candidates, the Overview's renamed row and status, their maps: every string the words modules hold
 * (each function called with sample arguments), and every string the components draw from fixtures in
 * every state (text, accessible names, placeholders), held to **the banned list below**, built from D3
 * and GR50. A pattern is what was reported in these winters, never what forms; *Nothing to decide*,
 * *Suppressed*, *Stale* and *Left hidden* say nothing about any lake; a vote is counted, never the
 * ice's state. A later string that breaks it fails here.
 *
 * What the components draw that is not theirs — core's hazard and feature type labels (*Thin ice* is
 * a type's name, held by core's own tests), and the fixtures' lakes, places, people and skaters'
 * descriptions — is set aside before the scan; everything else on screen is scanned.
 */

/** D3's banned phrases: the one list (core's `d3Words`), every pass surface's. */
const BANNED = D3_BANNED;
/** No decision number, section mark or review-only word on a screen. */
const REVIEW_ONLY = /\bD\d{2,}\b|§|\bB01\b|PLACEHOLDER|\bGR\d+|\bFQ\d/;

/** Every string a words table holds, its functions called with sample arguments. */
function strings(table: unknown): string[] {
  if (typeof table === 'string') return [table];
  if (typeof table === 'number' || typeof table === 'boolean') return [];
  if (typeof table === 'function') {
    const out: string[] = [];
    for (const args of [
      ['Mascoma Lake', 'Gas hole'],
      [3, 10],
      [1, 1],
      [0, null],
      ['Kate Donovan', 'line', 20],
      [null, 'point', 8],
      ['point_radius', 8],
      ['14 Sep', 'Kate Donovan'],
      ['2024–25', 2, true],
      ['2024–25', null, false],
    ]) {
      try {
        out.push(...strings((table as (...a: unknown[]) => unknown)(...args)));
      } catch {
        // A sample that doesn't fit: the next one will.
      }
    }
    return out;
  }
  if (Array.isArray(table)) return table.flatMap(strings);
  if (table !== null && typeof table === 'object') return Object.values(table).flatMap(strings);
  return [];
}

/** Every word the components drew: text, accessible names, placeholders, titles. */
function drawn(root: HTMLElement): string[] {
  const out = [root.textContent ?? ''];
  for (const el of root.querySelectorAll('[aria-label], [placeholder], [title]')) {
    for (const a of ['aria-label', 'placeholder', 'title']) {
      const v = el.getAttribute(a);
      if (v !== null) out.push(v);
    }
  }
  return out;
}

/** What the components draw that is not theirs: core's type names and the fixtures' own facts. */
const NOT_OURS = [
  ...Object.values(HAZARD_TYPE_LABELS),
  ...Object.values(BODY_FEATURE_TYPE_LABELS),
  ...RECURRENCE_ITEMS.flatMap((i) => [i.lake, i.place ?? '']),
  ...PROMOTION_ITEMS.flatMap((i) => [i.lake, i.place ?? '', i.description ?? '', i.town ?? '']),
  ...[...FEATURE_ITEMS, ...DEMOTED_ITEMS].flatMap((i) => [i.title, i.lake ?? '', i.note ?? '']),
].filter((s) => s !== '');

const scrub = (s: string) => NOT_OURS.reduce((acc, x) => acc.split(x).join(' '), s);

function expectClean(texts: readonly string[]) {
  for (const t of texts) {
    const s = scrub(t);
    for (const banned of BANNED) expect(s, `“${t}”`).not.toMatch(banned);
    expect(s, `“${t}”`).not.toMatch(REVIEW_ONLY);
  }
}

function Pane({ children }: { children: ReactNode }) {
  return (
    <KeysProvider>
      <InspectorProvider
        value={{
          pane: { current: null },
          decidedOnOpen: false,
          now: RECURRENCE_NOW,
          narrow: false,
        }}
      >
        <section data-pane="inspector">{children}</section>
      </InspectorProvider>
    </KeysProvider>
  );
}

beforeAll(stubJsdomAnimations);
afterEach(cleanup);

describe('B01-7d’s words (D3, GR50)', () => {
  const all = [
    ...strings(PASS_WORDS),
    ...strings(RECURRENCE_WORDS),
    ...strings(PROMOTION_WORDS),
    ...strings(RECURRENCE_MAP_WORDS),
    ...strings(PROMOTION_MAP_WORDS),
    PASS_NAME,
    PATTERN_NOTE_PLACEHOLDER,
  ];

  it('are many, every table read', () => {
    expect(all.length).toBeGreaterThan(120);
  });

  it.each(all)('“%s” says nothing about the ice, and nothing for review only', (words) => {
    expectClean([words]);
  });

  it('the banned list catches what D3 bans (each phrase a mutation it must fail)', () => {
    for (const bad of D3_MUST_CATCH) {
      expect(
        BANNED.some((b) => b.test(bad)),
        bad,
      ).toBe(true);
    }
    // …and lets the counted vote through.
    for (const fine of D3_MUST_PASS)
      expect(
        BANNED.some((b) => b.test(fine)),
        fine,
      ).toBe(false);
  });
});

describe('B01-7d’s lines in older words modules (D3)', () => {
  it('the Hazards tab’s pass lines and merged reports, and the pass’s audit labels', () => {
    const c = {
      ...({} as WordsContext),
      body: 'Mascoma',
      patterns: 2,
      waiting: 1,
    } as WordsContext;
    const said = [
      HAZARDS_WORDS.patternsLine(c),
      HAZARDS_WORDS.patternsLine({ ...c, patterns: 0 }),
      HAZARDS_WORDS.patternsLine({ ...c, patternsCapped: true }),
      HAZARDS_WORDS.waitingLine(c),
      HAZARDS_WORDS.waitingLine({ ...c, waiting: 0 }),
      HAZARDS_WORDS.passFailed(c),
      ...Object.values(FOLD_WORDS).flatMap((w) =>
        typeof w === 'string' ? [w] : [String((w as (...a: unknown[]) => string)(2, false))],
      ),
      FOLD_WORDS.merged('4 Jan', null),
      FOLD_WORDS.merged('4 Jan', 'Kate'),
      FOLD_WORDS.mergedWith(20, true),
      ...(
        [
          'leave_hidden',
          'reopen_corpus_task',
          'reactivate_body_feature',
          'recompute_recurrence',
          'demote_body_feature',
          'merge_hazards',
          'unmerge_hazards',
          'promote_recurrence',
          'suppress_recurrence',
          'unsuppress_recurrence',
        ] as const
      ).flatMap((a) => [actionLabel(a, 'corpusTask'), actionLabel(a, 'bodyFeature')]),
    ];
    expectClean(said);
  });
});

describe('what B01-7d’s components draw, in every state (D3)', () => {
  it('the Recurrence inspector, every pattern', () => {
    for (const item of RECURRENCE_ITEMS) {
      const view = render(
        <Pane>
          <RecurrenceInspector
            item={item}
            locked={null}
            now={RECURRENCE_NOW}
            map={() => null}
            bodyLinkLabel={RECURRENCE_WORDS.openInBody}
            onDecide={async () => true}
            pending={null}
          />
        </Pane>,
      );
      expectClean(drawn(view.container));
      view.unmount();
    }
  });

  it('the Promotion candidates inspector, every pin', () => {
    for (const item of PROMOTION_ITEMS) {
      const view = render(
        <Pane>
          <PromotionInspector
            item={item}
            locked={null}
            now={PROMOTION_NOW}
            map={() => null}
            bodyLink={<a href="/admin/body/x">x</a>}
            patternLink={<a href="/admin/corpus">x</a>}
            onDecide={async () => true}
            pending={null}
          />
        </Pane>,
      );
      expectClean(drawn(view.container));
      view.unmount();
    }
  });

  it('the Known features inspector, every feature on and off the map', () => {
    for (const item of [...FEATURE_ITEMS, ...DEMOTED_ITEMS]) {
      const view = render(
        <Pane>
          <FeaturesInspector
            item={item}
            locked={null}
            now={FEATURES_NOW}
            map={null}
            onDecide={async () => true}
            pending={null}
            timeZone="America/New_York"
          />
        </Pane>,
      );
      expectClean(drawn(view.container));
      view.unmount();
    }
  });

  it('both lanes’ lists, open and decided', () => {
    const lists: ['recurrence' | 'promotion', readonly CorpusRowView[]][] = [
      ['recurrence', [...RECURRENCE_BOARD_ROWS, ...RECURRENCE_ITEMS.map(recurrenceRow)]],
      [
        'promotion',
        [
          ...PROMOTION_BOARD_ROWS,
          ...PROMOTION_DECIDED_ROWS.promoted,
          ...PROMOTION_DECIDED_ROWS.leftHidden,
        ],
      ],
    ];
    for (const [lane, rows] of lists) {
      const view = render(
        <KeysProvider>
          <TaskTable
            lane={lane}
            label={lane}
            list={{ status: 'done', rows, pending: false }}
            emptyWords=""
            selectedId={null}
            q=""
            now={RECURRENCE_NOW}
            onOpen={() => {}}
          />
        </KeysProvider>,
      );
      expectClean(drawn(view.container));
      view.unmount();
    }
  });

  it('the sidebar’s pass group, in every state', () => {
    for (const name of PASS_STATE_NAMES) {
      const pass = PASS_STATES[name];
      const shape = passGroupShape(passGroupView(pass), true, () => {});
      const view = render(
        <CorpusLanes
          lanes={sidebarLanes(lanesWithPass(BOARD_LANES, pass), LANE_COUNTS)}
          groupShapes={shape === null ? {} : { [PASS_NAME]: shape }}
          selected="active"
          onSelect={() => {}}
        />,
      );
      expectClean(drawn(view.container));
      view.unmount();
    }
  });

  it('the Overview’s renamed row and status bar', () => {
    const view = render(<OverviewHome data={HOME} now={HOME_NOW} />);
    const row = [...view.container.querySelectorAll('*')].find(
      (el) => el.textContent === PASS_NAME,
    );
    expect(row).toBeDefined();
    expectClean([PASS_NAME, '3 of 10 decided']);
    view.unmount();
    const status = render(<div>{overviewStatus(HOME)}</div>);
    expect(status.container.textContent).toContain(PASS_WORDS.notDone);
    expectClean(drawn(status.container));
  });
});
