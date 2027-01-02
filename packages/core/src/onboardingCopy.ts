/**
 * **The words of the way in** (D298, B03 §9.9): every string the onboarding and the season check put
 * on a screen, in one place so the web and the phone say the same thing (the `hazardCopy.ts`
 * precedent). Taken from the reviewed mocks; the founder's copy pass owns every one. Lines the boards
 * never drew are drafts, marked so where they sit: the receipt when no copy went out
 * (`receipt.notSent`) and its button when no questions are due (`receipt.continue`), the taken
 * handle, the full-screen reader's way back, the Home step's location and address states, the two
 * not-saved toasts, the delete screens' sentence on the record (`CONSENT_RECORD_RETENTION`), the
 * fallback refusal messages and the date of birth's `invalid` line (the server's own message is
 * preferred when it sends one). Only a platform's own words stay in its app (the phone's month
 * picker, the user-agent format).
 *
 * The legal text and the questions are not here: they are versioned data (`legal/terms.ts`,
 * `knowBeforeYouGo.ts`). Nothing here may say or imply the ice is safe (D3).
 */

import { MINIMUM_SIGNUP_AGE } from './age';
import { termsChangesSince } from './legal/terms';
import {
  DISPLAY_NAME_MAX_LENGTH,
  givenNameOf,
  type NamePartsInput,
  type NameRefusalReason,
  namePartProblem,
  nameRefusal,
  needsProfileSetup,
  normalizeNamePart,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from './profile';

/** The questions' name, in title case wherever it is a name. */
export const KNOW_BEFORE_YOU_GO_NAME = 'Know Before You Go';

/** How many steps a new account's way in has: Account, Terms, the questions, Home, Profile. */
export const ONBOARDING_STEP_COUNT = 5;

/** "2 of 5" — shown only when the account is new this session (§9.3). */
export function onboardingStepLabel(step: number): string {
  return `${step} of ${ONBOARDING_STEP_COUNT}`;
}

export const ONBOARDING_COPY = {
  account: {
    kicker: 'Account',
    step: 1,
    heading: 'Create your account',
    lede: 'Reports on Gli show your real name. This is how other skaters will recognize and trust you.',
    /** The name's two fields (D476): the given name first, as it is shown. */
    givenName: 'Given name',
    familyName: 'Family name',
    username: 'Username',
    usernamePrefix: '@',
    dateOfBirth: 'Date of birth',
    dateOfBirthHint: 'Gli is for skaters 18 and older. Your birthday is never shared.',
    // The three parts' accessible names (and placeholders, if a surface draws them).
    month: 'Month',
    day: 'Day',
    year: 'Year',
    /** What each typed part takes, shown until it has a value (founder, 2026-12-15). */
    dayPlaceholder: 'DD',
    yearPlaceholder: 'YYYY',
    continue: 'Continue',
    /**
     * Draft: the live check (or the acceptance) found the handle in use — an amber line under the
     * field on both apps.
     */
    usernameTaken: (handle: string) => `@${handle} is taken. Try another one.`,
  },
  terms: {
    kicker: 'Terms of use',
    step: 2,
    heading: 'Read the terms',
    lede: 'The checkbox below unlocks once you’ve read the full terms.',
    /**
     * Above the lede for somebody who accepted an earlier version (`termsChangeNote`): `changed`, then
     * `whatsNew` and the one version's line from `TERMS_CHANGES`, or `whatsNewList` above a list of
     * them for somebody who skipped versions.
     */
    changed: 'The terms have changed since you agreed to them.',
    whatsNew: 'What’s new:',
    /** Not "What's new:", since each version's line leaves its smaller changes out. */
    whatsNewList: 'The main changes:',
    /** Appended to the meta line's version once the end has been on screen. */
    readToEnd: 'Read to the end',
    openFullScreen: 'Open in full-screen',
    /** Draft: the full-screen reader's way back (on a desk it also closes on Esc). */
    closeFullScreen: 'Back to the terms',
    endMarker: 'End of the terms',
    /** The agree line: `before`, then `link` (the Privacy Notice), then `after`. */
    agree: {
      before: 'I have read and agree to the Terms of Use and the ',
      link: 'Privacy Notice',
      after: '.',
    },
    submit: 'Record acceptance',
    /**
     * Draft, for the founder's copy pass: a quiet line by the agreement once a reached end has
     * waited on the server for `TERMS_WAITING_LINE_MS` (the device offline, say).
     */
    stillConnecting: 'Still connecting. This will pick up once you’re back online.',
  },
  receipt: {
    kicker: 'Terms of use',
    heading: 'Acceptance recorded',
    /** The sent-to line: `before`, the address in bold, then `after`. */
    sent: { before: 'A copy of the terms you accepted has been sent to ', after: '.' },
    /** Draft (not drawn): when the copy is known not to have gone. */
    notSent:
      'We couldn’t email you a copy. You can read the terms any time in Settings, under About.',
    start: 'Start the questions',
    /** Draft (not drawn): the button when no questions are due. */
    continue: 'Continue',
  },
  /** The receipt's *Next* block, shown only when the questions are due. */
  next: {
    kicker: `Next: ${KNOW_BEFORE_YOU_GO_NAME}`,
    body: 'Seven quick questions about reading reports and getting ready for the ice. You probably know every one. We ask every skater, at the start of every season.',
    how: [
      'One question at a time, two options to choose from.',
      'Correct answers are explained if needed.',
      'It takes about a minute.',
    ],
  },
  questions: {
    kicker: KNOW_BEFORE_YOU_GO_NAME,
    step: 3,
    /** The feedback line after the right pick: `correct`, then the question's `why`. */
    correct: 'Correct.',
    /** After the wrong pick: `notQuite`, the question's `why`, then `pickCorrect`. */
    notQuite: 'Not quite.',
    pickCorrect: 'Pick the correct answer to continue.',
    next: 'Next question',
    finish: 'Finish',
  },
  done: {
    kicker: KNOW_BEFORE_YOU_GO_NAME,
    step: 3,
    heading: 'Great work! You got them all right',
    lede: 'Thanks for taking a minute to answer these. You’ll see them again at the start of next season!',
    continue: 'Continue',
  },
  home: {
    kicker: 'Home',
    step: 4,
    heading: 'Where are you based?',
    lede: 'Your home anchors drive times and nearby notifications. It stays private: only you ever see it.',
    address: 'Home address',
    addressHint: 'Gli works out your drive-time zones from this address.',
    or: 'or',
    useLocation: 'Use my current location',
    /** The suggestion list's key hints on a desk. */
    keys: { move: 'Move', choose: 'Choose', close: 'Close' },
    save: 'Save and continue',
    skip: 'Skip for now',
    // Drafts below: the states the boards don't draw.
    /** The field's line once the device's location is chosen instead of an address. */
    usingLocation: 'Using your current location.',
    /** The location couldn't be read: permission refused, or no fix. */
    locationFailed: 'We couldn’t get your location. Check that Gli is allowed to use it.',
    /** No address provider, or its limit is reached: typed addresses are out for now. */
    suggestionsOff:
      'Address suggestions aren’t available right now. You can use your current location instead.',
    /** A home the server didn't take (a toast). */
    notSaved: 'Your home wasn’t saved. Try again in a moment.',
    /** A Clear the server didn't take (a toast; the phone's You tab and Settings). */
    notCleared: 'Your home wasn’t cleared. Try again in a moment.',
    /** A located home on its way to the server (the phone's You tab's button). */
    saving: 'Saving…',
  },
  profile: {
    kicker: 'Profile',
    step: 5,
    heading: 'Complete your profile',
    lede: 'All optional, and you can change it later in Settings. Your reports are public either way.',
    addPhoto: 'Add a photo',
    photoHint: 'Shown beside your name on every report.',
    bio: 'Bio',
    town: 'Town',
    townHint: 'Taken from your home address. Change it to anything you like.',
    publicProfile: 'Public profile',
    publicProfileHint:
      'Searchable, with your bio and report history. Private shows only your name and photo.',
    showTown: 'Show my town',
    showTownHint: 'On your public profile. Your address is never shown.',
    done: 'Open the map',
    skip: 'Skip',
    /** Draft: a profile save the server didn't take (a toast). */
    notSaved: 'Your profile wasn’t saved. Try again in a moment.',
  },
  season: {
    heading: 'A new season on the ice',
    termsRow: 'Terms of use',
    questionsRow: KNOW_BEFORE_YOU_GO_NAME,
    start: 'Start the questions',
    signOut: 'Not now — sign out',
  },
  /**
   * Draft (not drawn): the blocking screen a `client_outdated` refusal leaves — this build's bundled
   * terms, Privacy Notice or questions aren't the ones the server knows, and reading them again
   * can't fix it. Never says what changed: a Privacy-Notice-only change isn't "new terms".
   */
  outdated: {
    heading: 'Time for an update',
    /** The web: a reload fetches the new bundle. */
    web: 'Gli has changed since this page loaded. Reload the page to get the latest version.',
    reload: 'Reload the page',
    /** The phone: only a new build carries the new words. */
    phone: 'This version of the app is out of date. Update Gli to keep going.',
  },
  /** The card's foot on every step but the season card. */
  foot: { signedInAs: 'Signed in as', signOut: 'Sign out' },
} as const;

/**
 * The typed-address field's own words, wherever it is drawn: the Home step on both apps and the
 * web's Settings, which share the one field.
 */
export const ADDRESS_FIELD_COPY = {
  placeholder: 'Start typing an address',
  /** The suggestions failed this once; typing again retries. */
  suggestionsFailed: 'Suggestions didn’t load. Keep typing, or use your current location.',
} as const;

/**
 * Draft: the delete screens' sentence on what outlives the account (D297, B03 §9.11), the same on
 * both apps. It says only what the record holds — the identity as given, which terms and when, when
 * the questions were answered — and points at the Privacy Notice for the rest (the IP, the device
 * details). Never "safe", never more than is true (D3).
 */
export const CONSENT_RECORD_RETENTION =
  'For six years after your account is deleted, we privately keep a record of the name, email, and date of birth you gave, which terms you accepted and when, and when you answered Know Before You Go, and then we delete it too. The Privacy Notice has the details.';

/** The first word of a display name (empty when there is none). */
export function firstName(displayName: string): string {
  return givenNameOf({ displayName });
}

/**
 * The season card's lede, greeting the skater by their given name ("Welcome back, Mary Ann."), or by
 * the display name's first word on a profile that has no given name stored yet. Without either it
 * greets without one.
 */
export function seasonCardLede(person: {
  displayName: string;
  givenName?: string | undefined;
}): string {
  const first = givenNameOf(person);
  const welcome = first ? `Welcome back, ${first}.` : 'Welcome back.';
  return `${welcome} Every skater answers the same seven questions at the start of each winter. You know these, and it takes about a minute.`;
}

/** "Nov 24, 2026" from a `YYYY-MM-DD` version, as a calendar date (no zone moves it). */
export function formatVersionDay(version: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(version);
  if (!match) throw new Error(`not a version date: ${version}`);
  return formatCardDay(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])), 'UTC');
}

