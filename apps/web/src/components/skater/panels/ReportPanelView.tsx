import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleInfo } from '@fortawesome/sharp-light-svg-icons';
import { MOVED_THEN_TAKEN_BACK, type ThinIceWarning, type WordChip } from '@skating/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode, Ref } from 'react';

import { cn } from '@/lib/utils';
import { Avatar } from '../../kit/avatar';
import { Badge } from '../../kit/badge';
import { InfoTip } from '../../kit/info-tip';
import { ReadingLetter, type ReadingRow } from '../../kit/reading-tag';
import { PersonName } from '../../PersonName';
import { AccessFoundList } from '../AccessFoundList';
import type { AccessFound } from '../accessFound';
import { AccidentStory, type AccidentStoryData } from '../accident/AccidentStory';
import { ClaimBadges, ExplainedChips, type ReportClaims } from '../cards/ReportChips';
import { DeviceCredit } from '../credit/DeviceCredit';
import { ThinIceBanner } from '../thinIce/ThinIceBanner';
import { type CardPhoto, CardPhotos, type OpenCardPhoto } from './CardPhotos';
import type { FlagPhoto } from './FlagDialog';
import { CardHead, CardRule, CardSection } from './InsetCard';
import { panelTriggerProps } from './panelNavigation';
import {
  ReportLakeAccident,
  type ReportLakeData,
  ReportLakeFoot,
  ReportLakeHazards,
  ToReportLake,
} from './ReportLake';
import type { ReportHazardLine } from './reportHazards';

/**
 * The open report (boards 2.4/2.5), props only, in the order a person reads one (D693): where, who and when,
 * and their title; the warnings (D502), this lake's and no other's; its map, over Latest; what happened, when
 * someone went through (D503); their words; their claims; what they saw, section by section; the weather since;
 * the other lakes of the same post; the photos; the comments; then the ways on to its lake. Every value is already in words (imperial, D25) — the container formats them
 * with core's `reportDisplay` helpers so this stays a fixture-renderable view.
 */
export interface ReportPanelData {
  reportId: string;
  /** "Mascoma South" — the finest name the report carries; the bay when there is one. */
  title: string;
  /** "Today · off the ice 11:40 AM · on the ice 2h", plus the season and *edited* when they apply. */
  when: string;
  author: {
    displayName: string;
    username: string;
    profileImageUrl?: string;
    deleted?: true;
  } | null;
  /** In the viewer's block set: the name dims and says so; the report is never hidden (D3). */
  authorBlocked: boolean;
  claims: ReportClaims;
  /** *What happened*, when someone went through (D503); `null` when the report doesn't say so. */
  accident?: AccidentStoryData | null;
  /** The warning its own readings carry (`thinIceOf`), else its author's mark on the map (D655), or `null`:
   *  which says nothing (D3). */
  thinIce: ThinIceWarning | null;
  /** The post's words (A10 / D186): the author's, over the data. */
  postTitle?: string;
  postBody?: string;
  /** The hazards it filed or answered about, and the ones its author marked apart from it (`also`). None says
   *  nothing about the ice, so nothing is said (D3). */
  hazards: readonly ReportHazardLine[];
  /** Over the ones marked apart from it: "Also marked by Noreen", or "Marked by Noreen" with none above. */
  alsoMarked?: string;
  /** What the lake has now, which is ours to say and not the author's. `null` while it isn't known. */
  lake?: ReportLakeData | null;
  /** The ones an answer of its put up, which its author moved and then took off the map: theirs alone to read. */
  takenBack: readonly { key: string; label: string }[];
  iceTypes: readonly WordChip[];
  surfaceTags: readonly WordChip[];
  /** One line per reading. */
  thickness: readonly ReadingLine[];
  /** How few readings that is: "Measured once", "1 measurement, 1 estimate" (`thicknessCountLine`). */
  thicknessTested: string | null;
  /** How the author was out there, when they said (D502): "Stayed near shore · with others". */
  thinIceContext: string | null;
  snow: string | null;
  conditions: ReadonlyArray<{ label: string; value: string }>;
  /** Whose weather that is, behind the (i) by its heading: the service's it came from, or the skater's. */
  conditionsSource?: string;
  /** Where they got on, what they found at the launch or the lot, and where they parked; `null` with none. */
  access: {
    found: AccessFound[];
    notes: string[];
    gotOn?: string | null;
    parked?: string | null;
    hidden?: string | null;
  } | null;
  /** The author's own, with where they got on held back: it's drawn for them, so it says who isn't shown it. */
  accessKeptBack?: true;
  notes?: string;
  /** The other lakes of the same post, in the author's order. */
  siblings: ReadonlyArray<{ reportId: string; bodyName: string }>;
  photos: readonly CardPhoto[];
  /** The drawn path stops short of the put-in the author didn't share (D58): said, not hidden. */
  trackClipped: boolean;
  /** The device the track was recorded on, while the track exists: *Garmin fēnix 8* (B09 §6.2). */
  credit?: string;
  /** The author's own: how many people were waiting for this (D170). */
  bountiesAnswered: number;
}

