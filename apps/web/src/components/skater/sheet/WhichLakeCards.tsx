import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCamera, faImage, faMagnifyingGlass, faRoute } from '@fortawesome/sharp-light-svg-icons';
import { faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { type ReactNode, useRef, useState } from 'react';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { WATCH_CARD_WORDS } from '@/lib/watchWords';

/** The step's heading, for everyone. The Report's tab still asks *Which lake?*. */
const QUICK_START = 'Quick start';

/**
 * The *Which lake?* step (5.2/5.3, 5.17), headed **Quick start** for everyone: until a Report has its
 * lake, the instrument is three ways to answer it, each its own card: two from what the author
 * already has, and a search under them. A second Report's page says which one it is (*Report 2*) over the heading.
 *
 * - **From your devices** — the `watch` slot fills the card (a connected watch's skates, the prompt to
 *   connect one, or that it's coming soon). The GPX import is the card's own foot, not the slot's, so
 *   a file being read there is never interrupted by the watch's state changing above it. It sits
 *   behind the `gpx-import` flag (D239, D240): flag off, it stands inert and says so.
 * - **From your photos** — a photo taken on the water picks its lake (the sort is the second
 *   half's); today the photos land on the Post and the lake is still asked.
 * - **From a search** — the lake by its name, for when neither has it: the full width, under both.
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
  googlePhotos,
  search,
  accident,
  watch,
  headingId,
}: {
  /** 1 for the Post's first Report, 2+ for another ("Report 2"). */
  ordinal: number;
  /** The `gpx-import` flag. */
  gpxEnabled: boolean;
  /** The GPX import flow, when the flag is on and the flow is mounted: given its row's words. */
  gpx?: (lead: ReactNode) => ReactNode;
  photosBusy: boolean;
  onPhotos: (files: File[]) => void;
  /** The Google Photos button, when mounted. */
  googlePhotos?: ReactNode;
  /** The lake search, the third card's body. */
  search: ReactNode;
  /**
   * *Someone went through the ice*, the pane's foot: the general door's way to that section. The
   * cards scroll above it, so it's in view however short the window is.
   */
  accident?: ReactNode;
  /** The heading's id, so the pane around it can take its name from it. */
  headingId?: string;
  /** What fills the first card, when the slot is mounted. */
  watch?: ReactNode;
}) {
  const words = (
    <>
      <FontAwesomeIcon icon={faRoute} className="shrink-0 text-fg2" />
      {/* The words keep a reading width; on a narrow card the button drops beneath them. */}
      <span className="flex min-w-0 flex-1 basis-40 flex-col text-assist leading-body text-fg2">
        <span>{WATCH_CARD_WORDS.otherDevice}</span>
        <span>{WATCH_CARD_WORDS.dropGpx}</span>
      </span>
    </>
  );
  const gpxFoot = (
    <div
      data-slot="watch-other-device"
      data-mount="gpx-import"
      className="border-0 border-t border-solid border-line pt-(--space-3)"
    >
      {gpxEnabled && gpx !== undefined ? (
        gpx(words)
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
  const cards = (
    <div
      data-slot="which-lake"
      className="@container/which-lake flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-(--space-8) pt-(--space-6) pb-(--space-6) max-md:gap-(--space-3) max-md:px-(--space-4) max-md:pt-(--space-4_5) max-md:pb-(--space-3_5) md:[@media(max-height:46rem)]:gap-(--space-4) md:[@media(max-height:46rem)]:py-(--space-4)"
    >
      <div className="flex flex-col gap-(--space-2_5)">
        {ordinal > 1 ? (
          <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
            {`Report ${ordinal}`}
          </span>
        ) : null}
        <h2
          id={headingId}
          className="m-0 text-disp-lg leading-none font-semibold tracking-kick text-fg uppercase max-md:text-disp"
        >
          {QUICK_START}
        </h2>
      </div>
      {/* 15rem is the heading, the search's card at rest and the gaps between; the least the
          two need is the watch prompt over the GPX line, which is less as they widen: the
          card's own line stops wrapping, then the GPX button joins its words. */}
      <div className="grid shrink-0 grid-cols-1 gap-(--space-6) max-md:gap-(--space-3) @min-[40rem]/which-lake:h-[min(66.67%,100%-15rem)] @min-[40rem]/which-lake:min-h-[22.875rem] @min-[46rem]/which-lake:min-h-[21.875rem] @min-[50rem]/which-lake:min-h-[19.375rem] @min-[40rem]/which-lake:grid-cols-2">
        <Card
          icon={faRoute}
          title={WATCH_CARD_WORDS.title}
          sub={WATCH_CARD_WORDS.sub}
          foot={gpxFoot}
        >
          {watch}
        </Card>
        <Card icon={faCamera} title="From your photos" sub="Detects the lake and time if available">
          <PhotoDrop busy={photosBusy} onPhotos={onPhotos} googlePhotos={googlePhotos} />
        </Card>
      </div>
      <Card
        icon={faMagnifyingGlass}
        title="From a search"
        sub="Find any lake we track by name"
        className="shrink-0"
      >
        <div className="border-0 border-t border-solid border-line pt-(--space-3)">{search}</div>
      </Card>
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {cards}
      {accident == null ? null : (
        <div
          data-slot="which-lake-foot"
          className="shrink-0 border-0 border-t border-solid border-line px-(--space-8) py-(--space-2) max-md:px-(--space-4)"
        >
          {accident}
        </div>
      )}
    </div>
  );
}

/** One of *Which lake?*'s cards: its icon square, its title and line, its body, its foot. */
function Card({
  icon,
  title,
  sub,
  children,
  foot,
  className,
}: {
  icon: typeof faRoute;
  title: string;
  sub: string;
  children?: ReactNode;
  foot?: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-h-0 flex-col gap-(--space-4) border border-solid border-line2 p-(--space-5)',
        className,
      )}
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

function Drop({
  icon,
  title,
  children,
  mount,
  dragging = false,
  ...handlers
}: {
  icon: typeof faRoute;
  title: string;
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
      <FontAwesomeIcon icon={icon} className="text-2xl text-fg2" />
      <span className="text-row font-medium text-fg">{title}</span>
      <div className="flex flex-wrap justify-center gap-(--space-2)">{children}</div>
    </div>
  );
}

function PhotoDrop({
  busy,
  onPhotos,
  googlePhotos,
}: {
  busy: boolean;
  onPhotos: (files: File[]) => void;
  googlePhotos?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <Drop
      icon={faImage}
      title="Drop photos from the day"
      mount="photos"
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
        Photos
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
