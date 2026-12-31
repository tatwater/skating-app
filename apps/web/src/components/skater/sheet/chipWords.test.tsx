import {
  ACCESS_CONDITION_REASONS,
  type ChipField,
  ICE_TYPES,
  OBSERVED_FROM,
  openPostSheet,
  SECTORS,
  type Sector,
  type SheetFieldKey,
  type SheetReport,
  SIGHTINGS,
  SKATE_QUALITIES,
  SNOW_COVERAGES,
  SNOW_DRIFTS,
  SNOW_IMPEDIMENTS,
  SUITABILITIES,
  SURFACE_TAGS,
  THICKNESS_METHODS,
} from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetSheetStoreForTests, setSheet, useSheet } from '@/lib/sheetStore';
import { convexReact, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);

const { ConsoleModeProvider } = await import('./ConsoleMode');
const { ReportPanels } = await import('./ReportPanels');

/**
 * Every answer the sheet can hold is stored as a key ("near_shore") and shown in words. A chip that is
 * handed the key itself reads as a mistake of ours, and only on the lake it happens on.
 */
const NOW = Date.UTC(2027, 0, 16, 18);

beforeEach(() => {
  resetFakes();
  resetSheetStoreForTests();
});

/** One value of everything there is to choose, each at `sector` where it can be somewhere. */
function everything(sector: Sector, n: number): SheetReport {
  const post = openPostSheet(
    'body',
    { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
    NOW,
    () => 'id',
  );
  const report = post.reports[0] as SheetReport;
  const chips = (values: readonly { key: string; value: unknown }[]) =>
    ({
      chips: values.map((chip) => ({ ...chip, tier: 'solid', source: 'user' })),
      touched: true,
    }) as unknown as ChipField<unknown>;
  const all = (options: readonly string[]) =>
    chips(options.map((type) => ({ key: type, value: { type, where: { sector } } })));
  const one = (options: readonly string[]) => {
    const value = options[n % options.length] as string;
    return chips([{ key: value, value }]);
  };
  const fields: Partial<Record<SheetFieldKey, ChipField<unknown>>> = {
    quality: one(SKATE_QUALITIES),
    suitability: one(SUITABILITIES),
    observedFrom: one(OBSERVED_FROM),
    sightings: all(SIGHTINGS),
    iceTypes: all(ICE_TYPES),
    surfaceTags: all(SURFACE_TAGS),
    snowCoverage: one(SNOW_COVERAGES),
    snowImpediment: one(SNOW_IMPEDIMENTS),
    snowDrifts: one(SNOW_DRIFTS),
    thickness: chips(
      THICKNESS_METHODS.map((method) => ({
        key: method,
        value: { method, valueCm: 12, where: { sector } },
      })),
    ),
    accessConditions: chips(ACCESS_CONDITION_REASONS.map((value) => ({ key: value, value }))),
  };
  const next = {
    ...report,
    sheet: {
      ...report.sheet,
      fields: { ...report.sheet.fields, ...fields },
      scalars: { ...report.sheet.scalars, thicknessScope: 'at_spot' as const },
      collapsed: {},
    },
  } as unknown as SheetReport;
  setSheet({ ...post, reports: [next] });
  return next;
}

function Panels() {
  const post = useSheet();
  const report = post?.reports[0];
  return report === undefined ? null : (
    <ConsoleModeProvider>
      <ReportPanels
        report={report}
        body={null}
        gaps={new Set()}
        editing={false}
        accident={{ spot: null, needsWho: false, canPin: false } as never}
      />
    </ConsoleModeProvider>
  );
}

/** What the page says, to the eye and to a screen reader. */
const said = () => [
  document.body.textContent ?? '',
  ...[...document.querySelectorAll('[aria-label], [title]')].flatMap((node) => [
    node.getAttribute('aria-label') ?? '',
    node.getAttribute('title') ?? '',
  ]),
];

it.each(SECTORS.map((sector, n) => ({ sector, n })))(
  'no chip shows an answer as it is stored: %o',
  ({ sector, n }) => {
    everything(sector, n);
    render(<Panels />);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    // The rows are all drawn, or there'd be nothing to find.
    expect(screen.getAllByRole('button').length).toBeGreaterThan(60);
    expect(said().flatMap((text) => text.match(/[a-z]+_[a-z_]+/g) ?? [])).toEqual([]);
    // One word long, a stored key looks like a word: the bay's two parts are the ones that can.
    expect(said().join(' ')).not.toMatch(/◆ (head|mouth)\b(?! of the bay)/);
  },
);