/** What an author reads on a report that keeps its put-in back (`showPutIn`). Moderators still see it. */
export const ACCESS_KEPT_BACK =
  'Other skaters aren’t shown where you got on or parked. You kept it off this report.';

/** A reading with no spot of its own, said only beside a map that shows the others'. */
export const NOT_PLACED = 'not placed on the map';

/** A thickness reading in words: "5″ (measured), north end". */
export interface ReadingLine {
  words: string;
  /** Its mark on the report's map, and `null` for one with no spot there. Left out where there's no map. */
  mark?: Pick<ReadingRow, 'letter' | 'thin'> | null;
}

export function ReportPanelView({
  data,
  picture,
  weather,
  flagPhoto,
  share,
  comments,
  onSaveRescue,
  photoOpener,
  onPhotoOpened,
}: {
  data: ReportPanelData;
  /** Its map as a picture, where it's open over no map (`ReportPicture`). */
  picture?: ReactNode;
  /** The weather-since strip; the container builds it so the view stays Convex-free. */
  weather?: ReactNode;
  /** Flags one of its photos; absent on their own report, and signed out. */
  flagPhoto?: FlagPhoto | undefined;
  /** The author's "Share to a skating group" block, above the comments. */
  share?: ReactNode;
  comments?: ReactNode;
  /** The author's own accident report: change who helped. */
  onSaveRescue?: (rescue: string | null) => Promise<boolean>;
  /** Filled with the way to open one of its photos from its pin on the map. */
  photoOpener?: Ref<OpenCardPhoto>;
  /** One of its photos is being opened. */
  onPhotoOpened?: () => void;
}) {
  const filed = data.hazards.filter((hazard) => !hazard.also);
  const also = data.hazards.filter((hazard) => hazard.also);
  const claims = <ClaimBadges claims={data.claims} explain />;
  // Anything that says to stay off is over the map, with the other warnings.
  const claimsWarn = data.claims.isDontGo || data.claims.accidentLabel != null;
  return (
    <>
      <CardHead
        kind="Report"
        title={
          data.lake == null ? (
            data.title
          ) : (
            <ToReportLake
              lake={data.lake}
              attr="report-lake-name"
              className="text-inherit underline decoration-line2 decoration-1 underline-offset-4 outline-none hover:decoration-fg focus-visible:shadow-focus"
            >
              {data.title}
            </ToReportLake>
          )
        }
        where={
          data.author === null ? (
            // The watch is named in the head either way: on a phone it's all that says it of the line on the map.
            <span className="flex min-w-0 flex-col">
              {data.credit !== undefined && (
                <span>
                  <DeviceCredit credit={data.credit} lead="recordedOn" />
                </span>
              )}
              <span>{data.when}</span>
            </span>
          ) : (
            <Byline author={data.author} blocked={data.authorBlocked} credit={data.credit}>
              {data.when}
            </Byline>
          )
        }
      >
        {data.postTitle !== undefined && (
          <p
            data-slot="report-title"
            className="m-0 text-[1.0625rem] leading-snug font-semibold text-fg [text-wrap:pretty]"
          >
            {data.postTitle}
          </p>
        )}
        {claimsWarn && claims}
      </CardHead>
      {/* Against the head's rule, edge to edge of the card, and a little apart from each other. */}
      <div
        data-slot="report-top"
        className="-mx-(--card-pad) -mt-(--space-5_5) flex flex-col gap-(--space-2) empty:hidden"
      >
        {data.lake != null && <ReportLakeAccident accident={data.lake.accident} />}
        {data.thinIce !== null && (
          <ThinIceBanner
            thin={data.thinIce}
            // Its text in line with the rest: every bit of width it can have.
            className="ps-[calc(var(--card-pad)-var(--stroke-note))] pe-(--card-pad)"
          />
        )}
        {picture}
      </div>
      {data.accident != null && (
        <AccidentStory
          story={data.accident}
          {...(onSaveRescue !== undefined ? { onSaveRescue } : {})}
        />
      )}
      {data.postBody !== undefined && (
        <p
          data-slot="report-words"
          className="m-0 text-body leading-body whitespace-pre-wrap text-fg1 [text-wrap:pretty]"
        >
          {data.postBody}
        </p>
      )}
      {!claimsWarn && claims}
      <div className="flex flex-col gap-(--space-4_5)">
        {data.hazards.length + data.takenBack.length > 0 && (
          <CardSection label="Hazards">
            {filed.length + data.takenBack.length > 0 && (
              <HazardList hazards={filed}>
                {/* There's no page left to open. */}
                {data.takenBack.map((one) => (
                  <li
                    key={one.key}
                    data-slot="hazard-taken-back"
                    className="flex flex-col gap-(--space-0_5)"
                  >
                    <span className="text-row text-fg1">{one.label}</span>
                    <span className="text-assist text-fg2 [text-wrap:pretty]">
                      {MOVED_THEN_TAKEN_BACK}
                    </span>
                  </li>
                ))}
              </HazardList>
            )}
            {also.length > 0 && (
              <div data-slot="report-also-marked" className="flex flex-col gap-(--space-2)">
                <h4 className="m-0 text-assist font-medium text-fg2">{data.alsoMarked}</h4>
                <HazardList hazards={also} />
              </div>
            )}
          </CardSection>
        )}
        {data.lake != null && <ReportLakeHazards lake={data.lake} />}
        {data.iceTypes.length > 0 && (
          <CardSection label="Ice types">
            <ExplainedChips chips={data.iceTypes} />
          </CardSection>
        )}
        {data.surfaceTags.length > 0 && (
          <CardSection label="Surface">
            <ExplainedChips chips={data.surfaceTags} />
          </CardSection>
        )}
        {data.thickness.length > 0 && (
          <CardSection label="Thickness">
            <ul className="m-0 flex list-none flex-col p-0">
              {data.thickness.map((line, i) => (
                <li
                  // Readings are an ordered, stable list; two can read the same.
                  // biome-ignore lint/suspicious/noArrayIndexKey: see above.
                  key={i}
                  className="border-0 border-b border-dotted border-line py-(--space-1_5) text-assist text-fg1 last:border-b-0"
                >
                  {line.mark && <ReadingLetter {...line.mark} />}
                  {line.words}
                  {line.mark === null && <span className="text-fg2"> · {NOT_PLACED}</span>}
                </li>
              ))}
            </ul>
            {data.thicknessTested !== null && (
              <p data-slot="thickness-tested" className="m-0 text-assist text-fg2">
                {data.thicknessTested}
              </p>
            )}
            {data.thinIceContext !== null && (
              <p data-slot="thin-ice-context" className="m-0 text-assist text-fg2">
                {data.thinIceContext}
              </p>
            )}
          </CardSection>
        )}
        {data.snow !== null && (
          <CardSection label="Snow">
            <p className="m-0 text-assist text-fg1">{data.snow}</p>
          </CardSection>
        )}
        {data.conditions.length > 0 && (
          <CardSection
            label="Conditions"
            {...(data.conditionsSource !== undefined
              ? {
                  about: (
                    <InfoTip
                      label="Where this weather came from"
                      content={data.conditionsSource}
                      data-attr="conditions-source"
                      // Room for a press all around the icon, and none taken from what's beside it.
                      className="-mx-(--space-1_5) inline-flex size-6 shrink-0 items-center justify-center"
                    >
                      <FontAwesomeIcon icon={faCircleInfo} className="h-3 text-fg2" />
                    </InfoTip>
                  ),
                }
              : {})}
          >
            <dl className="m-0 grid grid-cols-2 gap-x-(--space-4) gap-y-(--space-2_5)">
              {data.conditions.map((row) => (
                <div key={row.label} className="flex flex-col gap-[0.1875rem]">
                  <dt className="text-[0.75rem] text-fg3">{row.label}</dt>
                  <dd className="m-0 text-row text-fg1">{row.value}</dd>
                </div>
              ))}
            </dl>
          </CardSection>
        )}
        {(data.access !== null || data.accessKeptBack) && (
          <CardSection label="Getting there">
            {data.access !== null && <AccessFoundList {...data.access} />}
            {data.accessKeptBack && (
              <p className="m-0 text-assist leading-body text-fg2">{ACCESS_KEPT_BACK}</p>
            )}
          </CardSection>
        )}
        {weather}
        {data.notes !== undefined && data.notes !== '' && (
          <CardSection label="Notes">
            <p className="m-0 text-row whitespace-pre-wrap text-fg1">{data.notes}</p>
          </CardSection>
        )}
        {data.siblings.length > 0 && (
          <CardSection label="Also in this post">
            <ul className="m-0 flex list-none flex-col gap-(--space-1) p-0">
              {data.siblings.map((sibling) => (
                <li key={sibling.reportId}>
                  <Link
                    to="/report/$id"
                    params={{ id: sibling.reportId }}
                    data-attr="report-sibling"
                    className="text-row text-fg1 underline decoration-line2 underline-offset-[3px] hover:decoration-fg2"
                  >
                    {sibling.bodyName}
                  </Link>
                </li>
              ))}
            </ul>
          </CardSection>
        )}
        <CardPhotos
          label="Photos"
          photos={data.photos}
          by={data.author?.displayName}
          opener={photoOpener}
          onOpened={onPhotoOpened}
          flag={flagPhoto}
          data-attr="report-photo"
        />
        {data.trackClipped && (
          <p className="m-0 text-[0.78125rem] text-fg3">
            The start and end of this track are hidden: the skater didn’t share their put-in.
          </p>
        )}
        {data.bountiesAnswered > 0 && (
          <p className="m-0 text-assist text-fg2">
            Thanks for this report. At least{' '}
            {data.bountiesAnswered === 1
              ? 'one skater was'
              : `${data.bountiesAnswered} skaters were`}{' '}
            looking forward to it.
          </p>
        )}
      </div>
      {share}
      {comments !== undefined && (
        <>
          <CardRule />
          {comments}
        </>
      )}
      {data.lake != null && <ReportLakeFoot lake={data.lake} />}
    </>
  );
}

