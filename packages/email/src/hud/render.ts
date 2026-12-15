/**
 * **One call from spec to send** (D443): the subject, the HTML and the plain text a Resend send
 * takes. The dev prefix lives here, beside the banner it pairs with, so a dev email can't carry one
 * without the other.
 */

import { render } from '@react-email/render';
import { createElement } from 'react';
import { HudEmail } from './HudEmail';
import type { HudAssets, HudSpec } from './spec';
import { renderHudText } from './text';

export interface RenderedHud {
  subject: string;
  html: string;
  text: string;
}

/** The subject prefix every dev email carries (§4). */
export const DEV_SUBJECT_PREFIX = '[DEV] ';

export function hudSubject(spec: Pick<HudSpec, 'subject' | 'dev'>): string {
  return spec.dev ? `${DEV_SUBJECT_PREFIX}${spec.subject}` : spec.subject;
}

export async function renderHud(spec: HudSpec, assets: HudAssets): Promise<RenderedHud> {
  const html = await render(createElement(HudEmail, { spec, assets }));
  return { subject: hudSubject(spec), html, text: renderHudText(spec) };
}
