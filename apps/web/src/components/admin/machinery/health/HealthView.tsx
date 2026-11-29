import type { ReactNode } from 'react';

import type { HealthPageView } from './healthModel';
import { HEALTH, HEALTH_SECTIONS, type HealthSectionId } from './healthWords';

/**
 * **Machinery › Health, drawn** (board 6.0) — the sidebar the frame hands it, then the page: the head
 * with its two callouts, and the five sections in the board's order (*Needs a look* beside *Failures ·
 * last 7 days*, then *Heartbeats*, *Quotas*, *Every job*). Pure: every fact arrives in `page`.
 *
 * PLACEHOLDER (B01-8e-2 seams): the head and one empty, labelled slot per section; W8 owns this file
 * and draws each section on the console's one narrow rule (`useColumnsFit`), as Weather's page does.
 */

export type HealthPageState =
  | { kind: 'loading' }
  /** The summary failed: its toast is said; the page draws what it last held, or nothing. */
  | { kind: 'failed' }
  | { kind: 'view'; view: HealthPageView };

export type HealthViewProps = {
  sidebar: ReactNode;
  page: HealthPageState;
  /** The runs drawer, mounted by the route (open on a cron whose family has no built page). */
  drawer?: ReactNode;
};

const ORDER: readonly HealthSectionId[] = [
  'needsALook',
  'failures',
  'heartbeats',
  'quotas',
  'everyJob',
];

export function HealthView({ sidebar, page, drawer }: HealthViewProps) {
  return (
    <div data-slot="health-page" className="flex h-full min-h-0">
      {sidebar}
      <main className="min-w-0 flex-1 overflow-auto" aria-label={HEALTH}>
        <h1 className="sr-only">{HEALTH}</h1>
        {page.kind === 'view' &&
          ORDER.map((id) => (
            <section key={id} data-section={id} aria-label={HEALTH_SECTIONS[id]} />
          ))}
      </main>
      {drawer}
    </div>
  );
}
