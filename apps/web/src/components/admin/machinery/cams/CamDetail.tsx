import { cameraShowsNow } from '@skating/core';
import type { ReactElement, ReactNode, RefObject } from 'react';

import { ActionBar, type ActionBarItem } from '@/components/kit/action-bar';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { StatusDot } from '@/components/kit/status-dot';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';
import { CamPlayer, placesToSee } from '../../cams/CamPicture';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import {
  dayWords,
  HIDDEN_WORDS,
  OWNER_NO_WORDS,
  PERMISSION_WORDS,
  placedWords,
} from '../../cams/camWords';
import type { CheckNow } from '../../cams/checkNow';
import { InspectorFrame, InspectorHeadEnd } from '../../inspector/InspectorFrame';
import { clockSeconds, dayMonthYear } from '../../shell/timeWords';
import {
  camFigures,
  camState,
  checkedWords,
  healthMarks,
  isNew,
  matterWords,
  noTroubleWords,
  opensRank,
  spellLine,
  typeWords,
} from './camsPageModel';

export type CamDetailProps = {
  cam: StaffCam;
  /** Every camera, for where this one's opens put it. */
  cams: readonly StaffCamRow[];
  /** `useCameraClock`'s. */
  at: number;
  timeZone?: string | undefined;
  narrow: boolean;
  check: CheckNow;
  pane: RefObject<HTMLElement | null>;
  /** Its lake's page, as a link; `null` with no lake. */
  lakeLink: ReactElement | null;
  /** The flags on it, in the Inbox, as a link; `null` until it's read, and for somebody who can't work them. */
  flagsLink: ReactElement | null;
  /** To the camera on its lake's page. Absent with no lake, or for a viewer who can only look. */
  onEdit?: (() => void) | undefined;
  /** *Take it down* and *Hide it completely*; absent for a viewer who can only look. */
  takeDown?: ReactNode;
  player?: (videoId: string) => ReactNode;
};

