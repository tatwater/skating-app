import { api } from '@skating/convex/api';
import {
  type DraftPhoto,
  type LatLng,
  type PostSheet,
  reassignPool,
  unassignedPhotos,
} from '@skating/core';
import { useConvex } from 'convex/react';
import { useEffect, useRef, useState } from 'react';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { lakeZones } from '@/lib/lakeZones';
import { sheetCandidates } from '@/lib/sheetCandidates';
import { updateSheet } from '@/lib/sheetStore';
import { sheetTracks } from '@/lib/sheetTracks';
import { MovedNotes } from './MovedNotes';
import { photosAside, sayMoved } from './movedAside';
import {
  addPhotosByLakeAndDay,
  applySortedPool,
  isBlank,
  openSortMemory,
  type PhotoTab,
  photosToSort,
  rememberReportPhotos,
  type SortLake,
  sortNote,
  sortPhotosIntoTabs,
} from './photoSort';

/** Photos a hundred meters apart are one lookup: the lake under them is the same. */
export function coordKey(c: LatLng): string {
  return `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`;
}

const mint = () => crypto.randomUUID();

/**
 * Say where sorted photos went, when that isn't the Report they were given to (`movedAside`): with the
 * press that puts them there after all, or in words alone where no one Report was theirs (`null`).
 */
function saySorted(
  before: PostSheet,
  after: PostSheet,
  homeId: string | null,
  { tabs, added, timeZone }: { tabs: readonly PhotoTab[]; added: number; timeZone: string },
): void {
  if (homeId !== null) {
    const aside = photosAside(before, after, { homeId, tabs, added, timeZone });
    if (aside !== null) sayMoved(aside);
    return;
  }
  const words = sortNote(tabs);
  if (words !== null) sayMoved({ kind: 'words', draftId: after.draftId, homeId: '', words });
}

/**
 * Photos added to the sheet being written, from any door (the cards, the strip, Google Photos):
 * the day's rules, then one tab per lake and day for the ones only their place put on a Report
 * (`addPhotosByLakeAndDay`) — and the line that says so, when any went to another than its lake's.
 */
export function addSheetPhotos(
  drafts: readonly DraftPhoto[],
  outlines: Parameters<typeof addPhotosByLakeAndDay>[2]['outlines'],
): void {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  updateSheet((p) => {
    const out = addPhotosByLakeAndDay(p, drafts, {
      timeZone,
      now: Date.now(),
      mint,
      outlines,
      tracks: sheetTracks(),
      zones: lakeZones(),
    });
    const [home, ...others] = out.homes;
    saySorted(p, out.post, home !== undefined && others.length === 0 ? home : null, {
      tabs: out.tabs,
      added: drafts.length,
      timeZone,
    });
    return out.post;
  });
}

/**
 * The EXIF sort, connected (5.17.1): photos the day couldn't put on a Report land in the Post's
 * pool; the ones with a place are looked up against the corpus (`resolveBodyForCoord`, one bounded
 * read per spot), sorted into one tab per lake and day, and laid onto the Post — the blank Report
 * answered, a Report opened for each other lake and day. Each photo is sorted once, when it
 * arrives while the sheet is open: a tab the author removes doesn't come back, and a restored
 * draft's pool stays the author's. Then the line that says what happened (`MovedNotes`) — also for
 * photos sorted as they were added (`addSheetPhotos`), which never reach the pool, and for a track.
 *
 * The sheet stays on the Report in front of the author, whose answers are there; only one still
 * waiting for its lake gives way to what the photos opened.
 */
export function PhotoSorter({
  post,
  activeId,
  onActivate,
}: {
  post: PostSheet;
  activeId: string;
  onActivate: (reportId: string) => void;
}) {
  const convex = useConvex();
  const outlines = useBodyOutlines();
  const creating = post.mode.kind === 'create';
  const pool = creating ? unassignedPhotos(post) : [];
  // Each photo is sorted once, when it first reaches the pool while the sheet is open (`openSortMemory`).
  const [seen] = useState(() => openSortMemory(post));
  rememberReportPhotos(seen, post);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  // The latest of what the sort reads when its lookups come back, without re-running it.
  const latest = useRef({ activeId, outlines, onActivate });
  latest.current = { activeId, outlines, onActivate };

  const poolKey = pool.map((p) => p.id).join(',');

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the pool's ids; the photos ride `pool`.
  useEffect(() => {
    const fresh = photosToSort(seen, post);
    if (fresh.length === 0) return;
    if (!fresh.some((p) => p.coord !== undefined)) return;
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void (async () => {
      const lakes = new Map<string, SortLake | null | undefined>();
      for (const p of fresh) {
        if (p.coord === undefined) continue;
        const key = coordKey(p.coord);
        if (lakes.has(key)) continue;
        try {
          const found = await convex.query(api.waterBodies.resolveBodyForCoord, {
            coord: p.coord,
          });
          lakes.set(key, found ? { waterBodyId: found.waterBodyId, name: found.name } : null);
        } catch {
          // No answer isn't "no lake": it waits for the author, with nothing guessed from it.
          lakes.set(key, undefined);
        }
      }
      if (!mounted.current) return;
      // One whose lake couldn't be asked about waits: with the others it would go to a lake nobody said.
      const answered = fresh.filter(
        (p) => p.coord === undefined || lakes.get(coordKey(p.coord)) !== undefined,
      );
      const tabs = sortPhotosIntoTabs(
        answered,
        (p) => (p.coord !== undefined ? (lakes.get(coordKey(p.coord)) ?? null) : null),
        timeZone,
      );
      // Where no lake is, the photo isn't another lake's, so its time may say whose it is.
      const nowhere = new Set(
        fresh.flatMap((p) =>
          p.coord !== undefined && lakes.get(coordKey(p.coord)) === null ? [p.id] : [],
        ),
      );
      if (nowhere.size > 0) {
        const mark = (p: DraftPhoto) =>
          (nowhere.has(p.id) ? { ...p, coordUnlisted: true } : p) as DraftPhoto;
        // At once, before the rest are laid out: lunch on the way is this skate's, not the other lake's.
        updateSheet(
          (p) => {
            const marked = { ...p, photos: (p.photos ?? []).map(mark) };
            return reassignPool(marked, sheetCandidates(marked, latest.current.outlines));
          },
          { quiet: true },
        );
      }
      if (tabs.length === 0) return;
      let first: string | null = null;
      updateSheet((current) => {
        const { activeId } = latest.current;
        const open = current.reports.find((r) => r.id === activeId);
        const waiting = open !== undefined && isBlank(open);
        const out = applySortedPool(current, tabs, {
          activeId,
          timeZone,
          now: Date.now(),
          mint,
          outlines: latest.current.outlines,
          tracks: sheetTracks(),
          zones: lakeZones(),
        });
        if (out === null) return current;
        if (waiting) first = out.firstReportId;
        // One lake's photos over several days are all this Report's to have; three lakes' aren't.
        const oneLake = new Set(tabs.map((t) => t.waterBodyId)).size === 1;
        saySorted(
          current,
          out.post,
          open !== undefined && (!waiting || oneLake) ? activeId : null,
          {
            tabs,
            added: answered.length,
            timeZone,
          },
        );
        return out.post;
      });
      if (first !== null) latest.current.onActivate(first);
    })();
  }, [poolKey, convex]);

  return <MovedNotes post={post} activeId={activeId} onActivate={onActivate} />;
}
