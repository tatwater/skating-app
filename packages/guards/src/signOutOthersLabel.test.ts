/**
 * **The new-device email names a button Settings has** (D486). The email tells its reader to choose
 * *Sign out everywhere else* in Settings → Account; the button is the web's
 * (`settings/OtherSessionsSection.tsx`), and `@skating/email` can't import the web app, so it holds
 * its own copy of the words. This fails the day the two part, so the email never names a button
 * that isn't there. Read off disk across packages, so it lives here (D236).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

/** A module's `const SIGN_OUT_OTHERS_LABEL = '…';`, exported or not, or `null`. */
function label(source: string): string | null {
  const m = /(?:export )?const SIGN_OUT_OTHERS_LABEL =\s*'([^']*)';/.exec(source);
  return m === null ? null : (m[1] as string);
}

describe('the new-device email names Settings’ own button', () => {
  it('holds the same words as the web’s Sign out everywhere else', () => {
    const web = label(read('apps/web/src/components/skater/settings/OtherSessionsSection.tsx'));
    const email = label(read('packages/email/src/emails/auth.ts'));
    expect(web, 'SIGN_OUT_OTHERS_LABEL in OtherSessionsSection.tsx').not.toBeNull();
    expect(email, 'SIGN_OUT_OTHERS_LABEL in auth.ts').toBe(web);
  });
});
