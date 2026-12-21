/**
 * **The words a skater reads about a watch connection on the web**: the Settings row, the
 * explainer before the maker's own sign-in, the disconnect question, the callback's toasts, the
 * skate door's answers and *Which lake?*'s watch card. The server's own refusals are core's
 * `WATCH_WORDS`; these are the screens'.
 *
 * Per maker, so a second maker is a second entry the type asks for, never a branch in a component.
 * Maker and product names are written in the maker's own spelling and case, and no style ever
 * uppercases them.
 */

import type { WatchMakerId } from '@skating/core';

/** One maker's screens, in its own names. */
export interface WatchScreenCopy {
  /** The maker's app as the row and the explainer name it (*Garmin Connect™*). */
  appName: string;
  /** The app's name in a sentence and an alt text, without the mark (*Garmin Connect*). */
  appPlain: string;
  /** What the person wears (*Garmin watch*), for the lines that say what comes in. */
  watch: string;
  /** The row before connecting. */
  readyBody: string;
  /** The row once connected. */
  connectedBody: string;
  /** The explainer (the board before the maker's sign-in). */
  explainer: {
    title: string;
    lede: string;
    get: string;
    throwAway: string;
    othersSee: string;
    stop: string;
    next: string;
    trademark: string;
  };
  /** The disconnect question's words. */
  disconnect: { title: string; body: string; confirm: string };
}

export const WATCH_SCREEN_COPY: Record<WatchMakerId, WatchScreenCopy> = {
  garmin: {
    appName: 'Garmin Connect™',
    appPlain: 'Garmin Connect',
    watch: 'Garmin watch',
    readyBody:
      'Bring the skates you record on your Garmin watch into Gli. Each one can start a report with the lake, the day and your track already filled in. Until then, a GPX file from your watch works the same way.',
    connectedBody:
      'Skates you record on your Garmin watch come into Gli, ready to start a report. Anything that isn’t on or adjacent to a lake we list, in skating season, is thrown away as it arrives. A skate only goes public if you post a report from it.',
    explainer: {
      title: 'Bring your watch’s skates into Gli',
      lede: 'Link your Garmin Connect™ account and every skate your watch records can start a report, with the lake, the day and your track already filled in.',
      get: 'Only your activities: where you went, when, and which watch recorded it. We don’t ask for your health, sleep or body data, and no AI tools ever read what we get.',
      throwAway:
        'Anything that isn’t on or adjacent to a lake we list, during skating season, is deleted the moment it arrives. You can write a report from a skate for 7 days, and anything you haven’t posted is deleted after 14.',
      othersSee:
        'Nothing, until you write a report from a skate and post it. Then they see your track on that report, and it can show up without your name in the lake’s Tracks layer. You can keep yours out of those here in Settings.',
      stop: 'Disconnect here anytime, or from Garmin Connect. New skates stop coming in right away, and any we’re holding that you haven’t reported are deleted. Tracks on reports you’ve already posted stay.',
      next: 'Next, Garmin asks you to sign in and say yes. Gli never sees your Garmin password.',
      trademark: 'Garmin and Garmin Connect are trademarks of Garmin Ltd. or its subsidiaries.',
    },
    disconnect: {
      title: 'Disconnect Garmin Connect?',
      body: 'New skates from your watch stop coming in. Any we’re holding that you haven’t posted are deleted. Reports you’ve already posted keep their tracks.',
      confirm: 'Disconnect',
    },
  },
};

/** The explainer's four headings, the same for every maker. */
export const EXPLAINER_HEADS = {
  get: 'What we get',
  throwAway: 'What we throw away',
  othersSee: 'What other skaters see',
  stop: 'How to stop',
} as const;

/** The row's state line. */
export const WATCH_ROW_WORDS = {
  notConnected: 'Not connected',
  connected: 'Connected',
  connectedSince: (date: string): string => `Connected · Since ${date}`,
  connectedAsSince: (name: string, date: string): string => `Connected as ${name} · Since ${date}`,
  connect: 'Connect',
  disconnect: 'Disconnect',
  /** A disconnect that didn't go through. */
  disconnectFailed: 'That didn’t disconnect. Try again in a moment.',
  /** A connect that couldn't start for a dropped call (a refusal is the server's own words). */
  beginFailed: 'Couldn’t reach Gli just now. Try again in a moment.',
} as const;

/** Why a connect didn't finish, as the callback page is told (`connections.complete`). */
export type WatchConnectFailure = 'session' | 'refused' | 'declined' | 'failed';

/** What the callback page says on its way back to Settings: a toast's title and its tone. */
export interface CallbackToast {
  title: string;
  description?: string;
  tone: 'lit' | 'bad';
}

/** The callback's toasts, for each way it can end. */
export function callbackToast(
  copy: WatchScreenCopy,
  outcome:
    | { ok: true }
    | { ok: false; reason: WatchConnectFailure | 'signedOut'; words?: string | undefined },
): CallbackToast {
  if (outcome.ok) {
    return {
      title: `${copy.appPlain} is connected`,
      description:
        'Skates your watch records on a lake we list will be waiting when you start a report.',
      tone: 'lit',
    };
  }
  switch (outcome.reason) {
    case 'signedOut':
      return {
        title: `Sign in to Gli in this browser, then connect ${copy.appPlain} again.`,
        tone: 'bad',
      };
    case 'declined':
      return {
        title: `You didn’t give Gli access in ${copy.appPlain}, so nothing was connected.`,
        tone: 'bad',
      };
    case 'session':
      return {
        title: outcome.words ?? 'That sign-in didn’t finish. Try connecting again.',
        tone: 'bad',
      };
    case 'refused':
      return {
        title: outcome.words ?? `Couldn’t connect ${copy.appPlain}. Try again from Settings.`,
        tone: 'bad',
      };
    case 'failed':
      return {
        title: `Couldn’t connect ${copy.appPlain}. Try again in a moment.`,
        tone: 'bad',
      };
  }
}

/** What the skate door says when it opens nothing (a toast, then the sheet closes). */
export const SKATE_DOOR_WORDS = {
  gone: 'That skate isn’t here anymore. Skates you don’t post are deleted after two weeks.',
  posted: 'You’ve already posted a report from that skate.',
  tooOld:
    'This skate is more than a week old, so it’s too late to post about it. Reports need to be within seven days of the skate, so the news stays fresh.',
  failed: 'Couldn’t open that skate just now. Try again in a moment.',
  /** The link found a report already being written: that stays open, and the skate waits. */
  keptDraft:
    'We kept the report you were writing open. Add a lake to it and your skate is there to pick.',
} as const;

/** *Which lake?*'s first card for a connected person. */
export const WATCH_CARD_WORDS = {
  title: 'From your watch',
  sub: 'Skates your watch recorded on lakes we list. Pick one and the lake, the day and your track fill in.',
  empty: 'No skates from your watch this week yet. Ones you record on a lake we list show up here.',
  start: 'Start',
  reported: 'Reported',
  /** On another lake's Report in the Post being written: one skate, one Report. */
  onThisPost: 'In this post',
  otherDevice: 'Record on a different device?',
  dropGpx: 'Drop a GPX file',
  /** A lake we can't name any more (merged away or unlisted since). */
  unknownLake: 'A lake we list',
} as const;
