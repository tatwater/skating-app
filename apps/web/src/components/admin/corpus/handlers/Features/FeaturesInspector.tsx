import { AUDIT_REASON_MAX } from '@skating/core';
import { type ComponentProps, type ReactNode, type RefObject, useRef, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import { Field, FieldError, FieldLabel, Input } from '@/components/kit/input';
import { Note } from '@/components/kit/note';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import {
  type DecidedState,
  InspectorFrame,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../../inspector/InspectorFrame';
import {
  type ChainLink,
  chainOf,
  demoteLine,
  type FeatureItem,
  type FeatureVerb,
  offered,
  refusalsSaid,
  sinceLine,
} from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';

/**
 * **Board 4.10, drawn from props** — the Known features inspector inside the shared frame:
 *
 * - **Head**: the lake, and *Open in Body →* to its Hazards tab with this feature lit (the caller's).
 * - **The map band** (the caller's: `FeatureHeadMap` in the app, a still in a story): the lake over
 *   the summer aerial, the feature's footprint, its kind in the key, *On the map since …*.
 * - **Where it came from**: the pins and the pattern (or the pin, or *Drawn by hand*), the promotion
 *   with who and why, then the feature — *drawn every winter since, until someone demotes it* on the
 *   map, *Demoted* with who and why off it.
 * - **Since then** (a pattern's): pins that joined it after the promotion, or *Not recorded*.
 * - **Shown with it**: the note skaters see, quoted.
 * - **The reason and the bar**: on the map, *Reason · kept in the history* and *Demote* (D), its line
 *   (GR49) its tooltip; off it, an optional reason and *Reactivate* (R). Each only where `can` allows
 *   it; a refusal is said once in the body, never a disabled button. An empty reason on *Demote*
 *   brings the field forward and says so, sending nothing.
 *
 * No reads, no writes: the container binds them. A refusal from a write is the shell's toast (D268).
 * Nothing here says anything about the ice (D3).
 */

export type FeatureDecision =
  | { verb: 'demoteFeature'; reason: string }
  | { verb: 'reactivateFeature'; reason: string };

export type FeaturesInspectorProps = {
  item: FeatureItem;
  locked: DecidedState | null;
  now: number;
  /** The map band: `FeatureHeadMap` in the app, a still in a story; `null` draws none. */
  map: ReactNode;
  /** The head's way into the Body console. */
  bodyLink?: ReactNode;
  onDecide: (decision: FeatureDecision) => Promise<boolean>;
  pending: FeatureVerb | null;
  pane?: RefObject<HTMLElement | null>;
  timeZone?: string;
};

function Part({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('px-(--space-5) pt-(--space-5_5)', className)} {...props} />;
}

/** *A reason is required* — the write's own words, said under the field before anything is sent. */
const REASON_REQUIRED = 'A reason is required';

/** One link of the chain: a square on a hairline, its head, a person, its line, a quoted reason. */
function Chain({ links }: { links: readonly ChainLink[] }) {
  return (
    <ol data-slot="features-chain" className="m-0 flex list-none flex-col p-0">
      {links.map((link, i) => (
        <li
          key={link.key}
          data-slot="features-chain-link"
          data-now={link.now ? '' : undefined}
          className="relative grid grid-cols-[1.375rem_minmax(0,1fr)] gap-x-(--space-2_5) pb-(--space-3) last:pb-0"
        >
          <span aria-hidden="true" className="relative">
            {i < links.length - 1 && (
              <i className="absolute top-(--space-4) -bottom-(--space-3) left-[10px] w-(--stroke-hair) bg-line2" />
            )}
            <i
              className={cn(
                'absolute top-[5px] left-[6px] size-[9px] border border-solid',
                link.now ? 'border-fg bg-fg shadow-[0_0_8px_var(--lift-30)]' : 'border-fg3 bg-bg',
              )}
            />
          </span>
          <div className="flex min-w-0 flex-col gap-(--space-1)">
            <span
              className={cn(
                'text-body leading-snug font-medium',
                link.now ? 'text-fg' : 'text-fg2',
              )}
            >
              {link.head}
            </span>
            {link.person !== null && (
              <PersonLockup name={link.person} src={link.personSrc} size="sm" />
            )}
            {link.sub !== null && (
              <span className="text-assist leading-list text-fg3">{link.sub}</span>
            )}
            {link.quote !== null && (
              <q className="text-assist leading-list text-fg2 italic">{link.quote}</q>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function FeaturesInspector({
  item,
  locked,
  now: _now,
  map,
  bodyLink,
  onDecide,
  pending,
  pane,
  timeZone,
}: FeaturesInspectorProps) {
  // The reason typed is this feature's: another feature opens on an empty field.
  const [typed, setTyped] = useState<{ feature: string; text: string }>({
    feature: item.feature,
    text: '',
  });
  const [asked, setAsked] = useState<string | null>(null);
  const reason = typed.feature === item.feature ? typed.text : '';
  const missing = asked === item.feature && reason.trim() === '';
  const field = useRef<HTMLInputElement | null>(null);
  const canDemote = offered(item, 'demoteFeature');
  const canReactivate = offered(item, 'reactivateFeature');
  const busy = pending !== null;
  const send = (d: FeatureDecision) => {
    if (busy) return;
    void onDecide(d).then((landed) => {
      if (landed) setTyped({ feature: item.feature, text: '' });
    });
  };
  const demote = () => {
    if (reason.trim() === '') {
      setAsked(item.feature);
      field.current?.focus();
      return;
    }
    send({ verb: 'demoteFeature', reason: reason.trim() });
  };
  const refused = refusalsSaid(item);
  const since = sinceLine(item, timeZone);
  const verb: FeatureVerb | null = canDemote
    ? 'demoteFeature'
    : canReactivate
      ? 'reactivateFeature'
      : null;

  const head = (
    <>
      <InspectorHeadTitle>{item.lake}</InspectorHeadTitle>
      {bodyLink != null && <InspectorHeadEnd>{bodyLink}</InspectorHeadEnd>}
    </>
  );

  const actions =
    verb === null ? null : (
      <ActionBar
        data-slot="features-actions"
        aria-label={W.bar}
        pane={pane}
        groups={[
          {
            id: 'feature',
            items: [
              verb === 'demoteFeature'
                ? {
                    id: 'demote',
                    label: W.demote,
                    what: demoteLine(item),
                    danger: true,
                    armed: reason.trim() !== '',
                    onPress: demote,
                    loading: pending === 'demoteFeature',
                    disabled: busy,
                  }
                : {
                    id: 'reactivate',
                    label: W.reactivate,
                    what: W.whatReactivate,
                    onPress: () => send({ verb: 'reactivateFeature', reason: reason.trim() }),
                    loading: pending === 'reactivateFeature',
                    disabled: busy,
                  },
            ],
          },
        ]}
      />
    );

  return (
    <InspectorFrame head={head} actions={actions} locked={locked}>
      <div data-slot="features-handler" className="@container">
        {map}
        {refused.length > 0 && (
          <Part className="flex flex-col gap-(--space-2)">
            {refused.map((r) => (
              <Note key={r} data-slot="features-refusal">
                {r}
              </Note>
            ))}
          </Part>
        )}
        <Part>
          <Section title={W.whereItCameFrom} data-slot="features-origin">
            <Chain links={chainOf(item, timeZone)} />
          </Section>
        </Part>
        {since !== null && (
          <Part>
            <Section title={W.sinceThen} data-slot="features-since">
              <p className="m-0 text-row leading-list text-fg1">{since}</p>
            </Section>
          </Part>
        )}
        <Part>
          <Section title={W.shownWithIt} data-slot="features-note">
            {item.note === null ? (
              <p className="m-0 text-row leading-list text-fg3">{W.noNote}</p>
            ) : (
              <blockquote className="m-0 border-0 border-l border-solid border-fg3 px-(--space-3) py-(--space-0_5) text-row leading-list text-fg2 italic">
                {item.note}
              </blockquote>
            )}
          </Section>
        </Part>
        {verb !== null && (
          <Part className="pb-(--space-5_5)">
            <Field data-slot="features-reason" invalid={missing}>
              <FieldLabel>
                {verb === 'demoteFeature' ? W.reasonLabel : W.reactivateLabel}
              </FieldLabel>
              <Input
                ref={field}
                value={reason}
                maxLength={AUDIT_REASON_MAX}
                readOnly={busy}
                placeholder={
                  verb === 'demoteFeature' ? W.reasonPlaceholder : W.reactivatePlaceholder
                }
                onChange={(e) => setTyped({ feature: item.feature, text: e.currentTarget.value })}
              />
              {missing && <FieldError match>{REASON_REQUIRED}</FieldError>}
            </Field>
          </Part>
        )}
      </div>
    </InspectorFrame>
  );
}
