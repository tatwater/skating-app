import type { RetentionFate } from '@skating/core';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { SectionSlug } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import {
  type BoxSize,
  RULER_SCALE,
  type RulerGroup,
  type RulerPlaced,
  rulerGroupsOf,
  rulerLayoutOf,
} from './retentionModel';
import * as R from './retentionWords';

/**
 * **How long things are kept** (board 6.9's band): core's `RETENTION_RULER` drawn as a time line —
 * the durations on a log scale (every tenfold step the same distance, 15 minutes to 180 days), a
 * break, then the two rules that aren't durations, 1 July (the season turns over) and *for good*.
 * Each keep's line rises from its tick; its things sit beside the line, each with its fate's mark
 * (the legend at the rule's end): a lit square erases a user, a gray square is deleted for good, a
 * hollow square is marked expired and kept, a hollow circle is never swept.
 *
 * The boxes are measured where they'll sit and placed by `rulerLayoutOf` (nothing by hand). Below
 * {@link WIDE_PX} the line can't hold them, so the same groups read as a list, each keep's words
 * over its things. Decoration aside, a reader hears the list: the line is hidden from them.
 */

/** Narrower than this, the ruler is a list. */
export const WIDE_PX = 900;
/** The axis's height under the boxes: the tick marks and their words. */
const AXIS_PX = 34;

const MARK: Record<RetentionFate, string> = {
  erasesUser: 'bg-fg shadow-[0_0_0_2px_var(--line2)]',
  deletedForGood: 'bg-fg2',
  markedExpired: 'bg-transparent inset-ring inset-ring-fg2',
  neverSwept: 'rounded-full bg-transparent inset-ring inset-ring-fg3',
};

function Mark({ fate }: { fate: RetentionFate }) {
  return (
    <i
      aria-hidden="true"
      data-slot="ruler-mark"
      data-fate={fate}
      className={cn('block size-[0.4375rem] shrink-0', MARK[fate])}
    />
  );
}

/** The legend at the rule's end: the four fates. */
export function RulerLegend({ className }: { className?: string }) {
  return (
    <span
      data-slot="ruler-legend"
      className={cn(
        'flex flex-wrap items-center gap-x-(--space-4_5) gap-y-(--space-1) text-kick leading-none font-medium tracking-kick text-fg3 uppercase',
        className,
      )}
    >
      {(Object.keys(R.FATE_WORDS) as RetentionFate[]).map((f) => (
        <span key={f} className="inline-flex items-center gap-(--space-2)">
          <Mark fate={f} />
          {R.FATE_WORDS[f]}
        </span>
      ))}
    </span>
  );
}

function Items({ group, right }: { group: RulerGroup; right?: boolean }) {
  return (
    <>
      {group.items.map((item) => (
        <span
          key={item.id}
          data-slot="ruler-item"
          data-fate={item.fate}
          className={cn(
            'flex items-center gap-(--space-2) text-assist leading-(--lead-snug) whitespace-nowrap',
            item.fate === 'erasesUser' ? 'font-medium text-fg' : 'text-fg2',
            right && 'flex-row-reverse',
          )}
        >
          <Mark fate={item.fate} />
          {item.label}
        </span>
      ))}
    </>
  );
}

