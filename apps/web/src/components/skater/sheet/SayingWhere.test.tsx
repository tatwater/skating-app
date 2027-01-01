import {
  emptySheet,
  humanizeEnum,
  type LocatedFieldKey,
  NO_PLACE_BY_THAT_NAME,
  type ReportSheetState,
  type SheetAction,
  type SheetLandmark,
  SIGHTING_LABELS,
  type Sighting,
  SPOT_NAME_HINT,
  sheetReducer,
  type Where,
  whereCardsFor,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useReducer, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { LONG_LAKE } from './longLakeStoryData';
import type { SheetBody } from './useSheetBody';
import { WhereCards } from './WhereCards';
import { WherePicker } from './WherePicker';

/**
 * Saying where, over the sheet's own state (`sheetReducer`, `whereCardsFor`): the cards as the report holds
 * them, so what a press leaves behind is what would be posted.
 */

const landmark = (name: string, lat: number): SheetLandmark => ({
  _id: `id-${name}`,
  name,
  kind: 'island',
  point: { lat, lng: -72.15 },
  aliases: [],
  prominence: 5,
});

const LAKE: SheetBody = {
  waterBodyId: 'wb1',
  name: 'Mascoma Lake',
  polygon: null,
  silhouette: null,
  frame: null,
  bays: [{ id: 'mill', name: 'Mill Cove' }],
  landmarks: [landmark('Loon Island', 43.9)],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};
const NAMELESS: SheetBody = { ...LAKE, bays: [], landmarks: [] };

const ice = (type: string, where?: Where): SheetAction => ({
  type: 'select',
  field: 'iceTypes',
  key: type,
  value: { type, ...(where ? { where } : {}) } as never,
});
const seen = (type: Sighting, where?: Where): SheetAction => ({
  type: 'select',
  field: 'sightings',
  key: type,
  value: { type, ...(where ? { where } : {}) },
});

let sheet: ReportSheetState;
/** The map beside the sheet, pressed. */
let pressMap: (where: Where) => void;

function MapProbe() {
  const { mode } = useConsoleMode();
  pressMap = (where) => mode?.kind === 'where' && mode.onChange(where);
  return null;
}

function Cards({
  field,
  said,
  lake = LAKE,
}: {
  field: LocatedFieldKey;
  said: readonly SheetAction[];
  lake?: SheetBody;
}) {
  const [state, dispatch] = useReducer(
    sheetReducer,
    said.reduce(sheetReducer, emptySheet(Date.UTC(2027, 0, 16), lake.waterBodyId)),
  );
  sheet = state;
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const labels = {
    label: field === 'sightings' ? (t: string) => SIGHTING_LABELS[t as Sighting] : humanizeEnum,
  };
  return (
    <ConsoleModeProvider>
      <MapProbe />
      <WhereCards
        cards={whereCardsFor(state, field, dispatch, labels, lake)}
        body={lake}
        open={open}
        onClose={() => setOpen(false)}
        activeId={active}
        onActivate={setActive}
      />
      <button type="button" onClick={() => setOpen(true)}>
        Ask where
      </button>
    </ConsoleModeProvider>
  );
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const answer = () => document.querySelector('[data-slot="where-answer"]');
const wheres = (field: LocatedFieldKey) =>
  Object.values(sheet.fields[field].chips).map((chip) => chip.value.where);
const tabs = () => screen.queryAllByRole('tab').map((t) => t.textContent);

describe('Skip (D721)', () => {
  it('on a fresh card, what was just pressed goes with it', () => {
    render(<Cards field="sightings" said={[seen('open')]} />);
    press('Mill Cove');
    expect(wheres('sightings')).toEqual([{ subAreaId: 'mill' }]);
    press('Skip');
    expect(wheres('sightings')).toEqual([undefined]);
    expect(screen.queryByRole('group', { name: 'Where on the lake' })).toBeNull();
    press('Ask where');
    expect(answer()).toHaveTextContent('Nothing picked yet');
  });

  it('a spot put down by a press on the map goes too: it would be a hazard nobody meant', () => {
    render(<Cards field="sightings" said={[seen('open')]} />);
    act(() => pressMap({ point: { coord: { lat: 43.9, lng: -72.15 }, radiusMeters: 75 } }));
    expect(answer()).toHaveTextContent('At one spot');
    press('Skip');
    expect(wheres('sightings')).toEqual([undefined]);
  });

  it('on a card come back to, the place given earlier stays and the one just pressed doesn’t', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice'), ice('snow_ice')]} />);
    press('North end');
    fireEvent.click(screen.getByRole('tab', { name: /Snow ice/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Black ice/ }));
    press('Mill Cove');
    press('South end');
    expect(wheres('iceTypes')[0]).toEqual({ subAreaId: 'mill', sector: 'S' });
    press('Skip');
    expect(wheres('iceTypes')).toEqual([{ sector: 'N' }, undefined]);
    // And on to the next card, as ever.
    expect(screen.getByText('Where was the snow ice?')).toBeInTheDocument();
  });

  it('Done and the tabs keep what was pressed', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice')]} />);
    press('North end');
    press('Done');
    expect(wheres('iceTypes')).toEqual([{ sector: 'N' }]);
  });

  it('a second place opened and skipped leaves no empty card behind', () => {
    render(<Cards field="sightings" said={[seen('open', { subAreaId: 'mill' })]} />);
    press('+ Another place');
    expect(tabs()).toHaveLength(2);
    press('Skip');
    expect(wheres('sightings')).toEqual([{ subAreaId: 'mill' }]);
    expect(tabs()).toHaveLength(0);
  });
});

