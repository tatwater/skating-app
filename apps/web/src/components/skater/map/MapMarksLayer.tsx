import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MapHoverPlate } from '@/components/kit/map-controls';
import { CamMark, HazardMark, MARK_BOX, PhotoPin, PutInMark } from '@/components/kit/map-marks';
import {
  type LabelPlacement,
  LOCKUP_INSET,
  layoutLakeLabels,
  lockupTop,
  type Rect,
} from '@/lib/lakeLabelLayout';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';
import { type CamMarkModel, camMarkWords } from './camMarks';
import { hazardCalled, hazardName, hazardsAround, hazardsHere, LOOK_CLOSER } from './HazardChooser';
import {
  type PlacedMark,
  placeHazards,
  standsFor,
  TONE_RANK,
  wayIn,
  worstTone,
} from './hazardCrowds';
import { LakeLabel } from './LakeLabel';
import { focusedByKey, mouseLiesStill, pageArrived, watchTouch, wentThere } from './lastTouch';
import { type HazardMarkModel, type LakeLabelModel, markObstacle } from './mapDerive';
import { forgetPress, isSecondPress, pressOpened } from './openedPress';
import type { PhotoPinModel } from './photoPins';
import { ReadingTags } from './ReadingTags';
import { boxAround, type PlacedTag, type ReadingModel } from './readingSpots';
import { MARK_FACE, onceStill, showOnMap } from './showOnMap';

/**
 * The DOM half of the map: put-in and hazard marks and the lake labels, kept on their points as the
 * camera moves. React renders the bounded set once; each camera frame re-projects and writes
 * transforms straight to the nodes, so a pan is a few dozen style writes and no React render.
 *
 * Marks are placed first, and no label may cover a hazard's: one that would moves to another side of its
 * dot, or isn't drawn (D3, D714). Labels lay out in priority order (`layoutLakeLabels`).
 *
 * Over a satellite picture the hazard marks stay on and at full strength (founder, 2026-11-07), and
 * the one a mouse rests on fades so the ice under it shows — a peek the skater asked for by pointing
 * at that very mark, gone on pointer-out. Keyboard focus never fades one (focus is inspecting the mark
 * itself), nor does a touch (a tap opens it).
 *
 * **A finger has no hover**, so a tap on a put-in is what shows its name, which stays until the next
 * tap or the map moves. A second tap on it opens it in its lake's Getting there. A hazard opens on the
 * first, so a double tap's second is nobody's (`openedPress`).
 *
 * **Where marks crowd, a tap is the nearest one's.** A finger's room around each mark overlaps its
 * neighbors', and the browser gives an overlap to whichever was drawn last: a skater tapping their own
 * hazard read somebody else's. So a tap is measured to every mark's center instead (`aimed`). A tap on a
 * hazard's own mark is the hazard's, whatever put-in or photo it covers: what's seen is what opens (D3).
 *
 * **Where hazards crowd, one mark says how many** (`placeHazards`), and pressing it asks which, or goes in
 * closer where they aren't together (`spread`). The marks of the rest are still here, unseen: what's focused
 * stays the same element as the map zooms.
 *
 * **A lake's cameras are marks to press too**, under every hazard: where a finger could have meant either,
 * it's the hazard's.
 *
 * **A report's photos are pins to press**, under every hazard and put-in: a press on a hazard, or near one and
 * not on a photo, is the hazard's (D3).
 *
 * **A mark is only ever drawn on its own spot.** The layer is clipped and can't be scrolled, so whatever the
 * browser brings into view in it leaves the marks where they are. Where somebody goes to one that can't be
 * seen, the map goes to it instead (`showOnMap`).
 */

/** What this layer needs of a map: projection, size and camera events. Faked in tests. */
export interface ProjectingMap {
  project(lngLat: [number, number]): { x: number; y: number };
  getContainer(): HTMLElement;
  getZoom(): number;
  getMaxZoom(): number;
  on(event: string, handler: () => void): unknown;
  off(event: string, handler: () => void): unknown;
  /** Absent on a map that can't move. */
  panBy?(by: [number, number]): unknown;
  isMoving?(): boolean;
}

export interface PutInMarkModel {
  id: string;
  lng: number;
  lat: number;
  name?: string;
  /** Getting there has a card for it, so a second press has somewhere to go. */
  opens?: boolean;
  /** Nobody's listed it as a launch: it's where skaters' reports say they got on. */
  fromReports?: boolean;
  /** How many launches a few steps apart it stands for, in words. */
  together?: string;
}

