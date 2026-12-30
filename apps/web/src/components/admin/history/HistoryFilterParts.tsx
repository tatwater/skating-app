import { HISTORY_GROUP_LABELS, type HistoryGroup, MACHINE_ACTOR } from '@skating/core';
import { type ReactNode, useId } from 'react';
import { Avatar } from '@/components/kit/avatar';
import { Button } from '@/components/kit/button';
import { DropdownMenuCaret } from '@/components/kit/dropdown-menu';
import { Input } from '@/components/kit/input';
import { cn } from '@/lib/utils';
import {
  firstName,
  HISTORY_WORDS,
  type HistoryFilter,
  isCalendarDay,
  shownWords,
  WHEN_CHOICES,
  WHEN_LABELS,
  type WhenChoice,
} from './historyFilter';

/**
 * **History's filter, drawn** (board *5.4 Body | History | Filters*) — the parts the Body console's
 * History and a person's History share: the quiet *Filter* button beside the head, the open panel
 * (What, When, Who, each one row of choices), the closed filter's one line with *Clear*, the empty
 * answer with its way out, and the foot under a capped list with *Older*. Every part is a prop's
 * drawing; the page's wiring (`useHistoryPages`) holds the filter in the address and reads.
 */

/** A staffer the Who row offers. */
export interface WhoChoice {
  id: string;
  name: string;
  /** Their photo; the initials show without one. */
  src?: string | null;
}

/** The quiet button at History's head: lit while a filter is on or the panel is open. */
export function HistoryFilterButton({
  open,
  on,
  onToggle,
  controls,
}: {
  open: boolean;
  on: boolean;
  onToggle: () => void;
  /** The panel's id, while it is drawn. */
  controls?: string;
}) {
  return (
    <Button
      size="xs"
      variant={on || open ? 'primary' : 'outline'}
      data-slot="history-filter-button"
      data-on={on ? '' : undefined}
      aria-expanded={open}
      {...(controls !== undefined ? { 'aria-controls': controls } : {})}
      onClick={onToggle}
    >
      {HISTORY_WORDS.filter}
      <DropdownMenuCaret />
    </Button>
  );
}

/** One row of the panel: its kicker, then its choices. */
function PanelRow({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-(--space-2)">
      <span
        id={id}
        className="flex h-btn-xs items-center text-kick leading-none font-semibold tracking-kick text-fg3 uppercase"
      >
        {label}
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: toggles that filter at once, not form fields — a named group, never a fieldset. */}
      <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-(--space-1_5)">
        {children}
      </div>
    </div>
  );
}

/** A choice in a row: pressed when it is the row's value. */
function Choice({
  on,
  onPress,
  children,
}: {
  on: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-slot="history-choice"
      onClick={onPress}
      className={cn(
        'inline-flex h-btn-xs cursor-pointer items-center gap-(--space-1_5) rounded-control px-(--space-2)',
        'border border-solid border-line bg-transparent text-assist leading-none whitespace-nowrap text-fg2 outline-none',
        'transition-[background-color,color] duration-(--duration-fast) ease-standard',
        'lit:bg-lift-05 lit:text-fg focus-visible:shadow-focus',
        'aria-pressed:border-fg1 aria-pressed:bg-fg1 aria-pressed:text-bg',
      )}
    >
      {children}
    </button>
  );
}

const Choices = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap gap-(--space-1_5)">{children}</div>
);

/**
 * The open panel: What (the page's own kinds of change, after *Everything*), When (any time, this
 * season, the last 30 days, a range of two days), Who (*Anyone*, each staffer who has acted here, and
 * the machine when it has). A choice changes the filter at once; nothing is applied later.
 */
