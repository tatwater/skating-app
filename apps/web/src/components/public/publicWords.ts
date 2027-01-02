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
  'Nordic skaters sharing what they found on the lakes and ponds they skated. Always check the ice yourself.';

export const HOME = {
  title: 'Find wild ice.',
  lede: 'Explore lake maps, check satellite imagery and read reports from local skaters.',
  signIn: 'Sign in',
  signUp: 'Create an account',
  volunteer: 'Free, and run by volunteers.',
  caution: 'Always check the ice yourself.',
} as const;

/** The stage's own frame: the short links at its foot, and where the picture comes from. */
export const STAGE = {
  home: 'Gli, home',
  owner: (year: number) => `Gli  © ${year}`,
  privacy: 'Privacy',
  terms: 'Terms',
  support: 'Support',
  about: 'About',
  lake: 'Mascoma Lake',
  town: 'Enfield, NH',
} as const;

/** Whose maps the hills, the lake bed and the shore were drawn from. */
export const CREDITS = {
  title: 'Map credits',
  hills: { label: 'Hills', source: 'USGS 3DEP via Mapzen' },
  depths: { label: 'Depths', source: 'NH GRANIT, shallows estimated' },
  shores: { label: 'Shores', source: '© OpenStreetMap contributors' },
  shoresHref: 'https://www.openstreetmap.org/copyright',
  close: 'Close map credits',
  newTab: '(opens in a new tab)',
} as const;

/** About Gli, signed in or out: the same words in the app's page and on the stage. */
export const ABOUT = {
  titleLines: ['About', 'Gli'],
  what: 'A map-first, peer ice-reporting app for Nordic (wild) ice skating.',
  reports:
    'Reports are named peers’ observations at a specific time and place — never a guarantee that ice is safe. You alone decide whether to step on the ice.',
  mapHeading: 'The map',
  licenseHeading: 'License',
  license:
    'Licensed under AGPL-3.0, with an additional permission under section 7 of the GPLv3 (an App Store / Google Play distribution exception) so the app can ship on both stores.',
  licenseLink: 'AGPL-3.0 license',
  exceptionsLink: 'App Store / Play exception',
  privacyLink: 'Privacy notice',
  termsLink: 'Terms (interim)',
  mapData: 'Basemap and water data © OpenStreetMap contributors.',
  email: 'Questions or ideas? Email',
} as const;

export const FOOTER = {
  /** The footer's links, as a screen reader names the list. */
  navLabel: 'About Gli, policies and help',
  /** The header's way on, for someone signed in. */
  openMap: 'Open the map',
} as const;

export const SUPPORT = {
  title: 'Support',
  signedInHeading: 'If you can sign in',
  signedIn:
    'Open Settings and choose Contact support. Replies go straight to your email, and you won’t have to verify your account first.',
  signedOutHeading: 'If you can’t sign in',
  signedOut: `Email ${SUPPORT_EMAIL} and let us know what’s going on. If it’s about your account, write from the email address on file. We may ask you to confirm it’s you before making any changes.`,
  cameraHeading: 'Camera owners',
  camera: [
    `If one of the lake cameras on Gli is yours and you’d rather it weren’t here, email ${SUPPORT_EMAIL} and say which one. You don’t need an account.`,
    'We’ll take its picture or video down first, then write back to check it’s yours. Writing from an address at the camera’s own site is quickest. You don’t have to prove anything for us to take it down.',
    'If it sends still pictures, we keep about a day of them so people can see what the lake looked like before dark. Taking it down deletes every one.',
    'Skaters can still see that there’s a camera, with a link to your site. If you’d rather we didn’t link to it either, say so and we’ll take that down too.',
  ],
  dataHeading: 'Your data',
  data: {
    before: 'To export your data or delete your account, ',
    link: 'see how deleting your account works',
    after: ', or email us.',
  },
} as const;

export const DELETE_ACCOUNT = {
  title: 'Delete your account',
  titleLines: ['Delete your', 'account'],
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
    'Your past reports, comments, hazard reports and published skate paths stay, so the community’s record isn’t lost. Your reports and comments show as “Deleted skater”, your hazard reports say “a skater”, and the skate paths on a lake’s map name nobody. All of it is detached from you, though it stays linked to one placeholder for your old account, so it could still be recognized as one person’s.',
    'The text you wrote in them, like notes, comments and captions, comes off on a rolling 30-day clock, and anything still up is cleared when the deletion is final, so none of it stays public more than 30 days after you ask.',
    'The record of what you agreed to is kept apart, with the name, email and date of birth it had, for six years after the deletion is final, and then deleted.',
    'Your support messages are erased when the deletion is final, unless one is being kept for a legal reason.',
  ],
  more: 'Every detail is in the privacy notice.',
} as const;

export const TERMS_PAGE = {
  title: 'Terms of Use',
  titleLines: ['Terms', 'of Use'],
} as const;

export const PRIVACY_PAGE = {
  /** `PRIVACY.md`'s own first line; `PublicPages.test.tsx` holds the two together. */
  title: 'Privacy notice',
  titleLines: ['Privacy', 'notice'],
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
    description: 'How to contact Gli support, signed in or not.',
  },
  deleteAccount: {
    title: `Delete your account · ${SITE_NAME}`,
    description: 'How to delete your Gli account, and exactly what happens when you do.',
  },
} as const;
