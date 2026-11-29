import { useCallback, useState } from 'react';

import type { SidebarGroupShape } from '../CorpusLanes';
import type { CorpusPassView } from '../corpusTypes';
import { PASS_GROUP } from '../words/corpusWords';
import { PassFoot } from './PassFoot';
import { type PassGroupView, passGroupView } from './passModel';
import { PASS_WORDS as W } from './passWords';

/**
 * **The Pre-Season Pass's group, as the sidebar takes it** (B01-7d, D302 amended): the shape the
 * season's pass gives the group (`CorpusLanes`' {@link SidebarGroupShape}) — dressed and first while
 * it waits on a person, collapsed at the foot once done or ended — and the collapsed group's open
 * state, kept per viewer in this browser (the kit's `collapsible` contract: the caller keeps it).
 */

/** Where the collapsed group's open state is kept (this browser only). */
export const PASS_OPEN_KEY = 'gli.admin.corpus.passGroupOpen';

/** What was stored: `'open'` is open; anything else, or nothing (or no storage), is closed. */
export function readPassOpen(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(PASS_OPEN_KEY) === 'open';
  } catch {
    return false;
  }
}

/** Remember the open state; a failed write is dropped (the group still opens for this page). */
export function writePassOpen(open: boolean): void {
  try {
    if (open) window.localStorage.setItem(PASS_OPEN_KEY, 'open');
    else window.localStorage.removeItem(PASS_OPEN_KEY);
  } catch {
    // Storage full or blocked: the group opens, it just isn't remembered.
  }
}

/** The collapsed group's open state: read once, written on every change. */
export function usePassOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(readPassOpen);
  const set = useCallback((next: boolean) => {
    setOpen(next);
    writePassOpen(next);
  }, []);
  return [open, set];
}

/** The group's shape for a view (`null`: hidden, no group), its open state the caller's. */
export function passGroupShape(
  group: PassGroupView,
  open: boolean,
  onOpenChange: (open: boolean) => void,
): SidebarGroupShape | null {
  switch (group.kind) {
    case 'hidden':
      return null;
    case 'dressed':
      return { kind: 'dressed', dress: 'bracketed', foot: <PassFoot group={group} /> };
    case 'collapsed':
      return {
        kind: 'collapsed',
        // The short word beside the kicker; the long form names the line and, open, sits under
        // its lanes (FQ5 (c)).
        collapsible: {
          open,
          onOpenChange,
          summary: group.summary,
          label: W.lineLabel(group.long),
          detail: group.long,
        },
      };
  }
}

/**
 * The pass group as the sidebar draws it, from `lanes`' pass: its view, and the shapes to hand
 * `CorpusLanes` (none while hidden).
 */
export function usePassGroup(
  pass: CorpusPassView | null | undefined,
  timeZone?: string,
): { view: PassGroupView; shapes: Readonly<Partial<Record<string, SidebarGroupShape>>> } {
  const [open, setOpen] = usePassOpen();
  const view = passGroupView(pass, timeZone);
  const shape = passGroupShape(view, open, setOpen);
  return { view, shapes: shape === null ? {} : { [PASS_GROUP]: shape } };
}
