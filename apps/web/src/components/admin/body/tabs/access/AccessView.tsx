import { AUDIT_REASON_MAX, canMakeOfficial, type PublicAccessVerdict } from '@skating/core';
import { type ComponentProps, type ReactNode, useRef } from 'react';
import { isFailed, type Loadable } from '@/components/admin/reads/consoleReads';
import { Badge, Tag } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { EntryTile } from '@/components/kit/entry-tile';
import { Kbd } from '@/components/kit/kbd';
import { Section } from '@/components/kit/section-slug';
import {
  sayUnavailable,
  UNAVAILABLE,
  UnavailableButton,
} from '@/components/kit/unavailable-button';
import { cn } from '@/lib/utils';
import { useTabKeys } from '../../frame/tabKeys';
import { LIT_ROW, LoadingSection, litAttr, TabBody } from '../tabParts';
import { CouldntRead, LoadingLine, NOT_RECORDED, ReadFailures } from '../tabStates';
import {
  type AccessData,
  coversOf,
  earlierWords,
  type HiddenRow,
  hiddenWords,
  hideWords,
  litId,
  type PutInRow,
  type ReportedRow,
  reportedOf,
  reportsWords,
} from './accessModel';
import { ReasonAsk } from './ReasonAsk';
import { RulingStrip } from './RulingStrip';

/**
 * Body › Access (board 5.4.4), the default view: the public-access ruling with what stood before
 * it, the put-ins by who vouches for them, any live alerts, and the posted rules. A ruling here is
 * about whether the public may lawfully get there — never a word about the ice (D3).
 *
 * Each read is in its state: the record or the access read failing is the tab's note with *Try
 * again*; who ruled and where each launch is say *Couldn't be read* in place; a history that landed
 * without the row that made the ruling says who ruled isn't recorded (or is past the read); a
 * history read that stopped short makes the earlier rulings' count a floor ("19+").
 *
 * Every control is drawn only when its handler is passed. Placing a put-in or a lot and linking a
 * lot to a put-in are map tasks (B01-6b): the caller draws the task in `task`, over the blocks, and
 * the entry points rest until it is saved or discarded. Writing what a sign says is the posted-rules
 * editor's, not built yet: drawn as the board draws it, it says so instead of acting.
 */

export type AccessViewProps = {
  /** The tab's data; `undefined` while it loads, `failed` when the record or access failed. */
  data: Loadable<AccessData>;
  /** Ask again for every read that failed. */
  onRetry?: () => void;
  /** Tried again; the fresh answers aren't in. */
  retryPending?: boolean;
  lit?: string | null;
  /** The clock the ruling's days are counted to. */
  now: number;
  /**
   * Rule the body (or clear the ruling). Ruling no public access passes its reason. Resolves whether
   * it landed: a refusal is a toast, and the reason dialog stays open over what was typed.
   */
  onRule?: (verdict: PublicAccessVerdict | null, reason?: string) => Promise<boolean>;
  /** The viewer may place put-ins and lots (`body.access`): the map tools' entry points are drawn. */
  canPlace?: boolean;
  /**
   * Make a mapped launch an official put-in, in place. `UNAVAILABLE` draws the lever and says it
   * isn't available yet: the server's only official write inserts a second put-in beside the
   * launch (without its parking or walk) rather than promoting it, so it is never called from here.
   */
  onMakeOfficial?: ((putIn: PutInRow) => void) | typeof UNAVAILABLE;
  /** Hide a put-in, with the reason. Resolves whether it landed (a refusal is a toast). */
  onHide?: (putIn: PutInRow | ReportedRow, reason: string) => Promise<boolean>;
  /** Put a hidden one back. It gives something back, so it asks nothing. */
  onPutBack?: (hidden: HiddenRow) => void;
  /** Start placing a put-in on the map (P). */
  onAddPutIn?: () => void;
  /** Start placing a lot on the map (L). */
  onAddLot?: () => void;
  /** Start linking a lot to this put-in on the map — any put-in, an official one included. */
  onLinkLot?: (putIn: PutInRow) => void;
  /** The map task in progress, drawn over the blocks; its entry points rest while it is up. */
  task?: ReactNode;
  /** A lot's card (opened from its mark on the map), an inset card over the tab. */
  card?: ReactNode;
};

