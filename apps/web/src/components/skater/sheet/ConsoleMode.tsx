import type { LatLng, LetGo, Where } from '@skating/core';
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  use,
  useCallback,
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
      /** The question in full, when "Where is the {label}?" doesn't read. */
      question?: string;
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
  /** Put down the mode a question armed, and only that one: another may have taken the map since. */
  disarm: (kind: ConsoleMode['kind']) => void;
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

const Ctx = createContext<ConsoleModeValue | null>(null);

export function ConsoleModeProvider({
  children,
  instrument = true,
}: {
  children: ReactNode;
  /** False on a phone: no map beside the sheet, one opened over it instead. */
  instrument?: boolean;
}) {
  const [stored, setStored] = useState<{ mode: ConsoleMode; instrument: boolean } | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  // A mode belongs to the map it was armed for: one left open when the window narrows or widens goes
  // with that map, rather than opening the other kind by itself.
  if (stored !== null && stored.instrument !== instrument) setStored(null);
  const mode = stored !== null && stored.instrument === instrument ? stored.mode : null;
  const setMode = useCallback(
    (next: ConsoleMode | null) => setStored(next === null ? null : { mode: next, instrument }),
    [instrument],
  );
  const disarm = useCallback(
    (kind: ConsoleMode['kind']) => setStored((cur) => (cur?.mode.kind === kind ? null : cur)),
    [],
  );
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
      disarm,
      look: (hazardId: string, label: string) => {
        mode?.onExit?.();
        setMode({ kind: 'look', hazardId, label });
      },
      exit: () => {
        mode?.onExit?.();
        setMode(null);
      },
      highlightPinId: instrument ? pointed : null,
      setHighlightPinId,
    }),
    [mode, instrument, pointed, setMode, disarm, setHighlightPinId],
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
  disarm: () => {},
  look: () => {},
  exit: () => {},
  highlightPinId: null,
  setHighlightPinId: () => {},
};