export interface MapMarksLayerProps {
  map: ProjectingMap;
  labels: readonly LakeLabelModel[];
  putIns: readonly PutInMarkModel[];
  /** The open lake's cameras, one mark to a spot. */
  cams?: readonly CamMarkModel[];
  /** The camera that's open: brackets on the mark it's in. */
  openCamId?: string | null;
  /** Opens a camera, or the list of those on one spot. */
  onOpenCams?: ((ids: readonly string[]) => void) | undefined;
  hazards: readonly HazardMarkModel[];
  selectedHazardId?: string | null;
  onOpenHazard: (hazardId: string) => void;
  /**
   * One mark for several was pressed: which of them? `at` is its place in the window, and `spread` that
   * they're only together because the map is this far out.
   */
  onChooseHazard: (
    hazardIds: readonly string[],
    at: { x: number; y: number },
    spread: boolean,
  ) => void;
  /** Opens a put-in's own entry: its lake's Getting there. A finger's second tap on it. */
  onOpenPutIn?: (putIn: PutInMarkModel) => void;
  /** The open report's photos, lowest number first. */
  photos?: readonly PhotoPinModel[];
  /** Opens one, and hands the focus back to `pin` after. */
  onOpenPhoto?: ((photoId: string, pin: HTMLElement) => void) | undefined;
  /** Its thickness readings that have a spot. They take no press. */
  readings?: readonly ReadingModel[];
  /** Screen boxes no label may cover beyond the marks (the dock), in map px. */
  reserved?: () => readonly Rect[];
  /** Everything that lies over the map, in map px: what a mark somebody goes to is shown clear of. */
  covers?: () => readonly Rect[];
  /** The page this map is under. What a mark says goes with the page it was said on. */
  page?: string | undefined;
  /** A satellite picture is up: the hazard mark under the mouse fades to show the ice beneath. */
  imagery?: boolean;
  /**
   * Where the labels are now, for the canvas: a label takes no pointer of its own (a drag that
   * starts on one is the map's), so a finger's press on one is found by where it landed.
   */
  placedLabels?: RefObject<ReadonlyMap<string, LabelPlacement>>;
  /** And the readings' plates, which take none either. */
  placedReadings?: RefObject<readonly PlacedTag[]>;
}

const HALF = MARK_BOX / 2;
const NOTHING_OVER = (): readonly Rect[] => [];
const NO_PHOTOS: readonly PhotoPinModel[] = [];
const NO_READINGS: readonly ReadingModel[] = [];
const NO_CAMS: readonly CamMarkModel[] = [];
/** Two pins nearer than this are in one place to whoever presses them. */
const SAME_SPOT_PX = 4;
/** What's drawn of one mark for several, px from its point: the second edge behind it, or the ring around it. */
const NUMBER_FACE = 15;

/** One mark for several: the hazard it's drawn for, all it stands for, and whether they're together. */
type Crowd = Pick<PlacedMark, 'id' | 'ids' | 'spread'>;

/** A finger that taps can slide the map a little: less than this, and the name it put up stays. */
const SLIP_PX = 10;

/** What the plate says, and where. `held` is the put-in a tap put it up for. */
interface Plate {
  key: string;
  x: number;
  y: number;
  title: string;
  body: string;
  caption?: string;
  held?: string;
}

/**
 * What else there is to say of a put-in, under a mouse and a finger alike: that it's only where skaters say
 * they got on, or that it stands for more than one launch.
 */
const besides = (m: PutInMarkModel): string | undefined =>
  m.fromReports === true ? 'From skaters’ reports' : m.together;

/** Where a place on the map is in the window now, the map's own box having moved or not. */
export function inWindow(
  map: Pick<ProjectingMap, 'project' | 'getContainer'>,
  lngLat: [number, number],
): { x: number; y: number } {
  return fromMap(map, map.project(lngLat));
}

function fromMap(
  map: Pick<ProjectingMap, 'getContainer'>,
  { x, y }: { x: number; y: number },
): { x: number; y: number } {
  const { left, top } = map.getContainer().getBoundingClientRect();
  return { x: left + x, y: top + y };
}

/** A mark's key in this layer: put-ins, hazards and photos share one set of nodes and centers. */
const putInKey = (id: string) => `p:${id}`;
const hazardKey = (id: string) => `h:${id}`;
const isHazard = (key: string) => key.startsWith(hazardKey(''));
const photoKey = (id: string) => `f:${id}`;
const camKey = (id: string) => `c:${id}`;
const isCam = (key: string) => key.startsWith(camKey(''));
const isPhoto = (key: string) => key.startsWith(photoKey(''));

/** A finger's room around a mark, so a near miss is the mark's and not the lake's. */
export const FINGER_ROOM =
  "pointer-coarse:before:absolute pointer-coarse:before:-inset-2.5 pointer-coarse:before:content-['']";

/** How far a finger's room reaches from a mark's middle, px: its box, and `FINGER_ROOM`'s 10. */
const FINGER_REACH = HALF + 10;

/** The hovered hazard over imagery: faint enough to see the ice through, still there. */
const PEEK = 'opacity-35';

/** "2", "2 and 3", "2, 3 and 4". */
function numbers(all: readonly number[]): string {
  const before = all.slice(0, -1);
  return [...(before.length > 0 ? [before.join(', ')] : []), all.at(-1)].join(' and ');
}

/**
 * The hazard plate's line — what the mark's own `aria-label` says, so pointing at a pin and hearing
 * about it give the same answer. Never softened: an unconfirmed hazard is still a hazard, and the
 * plate says only that nobody has confirmed it, never that it is probably fine (D3).
 */
function hazardPlateBody(h: HazardMarkModel): string {
  return [
    hazardName(h.hazardType),
    ...(h.answered ? [h.answered] : []),
    ...(h.provisional ? ['Not yet confirmed'] : []),
  ].join(' · ');
}

