/**
 * **Every email, with the Paper mocks' data** (*Gli · Emails*): what the previews serve
 * (`pnpm --filter @skating/email dev`) and what the render tests draw in both modes. A fixture is a
 * finished spec, REF included, as the send step would hand it to the layout.
 */

import { groupShareCalls, groupShareFacts, type ShareReportWords, thinIceOf } from '@skating/core';
import {
  accountLockedEmail,
  codeEmail,
  emailChangedEmail,
  invitationEmail,
  newDeviceSignInEmail,
  passkeyEmail,
  signInNoAccountEmail,
  signUpExistingEmail,
} from './emails/auth';
import { type GroupPostInput, type GroupPostSection, groupPostEmail } from './emails/groupPost';
import {
  bountyAnsweredEmail,
  bountyRequestEmail,
  digestEmail,
  flagReviewedEmail,
  moderatorDecisionEmail,
  type NotificationLinks,
  ON_THE_MAP_CAUTION,
  skateDetectedEmail,
} from './emails/skater';
import {
  IMAGERY_FOOTER,
  SAFETY_TICKET_FOOTER,
  SEASON_FOOTER,
  type StaffContent,
  SUPPORT_LANE_FOOTER,
  staffEmail,
  TEST_FOOTER,
} from './emails/staff';
import { dataExportEmail, supportReplyEmail, termsCopyEmail } from './emails/support';
import type { HudAssets, HudSpec } from './hud/spec';

const WEB = 'https://skate.report';
export const PREVIEW_ASSETS: HudAssets = { base: WEB };

const links: NotificationLinks = {
  settingsUrl: `${WEB}/settings/notifications`,
  unsubscribeUrl: 'https://example.convex.site/unsubscribe?u=p1&t=secret',
};

const staff = (content: StaffContent, stamp: string, ref: string): HudSpec => ({
  ...staffEmail(content, { stamp, webAppUrl: WEB }),
  ref,
});
const withRef = (spec: Omit<HudSpec, 'ref' | 'dev'>, ref: string): HudSpec => ({ ...spec, ref });