/** "Nov 16, 2026": the day an instant fell on in the skater's zone. */
export function formatCardDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(ms);
}

/** The season card's terms row: "Unchanged since Nov 24, 2026", from the terms' version. */
export function termsUnchangedSince(termsVersion: string): string {
  return `Unchanged since ${formatVersionDay(termsVersion)}`;
}

/** The season card's questions row: "Last answered Nov 16, 2026", in the skater's zone. */
export function questionsLastAnswered(lastAt: number, timeZone: string): string {
  return `Last answered ${formatCardDay(lastAt, timeZone)}`;
}

/** Why the terms are asking again, for somebody who accepted an earlier version. */
export interface TermsChangeNote {
  changed: string;
  /** The whole sentence when one thing changed; the words above the list when more did. */
  whatsNew: string;
  /** What changed, newest first, when it's more than one thing; else empty. */
  items: readonly string[];
}

/**
 * What the Terms step says above the terms to somebody who accepted an earlier version (D753), and
 * `null` for everyone else, who sees the step without it: a newcomer, a canceled deletion's emptied
 * account (its next acceptance is a first one again), an account with no version on it or one this
 * build doesn't know, and a profile still loading.
 */
export function termsChangeNote(
  profile:
    | { displayName?: string; deletionRequestedAt?: number; termsVersion?: string }
    | null
    | undefined,
): TermsChangeNote | null {
  if (!profile || needsProfileSetup(profile)) return null;
  const changes = termsChangesSince(profile.termsVersion);
  const { changed, whatsNew, whatsNewList } = ONBOARDING_COPY.terms;
  if (changes.length === 0) return null;
  if (changes.length === 1) return { changed, whatsNew: `${whatsNew} ${changes[0]}`, items: [] };
  // A line starts small, to follow "What's new:"; on its own in the list it starts a sentence.
  const items = changes.map((line) => line.charAt(0).toUpperCase() + line.slice(1));
  return { changed, whatsNew: whatsNewList, items };
}

