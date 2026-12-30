import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCamera, faImage, faMagnifyingGlass, faRoute } from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { type ReactNode, type Ref, useRef, useState } from 'react';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { WATCH_CARD_WORDS } from '@/lib/watchWords';
import { INK_PRIMARY } from '../styles';
import { useSheetPhone } from './sheetLayout';
import type { TakesFiles } from './sheetSlots';

/** The step's heading, for everyone. The Report's tab still asks *Which lake?*. */
const QUICK_START = 'Quick start';

/**
 * The *Which lake?* step (5.2/5.3, 5.17), headed **Quick start** for everyone: until a Report has its
 * lake, the instrument is three ways to answer it, each its own card: two from what the author
 * already has, and a search under them (on a phone, over them). A second Report's page says which one
 * it is (*Report 2*) over the heading.
 *
 * - **From your devices** — the `watch` slot fills the card (a connected watch's skates, the prompt to
 *   connect one, or that it's coming soon). The GPX import is the card's own foot, not the slot's, so
 *   a file being read there is never interrupted by the watch's state changing above it. A file
 *   dropped anywhere on the card is the import's, since the card looks like one place to drop it. It sits
 *   behind the `gpx-import` flag (D239, D240): flag off, it stands inert and says so.
 * - **From your photos** — a photo taken on the water picks its lake (the sort is the second
 *   half's); today the photos land on the Post and the lake is still asked.
 * - **From a search** — the lake by its name, for when neither has it: the full width, under both. On
 *   a phone it comes first: stacked, the other two would put it below the screen's edge.
 *
 * Side by side, the first two take what the search's card leaves, up to two thirds of the pane's
 * height (Review 4), and never less than what they hold needs. Their height is the pane's alone, so
 * it stays put when the search finds something: its card grows downward and the pane scrolls. Where
 * the pane is too narrow for two (a phone, a tablet), all three stack, each as tall as it needs.
 * Props only; `ReportSheet` wires it.
 */
