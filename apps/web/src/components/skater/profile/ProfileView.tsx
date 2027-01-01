import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLock } from '@fortawesome/sharp-light-svg-icons';
import {
  badgeLabel,
  DELETED_DISPLAY_NAME,
  LEAVING_PROFILE_NOTICE,
  type PostCardData,
} from '@skating/core';
import type { HistoryState } from '@tanstack/react-router';
import { type ReactNode, type Ref, useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

import { Avatar } from '../../kit/avatar';
import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { Skeleton } from '../../kit/skeleton';
import { FeedCard } from '../cards/FeedCard';
import { panelLinkState } from '../panels/panelNavigation';
import { INK_PRIMARY } from '../styles';

export interface ProfileHeadModel {
  name: string;
  username: string;
  imageUrl?: string;
  /** The class's name, and — for a moderator only — the raw score beside it (D50). */
  trust: { label: string; points?: number } | null;
  /** Handle · town · (your own) who can see it. */
  sub: string[];
  bio?: string;
}

export type ProfileModel =
  | { kind: 'loading' }
  /** Doesn't exist, or can't be seen (6.9). Somebody blocked reads this too, and is never told why. */
  | { kind: 'unavailable' }
  /** You blocked them: said to you alone, with the way to undo it. */
  | { kind: 'blocked'; name: string; unblocking: boolean; onUnblock: () => void }
  /** Your own, while the account is being deleted (6.7). */
  | { kind: 'leaving'; deletesOn: string }
  /** Someone else's private profile: the header and nothing else (6.6). */
  | { kind: 'private'; head: ProfileHeadModel }
  | {
      kind: 'full';
      head: ProfileHeadModel;
      reportCount: number;
      commentCount: number;
      /** How many lakes they reported on — when the server sends it. */
      lakeCount?: number;
      /** The count stopped at the server's scan cap: it reads "40+", never a number it didn't read. */
      lakeCountCapped?: boolean;
      badges: string[];
      posts: PostCardData[];
    };

/**
 * A skater's page (row 6), props only: the header, then the reports in the wide column and what
 * sits beside them — the moderator's tools on someone else's page (6.8), the counts and badges,
 * and, on your own, your bounties. No points anywhere (Review 2). The header and the reports are
 * people's words and faces: `ph-no-capture` (D240).
 */
export function ProfileView({
  model,
  actions,
  modTools,
  bounties,
  now,
  onNavigate,
}: {
  model: ProfileModel;
  /** Edit profile, or Block and Flag; Cancel deletion while leaving. */
  actions?: ReactNode;
  modTools?: ReactNode;
  /** Your bounties (your own profile only). */
  bounties?: ReactNode;
  now: number;
  /** `state` rides along when a report card opens, so the card knows it came from a profile. */
  onNavigate: (href: string, state?: HistoryState) => void;
}) {
  if (model.kind === 'loading') return <ProfileSkeleton />;
  if (model.kind === 'unavailable') return <Unavailable onNavigate={onNavigate} />;
  if (model.kind === 'blocked') return <YouBlocked {...model} onNavigate={onNavigate} />;

  if (model.kind === 'leaving') {
    return (
      <Page>
        <Header
          head={{ name: DELETED_DISPLAY_NAME, username: '', trust: null, sub: [] }}
          ghost
          actions={actions}
        />
        <div className="flex max-w-[45rem] flex-col gap-(--space-3_5)">
          <p className="m-0 text-pretty text-body text-fg1 leading-body">
            {LEAVING_PROFILE_NOTICE}
          </p>
          <p className="m-0 text-assist text-fg2 leading-body">
            Your account will be deleted on {model.deletesOn}. Until then you can browse, but not
            post.
          </p>
        </div>
      </Page>
    );
  }

  if (model.kind === 'private') {
    return (
      <Page>
        <Header head={model.head} actions={actions} />
        <div className="flex flex-col items-center gap-(--space-2_5) pt-(--space-14) text-center">
          <FontAwesomeIcon icon={faLock} aria-hidden="true" className="h-[1.25rem] text-fg2" />
          <span className="text-fg text-h">This profile is private.</span>
          <span className="max-w-[26.25rem] text-assist text-fg2">
            Their reports and hazards still show on the map and in Latest.
          </span>
        </div>
      </Page>
    );
  }

  return (
    <Page>
      <Header head={model.head} actions={actions} />
      <div className="flex items-start gap-[3rem] max-lg:flex-col">
        <section className="flex w-[38.75rem] max-w-full flex-none flex-col gap-heading">
          <Section title="Recent reports">
            {model.posts.length === 0 ? (
              <p className="m-0 text-fg2 text-row">No reports yet.</p>
            ) : (
              <div className="flex flex-col gap-(--space-6)">
                {model.posts.map((post, i) => (
                  <FeedCard
                    key={post.postId}
                    post={post}
                    now={now}
                    head="date"
                    reportHref={(id) => `/report/${id}`}
                    onOpenReport={(id) => onNavigate(`/report/${id}`, panelLinkState('profile'))}
                    last={i === model.posts.length - 1}
                  />
                ))}
              </div>
            )}
          </Section>
        </section>
        {/* Stacked, it leads: under every report, nobody would reach the counts or their bounties. */}
        <aside className="flex min-w-0 flex-1 flex-col gap-(--space-8) max-lg:order-first max-lg:w-full max-lg:flex-none">
          {modTools}
          <div className="flex flex-col gap-(--space-3_5)">
            <Stats
              reports={model.reportCount}
              comments={model.commentCount}
              lakes={model.lakeCount}
              lakesCapped={model.lakeCountCapped === true}
            />
            {model.badges.length > 0 && (
              <ul
                aria-label="Badges"
                className="m-0 flex list-none flex-wrap gap-(--space-1_5) p-0"
              >
                {model.badges.map((b) => (
                  <li key={b}>
                    <Badge variant="outline" tone="lit">
                      {badgeLabel(b)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {bounties}
        </aside>
      </div>
    </Page>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="profile"
      className="mx-auto flex w-full max-w-[65rem] flex-col gap-(--space-8) px-(--space-4) pt-(--space-8) pb-(--space-14)"
    >
      {children}
    </div>
  );
}

function Header({
  head,
  ghost = false,
  actions,
}: {
  head: ProfileHeadModel;
  ghost?: boolean;
  actions?: ReactNode;
}) {
  return (
    // On a phone: the face beside the name, then the bio and the actions each across the page.
    <header className="ph-no-capture flex items-start gap-(--space-6) border-0 border-line border-b border-solid pb-(--space-7) max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:gap-x-(--space-5) max-md:gap-y-(--space-3)">
      {ghost ? (
        <span
          aria-hidden="true"
          className="size-[5.25rem] flex-none rounded-full border border-line2 border-dashed max-md:row-span-2"
        />
      ) : (
        <Avatar
          name={head.name}
          src={head.imageUrl}
          aria-hidden="true"
          className="size-[5.25rem] bg-raise text-[1.5rem] text-fg1 shadow-[0_0_0_1px_var(--line2),0_0_0_4px_var(--bg),0_0_0_5px_var(--fg2)] max-md:row-span-2"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-(--space-2_5) max-md:contents">
        <h1
          className={cn(
            'm-0 flex flex-wrap items-center gap-(--space-3_5) font-semibold text-[1.875rem] leading-[1.05]',
            'max-md:min-w-0 max-md:gap-(--space-2) max-md:self-end max-md:text-disp max-md:wrap-anywhere',
            ghost ? 'text-fg2 italic tracking-normal' : 'text-fg uppercase tracking-disp',
          )}
        >
          {head.name}
          {head.trust && (
            <span
              className="flex"
              title={head.trust.points !== undefined ? 'Trust score' : undefined}
            >
              <Badge variant={head.trust.points !== undefined ? 'solid' : 'outline'}>
                {head.trust.label}
              </Badge>
              {head.trust.points !== undefined && (
                <Badge variant="outline" className="border-l-0">
                  {head.trust.points.toLocaleString('en-US')}
                </Badge>
              )}
            </span>
          )}
        </h1>
        {head.sub.length > 0 && (
          <p className="m-0 flex min-w-0 flex-wrap text-fg2 text-row max-md:col-start-2 max-md:self-start">
            {head.sub.map((part, i) => (
              <span key={part}>
                {i > 0 && (
                  <span aria-hidden="true" className="mx-(--space-2) text-fg3">
                    ·
                  </span>
                )}
                {part}
              </span>
            ))}
          </p>
        )}
        {head.bio && (
          <p className="m-0 mt-[0.125rem] max-w-[38.75rem] whitespace-pre-wrap text-pretty text-body text-fg1 leading-body max-md:col-span-2">
            {head.bio}
          </p>
        )}
      </div>
      {actions != null && (
        <div className="flex flex-none gap-(--space-2) max-md:col-span-2 max-md:flex-wrap">
          {actions}
        </div>
      )}
    </header>
  );
}

function Stats({
  reports,
  comments,
  lakes,
  lakesCapped = false,
}: {
  reports: number;
  comments: number;
  lakes: number | undefined;
  lakesCapped?: boolean;
}) {
  const count = (n: number) => n.toLocaleString('en-US');
  const cells: [string, string][] = [
    ['Reports', count(reports)],
    ['Comments', count(comments)],
    ...(lakes !== undefined
      ? ([['Lakes', `${count(lakes)}${lakesCapped ? '+' : ''}`]] as [string, string][])
      : []),
  ];
  return (
    <dl className="m-0 flex border border-line border-solid">
      {cells.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-1 flex-col gap-(--space-2) px-(--space-4) py-(--space-3_5) [&+&]:border-0 [&+&]:border-line [&+&]:border-l [&+&]:border-solid"
        >
          <dt className="font-medium text-fg3 text-kick uppercase leading-none tracking-kick">
            {label}
          </dt>
          <dd className="m-0 font-(family-name:--family-mono) font-medium text-fg text-stat leading-none">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A page there's nothing to show of: what it is, why, and where to go. */
function NothingHere({
  title,
  titleRef,
  children,
  actions,
}: {
  title: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[40rem] flex-col px-(--space-4) pt-(--space-20)">
      <div className="flex flex-col gap-(--space-3_5) border border-line border-solid px-(--space-7) pt-(--space-6) pb-(--space-7)">
        <span className="font-medium text-fg3 text-kick uppercase leading-none tracking-kick">
          Profile
        </span>
        <h1
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
          className="m-0 font-semibold text-fg text-h outline-none wrap-anywhere"
        >
          {title}
        </h1>
        <p className="m-0 text-body text-fg1 leading-body">{children}</p>
        <div className="flex flex-wrap gap-(--space-2)">{actions}</div>
      </div>
    </div>
  );
}

function Unavailable({ onNavigate }: { onNavigate: (href: string) => void }) {
  return (
    <NothingHere
      title="Profile not available"
      actions={
        <Button variant="primary" className={INK_PRIMARY} onClick={() => onNavigate('/latest')}>
          Back to Latest
        </Button>
      }
    >
      This profile doesn’t exist or isn’t visible to you.
    </NothingHere>
  );
}

/** Where a page was until you blocked the person, and where it is again once you undo that. */
function YouBlocked({
  name,
  unblocking,
  onUnblock,
  onNavigate,
}: {
  name: string;
  unblocking: boolean;
  onUnblock: () => void;
  onNavigate: (href: string) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  // The page they were blocked from is gone, and the button that did it: start at the top of this one.
  useEffect(() => {
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, []);
  return (
    <NothingHere
      titleRef={title}
      title={
        <>
          You blocked <span className="ph-no-capture">{name}</span>
        </>
      }
      actions={
        <>
          <Button loading={unblocking} onClick={onUnblock} data-attr="profile-unblock">
            Unblock
          </Button>
          <Button onClick={() => onNavigate('/latest')}>Back to Latest</Button>
        </>
      }
    >
      You don’t see each other’s profiles or comments. Their ice reports are still on the map and in
      Latest.
    </NothingHere>
  );
}

function ProfileSkeleton() {
  return (
    <Page>
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading profile"
        className="flex items-start gap-(--space-6) border-0 border-line border-b border-solid pb-(--space-7)"
      >
        <Skeleton className="size-[5.25rem] rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-(--space-3)">
          <Skeleton className="h-[1.875rem] w-[18rem] max-w-full" />
          <Skeleton className="h-[1rem] w-[14rem] max-w-full" />
        </div>
      </div>
    </Page>
  );
}