export function RetentionRuler({ className }: { className?: string }) {
  const groups = useMemo(() => rulerGroupsOf(), []);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<BoxSize[] | null>(null);

  // The ruler's width, as it changes.
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const wide = width >= WIDE_PX;
  // Each group's box, measured once drawn (fonts in) — then placed.
  useLayoutEffect(() => {
    if (!wide) return;
    const el = box.current;
    if (el === null) return;
    const read = () => {
      const found = [...el.querySelectorAll<HTMLElement>('[data-slot="ruler-group"]')];
      // Only the line draws the boxes: a read while the list is drawn (the fonts settling after an
      // unclean layout chose it) finds none, and keeps the sizes it had — never an empty set that
      // would flip the band back to a line of invisible boxes.
      if (found.length !== groups.length) return;
      setSizes(
        found.map((g) => {
          const r = g.getBoundingClientRect();
          return { w: Math.ceil(r.width), h: Math.ceil(r.height) };
        }),
      );
    };
    read();
    void document.fonts?.ready.then(read);
  }, [wide, groups.length]);

  const layout =
    wide && sizes !== null && sizes.length === groups.length
      ? rulerLayoutOf(groups, sizes, width)
      : null;
  // A width the line can't hold every box at (two boxes each across the other's line): a list.
  const line = wide && (layout === null || layout.clean);
  const placed: RulerPlaced[] | null = layout?.clean ? layout.placed : null;
  const top =
    placed === null ? 0 : Math.max(...placed.map((p, i) => p.bottom + (sizes?.[i]?.h ?? 0)));

  return (
    <div
      data-slot="retention-ruler"
      data-layout={line ? 'line' : 'list'}
      className={cn(
        'flex flex-col gap-heading px-gutter pt-(--space-3_5) pb-(--space-2)',
        className,
      )}
    >
      {/* The legend ends the rule where it fits; under it, wrapping, where it doesn't. */}
      <SectionSlug title={R.RULER_HEAD} {...(line && { end: <RulerLegend /> })} />
      {!line && <RulerLegend />}
      <div ref={box} className="relative min-w-0">
        {line ? (
          <>
            {/* A reader hears the keeps as a list; the line is for the eye. */}
            <ul aria-label={R.RULER_LABEL} className="sr-only">
              {groups.map((g) => (
                <li key={g.key}>
                  {`${g.tick}: ${g.items.map((it) => `${it.label}, ${R.FATE_WORDS[it.fate].toLowerCase()}`).join('; ')}`}
                </li>
              ))}
            </ul>
            <div
              data-slot="ruler-line"
              aria-hidden="true"
              className="relative"
              style={{ height: placed === null ? undefined : AXIS_PX + top + 6 }}
            >
              <i
                aria-hidden="true"
                className="absolute inset-x-0 h-(--stroke-hair) bg-line2"
                style={{ bottom: AXIS_PX }}
              />
              {groups.map((g, i) => {
                const p = placed?.[i];
                const h = sizes?.[i]?.h ?? 0;
                return (
                  <div key={g.key} data-slot="ruler-tick" data-key={g.key}>
                    <div
                      data-slot="ruler-group"
                      className={cn(
                        'absolute flex flex-col gap-(--space-0_5)',
                        p?.right && 'items-end',
                        p === undefined && 'invisible',
                      )}
                      style={
                        p === undefined
                          ? { left: 0, bottom: AXIS_PX }
                          : { left: p.x0, bottom: AXIS_PX + p.bottom }
                      }
                    >
                      <Items group={g} {...(p?.right && { right: true })} />
                    </div>
                    {p !== undefined && (
                      <>
                        <i
                          aria-hidden="true"
                          className="absolute w-(--stroke-hair) bg-line2"
                          style={{ left: p.x, bottom: AXIS_PX, height: p.bottom + h }}
                        />
                        <i
                          aria-hidden="true"
                          className="absolute h-[0.5625rem] w-(--stroke-hair) bg-fg3"
                          style={{ left: p.x, bottom: AXIS_PX - 5 }}
                        />
                        <span
                          aria-hidden="true"
                          data-slot="ruler-at"
                          className={cn(
                            'absolute font-(family-name:--family-mono) text-mono-sm leading-none whitespace-nowrap text-fg1',
                            p.right ? '-translate-x-full' : '-translate-x-1/2',
                          )}
                          style={{ left: p.right ? p.x + 1 : p.x, bottom: AXIS_PX - 19 }}
                        >
                          {g.tick}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
              {placed !== null && (
                // The break: the durations end, the calendar's rules begin.
                <svg
                  aria-hidden="true"
                  data-slot="ruler-break"
                  viewBox="0 0 14 15"
                  className="absolute h-[0.9375rem] w-[0.875rem]"
                  style={{ left: Math.round(RULER_SCALE.brk * width - 7), bottom: AXIS_PX - 7 }}
                >
                  <rect x="2" y="0" width="10" height="15" fill="var(--bg)" />
                  <path d="M3 15L7 0M7 15L11 0" stroke="var(--fg3)" strokeWidth="1" fill="none" />
                </svg>
              )}
            </div>
          </>
        ) : (
          <dl data-slot="ruler-list" aria-label={R.RULER_LABEL} className="m-0 flex flex-col">
            {groups.map((g) => (
              <div
                key={g.key}
                data-slot="ruler-tick"
                data-key={g.key}
                className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-(--space-2_5) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-1_5) last:border-b-0"
              >
                <dt className="font-(family-name:--family-mono) text-mono-sm leading-(--lead-snug) text-fg1">
                  {g.tick}
                </dt>
                <dd className="m-0 flex min-w-0 flex-wrap gap-x-(--space-3) gap-y-(--space-0_5)">
                  <Items group={g} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
