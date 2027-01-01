import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTriangleExclamation } from '@fortawesome/sharp-regular-svg-icons';
import type { DraftPhoto } from '@skating/core';
import { createContext, type ReactNode, type Ref, useContext, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { useAnalytics } from '@/lib/analytics';

/**
 * The report sheet's mount points (B03 §5): the flows the sheet's second half brings (agent K),
 * each a render prop the sheet calls where the flow belongs. The sheet core draws the affordance and
 * owns the open/closed state; a missing slot leaves the affordance inert, never a dead end.
 *
 * Provide them once, above the sheet, with `SheetSlotsProvider`.
 */

/** 5.10.1 — Report a hazard, stacked inside the report (covers the report's header). */
export interface StackedHazardSlotProps {
  waterBodyId: string;
  /** The Report whose Hazards section opened it — the new hazard is offered back to it. */
  reportId: string;
  /** The sheet's own element: portal the stacked sheet here so it stacks *inside* the report. */
  container: HTMLElement | null;
  /** The flow closed (posted or not). One Esc: the stacked sheet takes it while it is open. */
  onClose: () => void;
}

/** What a card does with the files dropped on it. */
export type TakesFiles = (files: readonly File[]) => void;

/** 5.2 — the GPX card's import flow (flag `gpx-import` on). */
export interface GpxImportSlotProps {
  /** The Report the track seeds (its lake, day and times). */
  reportId: string;
  /** The import seeded the report; the card gives way to the instrument. */
  onImported: () => void;
  /**
   * Where it sits: `drop` — the *Which lake?* card's drop zone, before the Report has a lake; `link`
   * — *Add your GPS track* on the instrument, once it has one (board 5.1's map key).
   */
  variant?: 'drop' | 'link';
  /** `drop`: what the row says before its button, so that a file dropped on the words lands too. */
  lead?: ReactNode;
  /** `drop`: handed the import itself, for the whole card to be somewhere a file can be dropped. */
  takesFiles?: Ref<TakesFiles>;
  /** The lake's zone, for naming a track's day against the Report's (the sheet's clock rule). */
  timeZone?: string;
}

/**
 * A connected watch's skates. `card` fills *Which lake?*'s first card, with the prompt to connect one,
 * or that it's coming soon, for someone who hasn't; the card itself, and the GPX import at its foot,
 * are the page's. `link` sits beside *Add your GPS track* once the Report has its lake, and is
 * nothing for someone with no skate to add.
 */
export interface WatchSkatesSlotProps {
  /** The Report a picked skate goes on, when it fits there. */
  reportId: string;
  variant?: 'card' | 'link';
  /** The lake's zone, for telling a skate's day from the Report's. */
  timeZone?: string;
}

/** 5.19 — a photo tile's menu (which lake, place it, this is a hazard, leave it out). */
export interface PhotoTileMenuSlotProps {
  photo: DraftPhoto;
  /** The Report the photo is on, or `null` for the Post's pool. */
  reportId: string | null;
  /** The tile's corner mark, to render as the menu's trigger. */
  trigger: ReactNode;
}

/** 5.21 — Google Photos: hands the picked photos back as drafts. */
export interface GooglePhotosSlotProps {
  disabled: boolean;
  onPhotos: (drafts: DraftPhoto[]) => void;
}

/** 5.16/5.17 — *Another report*: the same lake at another time, or a different lake. */
export interface AnotherReportSlotProps {
  /** The Report on screen — "the same lake, another time" is its lake. */
  activeReportId: string;
  /** A Report was added: the sheet opens its tab. */
  onAdded: (reportId: string) => void;
  /**
   * How its button draws: `tab` — the last of the lakes' tabs; on a phone `icon`, a plus held at the
   * end of their row, or `button`, under the questions of a post that has one lake and so no row.
   */
  variant?: 'tab' | 'icon' | 'button';
  /** The post's count is noted beside it (`LimitNote`), and a tablet has no width for both's words. */
  besideNote?: boolean;
}

export interface SheetSlots {
  anotherReport?: (props: AnotherReportSlotProps) => ReactNode;
  stackedHazard?: (props: StackedHazardSlotProps) => ReactNode;
  gpxImport?: (props: GpxImportSlotProps) => ReactNode;
  photoTileMenu?: (props: PhotoTileMenuSlotProps) => ReactNode;
  googlePhotos?: (props: GooglePhotosSlotProps) => ReactNode;
  watchSkates?: (props: WatchSkatesSlotProps) => ReactNode;
}

const SheetSlotsContext = createContext<SheetSlots>({});
/** The sheet's element, for a stacked flow to portal into. */
const SheetContainerContext = createContext<HTMLElement | null>(null);

export const SheetSlotsProvider = SheetSlotsContext.Provider;
export const SheetContainerProvider = SheetContainerContext.Provider;

export function useSheetSlots(): SheetSlots {
  return useContext(SheetSlotsContext);
}

export function useSheetContainer(): HTMLElement | null {
  return useContext(SheetContainerContext);
}

/**
 * Hazards' *Report a new hazard* (5.10): opens the hazard flow stacked over the report, which stays
 * as it is behind it. Records `hazard_flow_started` from the report sheet — the opener knows the
 * entry; the flow does not.
 *
 * With one begun there already, the form opens on that one: `resume` has the button say so.
 */
export function ReportHazardButton({
  waterBodyId,
  reportId,
  resume = false,
}: {
  waterBodyId: string;
  reportId: string;
  resume?: boolean;
}) {
  const { stackedHazard } = useSheetSlots();
  const container = useSheetContainer();
  const { capture } = useAnalytics();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="sm"
              data-attr="report-hazard"
              data-mount="stacked-hazard"
              disabled={stackedHazard === undefined}
              className="self-start"
              onClick={() => {
                capture('hazard_flow_started', { entry: 'report_sheet' });
                setOpen(true);
              }}
            >
              <FontAwesomeIcon icon={faTriangleExclamation} />
              {resume ? 'Finish it' : 'Report a new hazard'}
            </Button>
          }
        />
        <TooltipContent>
          Opens the hazard form over this report; the report stays as it is.
        </TooltipContent>
      </Tooltip>
      {open && stackedHazard
        ? stackedHazard({ waterBodyId, reportId, container, onClose: () => setOpen(false) })
        : null}
    </>
  );
}
