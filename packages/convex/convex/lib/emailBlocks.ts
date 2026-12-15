/**
 * **The staff email's blocks before B08** (A06i §4): kept only so a `broadcastToStaff` scheduled
 * before the B08 deploy still validates and sends. Each is read into the HUD library's own block
 * ({@link legacyBlockToHud}); nothing writes these any more. Its inline marks (`` `code` ``,
 * `**bold**`) are dropped rather than drawn: the HUD formats nothing but the terms. Words a
 * stranger wrote — a `plain` or `quote` block (D441) — are kept exactly as typed, and a `quote`
 * stays a quotation, so nobody reads a person's words as ours.
 */

import type { HudBlock } from '@skating/email';
import { v } from 'convex/values';

export type EmailBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'plain'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; columns: string[]; rows: string[][] };

export const emailBlock = v.union(
  v.object({ kind: v.literal('heading'), text: v.string() }),
  v.object({ kind: v.literal('paragraph'), text: v.string() }),
  v.object({ kind: v.literal('plain'), text: v.string() }),
  v.object({ kind: v.literal('quote'), text: v.string() }),
  v.object({ kind: v.literal('list'), items: v.array(v.string()) }),
  v.object({
    kind: v.literal('table'),
    columns: v.array(v.string()),
    rows: v.array(v.array(v.string())),
  }),
);

/** `**bold**` and `` `code` `` read as their words. */
export function inlineText(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

/** An old block as the HUD's: a `plain` one verbatim (a stranger's words), the rest unmarked. */
export function legacyBlockToHud(block: EmailBlock): HudBlock {
  switch (block.kind) {
    case 'heading':
      return { kind: 'heading', text: inlineText(block.text) };
    case 'paragraph':
      return { kind: 'paragraph', text: inlineText(block.text) };
    case 'plain':
      return { kind: 'paragraph', text: block.text };
    case 'quote':
      return { kind: 'quote', text: block.text };
    case 'list':
      return { kind: 'list', items: block.items.map(inlineText) };
    case 'table':
      return {
        kind: 'table',
        columns: block.columns.map(inlineText),
        rows: block.rows.map((row) => row.map(inlineText)),
      };
  }
}
