/**
 * **Support's caps on emailed images** (B06-6, plan §3.5; D450) — the support lane's numbers for the
 * lane-neutral mechanism (`../emailImages`, and `packages/convex`'s `lib/emailImages`). The founder's
 * ruling: five per email, up to 10 MB each (the cleaner's `MAX_IMAGE_BYTES`). The day caps are the
 * abuse brake; the ceiling ({@link SUPPORT_IMAGE_BYTES_MAX}) only the backstop behind them.
 */

import { type EmailImageCaps, type ImageNotKeptReason, notKeptWordsOf } from '../emailImages';
import { MAX_DROPPED_ATTACHMENTS } from '../textCaps';

/** The most images one email to support has kept: the founder's five. */
export const MAX_KEPT_IMAGES = 5;

/**
 * The most images kept from one sender in any rolling day: two full emails. Past it their images are
 * listed as not kept (`dayFull`, {@link SUPPORT_NOT_KEPT_WORDS}), so one address can't fill the day's room.
 */
export const IMAGES_PER_SENDER_DAY = 10;

/**
 * **The most images kept from everyone in any rolling day, by count and by bytes** — what a bad day
 * can add. Fifty images is ten full emails, far past any real day of support mail. These are the
 * abuse brake; the total below is only the backstop behind them.
 */
export const IMAGES_PER_DAY = 50;
export const IMAGE_BYTES_PER_DAY = 100 * 1024 * 1024;

/**
 * **The most bytes of kept support images there are at once, ever** (B06-6's review, 2026-12-14;
 * D450). A kept image lives as long as its ticket — until the July erase — so the day caps alone
 * don't bound what is stored. 5 GiB, sized for the file storage Convex's Professional plan includes — both
 * deployments are one team on it (the founder, 2026-12-14) — and shared with skaters' photos. **The
 * one number to change if the plan changes**; the day caps above stay as they are. Past it, new
 * images are listed `storageFull`, and staff get one email a day, until erased tickets make room.
 * Past 2³² it is still far inside a float's exact integers, so every sum against it is exact.
 */
export const SUPPORT_IMAGE_BYTES_MAX = 5 * 1024 * 1024 * 1024;

/**
 * **How full a shared cap gets before staff hear it's near**: three-quarters. The founder, 2026-12-15:
 * "I'd like to get alerted if we ever get close, not once we've hit the limit and photos start getting
 * lost." Each cap that is everyone's — the day's count and bytes above, and the ceiling — is near at
 * this share of itself, rounded up to a whole number (core's `nearMarkOf`: 38 of the day's fifty);
 * staff get one email a day when a kept image takes a total across it, and the fill's own email
 * after, if it fills. One sender's cap is never near for anyone. Raise or lower it here alone.
 */
export const IMAGE_NEAR_SHARE = 0.75;

/** **The support lane's caps**, as the mechanism takes them: the numbers above, by their role. */
export const SUPPORT_IMAGE_CAPS: EmailImageCaps = {
  perMessage: MAX_KEPT_IMAGES,
  perSenderDay: IMAGES_PER_SENDER_DAY,
  perDay: IMAGES_PER_DAY,
  bytesPerDay: IMAGE_BYTES_PER_DAY,
  bytesMax: SUPPORT_IMAGE_BYTES_MAX,
  listed: MAX_DROPPED_ATTACHMENTS,
  nearShare: IMAGE_NEAR_SHARE,
};

/** **What staff read beside a support image that wasn't kept**: core's words for support's caps. */
export const SUPPORT_NOT_KEPT_WORDS: Readonly<Record<ImageNotKeptReason, string>> =
  notKeptWordsOf(SUPPORT_IMAGE_CAPS);

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/** The file the prompts below send a coding assistant to: where every number they name is set. */
const SETTINGS_FILE = 'packages/core/src/supportEmail/images.ts';
/** Where support's read budgets, which the day's count sizes, are worked out. */
const READS_FILE = 'packages/convex/convex/lib/supportEmailImages.ts';

/**
 * **The prompt that ends both day-cap emails**, near and full: ready to paste into a coding assistant
 * to raise support's day caps. It names the constants above and their file, and the read budgets
 * the day's count sizes (`packages/guards`' `capPrompts` holds every name and path it gives to one
 * that exists), says their values today from
 * the constants themselves, leaves the new ones blank, and lists what moves with them. No decision
 * number: it says which decision in words.
 */
export const SUPPORT_DAY_CAP_PROMPT = `Please raise support's daily limit on emailed images. In ${SETTINGS_FILE}, IMAGES_PER_DAY is ${IMAGES_PER_DAY} and IMAGE_BYTES_PER_DAY is ${IMAGE_BYTES_PER_DAY / MIB} MiB, for everyone together in any rolling 24 hours. Change them to ___ images and ___ MiB. IMAGES_PER_DAY also sizes what each claim and attach reads (CLAIM_READ_MAX and ATTACH_READ_MAX in ${READS_FILE}), so a large raise can fail the read-budget tests: if it does, that is a transaction's limit, not a typo. Move with them: the tests that pin these numbers, the docs and comments that quote them, and the decision in plans/01-decisions.md that records these caps, including its sum for how many days SUPPORT_IMAGE_BYTES_MAX (${SUPPORT_IMAGE_BYTES_MAX / GIB} GiB) lasts at the new daily bytes. The early alert is IMAGE_NEAR_SHARE of each cap, so it follows on its own. Run the checks and tests, then deploy to dev (never prod).`;

/** **The prompt that ends both room emails**, near and full: as {@link SUPPORT_DAY_CAP_PROMPT}, for the ceiling. */
export const SUPPORT_ROOM_PROMPT = `Please raise the room support keeps emailed images in. In ${SETTINGS_FILE}, SUPPORT_IMAGE_BYTES_MAX is ${SUPPORT_IMAGE_BYTES_MAX / GIB} GiB, the most kept at once. Change it to ___ GiB. First check what that much file storage costs on our Convex plan, since skaters' photos share it. Move with it: the tests that pin it, the docs and comments that quote it, and the decision in plans/01-decisions.md that records these caps, including its sum for how many days the room lasts at IMAGE_BYTES_PER_DAY (${IMAGE_BYTES_PER_DAY / MIB} MiB a day). The early alert is IMAGE_NEAR_SHARE of it, so it follows on its own. Run the checks and tests, then deploy to dev (never prod).`;