export function WhichLakeCards({
  ordinal,
  gpxEnabled,
  gpx,
  photosBusy,
  onPhotos,
  photosAdded = [],
  googlePhotos,
  search,
  watch,
  headingId,
}: {
  /** 1 for the Post's first Report, 2+ for another ("Report 2"). */
  ordinal: number;
  /** The `gpx-import` flag. */
  gpxEnabled: boolean;
  /**
   * The GPX import flow, when the flag is on and the flow is mounted: given its row's words, and a ref
   * to hand the import back in, for the card to pass on what's dropped anywhere on it.
   */
  gpx?: (lead: ReactNode, takesFiles: Ref<TakesFiles>) => ReactNode;
  photosBusy: boolean;
  onPhotos: (files: File[]) => void;
  /** The photos already added, which named no lake: a phone's card says they're in, and what's next. */
  photosAdded?: readonly AddedPhoto[];
  /** The Google Photos button, when mounted. */
  googlePhotos?: ReactNode;
  /** The lake search, the third card's body. */
  search: ReactNode;
  /** The heading's id, so the pane around it can take its name from it. */
  headingId?: string;
  /** What fills the first card, when the slot is mounted. */
  watch?: ReactNode;
}) {
  const phone = useSheetPhone();
  const root = useRef<HTMLDivElement>(null);
  const takesTrack = useRef<TakesFiles>(null);
  const gpxTaken = gpxEnabled && gpx !== undefined;
  const toSearch = () => {
    const field = root.current?.querySelector<HTMLElement>('[data-attr="which-lake-search"]');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: 'center' });
  };
  const words = (
    <>
      <FontAwesomeIcon icon={faRoute} className="shrink-0 text-fg2" />
      {/* The words keep a reading width; on a narrow card the button drops beneath them. */}
      <span className="flex min-w-0 flex-1 basis-40 flex-col text-assist leading-body text-fg2">
        <span>{WATCH_CARD_WORDS.otherDevice}</span>
        {/* Nothing to drop a file with on a phone: the button beside it says the rest. */}
        <span className="in-data-phone:hidden">{WATCH_CARD_WORDS.dropGpx}</span>
      </span>
    </>
  );
  const gpxFoot = (
    <div
      data-slot="watch-other-device"
      data-mount="gpx-import"
      className="border-0 border-t border-solid border-line pt-(--space-3)"
    >
      {gpxTaken ? (
        gpx(words, takesTrack)
      ) : (
        <div className="flex flex-wrap items-center gap-(--space-2)">
          {words}
          {gpxEnabled ? (
            <Button size="sm" disabled data-attr="gpx-choose" className="ml-auto">
              <FontAwesomeIcon icon={faPlus} />
              Choose a file
            </Button>
          ) : (
            <Badge variant="outline" className="ml-auto">
              Coming soon
            </Badge>
          )}
        </div>
      )}
    </div>
  );
  // 18rem is the heading, the search's card at rest and the gaps between; the least the two need is
  // the watch prompt over the GPX line, which is less as they widen: the card's own line stops
  // wrapping, then the GPX button joins its words.
  const fromWhatYouHave = (
    <div
      key="has"
      className="grid shrink-0 grid-cols-1 gap-(--space-6) in-data-phone:gap-(--space-3) @min-[40rem]/which-lake:h-[min(66.67%,100%-18rem)] @min-[40rem]/which-lake:min-h-[22.875rem] @min-[46rem]/which-lake:min-h-[21.875rem] @min-[50rem]/which-lake:min-h-[19.375rem] @min-[40rem]/which-lake:grid-cols-2"
    >
      <Card
        icon={faRoute}
        title={WATCH_CARD_WORDS.title}
        sub={WATCH_CARD_WORDS.sub}
        foot={gpxFoot}
        {...(gpxTaken ? { onFiles: (files) => takesTrack.current?.(files) } : {})}
      >
        {watch}
      </Card>
      <Card icon={faCamera} title="From your photos" sub="Detects the lake and time if available">
        <PhotoDrop
          busy={photosBusy}
          onPhotos={onPhotos}
          googlePhotos={googlePhotos}
          // Beside the sheet's own words a laptop shows them land; on a phone those are far below.
          {...(phone && photosAdded.length > 0
            ? { added: <PhotosAdded photos={photosAdded} onNext={toSearch} /> }
            : {})}
        />
      </Card>
    </div>
  );
  const fromASearch = (
    <Card
      key="search"
      icon={faMagnifyingGlass}
      title="From a search"
      sub="Find any lake we track by name"
      className="shrink-0"
    >
      <div className="border-0 border-t border-solid border-line pt-(--space-3)">{search}</div>
    </Card>
  );
  return (
    <div
      ref={root}
      data-slot="which-lake"
      className="@container/which-lake relative flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-(--space-8) pt-(--space-6) pb-(--space-8) in-data-phone:gap-(--space-3) in-data-phone:px-(--space-4) in-data-phone:pt-(--space-4_5) in-data-phone:pb-(--space-3_5)"
    >
      <div className="flex flex-col gap-(--space-2_5)">
        {ordinal > 1 ? (
          <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
            {`Report ${ordinal}`}
          </span>
        ) : null}
        <h2
          id={headingId}
          className="m-0 text-disp-lg leading-none font-semibold tracking-kick text-fg uppercase in-data-phone:text-disp"
        >
          {QUICK_START}
        </h2>
      </div>
      {/* The document's own order, not CSS's, so a keyboard and a screen reader meet the cards as
          they're seen. Keyed, so a window crossing the width moves them and keeps what they hold. */}
      {phone ? [fromASearch, fromWhatYouHave] : [fromWhatYouHave, fromASearch]}
    </div>
  );
}

/**
 * One of *Which lake?*'s cards: its icon square, its title and line, its body, its foot. With `onFiles`
 * a file can be dropped anywhere on it.
 */
function Card({
  icon,
  title,
  sub,
  children,
  foot,
  className,
  onFiles,
}: {
  icon: typeof faRoute;
  title: string;
  sub: string;
  children?: ReactNode;
  foot?: ReactNode;
  className?: string;
  onFiles?: TakesFiles;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <section
      aria-label={title}
      data-dragging={dragging ? '' : undefined}
      className={cn(
        'flex min-h-0 flex-col gap-(--space-4) border border-solid border-line2 p-(--space-5)',
        dragging && 'bg-lift-05',
        className,
      )}
      {...(onFiles !== undefined
        ? {
            onDragOver: (e) => {
              e.preventDefault();
              setDragging(true);
            },
            // Heard from everything on the card as the file crosses it: only off the card is it gone.
            onDragLeave: (e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            },
            onDrop: (e) => {
              e.preventDefault();
              setDragging(false);
              onFiles(Array.from(e.dataTransfer.files));
            },
          }
        : {})}
    >
      <div className="flex items-start gap-(--space-3_5)">
        <span className="flex size-9 shrink-0 items-center justify-center bg-fg1 text-bg">
          <FontAwesomeIcon icon={icon} />
        </span>
        <div className="flex flex-col gap-(--space-1)">
          <h3 className="m-0 text-kick leading-none font-semibold tracking-head text-fg uppercase">
            {title}
          </h3>
          <p className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">{sub}</p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {foot}
    </section>
  );
}

