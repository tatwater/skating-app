import type { LatLng, LetGo, Where } from '@skating/core';
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';

/**
 * The console's **mode** (A10-6 / D206): the transient state in which the instrument — the lake in
 * the center column — is an input for a question open in the inspector. Two questions can open one:
 *
 * - **where** — a chip's `where` (D193). The compass ring appears around the lake, a click on an
 *   arc or the water names a sector, a point; everything that is not the lake and the question dims.
 * - **put-in** — the Access section's launch (D198). The launches light up; a click on one chooses
 *   it, a click on the shore is *somewhere else*.
 *
 * A mode is entered by opening the question and left by a click — the question's *Done* or the
 * instrument's — never by Escape, which is the sheet's (one Esc per screen). It is never entered by a
 * chip click alone (a five-chip reporter would be pulled into it five times), and it is never
 * permanent: the ring is a cursor, not a control. The mode holds the callbacks the instrument
 * needs, so the question block and the map agree on what a click means — and `onExit`, so that
 * leaving from the instrument closes the question that armed it rather than leaving a dead block.
 *
 * Two questions can be open at once, in two sections, and there is one map. It's with the one opened or
 * pressed last, and with the other again once that one closes (`useMapQuestion`, D749): an open question
 * is never one the map has stopped answering.
 *
 * On a phone there is no center column: the map opens over the sheet for one question at a time
 * (`PlacingFrame`), so there a mode is entered by asking for the map, and answered on *Done* rather
 * than on the tap. One more question exists only there, because beside the sheet the map already
 * answers it: **lot** (which "Parking" is mine).
 *
 * **look** asks nothing: it shows which hazard a row or a question is about, on either map.
 */
export type ConsoleMode = (
  | {
      kind: 'where';
      /** The chip the question is about, for the banner and the chip's own brackets. */
      label: string;
      /** What's being asked, in full. */
      question: string;
      where: Where | undefined;
      /** Open water or skim ice: only water will do, and a landmark's name is somewhere to look for it. */
      marksWater?: boolean;
      /** The landmark the spot was marked too far from: a click nearer in is by it again. */
      letGo?: LetGo;
      onChange: (where: Where | undefined) => void;
    }
  | {
      kind: 'putIn';
      onPickPin: (pinId: string, kind: 'putIn' | 'parking') => void;
      onPickShore: (coord: { lat: number; lng: number }) => void;
    }
  | {
      /** Where the author parked: a tap on a lot. */
      kind: 'lot';
      onPickPin: (pinId: string) => void;
    }
  | {
      /** Nothing to answer: which of the lake's hazards a question is about. */
      kind: 'look';
      hazardId: string;
      /** What kind it is, for the map's heading. */
      label: string;
    }
  | {
      /** Place-mode (A10-7): a photo with no usable location; a click on the water is where it was taken. */
      kind: 'place';
      photoId: string;
      /** The Report the photo is on, whose lake it goes on. */
      reportId: string;
      onPlace: (coord: { lat: number; lng: number }) => void;
    }
) & {
  /** The question's own close, run when the mode is left from outside it (the instrument's Done). */
  onExit?: () => void;
  /** What is already answered, for a map opened on top to show (`where` carries its own). */
  placed?: Placed;
  /** Take that answer back. Without it, a map opened on top can move an answer but not remove one. */
  onClear?: () => void;
};

/** An answer given on the map: a known launch or lot, or a spot. */
export type Placed = { pinId: string } | { coord: LatLng };

interface ConsoleModeValue {
  mode: ConsoleMode | null;
  /**
   * Whether the instrument is beside the sheet. A phone's sheet (row 9) draws the lake as a summary
   * strip and opens the map over itself when asked, so there a question doesn't arm its mode by
   * opening: it offers the map, and the mode is that map.
   */
  instrument: boolean;
  setMode: (mode: ConsoleMode | null) => void;
  /** The map is a question's, for as long as it's open: `useMapQuestion`, and nothing else, holds these. */
  questions: MapQuestions;
  /** Show which hazard is meant (`look`), closing whatever question the map was up for. */
  look: (hazardId: string, label: string) => void;
  /** Leave the mode from outside the question — and close the question that opened it. */
  exit: () => void;
  /**
   * The pin a chip beside the map is pointing at — hovered or keyboard-focused (a lot under *Where
   * did you park?*, a launch under *Where did you get on?*): the instrument brackets it, names it
   * and steps every other mark back, so the author can see which "Parking" a chip is before
   * clicking it. Transient, like the mode, but independent of it: the lot chips sit outside any
   * question. Always `null` without an instrument.
   */
  highlightPinId: string | null;
  /**
   * Point at a pin, or stop. Takes an updater, so a chip that stops pointing clears only its own
   * pin (`(cur) => (cur === id ? null : cur)`). A no-op without an instrument.
   */
  setHighlightPinId: Dispatch<SetStateAction<string | null>>;
}