/** What the receipt knows about the emailed copy (`consent.latestTermsReceipt`). */
export type ReceiptCopy = 'pending' | 'sent' | 'not_sent';

/**
 * The receipt's line. The sent-to line shows while the send is pending, accepted or unknown (it may
 * have gone); the other only when it is known not to have, or there was no address to send to.
 */
export type ReceiptLine =
  | { kind: 'sent'; before: string; email: string; after: string }
  | { kind: 'not_sent'; text: string };

export function receiptLine(copy: ReceiptCopy, email: string | null): ReceiptLine {
  if (copy === 'not_sent' || !email) {
    return { kind: 'not_sent', text: ONBOARDING_COPY.receipt.notSent };
  }
  return { kind: 'sent', ...ONBOARDING_COPY.receipt.sent, email };
}

/** What a date-of-birth problem says under the field (`incomplete` says nothing). */
export const DATE_OF_BIRTH_MESSAGES = {
  /** Draft (not drawn). */
  invalid: 'That date doesn’t look right. Check the day and the year.',
  underage: `You must be at least ${MINIMUM_SIGNUP_AGE} to use Gli.`,
} as const;

/**
 * Every refusal code the consent mutations throw (`ConvexError({ code, message })`, B03 §9.5),
 * besides the profile gate's own.
 */