const TOOLS = {
  rules: 'Writing what a sign says comes with the posted-rules editor.',
  official: 'Making a launch official where it stands, keeping its parking and walk.',
};

/**
 * A walk a moderator's lot link stored: a straight line from the lot, until it is routed.
 * Trails weave, so it is a floor — written as one, never as a measured route. Distances only: no
 * word here says the way or the ice is safe (D3).
 */
export const WALK_WORDS = {
  atLeast: 'at least',
  why: 'A straight line from the lot. The walk is at least this, and can be much longer.',
};

/** The group heads' sub-heading row (the thresholds sheet's): 13 px sentence case over a rule. */
const GROUP =
  'flex items-baseline justify-between border-0 border-b border-solid border-line2 pt-(--space-2_5) pb-(--space-1_5) first:pt-(--space-1)';

const SOURCE_HEAD: Record<PutInRow['source'], { title: ReactNode; aside: string }> = {
  official: { title: 'Official', aside: 'Walk' },
  osm: {
    title: (
      <>
        From<Tag className="ms-(--space-2)">OSM</Tag>
      </>
    ),
    aside: 'Shown in the app',
  },
  derived: { title: 'From reports', aside: 'Shown in the app' },
};

export function AccessView({
  data,
  onRetry,
  retryPending = false,
  lit = null,
  now,
  onRule,
  canPlace = false,
  onMakeOfficial,
  onHide,
  onPutBack,
  onAddPutIn,
  onAddLot,
  onLinkLot,
  task,
  card,
}: AccessViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const tasked = task != null;
  // A key answers only while its control is drawn: none while the tab loads or its read failed
  // (the inspector listens then too), and R only while the posted rules' tile is there.
  const ready = data !== undefined && !isFailed(data) ? data : null;
  useTabKeys(root, [
    { key: 'P', run: () => onAddPutIn?.(), enabled: !!onAddPutIn && ready !== null && !tasked },
    { key: 'L', run: () => onAddLot?.(), enabled: !!onAddLot && ready !== null && !tasked },
    {
      key: 'R',
      run: () => sayUnavailable(TOOLS.rules),
      enabled: canPlace && ready?.postedRule === null,
    },
  ]);
  if (data === undefined) {
    return (
      <TabBody aria-busy="true" data-slot="access-tab">
        <LoadingSection lines={4} />
        <LoadingSection lines={8} />
        <LoadingSection lines={2} />
      </TabBody>
    );
  }
  if (isFailed(data)) {
    return (
      <TabBody data-slot="access-tab">
        <ReadFailures
          failures={[]}
          whole="Couldn’t read this body’s record or its access."
          onRetry={onRetry}
          pending={data.pending}
        />
      </TabBody>
    );
  }
  const { spots } = data;
  const reported = reportedOf(data);
  const hidden = spots === null || spots === undefined || isFailed(spots) ? [] : spots.hidden;
  const groups = (['official', 'osm', 'derived'] as const)
    .map((source) => ({
      source,
      rows: data.putIns.filter((p) => p.source === source),
      reported: source === 'derived' ? reported : [],
    }))
    .filter((g) => g.rows.length + g.reported.length > 0);
  return (
    <div className="relative flex min-h-full flex-col">
      <TabBody ref={root} data-slot="access-tab">
        <ReadFailures failures={data.failures} onRetry={onRetry} pending={retryPending} />
        {task}
        <RulingSection data={data} lit={lit} now={now} onRule={onRule} />
        <Section title="Put-ins" count={data.putIns.length + reported.length} data-slot="put-ins">
          {groups.length > 0 && (
            <ul className="flex flex-col">
              {groups.map((g) => (
                <li key={g.source} className="flex flex-col">
                  <span data-slot="put-in-group" className={GROUP}>
                    <span className="text-row text-fg1">{SOURCE_HEAD[g.source].title}</span>
                    <span className="text-assist text-fg3">{SOURCE_HEAD[g.source].aside}</span>
                  </span>
                  <ul className="flex flex-col">
                    {g.rows.map((p) => (
                      <PutInItem
                        key={p.id}
                        putIn={p}
                        lit={lit}
                        onMakeOfficial={onMakeOfficial}
                        hide={onHide && <HideAsk of={p} spots={spots} onHide={onHide} />}
                        onLinkLot={tasked ? undefined : onLinkLot}
                      />
                    ))}
                    {g.reported.map((r) => (
                      <SpotItem
                        key={r.id}
                        data-slot="reported-put-in"
                        {...litAttr(lit, litId.putIn(r.id))}
                        name={r.name}
                        line={reportsWords(r)}
                        action={onHide && <HideAsk of={r} spots={spots} onHide={onHide} />}
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {spots === undefined && (
            <span aria-hidden="true" data-slot="spots-loading" className="py-(--space-1_5)">
              <LoadingLine width="60%" />
            </span>
          )}
          {hidden.length > 0 && (
            <div data-slot="hidden-put-ins" className="flex flex-col">
              <span data-slot="put-in-group" className={GROUP}>
                <span className="text-row text-fg1">Hidden</span>
                <span className="text-assist text-fg3">Only staff see these</span>
              </span>
              <ul className="flex flex-col">
                {hidden.map((h) => (
                  <SpotItem
                    key={h.id}
                    data-slot="hidden-put-in"
                    name={h.name}
                    line={hiddenWords(h)}
                    action={
                      onPutBack && (
                        <Button size="xs" onClick={() => onPutBack(h)}>
                          Put back
                        </Button>
                      )
                    }
                  />
                ))}
              </ul>
            </div>
          )}
          {(onAddPutIn || onAddLot) && !tasked && (
            <div className="mt-(--space-1_5) flex flex-wrap gap-(--space-2)">
              {onAddPutIn && (
                <Button size="sm" data-slot="add-put-in" onClick={onAddPutIn}>
                  Add a put-in
                  <Kbd variant="dim" aria-hidden="true">
                    P
                  </Kbd>
                </Button>
              )}
              {onAddLot && (
                <Button size="sm" data-slot="add-lot" onClick={onAddLot}>
                  Add a lot
                  <Kbd variant="dim" aria-hidden="true">
                    L
                  </Kbd>
                </Button>
              )}
            </div>
          )}
        </Section>
        {data.alerts.length > 0 && (
          <Section title="Alerts" count={data.alerts.length} data-slot="alerts">
            <ul className="flex flex-col">
              {data.alerts.map((a) => (
                <li
                  key={a.id}
                  className="flex items-baseline justify-between gap-(--space-3) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-row text-fg">{a.label}</span>
                    {a.on !== null && <span className="text-assist text-fg3">{a.on}</span>}
                  </span>
                  {a.official && <Badge tone="lit">Pinned</Badge>}
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section
          title="Posted rules"
          count={data.postedRule === null ? 0 : 1}
          data-slot="posted-rules"
        >
          {data.postedRule !== null ? (
            <p className="text-row leading-list text-fg1">{data.postedRule}</p>
          ) : (
            canPlace && (
              <EntryTile
                glyph={SIGN}
                title="Add what a sign says"
                description="For the ice only, a put-in or lot gets its own"
                kbd="R"
                what={TOOLS.rules}
              />
            )
          )}
        </Section>
      </TabBody>
      {card}
    </div>
  );
}

/** A sign on its post, its lines still blank. */
const SIGN = (
  <svg viewBox="22 0 44 40" fill="none" aria-hidden="true">
    <path d="M44 30 V38" stroke="var(--fg2)" />
    <rect x="24.5" y="3.5" width="39" height="26" stroke="var(--fg2)" />
    <path d="M30 11 H58 M30 17 H52 M30 23 H46" stroke="var(--fg)" strokeDasharray="2 2" />
  </svg>
);

function RulingSection({
  data,
  lit,
  now,
  onRule,
}: {
  data: AccessData;
  lit: string | null;
  now: number;
  onRule: AccessViewProps['onRule'];
}) {
  const { ruling } = data;
  const rule = (v: PublicAccessVerdict | null) => () => void onRule?.(v);
  // Mounted whatever the verdict: confirmed, the ruling shows at once (the latest press wins), and
  // the dialog stays over it until its own answer — a refusal is said over the kept reason.
  const noAccess = onRule && (
    <ReasonAsk
      trigger={
        <Button size="sm" hidden={ruling.verdict === 'none'}>
          Rule no public access
        </Button>
      }
      title="Rule no public access"
      description="The body dims on the map and drops out of every push. Skaters read the ruling and its date."
      confirm="Rule no public access"
      label="Reason · kept in History"
      // The ruling's reason is its audit row's (D261).
      maxLength={AUDIT_REASON_MAX}
      onConfirm={(reason) => onRule('none', reason)}
    />
  );
  return (
    <Section
      title="Public access"
      data-slot="public-access"
      {...litAttr(lit, litId.ruling)}
      className={LIT_ROW}
    >
      {ruling.statement !== null && (
        <p
          data-slot="ruling-statement"
          className="border-0 border-l border-solid border-fg3 px-(--space-3) text-body leading-(--lead-snug) text-fg"
        >
          {ruling.statement}
        </p>
      )}
      {ruling.verdict !== null && ruling.decidedAt !== null && ruling.history === undefined && (
        // The strip's place while who ruled is on its way: its kickers, its line, its two states.
        <span
          aria-hidden="true"
          data-slot="ruling-strip-loading"
          className="flex flex-col gap-(--space-1_5)"
        >
          <LoadingLine width="100%" />
          <LoadingLine width="100%" />
          <LoadingLine width="60%" />
        </span>
      )}
      {ruling.verdict !== null && ruling.decidedAt !== null && isFailed(ruling.history) && (
        <span data-slot="ruling-history-failed" className="text-assist leading-list text-fg3">
          Who ruled and what stood before couldn’t be read
        </span>
      )}
      {ruling.verdict !== null &&
        ruling.decidedAt !== null &&
        typeof ruling.history === 'object' &&
        !isFailed(ruling.history) &&
        ruling.before === undefined && (
          // The history landed without the row that made this ruling: say so, never a blank.
          <span data-slot="ruling-history-absent" className="text-assist leading-list text-fg3">
            {ruling.history.capped
              ? 'Who ruled and what stood before are past what this read shows'
              : `Who ruled and what stood before: ${NOT_RECORDED}`}
          </span>
        )}
      {ruling.verdict !== null && ruling.decidedAt !== null && ruling.before !== undefined && (
        <RulingStrip
          before={ruling.before}
          verdict={ruling.verdict}
          decidedAt={ruling.decidedAt}
          decidedBy={ruling.decidedBy}
          now={now}
        />
      )}
      {earlierWords(ruling.history) !== null && (
        <span data-slot="ruling-earlier" className="text-assist leading-list text-fg3">
          {earlierWords(ruling.history)}
        </span>
      )}
      {onRule && (
        <div className={cn('flex flex-wrap gap-(--space-2)')}>
          {ruling.verdict !== 'open' && (
            <Button size="sm" onClick={rule('open')}>
              Rule accessible
            </Button>
          )}
          {noAccess}
          {ruling.verdict !== null && (
            <Button size="sm" onClick={rule(null)}>
              Clear the ruling
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}

/** Hiding asks why, and says first what goes with it: until that's read, it can't be confirmed. */
function HideAsk<P extends PutInRow | ReportedRow>({
  of,
  spots,
  onHide,
}: {
  of: P;
  spots: AccessData['spots'];
  onHide: (putIn: P, reason: string) => Promise<boolean>;
}) {
  const covers = coversOf(spots, of.id);
  return (
    <ReasonAsk
      trigger={<Button size="xs">Hide</Button>}
      title={`Hide ${of.name}`}
      description={hideWords(of.name, covers)}
      confirm="Hide"
      label="Reason · kept in History"
      // The hide's reason is its audit row's (D261).
      maxLength={AUDIT_REASON_MAX}
      ready={covers !== undefined && !isFailed(covers)}
      onConfirm={(reason) => onHide(of, reason)}
    />
  );
}

/** A launch with no row of its own to edit: its name, what's known of it, and the one thing to do with it. */
function SpotItem({
  name,
  line,
  action,
  ...rest
}: { name: string; line: string | null; action: ReactNode } & ComponentProps<'li'>) {
  return (
    <li
      {...rest}
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-(--space-3) gap-y-(--space-0_5) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0',
        LIT_ROW,
      )}
    >
      <span className="flex min-w-0 flex-col gap-(--space-0_5)">
        <span className="truncate text-row text-fg">{name}</span>
        {line !== null && <span className="text-assist leading-list text-fg3">{line}</span>}
      </span>
      {action}
    </li>
  );
}

function PutInItem({
  putIn: p,
  lit,
  onMakeOfficial,
  hide,
  onLinkLot,
}: {
  putIn: PutInRow;
  lit: string | null;
  /** Its *Hide*, where the viewer may. An official one is staff's own, and has none. */
  hide: ReactNode;
} & Pick<AccessViewProps, 'onMakeOfficial' | 'onLinkLot'>) {
  const walk =
    p.walk !== null ? (
      <span
        data-slot="put-in-walk"
        title={p.walk.atLeast ? WALK_WORDS.why : undefined}
        className="flex items-baseline justify-end gap-(--space-2) justify-self-end"
      >
        {p.walk.atLeast && (
          <span className="text-kick whitespace-nowrap text-fg3">{WALK_WORDS.atLeast}</span>
        )}
        <span className="font-(family-name:--family-mono) text-mono-sm font-medium text-fg1 tabular-nums">
          {p.walk.meters.toLocaleString('en-US')}
        </span>
        <span className="w-(--space-3) font-(family-name:--family-mono) text-kick text-fg3">m</span>
      </span>
    ) : onLinkLot ? (
      <Button size="xs" className="justify-self-end" onClick={() => onLinkLot(p)}>
        Link a lot
      </Button>
    ) : null;
  // A put-in with a lot already can be linked to another (or none), an official one included.
  const relink = onLinkLot && p.walk !== null && (
    <Button size="xs" onClick={() => onLinkLot(p)}>
      Change lot
    </Button>
  );
  const levers = p.source !== 'official' && (onMakeOfficial || hide);
  const actions = (levers || relink) && (
    <span className="flex gap-(--space-1_5)">
      {
        // One rule with the write (`putIns.promote`) and the old editor's list, for the button
        // drawn live and the one drawn unavailable alike.
        !levers || !canMakeOfficial(p) ? null : onMakeOfficial === UNAVAILABLE ? (
          <UnavailableButton size="xs" what={TOOLS.official}>
            Make official
          </UnavailableButton>
        ) : (
          onMakeOfficial && (
            <Button size="xs" onClick={() => onMakeOfficial(p)}>
              Make official
            </Button>
          )
        )
      }
      {levers && hide}
      {relink}
    </span>
  );
  // An official launch names no landmark (its name is its own): its second line is only its levers.
  const twoLines = p.source !== 'official' || Boolean(actions);
  return (
    <li
      data-slot="put-in"
      {...litAttr(lit, litId.putIn(p.id))}
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-(--space-3) border-0 border-b border-dotted border-line last:border-b-0',
        twoLines ? 'gap-y-(--space-0_5) py-(--space-1_5)' : 'min-h-(--space-6)',
        LIT_ROW,
      )}
    >
      <span className="truncate text-row text-fg">{p.name}</span>
      {walk ?? <span />}
      {twoLines && (
        <>
          <span className="truncate text-assist text-fg3">
            {p.source === 'official' ? null : p.where === undefined ? (
              <LoadingLine width="7rem" />
            ) : isFailed(p.where) ? (
              <CouldntRead />
            ) : (
              // No landmark close enough to name it by: said, never an empty line.
              (p.where ?? 'No landmark near it')
            )}
          </span>
          {actions || <span />}
        </>
      )}
    </li>
  );
}
