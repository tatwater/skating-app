import { parseMarkdown } from '@skating/core';

// The repository's own `PRIVACY.md`, bundled as text: the page is the file, so the two can never
// say different things, and the hash a terms record pins (core's `PRIVACY_NOTICE_SHA256`) is the
// hash of what `/privacy` shows. `packages/guards/src/privacyPage.test.ts` holds this import to the
// file at the repo root, and holds the file to what core's reader draws.
import privacyMarkdown from '../../../../../PRIVACY.md?raw';

/** `PRIVACY.md`, read into blocks once, when the page's code loads. */
export const PRIVACY_BLOCKS = parseMarkdown(privacyMarkdown);