export function HistoryFilterPanel({
  id,
  filter,
  groups,
  who,
  machine,
  whoCapped = false,
  onChange,
}: {
  id?: string;
  filter: HistoryFilter;
  groups: readonly HistoryGroup[];
  /** The staff who have acted, as the page read them. */
  who: readonly WhoChoice[];
  /** Whether the machine has acted (its choice is drawn only then, or while it's the filter). */
  machine: boolean;
  /** The staff were read short of everyone who has acted: the row says not everyone is listed. */
  whoCapped?: boolean;
  onChange: (next: HistoryFilter) => void;
}) {
  const set = (patch: Partial<HistoryFilter>) => onChange({ ...filter, ...patch });
  const pickWhen = (when: WhenChoice) =>
    set(when === 'range' ? { when } : { when, from: null, to: null });
  // A staffer picked from a link whose name the page hasn't read is kept as a choice, by id.
  const staff =
    filter.who !== null && filter.who !== MACHINE_ACTOR && !who.some((w) => w.id === filter.who)
      ? [...who, { id: filter.who, name: 'One staffer' }]
      : who;
  return (
    <div
      id={id}
      data-slot="history-filter-panel"
      className="flex flex-col gap-(--space-2_5) border border-solid border-line bg-panel p-(--space-3)"
    >
      <PanelRow label="What">
        <Choices>
          <Choice on={filter.what === null} onPress={() => set({ what: null })}>
            {HISTORY_WORDS.everything}
          </Choice>
          {groups.map((g) => (
            <Choice key={g} on={filter.what === g} onPress={() => set({ what: g })}>
              {HISTORY_GROUP_LABELS[g]}
            </Choice>
          ))}
        </Choices>
      </PanelRow>
      <PanelRow label="When">
        <Choices>
          {WHEN_CHOICES.map((w) => (
            <Choice key={w} on={filter.when === w} onPress={() => pickWhen(w)}>
              {WHEN_LABELS[w]}
            </Choice>
          ))}
        </Choices>
        {filter.when === 'range' && (
          <span data-slot="history-range" className="flex items-center gap-(--space-2)">
            <Input
              type="date"
              aria-label={HISTORY_WORDS.rangeFrom}
              className="w-auto font-(family-name:--family-mono)"
              value={filter.from ?? ''}
              onChange={(e) => {
                const day = e.target.value;
                set({ from: isCalendarDay(day) ? day : null });
              }}
            />
            <span className="text-assist text-fg3">to</span>
            <Input
              type="date"
              aria-label={HISTORY_WORDS.rangeTo}
              className="w-auto font-(family-name:--family-mono)"
              value={filter.to ?? ''}
              onChange={(e) => {
                const day = e.target.value;
                set({ to: isCalendarDay(day) ? day : null });
              }}
            />
          </span>
        )}
      </PanelRow>
      <PanelRow label="Who">
        <Choices>
          <Choice on={filter.who === null} onPress={() => set({ who: null })}>
            {HISTORY_WORDS.anyone}
          </Choice>
          {staff.map((w) => (
            <Choice key={w.id} on={filter.who === w.id} onPress={() => set({ who: w.id })}>
              <Avatar name={w.name} src={w.src ?? undefined} size="sm" aria-hidden="true" />
              {firstName(w.name)}
            </Choice>
          ))}
          {(machine || filter.who === MACHINE_ACTOR) && (
            <Choice on={filter.who === MACHINE_ACTOR} onPress={() => set({ who: MACHINE_ACTOR })}>
              {HISTORY_WORDS.machine}
            </Choice>
          )}
        </Choices>
        {whoCapped && (
          <span data-slot="history-who-capped" className="text-assist leading-list text-fg3">
            {HISTORY_WORDS.whoCapped}
          </span>
        )}
      </PanelRow>
    </div>
  );
}

/** The closed filter, in one line ("Places · by Teagan"), with *Clear*. */
export function HistoryFilterSummary({ text, onClear }: { text: string; onClear: () => void }) {
  return (
    <div
      data-slot="history-filter-summary"
      className="flex items-center gap-(--space-2) text-assist leading-list text-fg2"
    >
      <span className="min-w-0 truncate">{text}</span>
      <Button size="xs" variant="bare" className="ms-auto" onClick={onClear}>
        {HISTORY_WORDS.clear}
      </Button>
    </div>
  );
}

/** Nothing matched: said plainly, what was looked for, and the way out. */
export function HistoryNoMatch({ words, onClear }: { words: string; onClear: () => void }) {
  return (
    <div
      data-slot="history-no-match"
      className="flex flex-col items-start gap-(--space-2) pt-(--space-4) pb-(--space-1_5)"
    >
      <span className="text-body leading-list text-fg1">{HISTORY_WORDS.noMatch}</span>
      <span className="text-assist leading-list text-fg3">{words}</span>
      <Button size="xs" onClick={onClear}>
        {HISTORY_WORDS.clearFilter}
      </Button>
    </div>
  );
}

/**
 * Under a list the read stopped short of: how many are shown, and *Older* for the next page — only
 * where the read said where that page starts (`onOlder`), or while it is on its way.
 */
export function HistoryOlderFoot({
  shown,
  onOlder,
  pending,
}: {
  shown: number;
  onOlder: (() => void) | null;
  pending: boolean;
}) {
  return (
    <div
      data-slot="history-older"
      className="flex items-center gap-(--space-2_5) pt-(--space-1) text-assist leading-list text-fg3"
    >
      <span>{shownWords(shown)}</span>
      {(onOlder !== null || pending) && (
        <Button size="xs" className="ms-auto" loading={pending} onClick={() => onOlder?.()}>
          {HISTORY_WORDS.older}
        </Button>
      )}
    </div>
  );
}