/** A gray placeholder image: a fixture needs pixels, not a network. */
const placeholder = (w: number, h: number, label: string, fill = '#9aa4ad'): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="${Math.round(h / 8)}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`,
  )}`;

/** Wed, Dec 16, 2026 at `h:m` Eastern (EST, UTC−5). */
const dec16 = (h: number, m: number): number => Date.UTC(2026, 11, 16, h + 5, m);

/** The *Group post · two lakes* board: a title and words, Crystal with no track or photos, Mascoma with both. */
export const GROUP_POST_TWO_LAKES: GroupPostInput = {
  subject: 'Crystal Lake and Mascoma Lake · First real day',
  author: 'Pat Lacasse',
  first: 'Pat',
  title: 'First real day',
  body: 'First real day on both. Crystal was solid but snowy along the east shore, so I moved on to Mascoma, which had black ice from the Shaker Bridge launch to the islands.',
  timeZone: 'America/New_York',
  now: dec16(17, 0),
  sections: [
    {
      lake: 'Crystal Lake',
      start: dec16(7, 15),
      end: dec16(8, 40),
      calls: { who: 'Not for beginners', rating: 'Fair' },
      map: {
        src: placeholder(600, 320, 'Map', '#bad1e3'),
        alt: 'Map of Crystal Lake',
        width: 600,
        height: 320,
      },
      hazards: 1,
      photos: 0,
      exploreHref: `${WEB}/water/w-crystal`,
      thumbs: [],
      facts: [
        { label: 'Ice types', value: 'Snow ice' },
        { label: 'Snow', value: '2″', note: ' along the east shore' },
        { label: 'Put-in', value: 'Town beach, Enfield, NH' },
      ],
      reportHref: `${WEB}/report/k57db9`,
    },
    {
      lake: 'Mascoma Lake',
      subArea: 'South',
      start: dec16(9, 40),
      end: dec16(11, 40),
      calls: { who: 'Experienced only', rating: 'Good' },
      map: {
        src: placeholder(600, 320, 'Map with track', '#bad1e3'),
        alt: 'Map of Mascoma Lake with the skate’s track',
        width: 600,
        height: 320,
      },
      trackMiles: 6.2,
      hazards: 2,
      photos: 5,
      exploreHref: `${WEB}/water/w-mascoma`,
      thumbs: [1, 2, 3].map((n) => ({
        src: placeholder(320, 220, `Photo ${n}`),
        n,
        alt: `Photo ${n} on Mascoma Lake`,
      })),
      more: 2,
      facts: [
        { label: 'Ice types', value: 'Black ice' },
        { label: 'Surface', value: 'Wind-roughened', note: ' after noon' },
        { label: 'Thickness', value: '5″ (measured)\n4″ (measured)', sub: '2 measurements' },
        { label: 'Snow', value: 'A dusting' },
        { label: 'Weather', value: '18°F, overcast, wind 8 mph NW' },
        { label: 'Put-in', value: 'Mascoma Lake Boat Launch, Enfield, NH' },
      ],
      reportHref: `${WEB}/report/k57dc2`,
    },
  ],
};

/** The *Group post · sparse* board: no title, no words, no map, no photos; one fact. */
export const GROUP_POST_SPARSE: GroupPostInput = {
  subject: 'Crystal Lake',
  author: 'Pat Lacasse',
  first: 'Pat',
  timeZone: 'America/New_York',
  now: dec16(17, 0),
  sections: [
    {
      lake: 'Crystal Lake',
      start: dec16(7, 15),
      end: dec16(8, 40),
      calls: { who: 'Not for beginners', rating: 'Fair' },
      hazards: 0,
      photos: 0,
      exploreHref: `${WEB}/water/w-crystal`,
      thumbs: [],
      facts: [{ label: 'Ice types', value: 'Snow ice' }],
      reportHref: `${WEB}/report/k57db9`,
    },
  ],
};

/** Whom a spot held, as the server says it: by the first name the links use. */
const heldOn = (first: string, day: string) => ({
  held: `${first} on ${day}`,
  didnt: `${first} on ${day}`,
});

/** A section's readings as the server hands them over: the facts, and the warning when they carry one. */
export function readingsOf(words: ShareReportWords): Pick<GroupPostSection, 'facts' | 'thinIce'> {
  const thinIce = thinIceOf(words.iceThickness);
  return { facts: groupShareFacts(words), ...(thinIce !== null ? { thinIce } : {}) };
}

/** Two lakes, the first on thin ice: 1½″ by the landing and a spot that didn't hold. */
export const GROUP_POST_THIN_ICE: GroupPostInput = {
  subject: 'Little Otter Pond and Tamarack Lake · Black ice at last',
  author: 'Robin Ashby',
  first: 'Robin',
  title: 'Black ice at last',
  body: 'Two stops this morning. Little Otter only caught over on Sunday, so we kept to the edge there and did the miles on Tamarack.',
  timeZone: 'America/New_York',
  now: dec16(17, 0),
  sections: [
    {
      lake: 'Little Otter Pond',
      start: dec16(7, 15),
      end: dec16(8, 5),
      calls: groupShareCalls({ suitability: 'experienced_only', skateQuality: 'great' }),
      hazards: 0,
      photos: 2,
      exploreHref: `${WEB}/water/w-otter`,
      notes:
        'Clear black ice, the smoothest I’ve been on this year. It was flexing under us past the big rock, so we turned around there.',
      thumbs: [1, 2].map((n) => ({
        src: placeholder(320, 220, `Photo ${n}`),
        n,
        alt: `Photo ${n} on Little Otter Pond`,
      })),
      ...readingsOf({
        iceTypes: ['black_ice'],
        iceThickness: {
          readings: [
            { valueCm: 3.81, method: 'measured', supportable: true, where: { sector: 'S' } },
            { method: 'poke', pokeCount: 3, where: { sector: 'S' } },
            { method: 'estimated', supportable: false, where: { sector: 'N' } },
          ],
        },
        held: heldOn('Robin', 'Dec 16'),
        thinIceContext: {
          reach: 'near_shore',
          company: 'with_others',
          gear: ['ice_claws', 'throw_rope', 'dry_clothes'],
        },
        conditions: { airTempC: -8, windSpeedKph: 5, sky: 'clear', source: 'user' },
      }),
      reportHref: `${WEB}/report/k57ot1`,
    },
    {
      lake: 'Tamarack Lake',
      start: dec16(9, 40),
      end: dec16(11, 40),
      calls: groupShareCalls({ suitability: 'not_for_beginners', skateQuality: 'good' }),
      map: {
        src: placeholder(600, 320, 'Map with track', '#bad1e3'),
        alt: 'Map of Tamarack Lake with the skate’s track',
        width: 600,
        height: 320,
      },
      trackMiles: 6.2,
      hazards: 1,
      photos: 0,
      exploreHref: `${WEB}/water/w-tamarack`,
      notes: 'Snow ice with a few rough patches. One pressure ridge off the point.',
      thumbs: [],
      ...readingsOf({
        iceTypes: ['snow_ice'],
        iceThickness: { readings: [{ valueCm: 12.7, method: 'measured' }] },
      }),
      reportHref: `${WEB}/report/k57tm2`,
    },
  ],
};

/** The same post with nothing measured on the first lake, and thin ice its author marked on the map there. */
export const GROUP_POST_THIN_ICE_MARKED: GroupPostInput = {
  ...GROUP_POST_THIN_ICE,
  sections: GROUP_POST_THIN_ICE.sections.map((section, i) =>
    i === 0
      ? {
          ...section,
          facts: groupShareFacts({ iceTypes: ['black_ice'] }),
          thinIce: { markedBy: { name: GROUP_POST_THIN_ICE.first } },
        }
      : section,
  ),
};

/** Sat, Jan 9, 2027 at `h:m` Eastern: the day of the accidents below, all of them invented. */
const jan9 = (h: number, m: number): number => Date.UTC(2027, 0, 9, h + 5, m);

/** One lake, with everything a report can carry: a track, photos, hazards and readings. */
export const GROUP_POST_ONE_LAKE: GroupPostInput = {
  subject: 'Example Pond · Black ice to the islands',
  author: 'Pat Skater',
  first: 'Pat',
  title: 'Black ice to the islands',
  body: 'Black ice from the landing to the islands, the smoothest I’ve been on this year.',
  timeZone: 'America/New_York',
  now: jan9(19, 30),
  sections: [
    {
      lake: 'Example Pond',
      start: jan9(10, 30),
      end: jan9(12, 20),
      calls: groupShareCalls({ suitability: 'experienced_only', skateQuality: 'good' }),
      map: {
        src: placeholder(600, 320, 'Map with track', '#bad1e3'),
        alt: 'Map of Example Pond with the skate’s track',
        width: 600,
        height: 320,
      },
      trackMiles: 6.2,
      hazards: 2,
      photos: 5,
      exploreHref: `${WEB}/water/w-example`,
      notes:
        'The wind roughened it up toward noon. There’s a brook on the east side, by the inlet.',
      thumbs: [1, 2, 3].map((n) => ({
        src: placeholder(320, 220, `Photo ${n}`),
        n,
        alt: `Photo ${n} on Example Pond`,
      })),
      more: 2,
      facts: [
        { label: 'Ice types', value: 'Black ice' },
        { label: 'Surface', value: 'Wind-roughened', note: ' after noon' },
        { label: 'Thickness', value: '5″ (measured)\n4″ (measured)', sub: '2 measurements' },
        { label: 'Snow', value: 'A dusting' },
        { label: 'Weather', value: '18°F, overcast, wind 8 mph NW' },
        { label: 'Put-in', value: 'Example Pond landing' },
      ],
      reportHref: `${WEB}/report/k57ex1`,
    },
  ],
};

/**
 * The same report when someone went through the ice there, with every question answered but the one only
 * staff read (D503). Its pin joins the map's hazards; nothing else about the report differs.
 */
export const GROUP_POST_ACCIDENT: GroupPostInput = {
  ...GROUP_POST_ONE_LAKE,
  subject: 'Accident report: Example Pond · Black ice to the islands',
  sections: [
    {
      ...(GROUP_POST_ONE_LAKE.sections[0] as GroupPostSection),
      hazards: 3,
      accident: {
        who: ['me'],
        at: jan9(12, 4),
        whyWeak: ['snow_cover', 'current'],
        whyNote:
          'The brook comes in on that side.\nThe snow was drifted over it, so it looked the same as everything else.',
        gotOut: ['self', 'group'],
        gotOutNote:
          'I kicked hard and got my chest up on the ice. The others lay down and threw me a rope for the rest.',
        rescue: {
          text: 'The Example Pond volunteer fire department came out with a sled and drove me back to the cars.',
          updatedAt: jan9(18, 0),
        },
      },
    },
  ],
};

/** The least a report can say: who went in. They weren't sure of the time. */
export const GROUP_POST_ACCIDENT_WHO: GroupPostInput = {
  subject: 'Accident report: Example Pond',
  author: 'Pat Skater',
  first: 'Pat',
  timeZone: 'America/New_York',
  now: jan9(19, 30),
  sections: [
    {
      lake: 'Example Pond',
      end: jan9(14, 30),
      calls: {},
      hazards: 0,
      photos: 0,
      exploreHref: `${WEB}/water/w-example`,
      thumbs: [],
      facts: [],
      reportHref: `${WEB}/report/k57ex2`,
      accident: { who: ['companion'] },
    },
  ],
};

/** On thin ice too, and the time they went in is the only one they gave. */
export const GROUP_POST_ACCIDENT_THIN_ICE: GroupPostInput = {
  ...GROUP_POST_ACCIDENT_WHO,
  subject: 'Accident report: Example Pond · Broke through at the east end',
  title: 'Broke through at the east end',
  sections: [
    {
      ...(GROUP_POST_ACCIDENT_WHO.sections[0] as GroupPostSection),
      end: jan9(12, 4),
      notes: 'It held fine by the landing. I didn’t check again until I was in it.',
      ...readingsOf({
        iceTypes: ['black_ice'],
        iceThickness: {
          readings: [
            { valueCm: 6.35, method: 'measured', supportable: true, where: { sector: 'S' } },
            { valueCm: 3.81, method: 'estimated', supportable: false, where: { sector: 'E' } },
          ],
        },
        held: heldOn('Pat', 'Jan 9'),
      }),
      reportHref: `${WEB}/report/k57ex3`,
      accident: { who: ['me'], at: jan9(12, 4), whyWeak: ['thin_spot'], gotOut: ['self'] },
    },
  ],
};

/** Two lakes in a day, with an accident on the second. */
export const GROUP_POST_ACCIDENT_TWO_LAKES: GroupPostInput = {
  ...GROUP_POST_ACCIDENT_WHO,
  subject: 'Accident report: Sample Lake and Example Pond · Two stops on Saturday',
  title: 'Two stops on Saturday',
  sections: [
    {
      lake: 'Sample Lake',
      start: jan9(8, 15),
      end: jan9(10, 0),
      calls: groupShareCalls({ suitability: 'not_for_beginners', skateQuality: 'good' }),
      hazards: 0,
      photos: 0,
      exploreHref: `${WEB}/water/w-sample`,
      notes: 'Snow ice with a few rough patches.',
      thumbs: [],
      ...readingsOf({
        iceTypes: ['snow_ice'],
        iceThickness: { readings: [{ valueCm: 12.7, method: 'measured' }] },
      }),
      reportHref: `${WEB}/report/k57sa1`,
    },
    {
      ...(GROUP_POST_ACCIDENT_WHO.sections[0] as GroupPostSection),
      start: jan9(11, 0),
      reportHref: `${WEB}/report/k57ex4`,
      accident: {
        who: ['companion'],
        at: jan9(14, 10),
        whyWeak: ['crack'],
        gotOut: ['bystander'],
        gotOutNote: 'Someone fishing nearby reached them with a ladder.',
      },
    },
  ],
};

export const FIXTURES = {
  // ── Sign-in and account ─────────────────────────────────────────────────────────────────────
  signInCode: withRef(
    codeEmail({
      stamp: '16 DEC 2026 · 09:40 EST',
      purpose: 'signIn',
      code: '482916',
      validMinutes: 10,
    }),
    '7F3A-21C9',
  ),
  signInCodeDev: {
    ...withRef(
      codeEmail({
        stamp: '16 DEC 2026 · 09:40 EST',
        purpose: 'signIn',
        code: '482916',
        validMinutes: 10,
      }),
      '7F3A-21C9',
    ),
    dev: { host: 'skating-app-eight.vercel.app' },
  },
  signUpCode: withRef(
    codeEmail({
      stamp: '16 DEC 2026 · 09:12 EST',
      purpose: 'signUp',
      code: '730154',
      validMinutes: 10,
    }),
    '2B90-E41D',
  ),
  groupReplyCode: withRef(
    codeEmail({
      stamp: '16 DEC 2026 · 12:20 EST',
      purpose: 'groupReply',
      code: '208431',
      validMinutes: 10,
    }),
    '9D04-5AC9',
  ),
  newAddressCode: withRef(
    codeEmail({
      stamp: '10 DEC 2026 · 20:11 EST',
      purpose: 'newAddress',
      code: '615208',
      validMinutes: 10,
    }),
    '9D04-5AC7',
  ),
  emailChanged: withRef(
    emailChangedEmail({
      stamp: '10 DEC 2026 · 20:14 EST',
      was: 'pat.lacasse@gmail.com',
      now: 'pa•••@lacassefarm.com',
      when: 'Wed, Dec 10, 8:14 pm',
    }),
    '9D04-5B12',
  ),
  accountLocked: withRef(
    accountLockedEmail({
      stamp: '17 DEC 2026 · 07:12 EST',
      pausedAt: 'Wed, Dec 17, 7:12 am',
      pausedFor: 'an hour',
      tryAgain: 'Wed, Dec 17, 8:12 am',
    }),
    '6E3A-0C9F',
  ),
  passkeyAdded: withRef(
    passkeyEmail({
      stamp: '18 DEC 2026 · 19:40 EST',
      change: 'added',
      when: 'Fri, Dec 18, 7:40 pm',
    }),
    '3C71-B0E4',
  ),
  passkeyRemoved: withRef(
    passkeyEmail({
      stamp: '18 DEC 2026 · 19:52 EST',
      change: 'removed',
      when: 'Fri, Dec 18, 7:52 pm',
    }),
    '3C71-B2A8',
  ),
  signInNoAccount: withRef(signInNoAccountEmail({ stamp: '19 DEC 2026 · 08:03 EST' }), 'A41E-07D2'),
  signUpExisting: withRef(
    signUpExistingEmail({ stamp: '19 DEC 2026 · 08:05 EST', signInUrl: `${WEB}/sign-in` }),
    'A41E-0815',
  ),
  invitation: withRef(
    invitationEmail({
      stamp: '20 DEC 2026 · 10:30 EST',
      actionUrl: 'https://clerk.skate.report/v1/tickets/accept?ticket=example-ticket',
      expiresInDays: 30,
    }),
    '5B02-E9C6',
  ),
  newDeviceSignIn: withRef(
    newDeviceSignInEmail({
      stamp: '21 DEC 2026 · 07:12 EST',
      when: 'Mon, Dec 21, 7:12 am',
      method: 'Email code',
      device: 'Chrome on Windows',
      near: 'Duluth, MN, US',
      ip: '203.0.113.48',
      signOutUrl: 'https://clerk.skate.report/v1/sessions/revoke?token=example-token',
    }),
    '7D19-40AE',
  ),

  // ── Notifications ─────────────────────────────────────────────────────────────────────────
  digest: withRef(
    digestEmail({
      stamp: '16 DEC 2026 · 20:00 EST',
      rangeMiles: 25,
      latestUrl: `${WEB}/latest`,
      label: 'Daily digest of all reports nearby',
      links,
      lakes: [
        {
          name: 'Mascoma Lake',
          href: `${WEB}/water/mascoma`,
          reports: [
            { who: 'Pat Lacasse', where: 'South end', time: '11:40 AM', rating: 'GOOD' },
            { who: 'Ana Whitcomb', where: 'The Narrows', time: '9:15 AM', rating: 'FAIR' },
          ],
        },
        {
          name: 'Lake Fairlee',
          href: `${WEB}/water/fairlee`,
          reports: [
            { who: 'Joy Okafor', where: 'Treasure Island', time: '10:05 AM', rating: 'GREAT' },
            { who: 'Dev Mehta', time: '8:50 AM', rating: 'GOOD' },
          ],
        },
        {
          name: 'Shadow Lake',
          href: `${WEB}/water/shadow`,
          reports: [{ who: 'Sam Rivera', time: '8:30 AM', rating: 'POOR' }],
        },
      ],
    }),
    '4C1D-90AE',
  ),
  skateDetected: withRef(
    skateDetectedEmail({
      stamp: '16 DEC 2026 · 12:10 EST',
      lake: 'Mascoma Lake',
      where: 'Mascoma Lake, Enfield, NH',
      started: 'Tue, Dec 16, 9:40 am',
      source: 'Strava',
      reportUrl: `${WEB}/water/mascoma`,
      label: "Skates I recorded but haven't reported",
      links,
    }),
    '61E2-07B4',
  ),
  skateInvited: withRef(
    skateDetectedEmail({
      stamp: '16 DEC 2026 · 11:55 EST',
      lake: 'Mascoma Lake',
      where: 'Mascoma Lake, Enfield, NH',
      started: 'Today, 9:30 am',
      device: 'Garmin fēnix 8',
      map: {
        src: placeholder(600, 320, 'Map with track', '#bad1e3'),
        alt: 'Map of your track on Mascoma Lake, recorded on your Garmin fēnix 8',
        width: 600,
        height: 320,
      },
      reportUrl: `${WEB}/latest?postSkate=a1`,
      label: "Skates I recorded but haven't reported",
      links,
    }),
    '61E2-07B5',
  ),
  skateReminder: withRef(
    skateDetectedEmail({
      stamp: '16 DEC 2026 · 19:00 EST',
      lake: 'Mascoma Lake',
      where: 'Mascoma Lake, Enfield, NH',
      started: 'Today, 9:30 am',
      device: 'Garmin',
      nearOnly: { day: 'today' },
      reminder: true,
      reportUrl: `${WEB}/latest?postSkate=a1`,
      label: "Skates I recorded but haven't reported",
      links,
    }),
    '61E2-07B6',
  ),
  bountyReported: withRef(
    bountyRequestEmail({
      stamp: '17 DEC 2026 · 07:16 EST',
      lake: 'Lake Fairlee',
      posted: 'Today, 7:15 am',
      reason: { kind: 'reported', lastLook: 'Sat, Dec 13 · Treasure Island' },
      bountyUrl: `${WEB}/bounty/b1`,
      label: "Someone's looking for a report on a lake near me or one I know",
      links,
    }),
    '3A77-C150',
  ),
  bountyNearby: withRef(
    bountyRequestEmail({
      stamp: '17 DEC 2026 · 07:16 EST',
      lake: 'Lake Fairlee',
      posted: 'Today, 7:15 am',
      reason: {
        kind: 'nearby',
        drive: 'Within 30 minutes of home',
        lastReport: 'Sat, Dec 13',
      },
      bountyUrl: `${WEB}/bounty/b1`,
      label: "Someone's looking for a report on a lake near me or one I know",
      links,
    }),
    '3A77-C1A2',
  ),
  bountyAnswered: withRef(
    bountyAnsweredEmail({
      stamp: '17 DEC 2026 · 10:22 EST',
      lake: 'Lake Fairlee',
      count: 1,
      report: {
        who: 'Joy Okafor',
        where: 'Treasure Island',
        when: 'WED 17 DEC · 10:05 AM',
        rating: 'GOOD',
        quote:
          "Two inches of snow on top so I didn't drill past the island. Edges along the east shore were gray and soft.",
      },
      url: `${WEB}/bounty/b1`,
      label: 'A report comes in on a lake I asked about',
      links,
    }),
    '5F20-9E3D',
  ),
  flagReviewed: withRef(
    flagReviewedEmail({
      stamp: '18 DEC 2026 · 14:03 EST',
      resolution: 'actioned',
      label: 'A moderator rules on something I flagged',
      links,
    }),
    '0B6C-4471',
  ),
  lakeAdded: withRef(
    moderatorDecisionEmail({
      stamp: '12 DEC 2026 · 16:40 EST',
      subject: 'Gli added Shadow Lake to the map',
      channel: 'MAP / LAKE ADDED',
      title: 'Shadow Lake is on the map',
      lake: 'Shadow Lake',
      lede: 'A moderator looked over your request and added it. Skaters can find it and report on it now.',
      note: "Thanks for asking. It was left off because it looked too small from the air, but you're right that people skate it every winter.",
      button: { label: 'See Shadow Lake', href: `${WEB}/water/shadow` },
      caution: ON_THE_MAP_CAUTION,
      because: 'you asked Gli to add a lake',
      label: 'A moderator decides something I asked for or posted',
      links,
    }),
    '8E15-2DC9',
  ),

  // ── From Gli Support ──────────────────────────────────────────────────────────────────────
  dataExport: withRef(
    dataExportEmail({
      stamp: '10 DEC 2026 · 19:58 EST',
      askedFor: 'Wed, Dec 10, 7:52 pm',
      expires: 'Fri, Jan 9',
      ttlDays: 30,
      file: 'gli-data-2026-12-10.zip · 4.2 MB',
      downloadUrl: 'https://example.convex.cloud/api/storage/abc',
    }),
    '2C8F-66D0',
  ),
  termsCopy: withRef(
    termsCopyEmail({
      stamp: '24 NOV 2026 · 18:22 EST',
      version: '2026-11-24',
      sections: [
        {
          num: '01',
          title: 'Gli is not a safety authority',
          runs: [
            {
              kind: 'p',
              text: 'Gli helps skaters share what they saw on the ice. It does not tell you whether ice is safe, and it never will.',
            },
            {
              kind: 'p',
              text: 'Every report is one named person’s observation at a specific time and place. It is not a guarantee, a prediction, or a recommendation to go onto any ice.',
            },
          ],
        },
        {
          num: '02',
          title: 'Assumption of risk',
          runs: [
            {
              kind: 'p',
              text: 'Skating on wild ice is **inherently dangerous** and can result in serious injury or death.',
            },
            {
              kind: 'list',
              items: [
                'You alone decide where and whether to skate.',
                'You do so at your own risk.',
              ],
            },
          ],
        },
      ],
    }),
    '7A31-0C5E',
  ),
  supportReply: withRef(
    supportReplyEmail({
      stamp: '10 DEC 2026 · 11:05 EST',
      subject: 'Re: Strava skates stopped syncing',
      staffName: 'Teagan',
      body: "Hi Pat,\n\nThanks for writing in. Strava changed how it shares activities last week, and Gli was asking for the old permission. That's fixed now.\n\nIf you disconnect Strava in Settings and connect it again, your skates from the last two weeks should show up within a few minutes.\n\nTeagan",
      theirs: {
        text: 'My Strava skates stopped showing up after Thursday. I tried signing out and back in. Is it something on my end?',
        stamp: 'MON 08 DEC · 18:12 EST',
        inApp: false,
      },
      answerable: true,
    }),
    '41B7-D2E8',
  ),
  /**
   * A reply to a ticket filed in the app: answerable by email like any other, so the only difference
   * is the quote's label and the fixed subject. (The replies-off note is a fallback for a deployment
   * with email in switched off, not a template of its own; its words are tested, not mocked.)
   */
  supportReplyApp: withRef(
    supportReplyEmail({
      stamp: '10 DEC 2026 · 11:05 EST',
      subject: 'A reply to your message to Gli support',
      staffName: 'Teagan',
      body: 'Hi Pat,\n\nThat’s fixed now.\n\nTeagan',
      theirs: {
        text: 'My Strava skates stopped showing up.',
        stamp: 'MON 08 DEC · 18:12 EST',
        inApp: true,
      },
      answerable: true,
    }),
    '41B7-D2E9',
  ),

  // ── Shared to a skating group (light: no REF on the page; it rides the send's tags) ─────────
  groupPost: { ...groupPostEmail(GROUP_POST_TWO_LAKES), ref: '5C20-71AA' },
  groupPostOneLake: { ...groupPostEmail(GROUP_POST_ONE_LAKE), ref: '5C20-71B1' },
  groupPostSparse: { ...groupPostEmail(GROUP_POST_SPARSE), ref: '5C20-71AB' },
  groupPostThinIce: { ...groupPostEmail(GROUP_POST_THIN_ICE), ref: '5C20-71AC' },
  groupPostThinIceMarked: { ...groupPostEmail(GROUP_POST_THIN_ICE_MARKED), ref: '5C20-71B2' },
  groupPostAccident: { ...groupPostEmail(GROUP_POST_ACCIDENT), ref: '5C20-71AD' },
  groupPostAccidentWho: { ...groupPostEmail(GROUP_POST_ACCIDENT_WHO), ref: '5C20-71AE' },
  groupPostAccidentThinIce: { ...groupPostEmail(GROUP_POST_ACCIDENT_THIN_ICE), ref: '5C20-71AF' },
  groupPostAccidentTwoLakes: { ...groupPostEmail(GROUP_POST_ACCIDENT_TWO_LAKES), ref: '5C20-71B0' },

  // ── Staff ───────────────────────────────────────────────────────────────────────────────
  safetyTicket: staff(
    {
      subject: 'New safety ticket',
      channel: 'SUPPORT · SAFETY',
      tone: 'safety',
      meta: ['SENT AT ONCE'],
      title: 'New safety ticket',
      blocks: [
        {
          kind: 'lede',
          text: 'From Sam Rivera, Wed, Dec 17, 7:41 am. Safety tickets come to you right away.',
        },
        {
          kind: 'quote',
          label: 'THEIR MESSAGE · FIRST 200 CHARACTERS',
          rule: 'safety',
          text: "There's a fresh crack right across the north cove on Shadow Lake, with open water along part of it. A report from yesterday says the cove is good. Can someone pull that report or flag it before the we…",
        },
      ],
      button: { label: 'Open the ticket', path: '/admin/inbox?item=ticket:t1' },
      footer: SAFETY_TICKET_FOOTER,
    },
    '17 DEC 2026 · 07:41 EST',
    '1C0D-77A2',
  ),
  safetyFlag: staff(
    {
      subject: 'Safety flag: unsafe false report',
      channel: 'SAFETY FLAG',
      tone: 'safety',
      meta: ['LANE: PRIORITY'],
      title: 'Someone flagged a report as dangerously false',
      blocks: [
        { kind: 'lede', text: "It's waiting at the top of the priority lane." },
        {
          kind: 'facts',
          rows: [
            { label: 'Report', value: 'Shadow Lake · North cove · today, 8:30 am' },
            { label: 'It says', value: 'Good · Not for beginners · 4″ measured near the launch' },
            { label: 'Flagged as', value: 'Dangerously false', tone: 'safety' },
            { label: 'Posted by', value: 'Sam Rivera' },
            { label: 'Flagged by', value: 'Maria Chen · 9:02 am' },
            {
              label: 'Their note',
              value:
                '“Open water about 50 yards off the boat launch this morning. This report says 4″ there.”',
            },
          ],
        },
      ],
      button: { label: 'Review the flag', path: '/admin/inbox?item=flag:f1' },
    },
    '16 DEC 2026 · 09:02 EST',
    '2D1E-88B3',
  ),
  clerkFailed: staff(
    {
      subject: 'Clerk ban failed — manual fix needed',
      channel: 'CLERK',
      meta: ['5 TRIES'],
      title: "A ban didn't reach Clerk",
      blocks: [
        { kind: 'lede', text: 'Gli banned this skater, but Clerk still lets them sign in.' },
        {
          kind: 'facts',
          rows: [
            { label: 'Who', value: 'Riley Kane', sub: 'user_2qL8…Xf' },
            { label: 'Last error', value: '503 Service Unavailable · after 5 tries', mono: true },
            {
              label: 'To fix',
              value:
                'Ban them in the Clerk dashboard by hand. The daily lock check will confirm it tomorrow.',
            },
          ],
        },
      ],
      button: { label: 'Open people', path: '/admin/people' },
    },
    '15 DEC 2026 · 21:47 EST',
    '6D09-A3F1',
  ),
  seasonWinter: staff(
    {
      subject: 'Winter 2026-27: Winter Has Set In Region-Wide',
      channel: 'ICE WATCH',
      meta: ['41 OF 52 LAKES'],
      title: 'Winter set in region-wide on Monday, December 8',
      blocks: [
        {
          kind: 'lede',
          text: "41 of 52 ordinary lakes had a night at or below 32°F. That's the weather turning, not ice forming. The watch keeps running until spring.",
        },
        {
          kind: 'table',
          columns: ['Lake', 'Low, Dec 8'],
          split: true,
          rows: Array.from({ length: 24 }, (_, i) => [
            `Lake ${i + 1}`,
            `${18 + Math.floor(i / 2)}°F`,
          ]),
        },
      ],
      button: { label: 'Open seasons', path: '/admin/seasons' },
      footer: SEASON_FOOTER,
    },
    '08 DEC 2026 · 07:00 EST',
    '0A4E-9B57',
  ),
  imagery: staff(
    {
      subject: 'Winter 2026-27: Satellite Imagery Needs a Look',
      channel: 'IMAGERY',
      meta: ['3 FAILED'],
      title: '3 satellite cuts failed',
      blocks: [
        { kind: 'lede', text: 'At most one of these a day for each kind of problem.' },
        {
          kind: 'facts',
          rows: [
            {
              label: 'What happened',
              value: 'The last three cuts for the Champlain tile ran out of memory on Fly.',
            },
            {
              label: 'Where to look',
              value:
                'The run history and each failed cut’s log are on the Imagery page in Machinery.',
            },
          ],
        },
      ],
      button: { label: 'Open imagery', path: '/admin/machinery/imagery' },
      footer: IMAGERY_FOOTER,
    },
    '14 DEC 2026 · 13:20 EST',
    '5B12-E09A',
  ),
  supportLane: staff(
    {
      subject: '3 new in Support',
      channel: 'SUPPORT · HOURLY',
      meta: ['AT MOST HOURLY'],
      title: '3 new in Support',
      blocks: [
        {
          kind: 'lede',
          text: 'Since the last email. Anything else that comes in within the hour arrives together in one email when the hour is up.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'By topic', value: '2 bug · 1 account' },
            { label: 'Since', value: 'The last email, at 2:02 pm' },
          ],
        },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
      footer: SUPPORT_LANE_FOOTER,
    },
    '17 DEC 2026 · 15:02 EST',
    '7A2C-31F0',
  ),
  test: staff(
    {
      subject: 'A test from Gli',
      channel: 'TEST',
      meta: ['EMAIL'],
      title: 'A test from Gli',
      blocks: [
        { kind: 'lede', text: 'If this reached you, email works.' },
        {
          kind: 'facts',
          rows: [
            { label: 'Sent by', value: 'Teagan Atwater' },
            { label: 'From', value: 'Machinery › Notifications › Send test' },
          ],
        },
      ],
      footer: TEST_FOOTER,
    },
    '17 DEC 2026 · 16:30 EST',
    '2F17-9B3D',
  ),
} satisfies Record<string, HudSpec>;

export type FixtureName = keyof typeof FIXTURES;