/** A report's hazards, each the way to its own page. */
function HazardList({
  hazards,
  children,
}: {
  hazards: readonly ReportHazardLine[];
  children?: ReactNode;
}) {
  return (
    <ul data-slot="report-hazards" className="m-0 flex list-none flex-col gap-(--space-2) p-0">
      {hazards.map((hazard) => (
        <li key={hazard.id} className="flex flex-col gap-(--space-0_5)">
          <Link
            to="/hazard/$id"
            params={{ id: hazard.id }}
            data-attr="report-hazard-link"
            {...panelTriggerProps('hazard', hazard.id)}
            className="self-start text-row text-fg1 underline decoration-line2 underline-offset-[3px] hover:decoration-fg2"
          >
            {hazard.label}
          </Link>
          {hazard.said !== undefined && (
            <span className="text-assist text-fg1 [text-wrap:pretty]">{hazard.said}</span>
          )}
          <span className="text-assist text-fg2 [text-wrap:pretty]">{hazard.detail}</span>
          {hazard.words !== undefined && (
            <p
              data-slot="hazard-words"
              className="m-0 whitespace-pre-wrap text-row leading-body text-fg1 [text-wrap:pretty]"
            >
              {hazard.words}
            </p>
          )}
          {hazard.too !== undefined && (
            <span className="text-assist text-fg2 [text-wrap:pretty]">{hazard.too}</span>
          )}
          {hazard.moved !== undefined && (
            <span className="text-assist text-fg2 [text-wrap:pretty]">{hazard.moved}</span>
          )}
        </li>
      ))}
      {children}
    </ul>
  );
}

