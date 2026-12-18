import { SUPPORT_EMAIL } from '@/lib/links';

/**
 * **Every sentence the public pages say**, in one place (B07 §7.1): the home page a visitor sees
 * before signing in, *Support*, *Delete your account*, the page titles and descriptions a search
 * result or a shared link shows, and the dev banner. One module so the safety check in
 * `publicWords.test.ts` reads all of them, and so the founder can reword them in one sitting.
 *
 * D3 holds here as everywhere: nothing may say or imply that any ice is safe, skateable or ready,
 * or predict it. The home page says what skaters share and asks people to check the ice themselves.
 * The deletion words say what the code does (`requestDeletion`, `accountDeletion.ts`): the email
 * leaves the profile at once but is kept, with the sign-in, until the deletion is final.
 */

export const SITE_NAME = 'Gli';

/** The share line under the title, in a search result or a link preview. */
export const SITE_DESCRIPTION =
  'Nordic skaters sharing what they found on the lakes and ponds they skated, on a map. Check the ice yourself, every time.';

export const HOME = {
  title: 'Skaters’ ice reports, on a map',
  lede: 'Gli is a free map where Nordic skaters share what they found on the lakes and ponds they skated: what they saw, when they were there, and a few photos.',
  caution: [
    'Each report is one person’s look at one spot at one moment, and ice changes fast.',
    'Nothing here can tell you a lake is safe. Check the ice yourself every time you go, and make your own call.',
  ],
  volunteer: 'Gli is run by volunteers and costs nothing to use.',
  signIn: 'Sign in',
  signUp: 'Create an account',
} as const;

export const FOOTER = {
  /** The footer's links, as a screen reader names the list. */
  navLabel: 'About Gli, policies and help',
  terms: 'Terms of Use',
  privacy: 'Privacy notice',
  support: 'Support',
  deleteAccount: 'Delete your account',
  about: 'About Gli',
  openMap: 'Open the map',
} as const;

export const SUPPORT = {
  kicker: 'Support',
  title: 'Get help',
  intro: `Write to us at ${SUPPORT_EMAIL}. A person reads what you send.`,
  signedInHeading: 'If you can sign in',
  signedIn:
    'Open Settings and choose Contact support. Writing from the app tells us which account it’s about.',
  stuck: `If you can’t get to Settings, or the app won’t let you, email ${SUPPORT_EMAIL} from your account’s address.`,
  signedOutHeading: 'If you can’t sign in',
  signedOut: `Email ${SUPPORT_EMAIL} from the address on your account and tell us what’s going on. We may write back to check it’s you before we change anything.`,
  dataHeading: 'Your data',
  data: {
    before: 'To get a copy of your data or have it deleted, ',
    link: 'see how deleting your account works',
    after: ', or ask us at the same address.',
  },
} as const;

export const DELETE_ACCOUNT = {
  kicker: 'Your account',
  title: 'Delete your account',
  howHeading: 'How',
  how: 'Sign in, open Settings, choose Data and account, and press Delete my account.',
  stuck: `If you can’t get to Settings, or the app won’t let you, email ${SUPPORT_EMAIL} from your account’s address and ask us to delete it.`,
  noSignIn: `Can’t sign in? Email ${SUPPORT_EMAIL} from the address on your account and ask us to delete it. We may write back first to check it’s yours.`,
  exportFirst:
    'Want a copy of your data first? You can export it from the same place in Settings, before or after you ask.',
  whatHeading: 'What happens',
  what: [
    'Right away, your name, photo, bio, town and home location are erased and your profile disappears from the app. Every bounty you posted, open ones included, is removed too. Canceling doesn’t bring any of that back.',
    'For 30 days your sign-in still works, so you can change your mind about the account itself, and your email stays on file with it. After that the deletion is final: your email, date of birth, connected-account tokens, notifications, favorites and unpublished recordings are erased, and your login is removed.',
    'Your past reports, comments, hazard reports and published skate paths stay, so the community’s record isn’t lost. They show as “Deleted skater” and are detached from you, though they stay linked to one placeholder for your old account, so they could still be recognized as one person’s.',
    'The text you wrote in them, like notes, comments and captions, comes off on a rolling 30-day clock, and anything still up is cleared when the deletion is final, so none of it stays public more than 30 days after you ask.',
    'The record of what you agreed to is kept apart, with the name, email and date of birth it had, for six years after the deletion is final, and then deleted.',
    'Your support messages are erased when the deletion is final, unless one is being kept for a legal reason.',
  ],
  more: 'Every detail is in the privacy notice.',
} as const;

export const TERMS_PAGE = {
  kicker: 'Terms',
  title: 'Terms of Use',
} as const;

export const PRIVACY_PAGE = {
  kicker: 'Privacy',
} as const;

/** The amber strip across every page of a deployment that isn't production. */
export const DEV_BANNER = {
  label: 'Dev',
  text: 'This is Gli’s test site, not the real one. Anything you do here can be wiped.',
  /** The same, short enough for a phone's width. */
  short: 'Test site. Anything here can be wiped.',
  /** Room for B07-5's refresh: when dev last took production's copy. */
  refreshed: (when: string) => `Last refreshed ${when}.`,
} as const;

/** Each page's tab title and its description, as a search result or a shared link shows them. */
export const PAGE_HEAD = {
  home: { title: SITE_NAME, description: SITE_DESCRIPTION },
  privacy: {
    title: `Privacy notice · ${SITE_NAME}`,
    description: 'What Gli collects, why, who can see it, and your choices.',
  },
  terms: {
    title: `Terms of Use · ${SITE_NAME}`,
    description: 'The terms everyone who uses Gli agrees to.',
  },
  support: {
    title: `Support · ${SITE_NAME}`,
    description: 'How to reach a person at Gli, signed in or not.',
  },
  deleteAccount: {
    title: `Delete your account · ${SITE_NAME}`,
    description: 'How to delete your Gli account, and exactly what happens when you do.',
  },
} as const;