/** One camera, watched as a job is: what skaters see, how it's answering, and what has gone wrong. */
export function CamDetail({
  cam,
  cams,
  at,
  timeZone,
  narrow,
  check,
  pane,
  lakeLink,
  flagsLink,
  onEdit,
  takeDown,
  player = (videoId) => <CamPlayer videoId={videoId} name={cam.name} />,
}: CamDetailProps) {
  const { camera } = cam;
  const { ownerNo, hidden, permission, pin, privateHome } = camera;
  const state = camState(cam, at);
  const f = camFigures(cam, at, timeZone);
  const day = dayWords(cam);
  const matter = matterWords(cam, at, timeZone);
  const nameOf = (id: string) => cam.people.find((p) => p.userId === id)?.displayName ?? null;
  const may = takeDown !== undefined;
  const items: ActionBarItem[] = [
    ...(may && cam.canCheck
      ? [
          {
            id: 'check',
            label: 'Check now',
            hotkey: 'R' as const,
            what: 'Ask its owner’s server for it now, rather than wait our turn.',
            loading: check.checking,
            onPress: check.checkNow,
          },
        ]
      : []),
    ...(onEdit === undefined
      ? []
      : [
          {
            id: 'edit',
            label: 'Edit',
            what: 'Its name, its address, what lets us show it: all on its lake’s page.',
            onPress: onEdit,
          },
        ]),
  ];
  const takes = may && !(ownerNo !== undefined && hidden !== undefined);
  // On a phone the bar has no room for them, so they close the page instead.
  if (takes && !narrow) {
    items.push({
      kind: 'control',
      id: 'take-down',
      control: <div className="w-max">{takeDown}</div>,
    });
  }
  return (
    <InspectorFrame
      head={
        <>
          <h2 className="m-0 min-w-0 text-title leading-tight font-semibold text-fg [overflow-wrap:anywhere]">
            {cam.name}
          </h2>
          <InspectorHeadEnd>
            <Badge
              data-slot="cam-state"
              {...(state.tone === 'warn'
                ? { tone: 'warn' as const }
                : state.tone === 'dim'
                  ? { variant: 'outline' as const, tone: 'dim' as const }
                  : { variant: 'outline' as const })}
            >
              {state.word}
            </Badge>
          </InspectorHeadEnd>
        </>
      }
      actions={
        items.length === 0 ? undefined : (
          <ActionBar
            aria-label="This camera"
            groups={[{ id: 'cam', label: 'This camera', items }]}
            pane={pane}
          />
        )
      }
    >
      <div
        data-slot="cam-detail"
        className="flex flex-col gap-(--gap-section) px-gutter pt-(--space-3_5)"
      >
        <StatGrid columns={narrow ? 2 : 4}>
          {f.last !== null && <StatTile key="last" {...f.last} />}
          {f.usually !== null && <StatTile key="usually" label="Usually changes" {...f.usually} />}
          {f.up !== null && <StatTile key="up" label="Up" {...f.up} />}
          <StatTile
            key="opened"
            label="Opened"
            value={cam.opensThisWeek.toLocaleString('en-US')}
            unit={cam.opensThisWeek === 1 ? 'time' : 'times'}
            sub={opensRank(cams, cam)}
          />
        </StatGrid>
        {(cam.openFlags > 0 || cam.saysBack) && (
          <Note data-slot="cam-flagged" {...(cam.openFlags > 0 && { tone: 'warn' })}>
            {cam.openFlags > 0 &&
              (cam.openFlags === 1
                ? 'There’s an open flag on it. '
                : `There are ${cam.openFlags} open flags on it. `)}
            {cam.saysBack && 'A skater says it’s back. '}
            {flagsLink !== null && (
              <Button
                variant="link"
                size="row"
                role="link"
                nativeButton={false}
                render={flagsLink}
                className="align-baseline"
              >
                Read what they said
              </Button>
            )}
          </Note>
        )}
        {matter.length > 0 && (
          <Note data-slot="cam-matter" tone="warn" className="[overflow-wrap:anywhere]">
            {matter.join(' ')}
          </Note>
        )}
        <Section title="What skaters see" level={3}>
          <div
            className={cn(
              'grid items-start gap-(--space-4)',
              !narrow && 'grid-cols-[17rem_minmax(0,1fr)]',
            )}
          >
            <Seen cam={cam} at={at} check={check} player={player} />
            <FactList
              className="min-w-0"
              rows={[
                {
                  label: 'Lake',
                  value:
                    lakeLink === null || cam.waterBodyName === null ? (
                      (cam.waterBodyName ?? 'On no lake yet')
                    ) : (
                      <span className="flex">
                        <Button
                          variant="link"
                          size="row"
                          role="link"
                          nativeButton={false}
                          render={lakeLink}
                        >
                          {cam.waterBodyName}
                        </Button>
                      </span>
                    ),
                },
                { label: 'Type', value: typeWords(cam) },
                ...(day === null ? [] : [{ label: 'Day back', value: day }]),
                { label: 'Owner', value: camera.ownerName ?? 'We don’t know' },
                {
                  label: 'Allowed',
                  value:
                    permission === undefined
                      ? 'Nobody has looked yet'
                      : `${PERMISSION_WORDS[permission.basis]} · looked ${dayMonthYear(permission.lookedAt, timeZone)}`,
                },
                {
                  label: 'Placed',
                  value:
                    privateHome === true
                      ? 'At somebody’s home, so it gets no pin'
                      : pin === undefined
                        ? 'No pin yet'
                        : placedWords(pin.placed, nameOf),
                },
                ...(ownerNo === undefined
                  ? []
                  : [
                      {
                        label: 'Taken down',
                        value: `${OWNER_NO_WORDS[ownerNo.how]} · ${dayMonthYear(ownerNo.at, timeZone)}`,
                      },
                    ]),
                ...(hidden === undefined
                  ? []
                  : [
                      {
                        label: 'Hidden',
                        value: `${HIDDEN_WORDS[hidden.reason]} · ${dayMonthYear(hidden.at, timeZone)}`,
                      },
                    ]),
              ]}
            />
          </div>
        </Section>
        <Section
          title="Health"
          level={3}
          end={<RuleEnd>{checkedWords(cam, at, timeZone)}</RuleEnd>}
        >
          <dl
            data-slot="cam-health"
            className={cn('m-0 grid gap-x-(--space-8)', !narrow && 'grid-cols-2')}
          >
            {healthMarks(cam, at, timeZone).map(({ label, value, warn }) => (
              <div
                key={label}
                className="flex min-w-0 items-baseline justify-between gap-(--space-3) border-0 border-b border-dotted border-line py-(--space-2)"
              >
                <dt className="text-row leading-list text-fg2">{label}</dt>
                <dd
                  data-warn={warn ? '' : undefined}
                  className={cn(
                    'm-0 text-end font-(family-name:--family-mono) text-mono-sm leading-list',
                    warn ? 'text-warn' : 'text-fg',
                  )}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
        {cam.canCheck && <Trouble cam={cam} at={at} timeZone={timeZone} narrow={narrow} />}
        {takes && narrow && (
          <Section title="Taking it down" level={3}>
            {takeDown}
          </Section>
        )}
      </div>
    </InspectorFrame>
  );
}

/** What ends a section's rule, in the kicker's small type. */
function RuleEnd({ children }: { children: string }) {
  return (
    <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
      {children}
    </span>
  );
}

/** Its picture or video as skaters get it, or the one we hold and they don't, or why there's neither. */
function Seen({
  cam,
  at,
  check,
  player,
}: {
  cam: StaffCam;
  at: number;
  check: CheckNow;
  player: (videoId: string) => ReactNode;
}) {
  const shows = cameraShowsNow(cam.shows, at);
  const held = shows.as === 'picture' ? null : (cam.storedPicture?.url ?? null);
  const places = placesToSee(cam);
  const line =
    check.startsAt !== null
      ? `In line, and starts at ${clockSeconds(check.startsAt)}`
      : held === null
        ? null
        : isNew(shows)
          ? 'We hold this one. Skaters see that it’s just been added'
          : 'We hold this one, and skaters don’t see it';
  return (
    <div data-slot="cam-seen" className="flex min-w-0 flex-col gap-(--space-2)">
      <div className="relative grid aspect-video w-full place-items-center overflow-hidden bg-lift-05">
        {shows.as === 'video' ? (
          <div className="absolute inset-0">{player(shows.videoId)}</div>
        ) : shows.as === 'picture' || held !== null ? (
          <img
            src={shows.as === 'picture' ? shows.url : (held as string)}
            alt={`What ${cam.name} ${held === null ? 'shows' : 'last sent us'}`}
            className="absolute inset-0 size-full object-contain"
          />
        ) : (
          <p className="m-0 px-gutter text-center text-row leading-snug text-fg2">
            {shows.as === 'link'
              ? 'A link to its owner’s page'
              : shows.as === 'off'
                ? 'That it’s off'
                : 'Nothing at all'}
          </p>
        )}
      </div>
      {line !== null && <span className="text-assist leading-snug text-fg2">{line}</span>}
      {places.length > 0 && (
        <span className="flex flex-wrap gap-x-(--space-3) gap-y-(--space-1)">
          {places.map(({ label, href }) => (
            <Button
              key={label}
              variant="link"
              size="xs"
              external
              role="link"
              nativeButton={false}
              render={<a href={href} target="_blank" rel="noreferrer" />}
            >
              {label}
            </Button>
          ))}
        </span>
      )}
      {cam.camera.noLink !== undefined && (
        <span className="text-assist leading-snug text-fg2">{cam.camera.noLink}</span>
      )}
    </div>
  );
}

function Trouble({
  cam,
  at,
  timeZone,
  narrow,
}: {
  cam: StaffCam;
  at: number;
  timeZone: string | undefined;
  narrow: boolean;
}) {
  const spells = cam.troubles.map((spell) => ({
    key: `${spell.trouble}:${spell.startedAt}`,
    ...spellLine(spell, at, timeZone),
  }));
  return (
    <Section
      title="Trouble"
      level={3}
      end={<RuleEnd>{cam.kind === 'youtube' ? 'Only what’s wrong now' : 'Newest first'}</RuleEnd>}
    >
      {cam.kind === 'youtube' && (
        <p className="m-0 pb-(--space-2) text-assist leading-snug text-fg2">
          YouTube doesn’t let us keep a history of its videos.
        </p>
      )}
      {spells.length === 0 ? (
        <p className="m-0 text-row leading-snug text-fg2">{noTroubleWords(cam)}</p>
      ) : narrow ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {spells.map(({ key, day, from, lasted, what, open }) => (
            <li
              key={key}
              className="flex items-baseline gap-(--space-2) border-0 border-b border-dotted border-line py-(--space-2)"
            >
              <StatusDot tone={open ? 'warn' : 'quiet'} />
              <span className="flex min-w-0 flex-col gap-(--space-0_5)">
                <span className={cn('text-row leading-snug', open ? 'text-warn' : 'text-fg')}>
                  {what}
                </span>
                <span className="text-assist leading-snug text-fg2">
                  {`${day}, from ${from} · ${lasted}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="-mx-gutter">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead>From</TableHead>
                <TableHead align="end">Lasted</TableHead>
                <TableHead className="ps-(--space-4)">What happened</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {spells.map(({ key, day, from, lasted, what, open }) => {
                const ink = open ? 'text-warn' : undefined;
                return (
                  <TableRow key={key}>
                    <TableCell lead>
                      <span className={cn('inline-flex items-center gap-(--space-2)', ink)}>
                        <StatusDot tone={open ? 'warn' : 'quiet'} />
                        {day}
                      </span>
                    </TableCell>
                    <TableCell mono>{from}</TableCell>
                    <TableCell mono align="end">
                      {lasted}
                    </TableCell>
                    <TableCell className={cn('ps-(--space-4)', ink)}>{what}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}