interface MapQuestions {
  /** The one the map is answering: `null` for none, and another's while something was opened over them. */
  asking: string | null;
  /** Open, or still open and asking it another way, which leaves the map with whoever has it. */
  arm: (key: string, mode: ConsoleMode) => void;
  release: (key: string) => void;
  /** Somebody is answering this one, so the map is for it. */
  take: (key: string) => void;
}

/** What the map is for: the questions open beside it, the last of them asking, and what was opened over them. */
interface MapStack {
  instrument: boolean;
  open: readonly { key: string; mode: ConsoleMode }[];
  over: ConsoleMode | null;
}

const OVER = 'over';

const Ctx = createContext<ConsoleModeValue | null>(null);

export function ConsoleModeProvider({
  children,
  instrument = true,
}: {
  children: ReactNode;
  /** False on a phone: no map beside the sheet, one opened over it instead. */
  instrument?: boolean;
}) {
  const [stored, setStored] = useState<MapStack>({ instrument, open: [], over: null });
  const [pointed, setPointed] = useState<string | null>(null);
  // A mode belongs to the map it was armed for: one left open when the window narrows or widens goes
  // with that map, rather than opening the other kind by itself.
  if (stored.instrument !== instrument) setStored({ instrument, open: [], over: null });
  const { open, over }: Pick<MapStack, 'open' | 'over'> =
    stored.instrument === instrument ? stored : { open: [], over: null };
  const last = open.at(-1);
  const mode = over ?? last?.mode ?? null;
  const asking = over !== null ? OVER : (last?.key ?? null);
  const setMode = useCallback(
    (next: ConsoleMode | null) => setStored((was) => ({ ...was, over: next })),
    [],
  );
  const arm = useCallback(
    (key: string, asks: ConsoleMode) =>
      setStored((was) =>
        was.open.some((q) => q.key === key)
          ? { ...was, open: was.open.map((q) => (q.key === key ? { key, mode: asks } : q)) }
          : { ...was, open: [...was.open, { key, mode: asks }], over: null },
      ),
    [],
  );
  const release = useCallback(
    (key: string) => setStored((was) => ({ ...was, open: was.open.filter((q) => q.key !== key) })),
    [],
  );
  const take = useCallback(
    (key: string) =>
      setStored((was) => {
        const it = was.open.find((q) => q.key === key);
        if (it === undefined || (was.over === null && was.open.at(-1) === it)) return was;
        return { ...was, open: [...was.open.filter((q) => q !== it), it], over: null };
      }),
    [],
  );
  const questions = useMemo(() => ({ asking, arm, release, take }), [asking, arm, release, take]);
  // So does a pointed pin — dropped, not just hidden, so it can't come back when the window widens
  // with the chip that set it long since left.
  if (!instrument && pointed !== null) setPointed(null);
  const setHighlightPinId = useMemo(() => (instrument ? setPointed : () => {}), [instrument]);
  // A mode is left by a click — the question's Done, or the instrument's — never by Escape: Esc is
  // the sheet's, one per screen (B03 Review 3). Leaving from the instrument closes the question
  // that opened it too, so the block and the instrument always agree.
  const value = useMemo(
    () => ({
      mode,
      instrument,
      setMode,
      questions,
      look: (hazardId: string, label: string) => {
        mode?.onExit?.();
        setMode({ kind: 'look', hazardId, label });
      },
      exit: () => {
        mode?.onExit?.();
        if (asking === OVER) setMode(null);
        else if (asking !== null) release(asking);
      },
      highlightPinId: instrument ? pointed : null,
      setHighlightPinId,
    }),
    [mode, asking, instrument, pointed, setMode, questions, release, setHighlightPinId],
  );
  return <Ctx value={value}>{children}</Ctx>;
}

/**
 * The mode and its setter. Outside the console (a test, a panel reused elsewhere) there is no mode;
 * the panels keep their console shape there.
 */
export function useConsoleMode(): ConsoleModeValue {
  return use(Ctx) ?? NO_MODE;
}

const NO_MODE: ConsoleModeValue = {
  mode: null,
  instrument: true,
  setMode: () => {},
  questions: { asking: null, arm: () => {}, release: () => {}, take: () => {} },
  look: () => {},
  exit: () => {},
  highlightPinId: null,
  setHighlightPinId: () => {},
};

/**
 * A question beside the map, holding it while it's open: `mode` is what it asks, kept the same from one
 * render to the next (`useMemo`), and `null` while it's closed or there's no map beside it. `take`, on any
 * press in it, brings the map to it from another that's open; `elsewhere` says another has it.
 */
export function useMapQuestion(mode: ConsoleMode | null): { elsewhere: boolean; take: () => void } {
  const { asking, arm, release, take } = useConsoleMode().questions;
  const key = useId();
  const open = mode !== null;
  useEffect(() => {
    if (mode !== null) arm(key, mode);
  }, [arm, key, mode]);
  // By itself: asked another way, it keeps its turn.
  useEffect(() => (open ? () => release(key) : undefined), [open, release, key]);
  return {
    elsewhere: asking !== null && asking !== key,
    take: useCallback(() => take(key), [take, key]),
  };
}