describe('Done, with more to answer (D724)', () => {
  it('goes on to the next one still to answer, round to one skipped, and then closes', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice'), ice('snow_ice'), ice('gray_ice')]} />);
    press('Skip');
    press('North end');
    press('Done');
    expect(screen.getByText('Where was the gray ice?')).toBeInTheDocument();
    press('East side');
    press('Done');
    expect(screen.getByText('Where was the black ice?')).toBeInTheDocument();
    press('South end');
    press('Done');
    expect(screen.queryByRole('group', { name: 'Where on the lake' })).toBeNull();
  });

  it('pressed past the last with one left unanswered, it closes: nobody has to say', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice'), ice('snow_ice')]} />);
    press('Done');
    expect(screen.getByText('Where was the snow ice?')).toBeInTheDocument();
    press('Done');
    expect(screen.queryByRole('group', { name: 'Where on the lake' })).toBeNull();
    expect(wheres('iceTypes')).toEqual([undefined, undefined]);
  });

  it('a second place left empty goes with it, and was never one of the count', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice'), ice('snow_ice', { sector: 'E' })]} />);
    press('North end');
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    press('+ Another place');
    expect(screen.getByText('Where else was the black ice?')).toBeInTheDocument();
    expect(tabs()).toHaveLength(3);
    expect(screen.queryByText(/\d of \d/)).toBeNull();
    press('Done');
    expect(wheres('iceTypes')).toEqual([{ sector: 'N' }, { sector: 'E' }]);
    expect(screen.queryByRole('group', { name: 'Where on the lake' })).toBeNull();
  });
});

describe('a second place (D722)', () => {
  it('says what the press took the place of, and keeps both in one more', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice')]} />);
    press('North end');
    expect(screen.queryByText(/Want both/)).toBeNull();
    press('South end');
    expect(answer()).toHaveTextContent('South end');
    expect(screen.getByText('Moved from the north end. Want both?')).toBeInTheDocument();
    press('Keep both');
    expect(wheres('iceTypes')).toEqual([{ sector: 'N' }, { sector: 'S' }]);
    expect(screen.queryByText(/Want both/)).toBeNull();
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Black ice (2)');
  });

  it('of a measurement, taken in the one place, it says so and offers no second', () => {
    render(
      <WherePicker
        measures
        body={LAKE}
        where={{ sector: 'S' }}
        took={{ where: { sector: 'E' } }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('Moved from the east side.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep both' })).toBeNull();
  });

  it('a place let go of was no swap, and a new one after it isn’t either', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice')]} />);
    press('North end');
    press('North end');
    press('South end');
    expect(screen.queryByText(/Want both/)).toBeNull();
  });

  it('another card’s question doesn’t take the line with it', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice'), ice('snow_ice', { sector: 'E' })]} />);
    press('North end');
    press('South end');
    fireEvent.click(screen.getByRole('tab', { name: /Snow ice/ }));
    expect(screen.queryByText(/Want both/)).toBeNull();
  });

  it('+ Another place stands beside the answer from the moment there is one', () => {
    render(<Cards field="iceTypes" said={[ice('black_ice')]} />);
    expect(screen.queryByRole('button', { name: '+ Another place' })).toBeNull();
    press('North end');
    expect(
      within(answer() as HTMLElement).getByRole('button', { name: '+ Another place' }),
    ).toBeInTheDocument();
  });
});

