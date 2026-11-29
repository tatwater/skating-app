import { type KeyboardEvent, type Ref, useEffect, useId, useRef, useState } from 'react';

import { ListEnd } from '@/components/kit/list-end';
import { SkeletonText } from '@/components/kit/skeleton';
import { KEYS_PASS_THROUGH } from '@/lib/keys';

import { RunRow } from '../runs/RunRow';
import type { RunRowModel } from '../runs/runRows';
import * as W from './aerialWords';

/**
 * **The builds** (Machinery › Summer aerial's middle column): one row a build, newest first, on the
 * run list's kit-candidate row — the state chip and the scope chip over the campaign id, the stage
 * it reached and when it started under it, the age at the right. Drawn from props.
 *
 * - **One tab stop**, as the run list: a `listbox` reached through `aria-activedescendant`; ↑↓ move,
 *   Home/End jump, ⏎ or Space opens the build (and from the keys focus follows into the detail).
 *   `G` and `?` pass through to the keyboard layer.
 * - **Its end**: *All 2*, or *The newest 10* when the server says there are more. With none listed,
 *   what the entry is for — promising nothing (no build may ever have run).
 * - **States**: loading is skeleton rows; a failed read keeps what it had, and the route says it in
 *   a toast with *Try again* (D268), never here.
 */
export function BuildsList({
  rows,
  status,
  more,
  selectedId,
  onOpen,
  listRef,
}: {
  rows: readonly RunRowModel[];
  status: 'loading' | 'done' | 'failed';
  /** The server listed its newest and says there are more. */
  more: boolean;
  selectedId: string | null;
  onOpen: (id: string, from: 'keys' | 'press') => void;
  listRef?: Ref<HTMLDivElement>;
}) {
  const base = useId();
  const optionId = (i: number) => `${base}-build-${i}`;
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const pressing = useRef(false);
  useEffect(() => {
    if (selectedId !== null) setCursorId(selectedId);
  }, [selectedId]);
  const cursor = rows.findIndex((r) => r.id === cursorId);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (rows.length === 0) return;
    const step = (to: number) => {
      event.preventDefault();
      const row = rows[Math.max(0, Math.min(rows.length - 1, to))] as RunRowModel;
      setCursorId(row.id);
      document.getElementById(optionId(rows.indexOf(row)))?.scrollIntoView?.({ block: 'nearest' });
    };
    if (event.key === 'ArrowDown') return step(cursor < 0 ? 0 : cursor + 1);
    if (event.key === 'ArrowUp') return step(cursor < 0 ? 0 : cursor - 1);
    if (event.key === 'Home') return step(0);
    if (event.key === 'End') return step(rows.length - 1);
    if ((event.key === 'Enter' || event.key === ' ') && cursor >= 0 && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) onOpen((rows[cursor] as RunRowModel).id, 'keys');
    }
  };

  const loading = status === 'loading';
  return (
    <div
      data-slot="aerial-builds-scroll"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-(--space-14)"
    >
      {!loading && rows.length === 0 && status === 'done' && (
        <p
          data-slot="aerial-no-builds"
          className="m-0 px-gutter pt-(--space-4) text-assist leading-list text-fg2"
        >
          {W.NO_BUILDS}
        </p>
      )}
      <div
        ref={listRef}
        role="listbox"
        aria-label={W.BUILDS_LABEL}
        aria-busy={loading || undefined}
        aria-activedescendant={!loading && cursor >= 0 ? optionId(cursor) : undefined}
        tabIndex={0}
        data-slot="aerial-builds"
        {...{ [KEYS_PASS_THROUGH]: '' }}
        onKeyDown={onKeyDown}
        onPointerDown={() => {
          pressing.current = true;
        }}
        onFocus={() => {
          setFocused(true);
          const pressed = pressing.current;
          pressing.current = false;
          if (pressed || rows.length === 0 || cursor >= 0) return;
          const open = rows.findIndex((r) => r.id === selectedId);
          setCursorId((rows[Math.max(open, 0)] as RunRowModel).id);
        }}
        onBlur={() => {
          pressing.current = false;
          setFocused(false);
        }}
        className="outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]"
      >
        {loading
          ? Array.from({ length: 3 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a placeholder is its index
              <SkeletonRow key={i} />
            ))
          : rows.map((row, i) => (
              <RunRow
                key={row.id}
                id={optionId(i)}
                aria-posinset={i + 1}
                aria-setsize={more ? -1 : rows.length}
                title={row.title}
                state={row.state}
                kind={row.kind}
                sub={row.sub}
                age={row.age}
                data-live={row.live ?? undefined}
                active={focused && i === cursor}
                selected={row.id === selectedId}
                onClick={() => {
                  setCursorId(row.id);
                  onOpen(row.id, 'press');
                }}
              />
            ))}
        {!loading && rows.length > 0 && (
          <div role="presentation">
            <ListEnd data-slot="aerial-builds-end" data-more={more ? '' : undefined}>
              {more ? W.newestBuilds(rows.length) : W.allBuilds(rows.length)}
            </ListEnd>
          </div>
        )}
      </div>
    </div>
  );
}

function SkeletonRow() {
  return (
    <div
      aria-hidden="true"
      data-slot="aerial-builds-skeleton"
      className="border-0 border-b-(length:--stroke-hair) border-dotted border-line px-gutter py-(--space-2_5)"
    >
      <SkeletonText className="text-kick" width="40%" />
      <SkeletonText className="mt-(--space-1_5) text-body leading-(--lead-snug)" width="64%" />
      <SkeletonText className="mt-(--space-0_5) text-assist leading-list" width="88%" />
    </div>
  );
}