/** A photo as the card shows it: what it is, and its picture once there is one. */
export interface AddedPhoto {
  id: string;
  preview: string | null;
}
/** How many of them the card pictures: one row on the narrowest phone, a count after it. */
const SHOWN = 3;

/** The photos are in, and the lake is still to say. */
function PhotosAdded({ photos, onNext }: { photos: readonly AddedPhoto[]; onNext: () => void }) {
  const more = photos.length - SHOWN;
  return (
    <div data-slot="photos-added" className="flex flex-col items-center gap-(--space-3)">
      <div aria-hidden="true" className="ph-no-capture flex items-center gap-(--space-1_5)">
        {photos.slice(0, SHOWN).map(({ id, preview }) => (
          <span
            key={id}
            className="flex size-12 items-center justify-center overflow-hidden rounded-control border border-solid border-line2 bg-raise text-fg2"
          >
            {preview === null ? (
              <FontAwesomeIcon icon={faImage} />
            ) : (
              <img src={preview} alt="" className="block size-full object-cover" />
            )}
          </span>
        ))}
        {more > 0 ? (
          <span className="font-(family-name:--family-mono) text-mono-sm text-fg2">+{more}</span>
        ) : null}
      </div>
      <p role="status" className="m-0 flex flex-col gap-(--space-1) text-row text-fg">
        <span className="font-medium">
          {photos.length === 1 ? '1 photo added' : `${photos.length} photos added`}
        </span>
        <span className="text-assist text-fg2">Next, find the lake by name.</span>
      </p>
      <Button
        size="sm"
        variant="primary"
        className={INK_PRIMARY}
        data-attr="which-lake-photos-next"
        onClick={onNext}
      >
        Find the lake
      </Button>
    </div>
  );
}

function Drop({
  icon,
  title,
  added,
  children,
  mount,
  dragging = false,
  ...handlers
}: {
  icon: typeof faRoute;
  title: ReactNode;
  /** What was added, in place of the icon and the title. */
  added?: ReactNode;
  children: ReactNode;
  mount: string;
  dragging?: boolean;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent) => void;
}) {
  return (
    <div
      data-mount={mount}
      data-dragging={dragging ? '' : undefined}
      className={cn(
        'flex min-h-0 flex-1 flex-col items-center justify-center gap-(--space-3) border border-dashed border-line2 p-(--space-6) text-center',
        dragging && 'bg-lift-05',
      )}
      {...handlers}
    >
      {added ?? (
        <>
          <FontAwesomeIcon icon={icon} className="text-2xl text-fg2" />
          <span className="text-row font-medium text-fg">{title}</span>
        </>
      )}
      <div className="flex flex-wrap justify-center gap-(--space-2)">{children}</div>
    </div>
  );
}

function PhotoDrop({
  busy,
  onPhotos,
  googlePhotos,
  added,
}: {
  busy: boolean;
  onPhotos: (files: File[]) => void;
  googlePhotos?: ReactNode;
  added?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <Drop
      icon={faImage}
      title={
        <>
          <span className="in-data-phone:hidden">Drop photos from the day</span>
          <span className="not-in-data-phone:hidden">Add photos from the day</span>
        </>
      }
      mount="photos"
      added={added}
      dragging={dragging}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        onPhotos(Array.from(e.dataTransfer.files));
      }}
    >
      <Button
        size="sm"
        loading={busy}
        data-attr="which-lake-photos"
        onClick={() => inputRef.current?.click()}
      >
        <FontAwesomeIcon icon={faPlus} />
        {added === undefined ? 'Photos' : 'More photos'}
      </Button>
      {googlePhotos}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Photos from the day"
        onChange={(e) => {
          onPhotos(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </Drop>
  );
}