export function MapMarksLayer({
  map,
  labels,
  putIns,
  cams = NO_CAMS,
  openCamId = null,
  onOpenCams,
  hazards,
  selectedHazardId = null,
  onOpenHazard,
  onChooseHazard,
  onOpenPutIn,
  photos = NO_PHOTOS,
  onOpenPhoto,
  readings = NO_READINGS,
  reserved,
  covers = reserved ?? NOTHING_OVER,
  page,
  imagery = false,
  placedLabels,
  placedReadings: placedReadingsRef,
}: MapMarksLayerProps) {
  const ownPlacedReadings = useRef<readonly PlacedTag[]>([]);
  const placedReadings = placedReadingsRef ?? ownPlacedReadings;
  const labelNodes = useRef(new Map<string, HTMLDivElement>());
  const lockupNodes = useRef(new Map<string, HTMLDivElement>());
  const markNodes = useRef(new Map<string, HTMLElement>());
  /** Each mark's point, in map px, as last placed. */
  const centers = useRef(new Map<string, { x: number; y: number }>());
  const widths = useRef(new Map<string, number>());
  /** The marks that stand for several, each by its own hazard's id with all of theirs, as one string: it changes seldom, the camera often. */
  const [crowdKey, setCrowdKey] = useState('[]');
  const crowds = useMemo(
    () => new Map((JSON.parse(crowdKey) as Crowd[]).map((crowd) => [crowd.id, crowd])),
    [crowdKey],
  );
  const within = useMemo(
    () => new Map([...crowds].flatMap(([own, { ids }]) => ids.slice(1).map((id) => [id, own]))),
    [crowds],
  );
  const [hover, setHover] = useState<Plate | null>(null);
  const touch = useCoarsePointer();
  /**
   * The mark a press on `own` meant: under a finger the one whose center is nearest, since their rooms
   * overlap; `own` itself on a tie, and always under a mouse, which has no room and points at one. A photo's
   * pin is meant only by a press on it that isn't on any of what's drawn of a hazard or a put-in, or by one
   * that's near neither. Of the pins, it's the one whose middle is nearest, for a mouse too: the boxes of two
   * that touch overlap.
   */
  const aimed = useCallback(
    (own: string, press: { clientX: number; clientY: number }): string => {
      if (!touch && !isPhoto(own)) return own;
      const host = map.getContainer().getBoundingClientRect();
      const away = (key: string) => {
        const c = centers.current.get(key);
        if (!c) return Number.POSITIVE_INFINITY;
        return Math.hypot(press.clientX - host.left - c.x, press.clientY - host.top - c.y);
      };
      // A square mark's corner is as much of it as its side.
      const isOn = (key: string) => {
        const c = centers.current.get(key);
        if (!c) return false;
        const across = Math.abs(press.clientX - host.left - c.x);
        const down = Math.abs(press.clientY - host.top - c.y);
        return Math.max(across, down) <= (crowds.has(key.slice(2)) ? NUMBER_FACE : MARK_FACE);
      };
      const keys = [...centers.current.keys()];
      const nearest = (of: readonly string[]) =>
        of.reduce<string | undefined>(
          (at, key) => (at === undefined || away(key) < away(at) ? key : at),
          undefined,
        );
      // A hazard is drawn over every put-in and photo, so a finger on any of it is on the hazard (D3).
      const onHazard = touch && nearest(keys.filter((key) => isHazard(key) && isOn(key)));
      if (onHazard) return onHazard;
      let mark = own;
      for (const key of keys) if (!isPhoto(key) && away(key) < away(mark)) mark = key;
      // A camera beside a hazard takes only what lands on the camera itself: a finger that could have
      // meant either meant the warning (D3).
      if (isCam(mark) && !isOn(mark)) {
        const hazard = nearest(keys.filter(isHazard));
        if (hazard !== undefined && away(hazard) <= FINGER_REACH) mark = hazard;
      }
      const pin = nearest(keys.filter(isPhoto));
      const at = pin && centers.current.get(pin);
      if (pin === undefined || !at) return mark;
      // Every other mark is over the pins: a press that reached one was near none of them.
      const onPhoto = away(pin) <= MARK_FACE && !keys.some((key) => !isPhoto(key) && isOn(key));
      if (!isPhoto(own) && !onPhoto) return mark;
      // Of those on one spot, the one on top, however the press leaned: the one it landed on, or the first.
      const here = keys.filter((key) => {
        const c = isPhoto(key) ? centers.current.get(key) : undefined;
        return c !== undefined && Math.hypot(c.x - at.x, c.y - at.y) <= SAME_SPOT_PX;
      });
      return here.includes(own) ? own : (here[0] ?? pin);
    },
    [map, touch, crowds],
  );
  // A tap's plate: the put-in it's for, until the next press anywhere or the map moves under it.
  const heldId = hover?.held ?? null;
  const tapped = useRef<string | null>(null);
  useEffect(() => {
    if (heldId === null) return;
    const drop = () => setHover((at) => (at?.held === heldId ? null : at));
    const slide = () => {
      setHover((at) => {
        if (at?.held !== heldId) return at;
        const c = centers.current.get(at.key);
        return c && Math.hypot(c.x - at.x, c.y - at.y) < SLIP_PX ? at : null;
      });
    };
    const onDown = (event: PointerEvent) => {
      const own = [...markNodes.current].find(([, node]) =>
        node.contains(event.target as Node),
      )?.[0];
      const held = own !== undefined && aimed(own, event) === putInKey(heldId);
      tapped.current = held ? heldId : null;
      if (tapped.current === null) drop();
    };
    document.addEventListener('pointerdown', onDown, true);
    map.on('move', slide);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      map.off('move', slide);
      tapped.current = null;
    };
  }, [heldId, map, aimed]);
  useEffect(watchTouch, []);
  /** The map's own slide to the mark in focus: another one's focus takes it over, and waits for no other move. */
  const sliding = useRef(false);
  const callOff = useRef(() => {});
  useEffect(() => () => callOff.current(), []);
  /** The focus is being handed from a mark to the one it went in with: nobody went anywhere. */
  const handingOn = useRef(false);
  /** The focus is on this mark. Where a person went there, the map shows it to them. */
  const showFocused = (key: string) => {
    callOff.current();
    if (handingOn.current || !wentThere()) return;
    const show = () => {
      // By the time the map has stopped, the focus may have gone on.
      if (markNodes.current.get(key) !== document.activeElement) return;
      showOnMap(map, centers.current.get(key), covers());
      sliding.current = map.isMoving?.() === true;
    };
    if (!sliding.current) {
      callOff.current = onceStill(map, show);
      return;
    }
    show();
    // In view as it is, it may not be by the time the slide to the last one is over.
    callOff.current = onceStill(map, show);
  };
  useEffect(() => {
    const stopped = () => {
      sliding.current = false;
    };
    map.on('moveend', stopped);
    return () => {
      map.off('moveend', stopped);
    };
  }, [map]);
  // A mark can be under the pointer, or focused, while the map moves: a drag or a wheel that began on
  // it is the map's. Its plate comes off for that, and is put back on it where the map stops.
  const lifted = useRef<Plate | null>(null);
  /** A press took the map in closer from a mark: its plate stays away till something is pointed at again. */
  const wentIn = useRef(false);
  useEffect(() => {
    if (hover === null || hover.held !== undefined) return;
    const lift = () => {
      lifted.current = hover;
      setHover(null);
    };
    map.on('move', lift);
    return () => {
      map.off('move', lift);
    };
  }, [hover, map]);
  useEffect(() => {
    const putBack = () => {
      const plate = lifted.current;
      const at = plate && centers.current.get(plate.key);
      lifted.current = null;
      if (at) setHover({ ...plate, x: at.x, y: at.y });
    };
    map.on('moveend', putBack);
    return () => {
      map.off('moveend', putBack);
    };
  }, [map]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page's change is the cue.
  useLayoutEffect(() => {
    pageArrived();
    lifted.current = null;
    setHover(null);
  }, [page]);
  /** What's drawn of each hazard, for a name not to lie over one. */
  const hazardBoxes = useCallback(
    (): Rect[] =>
      hazards.flatMap(({ id }) => {
        const at = within.has(id) ? undefined : centers.current.get(hazardKey(id));
        return at === undefined
          ? []
          : [
              {
                left: at.x - MARK_FACE,
                top: at.y - MARK_FACE,
                right: at.x + MARK_FACE,
                bottom: at.y + MARK_FACE,
              },
            ];
      }),
    [hazards, within],
  );
  // One id, so never more than one mark faded; kept while imagery is off and simply not drawn then.
  const [peekId, setPeekId] = useState<string | null>(null);

  /**
   * Every mark answers a hover, not just the named ones. A pin you can point at and get nothing
   * from reads as broken rather than as nameless — and the hazard marks, which are the pins that
   * most need a word before you commit to a click, had no plate at all.
   */
  const showPlate = (
    key: string,
    title: string,
    body: string,
    more: Pick<Plate, 'held' | 'caption'> = {},
  ) => {
    const at = centers.current.get(key);
    lifted.current = null;
    wentIn.current = false;
    if (at) setHover({ key, x: at.x, y: at.y, title, body, ...more });
  };
  /** The pointer or the focus has left the mark: its plate goes, whether it's up or waiting. */
  const hidePlate = () => {
    lifted.current = null;
    // A put-in's held name isn't another mark's to put away: the tap may have been the put-in's.
    setHover((at) => (at?.held === undefined ? null : at));
  };
  /**
   * A mouse's coming and going, for a mark's plate. Where the map slid to what Tab went to, the marks that pass under
   * a mouse lying still aren't pointed at, and don't take the plate from the one in focus.
   */
  const slidUnder = (event: ReactPointerEvent) =>
    event.pointerType !== 'touch' && mouseLiesStill(event);
  /** The mark that came under it so: it's pointed at once the mouse moves on it. */
  const passed = useRef<string | null>(null);
  const come = (key: string, event: ReactPointerEvent, show: () => void) => {
    passed.current = slidUnder(event) ? key : null;
    if (passed.current === null) show();
  };
  const moveOn = (key: string, event: ReactPointerEvent, show: () => void) => {
    if (passed.current === key) come(key, event, show);
  };
  const leave = (event: ReactPointerEvent) => {
    passed.current = null;
    const shown = (lifted.current ?? hover)?.key;
    const focused = shown !== undefined && markNodes.current.get(shown) === document.activeElement;
    if (!(slidUnder(event) && focused)) hidePlate();
  };
  const showPhoto = (key: string) => {
    const photo = photos.find(({ id }) => photoKey(id) === key);
    if (!photo) return;
    const { n, also } = photo;
    const body =
      also.length === 0 ? `Number ${n}` : `Numbers ${numbers([n, ...also].sort((a, b) => a - b))}`;
    showPlate(key, also.length === 0 ? 'Photo' : 'Photos', body, {
      caption: also.length === 0 ? 'Press to open it' : `Press to open number ${n}`,
    });
  };
  /** The mouse is on a pin, or has moved on it: what it says is of the one a press there would open. */
  const pointAtPhoto = (own: string, event: ReactPointerEvent) => {
    // With a button down it's a drag, which takes the name off for as long as it lasts.
    if (event.pointerType === 'touch' || event.buttons !== 0 || slidUnder(event)) return;
    const key = aimed(own, event);
    if (hover?.key !== key) showPhoto(key);
  };
  const showHazard = (key: string) => {
    const words = hazardWords(key);
    if (words) showPlate(key, words.title, words.body, words);
  };
  /** What a hazard's mark says of itself now: one can come to stand for others, or stop, under its plate. */
  const hazardWords = (key: string): Pick<Plate, 'title' | 'body' | 'caption'> | null => {
    const h = hazards.find((hazard) => hazardKey(hazard.id) === key);
    if (!h) return null;
    const crowd = crowds.get(h.id);
    return crowd
      ? {
          title: 'Hazards',
          body: howMany(crowd),
          caption: goesIn(crowd) ? `${kindsOf(crowd.ids)}. ${LOOK_CLOSER}.` : kindsOf(crowd.ids),
        }
      : { title: 'Hazard', body: hazardPlateBody(h) };
  };
  /** The hazards by these ids, and what they are: "Open water / lead, Ridge crossing (reported dicey)". */
  const those = (ids: readonly string[]) => hazards.filter((h) => ids.includes(h.id));
  const kindsOf = (ids: readonly string[]) => [...new Set(those(ids).map(hazardCalled))].join(', ');
  const howMany = ({ ids, spread }: Crowd) =>
    spread ? hazardsAround(those(ids)) : hazardsHere(ids.length);
  /** Whether a press on it goes in closer, as the press itself decides; else it asks which. */
  const goesIn = ({ ids, spread }: Crowd) => wayIn(map, those(ids), spread) !== null;

  /**
   * The browser would focus the mark it hit, and that one's plate would name the neighbor: of the
   * mark aimed at, or of the one just opened, which the map may have slid out from under a double.
   */
  const keepFocus = (own: string, event: ReactMouseEvent) => {
    if (aimed(own, event) !== own || isSecondPress(event)) event.preventDefault();
  };
  /** A finger's second tap has no plate to put up or away, either: the first's stays. */
  const isSecondTap = (event: ReactPointerEvent) =>
    event.pointerType === 'touch' && isSecondPress(event);

  /** A press of a put-in, or of a hazard: whichever the skater aimed at. */
  const press = (own: string, event: ReactMouseEvent<HTMLElement>) => {
    // A key presses the mark it's on, and has no point to measure from.
    const byKey = event.detail === 0;
    const key = byKey ? own : aimed(own, event);
    if (key !== own) markNodes.current.get(key)?.focus({ preventScroll: true });
    const h = hazards.find((hazard) => hazardKey(hazard.id) === key);
    if (h) {
      const crowd = crowds.get(h.id);
      // Where its mark stands, not the hazard: one beside others moves as the zoom changes, and as it opens.
      let openId = selectedHazardId;
      const where = () => {
        const at = placeHazards((lngLat) => map.project(lngLat), hazards, openId).find((m) =>
          m.ids.includes(h.id),
        );
        return at === undefined ? null : fromMap(map, at);
      };
      if (byKey) forgetPress();
      else pressOpened(event, where);
      if (crowd) {
        const at = where() ?? { x: event.clientX, y: event.clientY };
        // What it said was of the map it's leaving. The mark keeps the focus, so nothing else would put it away.
        if (goesIn(crowd)) {
          hidePlate();
          wentIn.current = true;
        }
        onChooseHazard(crowd.ids, at, crowd.spread);
        return;
      }
      openId = h.id;
      onOpenHazard(h.id);
      return;
    }
    const photo = photos.find(({ id }) => photoKey(id) === key);
    const pin = markNodes.current.get(key);
    if (photo && pin) {
      // The viewer comes up over the map, and a second press isn't for whatever of it is there.
      if (byKey) forgetPress();
      else pressOpened(event, () => null);
      hidePlate();
      onOpenPhoto?.(photo.id, pin);
      return;
    }
    const cam = cams.find(({ id }) => camKey(id) === key);
    if (cam) {
      // The plate that opens can slide the map, or lie where the mark was: a second press is for neither.
      if (byKey) forgetPress();
      else pressOpened(event, () => inWindow(map, [cam.lng, cam.lat]));
      hidePlate();
      onOpenCams?.(cam.cams.map(({ id }) => id));
      return;
    }
    const m = putIns.find((putIn) => putInKey(putIn.id) === key);
    if (!m) return;
    // A second press of the same pin: by finger, or by a key, which has no pointer to hold it.
    // One with no card there has nothing to open, so it only says itself again.
    const open = m.opens === true ? onOpenPutIn : undefined;
    if (open !== undefined && heldId === m.id && (tapped.current !== null || byKey)) {
      setHover(null);
      open(m);
      return;
    }
    const caption =
      open !== undefined
        ? [besides(m), 'Tap again for getting there'].filter(Boolean).join(' · ')
        : besides(m);
    showPlate(key, 'Put-in', m.name ?? 'Unnamed', {
      held: m.id,
      ...(caption !== undefined ? { caption } : {}),
    });
  };

  const measure = useCallback(() => {
    for (const [id, node] of lockupNodes.current) widths.current.set(id, node.offsetWidth);
  }, []);

  /** What's drawn over a report's readings, for their plates to be out from under. */
  const overReadings = useCallback(
    () =>
      [
        ...placeHazards((at) => map.project(at), hazards, selectedHazardId),
        ...[...putIns, ...cams].map(({ lng, lat }) => map.project([lng, lat])),
      ].map((at) => boxAround(at, MARK_FACE)),
    [map, hazards, selectedHazardId, putIns, cams],
  );

  /** And what they're drawn over, for them to leave it to be seen. */
  const underReadings = useCallback(
    () => photos.map(({ lng, lat }) => boxAround(map.project([lng, lat]), MARK_FACE)),
    [map, photos],
  );

  const frame = useCallback(() => {
    const container = map.getContainer();
    const size = { width: container.clientWidth, height: container.clientHeight };
    const marks: Rect[] = [];
    centers.current.clear();
    const place = (key: string, p: { x: number; y: number }) => {
      const node = markNodes.current.get(key);
      centers.current.set(key, { x: p.x, y: p.y });
      if (node) node.style.transform = `translate(${p.x - HALF}px, ${p.y - HALF}px)`;
    };
    for (const m of putIns) place(putInKey(m.id), map.project([m.lng, m.lat]));
    for (const cam of cams) place(camKey(cam.id), map.project([cam.lng, cam.lat]));
    for (const photo of photos) place(photoKey(photo.id), map.project([photo.lng, photo.lat]));
    const placedHazards: PlacedMark[] = placeHazards(
      (lngLat) => map.project(lngLat),
      hazards,
      selectedHazardId,
    );
    setCrowdKey(
      JSON.stringify(
        placedHazards.flatMap(({ id, ids, spread }) =>
          ids.length > 1 ? [{ id, ids, spread } satisfies Crowd] : [],
        ),
      ),
    );
    for (const p of placedHazards) {
      place(hazardKey(p.id), p);
      marks.push(markObstacle(p.x, p.y));
    }

    for (const { box } of placedReadings.current) marks.push(box);

    const candidates = labels.map((label) => ({
      id: label.id,
      anchor: map.project([label.anchor.lng, label.anchor.lat]),
      width: widths.current.get(label.id) ?? 0,
      hasSlug: label.slug !== null,
      priority: label.priority,
    }));
    const placed = layoutLakeLabels(candidates, size, { obstacles: reserved?.() ?? [], marks });
    if (placedLabels) placedLabels.current = placed;
    for (const label of labels) {
      const node = labelNodes.current.get(label.id);
      if (!node) continue;
      const placement = placed.get(label.id);
      if (!placement) {
        node.style.visibility = 'hidden';
        continue;
      }
      node.style.visibility = '';
      node.style.transform = `translate(${placement.anchor.x}px, ${placement.anchor.y}px)`;
      // Which side it's on is the node's data attributes and the lockup's offsets, set here so a pan
      // never re-renders React: the CSS follows `data-mirrored` and `data-below`.
      const { mirrored, below } = placement;
      const lockup = lockupNodes.current.get(label.id);
      node.toggleAttribute('data-mirrored', mirrored);
      node.toggleAttribute('data-below', below);
      if (lockup) {
        lockup.style.left = mirrored ? '' : `${LOCKUP_INSET}px`;
        lockup.style.right = mirrored ? `${LOCKUP_INSET}px` : '';
        lockup.style.top = `${lockupTop(label.slug !== null, below)}px`;
        lockup.style.alignItems = mirrored ? 'flex-end' : 'flex-start';
      }
    }
  }, [
    map,
    labels,
    putIns,
    cams,
    photos,
    placedReadings,
    hazards,
    selectedHazardId,
    reserved,
    placedLabels,
  ]);

  // A mark that has gone in with others hands on the focus it had, or the map's keys would stop there.
  useLayoutEffect(() => {
    const away = wentIn.current;
    handingOn.current = true;
    for (const [id, own] of within)
      if (markNodes.current.get(hazardKey(id)) === document.activeElement)
        markNodes.current.get(hazardKey(own))?.focus({ preventScroll: true });
    handingOn.current = false;
    if (!away) return;
    lifted.current = null;
    setHover(null);
    wentIn.current = true;
  }, [within]);

  // The same for a camera whose mark has joined another's, which took its button with it.
  const lostCam = useRef<string | null>(null);
  useLayoutEffect(() => {
    const own = cams.find((mark) => mark.cams.some(({ id }) => id === lostCam.current));
    lostCam.current = null;
    if (own) markNodes.current.get(camKey(own.id))?.focus({ preventScroll: true });
  }, [cams]);

  // Measure after every render that changed the set, then lay out; and again once the fonts land
  // (a lockup measured in the fallback face is the wrong width — the mock's Review 4 note).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a put-in is another element under a finger, and that one hasn't been placed.
  useLayoutEffect(() => {
    measure();
    frame();
  }, [measure, frame, touch]);

  useLayoutEffect(() => {
    let live = true;
    document.fonts?.ready.then(() => {
      if (!live) return;
      measure();
      frame();
    });
    return () => {
      live = false;
    };
  }, [measure, frame]);

  useLayoutEffect(() => {
    map.on('move', frame);
    map.on('resize', frame);
    return () => {
      map.off('move', frame);
      map.off('resize', frame);
    };
  }, [map, frame]);

  const ref =
    (store: Map<string, HTMLElement | HTMLDivElement>, key: string) =>
    (node: HTMLElement | null) => {
      if (node) store.set(key, node as HTMLDivElement);
      else store.delete(key);
    };

  /** A camera's node, noting one that goes while it has the focus: React lets go of it before it's out of the page. */
  const camRef = (id: string) => (node: HTMLElement | null) => {
    const held = markNodes.current.get(camKey(id));
    if (node) {
      if (lostCam.current === id) lostCam.current = null;
    } else if (held !== undefined && held === document.activeElement) lostCam.current = id;
    ref(markNodes.current, camKey(id))(node);
  };

  // All of a hazard's words at once: its small print over what it stood for before a zoom was the old mark's.
  // One that's off the map has none, and no plate.
  const words = hover && hazardWords(hover.key);
  const ofHazard = hover?.key.startsWith(hazardKey('')) === true;
  const plate = hover && ofHazard ? words && { ...hover, caption: undefined, ...words } : hover;

  return (
    <div data-slot="map-marks" className="pointer-events-none absolute inset-0 z-[1] overflow-clip">
      {/* Their own layer, so the first of two on a spot is on top without being over any other mark. */}
      {photos.length > 0 && (
        <div data-slot="photo-pins" className="isolate">
          {photos.map((photo, i) => {
            const key = photoKey(photo.id);
            return (
              <button
                key={photo.id}
                ref={ref(markNodes.current, key)}
                type="button"
                data-slot="photo-pin"
                data-pin={photo.id}
                data-attr="map-photo"
                aria-label={
                  photo.also.length === 0
                    ? `Open photo number ${photo.n}`
                    : `Open photo number ${photo.n}, on the same spot as ${photo.also.length > 1 ? 'numbers' : 'number'} ${numbers(photo.also)}`
                }
                style={{ zIndex: photos.length - i }}
                onMouseDown={(e) => keepFocus(key, e)}
                onClick={(e) => press(key, e)}
                onPointerEnter={(e) => pointAtPhoto(key, e)}
                onPointerMove={(e) => pointAtPhoto(key, e)}
                onPointerLeave={(e) => {
                  if (e.pointerType !== 'touch') leave(e);
                }}
                onFocus={() => {
                  showFocused(key);
                  if (focusedByKey()) showPhoto(key);
                }}
                onBlur={hidePlate}
                className={cn(
                  'pointer-events-auto absolute top-0 left-0 cursor-zoom-in rounded-full outline-none focus-visible:z-50! focus-visible:shadow-focus',
                  FINGER_ROOM,
                )}
              >
                <PhotoPin n={photo.n} stacked={photo.also.length > 0} />
              </button>
            );
          })}
        </div>
      )}
      {readings.length > 0 && (
        <ReadingTags
          map={map}
          readings={readings}
          clearOf={overReadings}
          avoid={underReadings}
          placed={placedReadings}
        />
      )}
      {putIns.map((m) => {
        const key = putInKey(m.id);
        const point = () => {
          const caption = besides(m);
          showPlate(key, 'Put-in', m.name ?? 'Unnamed', caption !== undefined ? { caption } : {});
        };
        const mark = {
          ref: ref(markNodes.current, key),
          'aria-label': m.name ? `Put-in: ${m.name}` : 'Put-in',
          'data-slot': 'put-in',
          'data-pin': m.id,
          // `name` is the lake's one answer for what it's called (`launchNames`). It's only missing where there
          // was nothing to call it by, and then the plate says the one true thing left.
          onPointerEnter: (e: ReactPointerEvent) => {
            if (e.pointerType !== 'touch') come(key, e, point);
          },
          onPointerMove: (e: ReactPointerEvent) => moveOn(key, e, point),
          onPointerLeave: (e: ReactPointerEvent) => {
            if (e.pointerType !== 'touch') leave(e);
          },
        };
        // Under a mouse it's a mark to point at, not a control: no focus pair (the hazard marks are
        // the buttons, and they carry one).
        if (!touch) {
          return (
            <span
              key={m.id}
              role="img"
              className="pointer-events-none absolute top-0 left-0"
              {...mark}
            >
              {/* What's drawn is what's pointed at. The box around it is wider, and lay over the next one's middle. */}
              <PutInMark className="[&_rect]:pointer-events-auto" />
            </span>
          );
        }
        return (
          <button
            key={m.id}
            type="button"
            data-attr="map-put-in"
            className={cn(
              'pointer-events-auto absolute top-0 left-0 rounded-control outline-none focus-visible:shadow-focus',
              FINGER_ROOM,
            )}
            onMouseDown={(e) => keepFocus(key, e)}
            onClick={(e) => press(key, e)}
            onFocus={() => showFocused(key)}
            {...mark}
          >
            <PutInMark />
          </button>
        );
      })}
      {/* Over the put-ins, and under every hazard, which each have a layer of their own above this. */}
      {cams.map((mark) => {
        const key = camKey(mark.id);
        const { title, body } = camMarkWords(mark);
        const point = () => showPlate(key, title, body);
        const open = mark.cams.some(({ id }) => id === openCamId);
        return (
          <button
            key={mark.id}
            ref={camRef(mark.id)}
            type="button"
            data-slot="cam"
            data-pin={mark.id}
            data-attr="map-cam"
            aria-label={`${title}: ${body.replace(/ · (Off|All off|New|All new)$/, (_, state) => `, ${state.toLowerCase()}`)}`}
            aria-current={open ? 'true' : undefined}
            onMouseDown={(e) => keepFocus(key, e)}
            onClick={(e) => press(key, e)}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') come(key, e, point);
            }}
            onPointerMove={(e) => moveOn(key, e, point)}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') leave(e);
            }}
            onFocus={() => {
              showFocused(key);
              if (focusedByKey()) point();
            }}
            onBlur={hidePlate}
            className={cn(
              // Which camera somebody opens isn't analytics' business (`CamsPane`).
              'ph-no-capture pointer-events-auto absolute top-0 left-0 cursor-pointer rounded-control outline-none focus-visible:shadow-focus',
              FINGER_ROOM,
            )}
          >
            <CamMark off={mark.off} count={mark.cams.length} highlight={open} />
          </button>
        );
      })}
      {hazards.map((h) => {
        const key = hazardKey(h.id);
        const crowd = crowds.get(h.id);
        const all = crowd ? those(crowd.ids) : [h];
        const tone = worstTone(all);
        const selected = all.some((one) => standsFor(one, selectedHazardId));
        const peeking = imagery && peekId === h.id;
        const point = (e: ReactPointerEvent) => {
          if (e.pointerType !== 'touch') setPeekId(h.id);
          showHazard(aimed(key, e));
        };
        return (
          <button
            key={h.id}
            ref={ref(markNodes.current, key)}
            type="button"
            data-slot="hazard"
            data-pin={h.id}
            aria-label={
              crowd
                ? `${howMany(crowd)}: ${kindsOf(crowd.ids)}${goesIn(crowd) ? `. ${LOOK_CLOSER}` : ''}`
                : `Hazard: ${hazardPlateBody(h).split(' · ').join(', ').replace('Not yet', 'not yet')}`
            }
            {...(crowd && !goesIn(crowd) ? { 'aria-haspopup': 'dialog' as const } : {})}
            // Where one lies over another's edge, the open one is on top, then the more dangerous.
            style={{ zIndex: selected ? 4 : 3 - TONE_RANK[tone] }}
            hidden={within.has(h.id)}
            aria-current={selected ? 'true' : undefined}
            data-peek={peeking ? '' : undefined}
            onMouseDown={(e) => keepFocus(key, e)}
            onClick={(e) => press(key, e)}
            onPointerEnter={(e) => {
              if (!isSecondTap(e)) come(key, e, () => point(e));
            }}
            onPointerMove={(e) => moveOn(key, e, () => point(e))}
            onPointerLeave={(e) => {
              if (isSecondTap(e)) return;
              setPeekId((current) => (current === h.id ? null : current));
              leave(e);
            }}
            // Only where Tab brought it. A card, or a number's list, hands the focus back as it closes: nobody
            // is pointing at the mark by then, and nothing would put its plate away.
            onFocus={() => {
              // First, since a map asked for less motion is there at once, and the plate is put where the mark is.
              showFocused(key);
              if (focusedByKey()) showHazard(key);
            }}
            onBlur={hidePlate}
            className={cn(
              'pointer-events-auto absolute top-0 left-0 cursor-pointer rounded-control outline-none focus-visible:shadow-focus',
              'transition-opacity duration-(--duration-base) ease-standard',
              FINGER_ROOM,
              peeking && PEEK,
              within.has(h.id) && 'hidden',
            )}
          >
            <HazardMark
              tone={tone}
              count={all.length}
              spread={crowd?.spread === true}
              selected={selected}
              dim={selectedHazardId !== null && !selected}
            />
          </button>
        );
      })}
      {labels.map((label) => (
        <LakeLabel
          key={label.id}
          ref={ref(labelNodes.current, label.id)}
          lockupRef={ref(lockupNodes.current, label.id)}
          name={label.name}
          slug={label.slug}
          favorite={label.favorite}
          openBounties={label.openBounties}
          inactive={label.inactive}
          dim={label.dim}
          style={{ visibility: 'hidden' }}
        />
      ))}
      <MapHoverPlate
        at={plate}
        title={plate?.title}
        caption={plate?.caption}
        {...(reserved !== undefined ? { clearOf: reserved } : {})}
        around={hazardBoxes}
        // Never wider than the map beside its zoom buttons.
        // Over the open hazard's mark, which is over the others. On solid ground, or the hazards and readings
        // under it show through its words.
        className="z-5 bg-panel max-w-[min(20rem,calc(100%-5.5rem))]"
      >
        {plate?.body}
      </MapHoverPlate>
    </div>
  );
}