/** Who, with the watch they posted from, over when. It's in view with the map, whose line that watch drew (D693). */
function Byline({
  author,
  blocked,
  credit,
  children,
}: {
  author: NonNullable<ReportPanelData['author']>;
  blocked: boolean;
  credit: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="report-byline"
      data-blocked={blocked ? '' : undefined}
      className="flex items-center gap-(--space-2_5) leading-snug"
    >
      <Avatar
        name={author.displayName}
        size="sm"
        {...(author.profileImageUrl !== undefined ? { src: author.profileImageUrl } : {})}
      />
      <span className="flex min-w-0 flex-col">
        <span>
          by <Author author={author} blocked={blocked} /> <DeviceCredit credit={credit} />
        </span>
        <span>{children}</span>
      </span>
      {blocked && <Badge variant="outline">Blocked</Badge>}
    </div>
  );
}

function Author({
  author,
  blocked,
}: {
  author: NonNullable<ReportPanelData['author']>;
  blocked: boolean;
}) {
  const name = (
    <PersonName className={cn('font-medium', blocked ? 'text-fg3' : 'text-fg1')}>
      {author.displayName}
    </PersonName>
  );
  if (author.deleted || author.username === '') return name;
  return (
    <Link
      to="/u/$username"
      params={{ username: author.username }}
      data-attr="report-author"
      className="no-underline hover:underline"
    >
      {name}
    </Link>
  );
}
