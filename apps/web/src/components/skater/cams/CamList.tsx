import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import type { LakeOutline } from './CamDrawing';
import { CAM_ROW, CamRow } from './CamRow';
import { CamsBody, CamsHead } from './CamViewer';
import { SuggestCamButton } from './suggest/SuggestCamButton';
import type { LakeCamView } from './useLakeCams';

export interface CamListProps {
  /** The ones to list: all of the lake's, or those standing on one spot. */
  cams: readonly LakeCamView[];
  lakeName: string;
  outline: LakeOutline | null;
  now: number;
  phone?: boolean;
  /** Where a row goes. */
  linkTo: (cam: LakeCamView) => React.ComponentProps<'a'>;
  /** Given for one spot's: how many the lake has, and the way to them. */
  all?: { total: number; onAll: () => void };
  /** Opens the form for a camera we don't have. Absent for somebody who can't send one. */
  onSuggest?: (() => void) | undefined;
  onClose: () => void;
}

/** A lake with many (board 2.1): each camera, what it last saw, and how old that is. */
export function CamList({
  cams,
  lakeName,
  outline,
  now,
  phone = false,
  linkTo,
  all,
  onSuggest,
  onClose,
}: CamListProps) {
  return (
    <>
      <CamsHead phone={phone} onClose={onClose}>
        <span className="me-(--space-1_5) min-w-0 truncate ps-(--space-3) font-(family-name:--family-mono) text-mono-sm text-fg2">
          {cams.length} {all ? 'here' : `on ${lakeName}`}
        </span>
      </CamsHead>
      <CamsBody>
        <ul className="m-0 flex list-none flex-col border-0 border-t border-solid border-line p-0">
          {cams.map((cam) => (
            <li
              key={cam._id}
              className="border-0 border-b border-dotted border-line2 mx-(--space-4) last:border-b-0 max-md:mx-(--space-5)"
            >
              <a
                {...linkTo(cam)}
                data-attr="cams-open"
                className={cn(CAM_ROW, '-mx-(--space-4) max-md:-mx-(--space-5)')}
              >
                <CamRow cam={cam} outline={outline} now={now} />
              </a>
            </li>
          ))}
        </ul>
      </CamsBody>
      {(all !== undefined || onSuggest !== undefined) && (
        <div className="flex shrink-0 flex-wrap gap-(--space-2_5) border-0 border-t border-solid border-line px-(--space-4) py-(--space-2_5) max-md:px-(--space-5)">
          {all && (
            <Button size="sm" data-attr="cams-all" onClick={all.onAll}>
              See all {all.total}
            </Button>
          )}
          {onSuggest !== undefined && <SuggestCamButton another onOpen={onSuggest} />}
        </div>
      )}
    </>
  );
}