export type ConsentRefusalCode =
  | 'client_outdated'
  | 'terms_not_opened'
  | 'terms_not_read'
  | 'account_required'
  | 'account_unexpected'
  | 'underage'
  | 'name_invalid'
  | 'username_invalid'
  | 'username_taken'
  | 'username_cooldown'
  | 'deletion_pending'
  | 'terms_first';

/**
 * A toast's words for each refusal, when the error carries none of its own (or a client wants the
 * same words offline). Drafts for the founder's copy pass; the server may send these same strings.
 */
export const CONSENT_REFUSAL_MESSAGES: Readonly<Record<ConsentRefusalCode, string>> = {
  client_outdated: 'This version of Gli is out of date.',
  terms_not_opened: 'Something went wrong loading the terms. Please read them again from the top.',
  terms_not_read: 'Please read the terms to the end before you accept them.',
  account_required: 'We need your name, username, and date of birth first.',
  account_unexpected: 'Your account is already set up. Reload to pick up where you left off.',
  underage: DATE_OF_BIRTH_MESSAGES.underage,
  name_invalid: `Please enter your given name and family name, up to ${DISPLAY_NAME_MAX_LENGTH} characters together.`,
  username_invalid: `Use ${USERNAME_MIN_LENGTH} to ${USERNAME_MAX_LENGTH} letters, numbers, and underscores, starting and ending with a letter or number.`,
  username_taken: 'Someone just took that username. Please pick another one.',
  username_cooldown: 'You can change your username once every 30 days.',
  deletion_pending:
    'Your account is set to be deleted. To keep it, cancel the deletion in Settings first.',
  terms_first: 'Please accept the terms first.',
};

/**
 * Draft: what each name problem says (D476), as the amber line under its field and as the words of a
 * `name_invalid` refusal, which carries the reason beside its code (`{ code, reason, message }`). An
 * older client knows only the code, and shows these words because the server sends them.
 */
export const NAME_REFUSAL_MESSAGES: Readonly<Record<NameRefusalReason, string>> = {
  given_missing: 'Add your given name.',
  given_no_letter: 'Your given name needs at least one letter.',
  family_missing: 'Add your family name too.',
  family_no_letter: 'Your family name needs at least one letter.',
  too_long: `Your two names together can be up to ${DISPLAY_NAME_MAX_LENGTH} characters.`,
  not_allowed: 'That name can’t be used. Try another.',
};

/**
 * Draft: the same refusals as an older client's single full-name field shows them, when the server
 * took the name as one field (a build from before the two fields). It can't point at a given or a
 * family field, so it asks for both, or says what both need, the length, or that the name is kept.
 */
export const ONE_FIELD_NAME_REFUSAL_MESSAGES: Readonly<Record<NameRefusalReason, string>> = {
  given_missing: 'Enter your given name and your family name.',
  given_no_letter: 'Each part of your name needs at least one letter.',
  family_missing: 'Enter your given name and your family name.',
  family_no_letter: 'Each part of your name needs at least one letter.',
  too_long: `Your name can be up to ${DISPLAY_NAME_MAX_LENGTH} characters.`,
  not_allowed: 'That name can’t be used. Try another.',
};

/** Which of the two name fields have been left (blurred) at least once. */
export interface NameFieldsLeft {
  given: boolean;
  family: boolean;
}

