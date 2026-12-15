/**
 * **Staff mail** (D443): every operator alert, Support lane email, season email and console test
 * shares one frame — the channel, the time in New York, the title, the blocks, one button into the
 * console, and the footer that says why it came. The words of each live with the code that knows its
 * facts (the Convex senders); this is the frame they fill.
 */

import type { HudBlock, HudSpec, HudTone } from '../hud/spec';

/** The footer of an operator alert: most staff mail. */
export const STAFF_FOOTER =
  'An operator alert from the Gli console. Act on it there, not by replying.';
/** The footer of a season email. */
export const SEASON_FOOTER = 'Sent to every active moderator and admin when the season changes.';
/** The footer of the admins-only imagery alert. */
export const IMAGERY_FOOTER = 'Sent to every active admin when imagery needs a hand.';
/** The footer of the hourly Support lane email. */
export const SUPPORT_LANE_FOOTER =
  'Sent to every active moderator and admin, at most once an hour. It quotes only a short, cleaned excerpt of a ticket; read and answer them in the console.';
/** The footer of a safety ticket's email. */
export const SAFETY_TICKET_FOOTER =
  'Sent to every active moderator and admin as soon as a safety ticket comes in. Answer it in the console, not by replying.';
/** The footer of the console's test email. */
export const TEST_FOOTER =
  'You sent this from the console to check that email reaches you. Nothing to do.';

/** The footer's mono mark on staff mail. */
export const STAFF_MARK = 'GLI · SKATE.REPORT/ADMIN';

/** What a staff email says, before the send step stamps it. Every field crosses the scheduler. */
export interface StaffContent {
  subject: string;
  /** The inbox preview; the first lede or paragraph when absent. */
  preview?: string;
  /** After "STAFF / ": "SAFETY FLAG", "SUPPORT · HOURLY". */
  channel: string;
  tone?: HudTone;
  /** The meta line after the REF and the time: "LANE: PRIORITY", "5 TRIES". */
  meta?: string[];
  title: string;
  blocks: HudBlock[];
  /** The one button, into the console: its label, and the path under the web app. */
  button?: { label: string; path: string };
  /** The footer's sentence, when it isn't {@link STAFF_FOOTER}. */
  footer?: string;
}

/** The first words a reader sees, for the inbox preview. */
export function previewOf(blocks: readonly HudBlock[], fallback: string): string {
  for (const b of blocks) {
    if (b.kind === 'lede' || b.kind === 'paragraph') return b.text;
  }
  return fallback;
}

/**
 * The staff email, stamped: its time on the meta line (`stamp`, `hudStamp` in New York) and its
 * button resolved under the web app (`webAppUrl`).
 */
export function staffEmail(
  content: StaffContent,
  at: { stamp: string; webAppUrl: string },
): Omit<HudSpec, 'ref' | 'dev'> {
  const base = at.webAppUrl.replace(/\/+$/, '');
  return {
    subject: content.subject,
    preview: content.preview ?? previewOf(content.blocks, content.title),
    ...(content.tone !== undefined ? { tone: content.tone } : {}),
    channel: `STAFF / ${content.channel}`,
    meta: [at.stamp, ...(content.meta ?? [])],
    title: content.title,
    blocks: [
      ...content.blocks,
      ...(content.button
        ? [
            {
              kind: 'button' as const,
              label: content.button.label,
              href: `${base}${content.button.path}`,
            },
          ]
        : []),
    ],
    footer: { text: content.footer ?? STAFF_FOOTER, mark: STAFF_MARK },
  };
}