describe('the same place again (D722)', () => {
  it('is one press, never filled in by itself, and copies no amount', () => {
    render(
      <Cards
        field="iceTypes"
        said={[ice('black_ice', { sector: 'N', extent: 'patches' }), ice('snow_ice')]}
      />,
    );
    expect(screen.queryByRole('button', { name: /^Same place/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Snow ice/ }));
    expect(wheres('iceTypes')[1]).toBeUndefined();
    press('Same place as the black ice');
    expect(wheres('iceTypes')[1]).toEqual({ sector: 'N' });
    expect(answer()).toHaveTextContent('North end');
  });

  it('for open water, a landmark brings the question of which water with it (D625)', () => {
    const byName = {
      point: {
        coord: { lat: 43.9, lng: -72.15 },
        radiusMeters: 75,
        name: 'Loon Island',
        landmarkId: 'id-Loon Island',
        byName: true as const,
      },
    };
    render(<Cards field="sightings" said={[seen('skim', byName), seen('open')]} />);
    fireEvent.click(screen.getByRole('tab', { name: /Open water/ }));
    press(/^Same place as the/);
    expect(screen.getByText(/Now click the water you mean by Loon Island/)).toBeInTheDocument();
  });
});

describe('the order things are asked in (D720)', () => {
  const at = (el: HTMLElement) =>
    [...document.querySelectorAll('input,button,[data-slot]')].indexOf(el);
  const order = (...names: (string | RegExp)[]) => {
    const spots = names.map((name) =>
      at(name === 'search' ? screen.getByRole('searchbox') : screen.getByRole('button', { name })),
    );
    expect(spots).toEqual([...spots].sort((a, b) => a - b));
  };

  it('on an ordinary lake and a long one: find it, point at it, the part, and last how much', () => {
    const { unmount } = render(<WherePicker body={LAKE} onChange={() => {}} />);
    order('search', 'Mill Cove', 'Loon Island', 'A point on the lake', 'North end', 'In patches');
    unmount();
    render(<WherePicker body={LONG_LAKE} onChange={() => {}} />);
    order(
      'search',
      'Malletts Bay',
      'Burlington',
      'A point on the lake',
      'Near shore',
      'In patches',
    );
  });

  it('all of the lake, where that’s an answer, is with the places and not the amounts', () => {
    render(<WherePicker body={LAKE} onChange={() => {}} offersWholeLake />);
    order('Loon Island', 'A point on the lake', 'The whole lake', 'North end', 'Mostly');
  });

  it('a measurement is asked for its spot, then its part, and never how much', () => {
    const { unmount } = render(<WherePicker measures body={LAKE} onChange={() => {}} />);
    order('A point on the lake', 'North end', 'search', 'Mill Cove');
    expect(screen.queryByText('How much of it')).toBeNull();
    for (const amount of ['Mostly', 'Large areas', 'In patches'])
      expect(screen.queryByRole('button', { name: amount })).toBeNull();
    unmount();
    // Near shore is the only part a long lake has, and says least.
    render(<WherePicker measures body={LONG_LAKE} onChange={() => {}} />);
    order('A point on the lake', 'search', 'Burlington', 'Near shore');
  });

  it('an amount an older draft gave a measurement is there to be taken off, and no other', () => {
    render(<WherePicker measures body={LAKE} where={{ extent: 'mostly' }} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Mostly', pressed: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'In patches' })).toBeNull();
  });
});

describe('what to do next', () => {
  it('is said where the answer will be while a press on the lake is waited for', () => {
    const at = (props: object) => (
      <WherePicker body={LAKE} onChange={() => {}} placing onPlacing={() => {}} {...props} />
    );
    const { rerender } = render(at({}));
    expect(answer()).toHaveTextContent('Click the water where you mean.');
    rerender(at({ where: { sector: 'N' } }));
    expect(answer()).toHaveTextContent('North end');
    rerender(at({ placing: false }));
    expect(answer()).toHaveTextContent('Nothing picked yet');
  });
});

describe('finding nothing', () => {
  it('says so on any lake, with the map and their own words to say it by', () => {
    render(<WherePicker body={LAKE} onChange={() => {}} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'camel’s hump' } });
    expect(screen.getByText(NO_PLACE_BY_THAT_NAME)).toHaveAttribute('role', 'status');
    press('Can’t place it? Say it in words');
    expect(screen.getByRole('textbox', { name: 'Where it was, in your words' })).toHaveFocus();
  });

  it('has no search to come up empty on a lake with no named places', () => {
    render(<WherePicker body={NAMELESS} onChange={() => {}} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'A point on the lake' })).toBeInTheDocument();
  });
});

describe('a spot’s name', () => {
  it('says before anything’s typed who looks at it, and how to say it otherwise', () => {
    const point = { coord: { lat: 43.9, lng: -72.1 }, radiusMeters: 75 };
    render(<WherePicker body={LAKE} where={{ point }} onChange={() => {}} />);
    const box = screen.getByLabelText('Name this spot');
    expect(box).toHaveAccessibleDescription(SPOT_NAME_HINT);
    // What the hint points at is there, and under it.
    const words = screen.getByRole('button', { name: 'Can’t place it? Say it in words' });
    expect(box.compareDocumentPosition(words)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