/**
 * **The line each name field shows now** (D476), one rule for the web's Account step and the
 * phone's: a part's own problem (nothing typed, or no letter) under its field once that field has
 * been left (an empty field isn't wrong until it's passed); and, under the family name, the two
 * together too long or a name the app keeps for itself, at once, whether or not a field has been
 * left. Those two can only be true once both parts have a letter, so they are never said early,
 * and a prefilled name the skater never touches still says why *Continue* is off.
 */
export function nameFieldLines(
  parts: NamePartsInput,
  left: NameFieldsLeft,
): { given: string | null; family: string | null } {
  const givenProblem = namePartProblem(normalizeNamePart(parts.givenName));
  const familyProblem = namePartProblem(normalizeNamePart(parts.familyName));
  const reason = nameRefusal(parts);
  const together = reason === 'too_long' || reason === 'not_allowed' ? reason : null;
  return {
    given:
      left.given && givenProblem !== null ? NAME_REFUSAL_MESSAGES[`given_${givenProblem}`] : null,
    family:
      together !== null
        ? NAME_REFUSAL_MESSAGES[together]
        : left.family && familyProblem !== null
          ? NAME_REFUSAL_MESSAGES[`family_${familyProblem}`]
          : null,
  };
}

/** When nothing better is known. */
export const CONSENT_REFUSAL_FALLBACK = 'Something went wrong. Please try again.';

/** The words for a refusal code, or the fallback for a code this build doesn't know. */
export function consentRefusalMessage(code: string | undefined): string {
  if (code !== undefined && Object.hasOwn(CONSENT_REFUSAL_MESSAGES, code)) {
    return CONSENT_REFUSAL_MESSAGES[code as ConsentRefusalCode];
  }
  return CONSENT_REFUSAL_FALLBACK;
}

/**
 * What a client does about a refusal, beyond its toast — the one table both apps branch on, so a
 * new code is a type error here until it has an answer, and each app's `switch` over the actions is
 * exhaustive:
 *
 * - `account` — the Account step's fields: a new or re-introduced account goes back to fix them;
 * - `reopen` — the server has no reading (`terms_not_opened`): start it again from the top;
 * - `rearm` — the end isn't recorded (`terms_not_read`): look for the end marker again;
 * - `outdated` — this build's bundled words aren't the server's (`client_outdated`): re-reading the
 *   same text can't fix it, so the step stops on a blocking screen (the web offers a reload, the
 *   phone asks for an update) and nothing re-arms by itself;
 * - `say` — the toast is all there is to it. `terms_first` is one: the completion says it only to
 *   a client whose bundled terms are the server's, about a profile that hasn't accepted them — the
 *   gate routes by that same version, so it takes the skater to the terms as soon as its profile
 *   catches up. A client whose bundled terms are old is told `client_outdated` there instead, so an
 *   older build never ends on a step that only says "accept the terms first".
 */
export type ConsentRefusalAction = 'account' | 'reopen' | 'rearm' | 'outdated' | 'say';

export const CONSENT_REFUSAL_ACTIONS: Readonly<Record<ConsentRefusalCode, ConsentRefusalAction>> = {
  client_outdated: 'outdated',
  terms_not_opened: 'reopen',
  terms_not_read: 'rearm',
  account_required: 'account',
  account_unexpected: 'say',
  underage: 'account',
  name_invalid: 'account',
  username_invalid: 'account',
  username_taken: 'account',
  username_cooldown: 'account',
  deletion_pending: 'say',
  terms_first: 'say',
};

/** The action for a refusal code; a code this build doesn't know (or none) is only said. */
export function consentRefusalAction(code: string | null | undefined): ConsentRefusalAction {
  return code != null && Object.hasOwn(CONSENT_REFUSAL_ACTIONS, code)
    ? CONSENT_REFUSAL_ACTIONS[code as ConsentRefusalCode]
    : 'say';
}

/**
 * The acceptance's refusals that are about the Account step's fields, not the terms: on either app
 * a new or re-introduced account is sent back to the Account step, with the toast, to fix them.
 */
export const ACCOUNT_REFUSAL_CODES: ReadonlySet<ConsentRefusalCode> = new Set(
  (Object.keys(CONSENT_REFUSAL_ACTIONS) as ConsentRefusalCode[]).filter(
    (code) => CONSENT_REFUSAL_ACTIONS[code] === 'account',
  ),
);

/** Whether a refusal code sends a new account back to the Account step. */
export function isAccountRefusal(code: string | null | undefined): boolean {
  return consentRefusalAction(code) === 'account';
}
