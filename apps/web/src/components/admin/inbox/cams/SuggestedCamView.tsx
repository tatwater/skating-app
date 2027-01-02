import { type ReactNode, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { DisplayWord } from '@/components/kit/display-word';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';
import { type CamDraft, kindOf } from '../../body/tabs/cams/camDraft';
import { PressToPlay } from '../../cams/CamPicture';
import type { CamPlaceMapProps } from '../../cams/placing/CamPlaceMap';
import { Turning } from '../../cams/placing/PlacingView';
import { type LakeOutline, placeFrame } from '../../cams/placing/placeFrame';
import type { Placement } from '../../cams/placing/placing';
import { listTotalOf } from '../blocks/listCut';
import { AskList } from '../handlers/asks/AskList';
import { type RequestItem, refusalNote } from '../handlers/Request/requestModel';
import { acres } from '../list/inboxModel';
import {
  approvingRows,
  checkedRows,
  hostOf,
  placedByWords,
  playable,
  type Suggestion,
  suggestionTitle,
  tellsWords,
  unsettled,
} from './suggestionModel';

/**
 * **A suggested camera in the Inbox** (board 4.4): the map to put it right on beside what it shows, who
 * sent it in, what we could check, and what each answer does.
 */
export interface SuggestedCamViewProps {
  item: RequestItem;
  suggestion: Suggestion;
  lake: LakeOutline | null;
  now: number;
  draft: CamDraft;
  shown: Placement;
  /** The map opens afresh, on what's shown, when this changes. */
  opensOn?: string | undefined;
  /** Absent: somebody has answered, or this person may not. */
  onPlace?: ((next: Placement) => void) | undefined;
  onEdit?: (() => void) | undefined;
  /** Back to where the skater had it. Absent while it's there, and where no skater said. */
  onPutBack?: (() => void) | undefined;
  /** Ask YouTube again. Absent where there's no video to ask about. */
  onLookAgain?: (() => Promise<void>) | undefined;
  renderMap: (props: CamPlaceMapProps) => ReactNode;
  player?: ((videoId: string) => ReactNode) | undefined;
}

/** A pin that's wrong, and nobody knows where it goes. The map says it can be pressed instead. */
const NO_PLACE: Placement = { point: null, bearingDeg: null, widthDeg: null };

const KICK = 'text-kick leading-snug font-semibold tracking-kick uppercase text-fg3';

/** The map, framed on what it's given first. */
function Opened({
  shown,
  lake,
  onChange,
  renderMap,
}: Pick<SuggestedCamViewProps, 'shown' | 'lake' | 'renderMap'> & {
  onChange: SuggestedCamViewProps['onPlace'];
}) {
  const [frame] = useState(() => placeFrame(shown, lake));
  return frame === null
    ? null
    : renderMap({
        frame,
        lake,
        shown,
        ...(onChange !== undefined && { onChange }),
        className: 'h-[20rem]',
      });
}

export function SuggestedCamView({
  item,
  suggestion,
  lake,
  now,
  draft,
  shown,
  opensOn,
  onPlace,
  onEdit,
  onPutBack,
  onLookAgain,
  renderMap,
  player = (videoId) => <PressToPlay videoId={videoId} name="The camera" />,
}: SuggestedCamViewProps) {
  const lakeName = item.body?.name ?? 'this lake';
  const size = item.body?.areaSqM == null ? null : acres(item.body.areaSqM);
  // Each of the spot's two buttons goes as it's pressed: the focus stays by them.
  const spot = useRef<HTMLDivElement>(null);
  const [looking, setLooking] = useState(false);
  const videoId = playable(suggestion, now);
  const tells = tellsWords(item);
  const refused = refusalNote(item);
  const settle = onEdit === undefined ? null : unsettled(draft);
  return (
    <div
      data-slot="suggested-cam"
      className="@container flex min-w-0 flex-col gap-(--space-5) px-gutter pt-(--space-5)"
    >
      <div
        className={cn(
          '-mx-gutter -mt-(--space-5) grid min-w-0 grid-cols-1',
          videoId !== null && '@[44rem]:grid-cols-2',
        )}
      >
        <Opened key={opensOn} shown={shown} lake={lake} onChange={onPlace} renderMap={renderMap} />
        {videoId !== null && (
          <div className="flex aspect-video w-full items-center overflow-hidden bg-lift-05 @[44rem]:aspect-auto">
            <div className="aspect-video w-full">{player(videoId)}</div>
          </div>
        )}
      </div>
      {refused !== null && (
        <Note tone="warn">
          {refused.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </Note>
      )}
      <div ref={spot} tabIndex={-1} className="flex min-w-0 flex-col gap-(--space-3) outline-none">
        <div className="flex min-w-0 flex-col gap-(--space-1)">
          <span className={KICK}>Does it show the lake, and nobody’s yard?</span>
          <h2 className="m-0 min-w-0">
            <DisplayWord size="column" className="block [overflow-wrap:anywhere]">
              {suggestionTitle(suggestion, now)}
            </DisplayWord>
          </h2>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-(--space-2_5)">
          <Button
            size="sm"
            external
            role="link"
            nativeButton={false}
            render={<a href={suggestion.address} target="_blank" rel="noopener noreferrer" />}
          >
            Open {hostOf(suggestion.address)}
          </Button>
          {onLookAgain !== undefined && (
            <Button
              size="sm"
              loading={looking}
              onClick={async () => {
                setLooking(true);
                await onLookAgain();
                setLooking(false);
              }}
            >
              Ask YouTube again
            </Button>
          )}
        </div>
        {onPlace !== undefined && (shown.point !== null || onPutBack !== undefined) && (
          <div className="flex min-w-0 flex-wrap items-end gap-x-(--space-5) gap-y-(--space-3)">
            {shown.point !== null && (
              <>
                <Turning shown={shown} onChange={onPlace} disabled={false} />
                <Button
                  size="sm"
                  onClick={() => {
                    spot.current?.focus({ preventScroll: true });
                    onPlace(NO_PLACE);
                  }}
                >
                  Leave out the spot
                </Button>
              </>
            )}
            {onPutBack !== undefined && (
              <Button
                size="sm"
                onClick={() => {
                  spot.current?.focus({ preventScroll: true });
                  onPutBack();
                }}
              >
                Put it back
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-x-(--space-7) gap-y-(--space-6) @[44rem]:grid-cols-2">
        <Section title="The ask">
          <AskList
            asks={item.asks}
            now={now}
            total={listTotalOf(item, item.asksCut)}
            rowMeta={(ask) => placedByWords(suggestion, ask)}
          />
        </Section>
        <Section title="What we checked">
          <FactList rows={checkedRows(suggestion, { name: lakeName, size }, now)} />
        </Section>
        <Section title="Approving it">
          <div className="flex min-w-0 flex-col items-start gap-(--space-3)">
            <FactList rows={approvingRows(draft, lakeName, tells)} className="w-full" />
            {(settle !== null || kindOf(draft) !== 'link') && (
              <p className="m-0 text-assist leading-snug text-fg2">
                {settle === null
                  ? 'Look for a no on their site and in their terms first. If there is one, change it to a link.'
                  : `Not ready yet. ${settle}.`}
              </p>
            )}
            {onEdit !== undefined && (
              <Button size="sm" onClick={onEdit}>
                Change what goes up
              </Button>
            )}
          </div>
        </Section>
        <Section title="Declining it">
          <FactList
            rows={[
              { label: 'Adds', value: 'Nothing' },
              { label: 'Tells', value: `${tells}, with your note` },
            ]}
          />
        </Section>
      </div>
    </div>
  );
}
