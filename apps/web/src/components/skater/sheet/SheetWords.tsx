import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faEllipsis,
  faLocationCrosshairs,
  faLocationDot,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type DraftPhoto,
  dropPhoto,
  POST_TITLE_MAX_CHARS,
  type PostSheet,
  reportEndMs,
  type SheetReport,
  sheetReducer,
  updateReport,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { Input } from '@/components/kit/input';
import { Textarea } from '@/components/kit/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { useAnalytics } from '@/lib/analytics';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { addSheetPhoto, sheetPhotoPreview } from '@/lib/sheetPhotos';
import { updateSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { addSheetPhotos } from './PhotoSorter';
import { releaseIfDropped } from './photoRelease';
import { useSheetPhone } from './sheetLayout';
import { useSheetSlots } from './sheetSlots';
import { WritingNudges } from './WritingNudges';

/**
 * The words and photos (5.1): the Post's title and story — the Post's, not a lake's (D186) — then
 * every photo of the day as a strip of tiles, the lake's number in the corner when the Post has
 * several, a pin when the photo is placed on the water and a hollow one when it is not, and the
 * add tile. A tile's menu (which lake, place it, this is a hazard, leave it out) is the second
 * half's (`photoTileMenu`); its corner mark is the trigger — and a new photo that needs no number
 * (an assigned one in a one-lake Post) still gets a quiet ⋯ mark, so its menu is never out of reach.
 *
 * `ph-no-capture` (D240) on the whole block: the words and photos are the author's.
 */
export function SheetWords({
  post,
  ordered,
  editing,
  activeReport,
  timeZone,
}: {
  post: PostSheet;
  ordered: readonly SheetReport[];
  editing: boolean;
  activeReport: SheetReport;
  /** The lake's, for the day the title's hint names. */
  timeZone: string;
}) {
  const story = useRef<HTMLInputElement>(null);
  useGrowingStory(story, post.body, useSheetPhone());
  return (
    <div
      data-slot="sheet-words"
      className="ph-no-capture flex flex-col gap-(--space-2_5) border-0 border-b border-solid border-line pb-(--space-5)"
    >
      <Input
        aria-label="Title"
        data-attr="sheet-title"
        placeholder={titleHint(post.reports, timeZone)}
        maxLength={POST_TITLE_MAX_CHARS}
        value={post.title}
        onChange={(e) => updateSheet((p) => ({ ...p, title: e.target.value, dirty: true }))}
        className="text-[1.0625rem] font-semibold"
      />
      {/* Board 5.1: the story is the page's writing, so it sits on the underline, as the title does. */}
      <div>
        <Textarea
          ref={story}
          variant="underline"
          aria-label="How was it?"
          data-attr="sheet-story"
          rows={3}
          className="in-data-phone:resize-none"
          placeholder="How was it? Write it the way you'd tell a friend — the chips below are for the hard numbers."
          value={post.body}
          onChange={(e) => updateSheet((p) => ({ ...p, body: e.target.value, dirty: true }))}
        />
        {/* The Post's words, so with several lakes a figure in them could be any one's. */}
        <WritingNudges
          reportId={activeReport.id}
          sheet={activeReport.sheet}
          text={post.body}
          figure={post.reports.length === 1}
          dispatch={(action) =>
            updateSheet((p) =>
              updateReport(p, activeReport.id, (r) => ({
                ...r,
                sheet: sheetReducer(r.sheet, action),
              })),
            )
          }
          field={story}
        />
      </div>
      <PhotoStrip post={post} ordered={ordered} editing={editing} activeReport={activeReport} />
    </div>
  );
}

/**
 * How a title usually goes, in this Post's own lake and day: another lake's name there reads as a
 * title already filled in, and wrong. Several lakes share the one title, so none of them is named.
 */
export function titleHint(reports: readonly SheetReport[], timeZone: string): string {
  const [report] = reports;
  if (report?.bodyName === undefined || reports.length > 1) return 'Title — the lake and the day';
  const endMs = reportEndMs(report);
  const day =
    endMs === undefined
      ? ''
      : ` ${new Intl.DateTimeFormat('en-US', { timeZone, month: 'numeric', day: 'numeric' }).format(endMs)}`;
  return `Title — ${report.bodyName}${day}`;
}

/**
 * On a phone the story is as tall as what's written, so it scrolls with the sheet: a box of three
 * lines scrolling inside a scrolling page is one a thumb keeps catching, and it can't be dragged
 * taller there. Measured rather than `field-sizing`, which many of the phones out there don't have.
 */
function useGrowingStory(
  field: RefObject<HTMLInputElement | null>,
  text: string,
  on: boolean,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words are what change its height.
  useLayoutEffect(() => {
    const box = field.current;
    if (!on || box === null) return;
    box.style.height = 'auto';
    // The rule under it is part of the box and not of what scrolls in it.
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
    return () => {
      box.style.height = '';
    };
  }, [field, text, on]);
}

export interface Tile {
  photo: DraftPhoto;
  reportId: string | null;
  /** The tab's number, when the photo is on a Report. */
  n: number | null;
  preview: string | null;
  /** On the published Report already (an edit's kept photo). */
  kept: boolean;
  /**
   * A kept photo the read answered without — one a moderator took down. The sheet keeps its id (the
   * server keeps it on the Report whatever an edit sends) and draws a quiet placeholder in its place,
   * with nothing to press.
   */
  withheld: boolean;
}

function PhotoStrip({
  post,
  ordered,
  editing,
  activeReport,
}: {
  post: PostSheet;
  ordered: readonly SheetReport[];
  editing: boolean;
  activeReport: SheetReport;
}) {
  const outlines = useBodyOutlines();
  // The Remove control's hint is a hover's; on a phone the line is printed.
  const phone = useSheetPhone();
  const { photoTileMenu, googlePhotos } = useSheetSlots();
  const { capture } = useAnalytics();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An edit's kept photos, by the Report — `photos.getUrls` takes the Report, and on the edit door
  // the sheet's Report id *is* the published one's.
  const keptUrls = useQuery(
    api.photos.getUrls,
    useSignedInArgs(
      editing && activeReport.keptPhotoIds.length > 0
        ? { reportId: activeReport.id as Id<'reports'> }
        : 'skip',
    ),
  );

  const many = post.reports.length > 1;
  const alongTrack = post.reports.some((r) =>
    r.photos.some((p) => p.placeOnMap && p.placement === 'track'),
  );
  const tiles: Tile[] = [
    ...ordered.flatMap((r, i) => [
      ...r.keptPhotoIds.map((id) => {
        const found = keptUrls?.find((k) => k.photoId === id);
        return {
          photo: { id, fullUri: '', thumbUri: '', placeOnMap: false } as DraftPhoto,
          reportId: r.id,
          n: i + 1,
          preview: found?.thumbUrl ?? null,
          kept: true,
          // Only once the read has answered: while it loads, every kept tile waits blank.
          withheld: keptUrls !== undefined && found === undefined,
        };
      }),
      ...r.photos.map((photo) => ({
        photo,
        reportId: r.id,
        n: i + 1,
        preview: sheetPhotoPreview(photo.id),
        kept: false,
        withheld: false,
      })),
    ]),
    ...(post.photos ?? []).map((photo) => ({
      photo,
      reportId: null,
      n: null,
      preview: sheetPhotoPreview(photo.id),
      kept: false,
      withheld: false,
    })),
  ];

  const add = async (files: File[]) => {
    const picked = files.filter((f) => f.type.startsWith('image/') || f.type === '');
    if (picked.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      const drafts = await Promise.all(picked.map(addSheetPhoto));
      if (editing) {
        // An edit's new photos go on its one Report and upload with the save.
        updateSheet((p) =>
          updateReport(p, activeReport.id, (r) => ({ ...r, photos: [...r.photos, ...drafts] })),
        );
      } else {
        addSheetPhotos(drafts, outlines);
      }
      capture('report_photos_added', { source: 'device', count: drafts.length });
    } catch {
      setError("Couldn't read one of those images — try a different file.");
    } finally {
      setBusy(false);
    }
  };

  const remove = (tile: Tile) => {
    if (tile.kept) {
      updateSheet((p) =>
        updateReport(p, tile.reportId ?? activeReport.id, (r) => ({
          ...r,
          keptPhotoIds: r.keptPhotoIds.filter((id) => id !== tile.photo.id),
        })),
      );
      return;
    }
    // Wherever it sits — a Report or the Post's pool — and its blob only once the sheet let it go:
    // a sheet that refuses the change (a Post on its way, or already sent) keeps the photo, and the
    // photo keeps its file.
    updateSheet((p) => dropPhoto(p, tile.photo.id));
    releaseIfDropped(tile.photo.id);
  };

  return (
    <div className="flex flex-col gap-(--space-2)">
      <div data-slot="photo-strip" className="flex flex-wrap items-center gap-(--space-1_5)">
        {tiles.map((tile) => (
          <PhotoTile
            key={tile.photo.id}
            tile={tile}
            many={many}
            editing={editing}
            onRemove={() => remove(tile)}
            menu={
              photoTileMenu !== undefined && !tile.kept
                ? (trigger) =>
                    photoTileMenu({ photo: tile.photo, reportId: tile.reportId, trigger })
                : null
            }
          />
        ))}
        <button
          type="button"
          aria-label="Add photos"
          data-attr="sheet-add-photos"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="flex size-15.5 cursor-pointer items-center justify-center rounded-control border border-dashed border-line2 bg-transparent text-fg2 outline-none hover:text-fg focus-visible:shadow-focus disabled:cursor-progress"
        >
          <FontAwesomeIcon icon={faPlus} />
        </button>
        {!editing && googlePhotos !== undefined
          ? googlePhotos({
              disabled: busy,
              onPhotos: (drafts) => addSheetPhotos(drafts, outlines),
            })
          : null}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-label="Photos to add"
          onChange={(e) => {
            void add(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      {phone && editing && tiles.some((t) => t.kept && !t.withheld) ? (
        <p className="m-0 text-assist text-fg3">{REMOVE_PHOTO_HINT}</p>
      ) : null}
      {alongTrack ? (
        <p data-slot="photo-track-hint" className="m-0 text-assist text-fg3">
          {TRACK_PLACED_HINT}
        </p>
      ) : null}
      {error ? <p className="m-0 text-assist text-warn">{error}</p> : null}
    </div>
  );
}

/**
 * Said under the photos when the track placed one (D478): where it went, that it is worth a look,
 * and how to change it. A draft for the founder's copy pass (2026-12-19).
 */
export const TRACK_PLACED_HINT =
  'Some photos were placed where your track was when you took them. Check they’re in the right spot. Open a photo’s menu to move one or take it off the map.';

/**
 * The Remove control's hint, true from the author's side whichever photo it is: an ordinary photo
 * leaves the report on save; one a flag or a decision holds is withdrawn instead — kept attached,
 * hidden from everyone but staff — and reads *Not shown* to its author. Either way it isn't shown
 * with the report, and nothing says staff acted.
 */
export const REMOVE_PHOTO_HINT = 'A photo you remove isn’t shown with the report once you save.';

/** A kept photo the read no longer serves (invented words, for the founder's look). */
const WITHHELD = 'Not shown';
const WITHHELD_LABEL = 'A photo that isn’t shown with this report; it stays with it';

/** Exported for its story: what shows on a tile without a hover is only true in a browser. */
export function PhotoTile({
  tile,
  many,
  editing,
  onRemove,
  menu,
}: {
  tile: Tile;
  many: boolean;
  editing: boolean;
  onRemove: () => void;
  /** The tile's menu around its corner mark; `null` when the tile has none (a kept photo). */
  menu: ((trigger: ReactNode) => ReactNode) | null;
}) {
  const unassigned = tile.reportId === null && tile.photo.attachTo === undefined;
  const placed = tile.photo.placeOnMap;
  const mark = unassigned ? '?' : many && tile.n !== null ? String(tile.n) : null;
  const markClass =
    'absolute top-1 left-1 h-3.5 min-w-3.5 px-0.5 text-center font-(family-name:--family-mono) text-[0.5625rem] leading-3.5';
  return (
    <div
      data-slot="photo-tile"
      data-unassigned={unassigned ? '' : undefined}
      className={cn(
        'group/tile relative size-15.5 overflow-hidden rounded-control border border-solid bg-raise',
        unassigned ? 'border-warn' : 'border-line',
      )}
    >
      {tile.withheld ? (
        <span
          role="img"
          aria-label={WITHHELD_LABEL}
          title={WITHHELD_LABEL}
          data-slot="photo-tile-withheld"
          className="flex size-full items-center justify-center text-center text-assist text-fg3"
        >
          {WITHHELD}
        </span>
      ) : tile.preview ? (
        <img src={tile.preview} alt="" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-center text-assist text-fg3">
          {tile.kept ? '' : 'Re-add'}
        </span>
      )}
      {mark !== null
        ? (menu ?? ((t: ReactNode) => t))(
            <span
              data-slot="photo-tile-mark"
              className={cn(
                markClass,
                unassigned ? 'border border-dashed border-warn text-warn' : 'bg-fg1 text-bg',
              )}
            >
              {mark}
            </span>,
          )
        : menu !== null
          ? // No number to show, but the menu still has to be reachable: a quiet mark opens it.
            menu(
              <span data-slot="photo-tile-mark" className={cn(markClass, 'bg-bg/80 text-fg1')}>
                <FontAwesomeIcon icon={faEllipsis} />
              </span>,
            )
          : null}
      {tile.kept ? null : (
        <span
          role="img"
          aria-label={
            !placed
              ? 'Not placed on the lake'
              : tile.photo.placement === 'track'
                ? 'Placed on the lake from your track'
                : 'Placed on the lake'
          }
          className={cn(
            'absolute right-1 bottom-1 text-[0.625rem]',
            placed ? 'text-acc' : 'text-fg3',
          )}
        >
          <FontAwesomeIcon icon={placed ? faLocationDot : faLocationCrosshairs} />
        </span>
      )}
      {editing && !tile.withheld ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label="Remove this photo"
                data-attr="sheet-photo-remove"
                onClick={onRemove}
                className="absolute top-1 right-1 flex size-4 cursor-pointer items-center justify-center border-0 bg-bg/80 text-fg1 opacity-0 outline-none group-hover/tile:opacity-100 focus-visible:opacity-100 focus-visible:shadow-focus pointer-coarse:size-7 pointer-coarse:opacity-100 in-data-phone:size-7 in-data-phone:opacity-100"
              >
                <FontAwesomeIcon icon={faXmark} />
              </button>
            }
          />
          <TooltipContent>{REMOVE_PHOTO_HINT}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
