import { type HazardType, hazardTypeLabel, seasonOf } from '@skating/core';

import { litId } from '../../body/tabs/access/accessModel';
import { hazardLit } from '../../body/tabs/hazards/hazardsMap';
import { weekday } from '../../shell/timeWords';
import { floorText } from '../answers';
import { dateWords, personName } from '../person/personModel';
import { type ItemRead, titleOf } from './recordModel';
import { KIND_WORDS, RECORD_WORDS as W } from './recordWords';

/**
 * **Where an item on the record opens** (board 8.10, Pe25) — pure: the item's read in, the *Opens*
 * block's rows out. The links are the console's standing rule:
 *
 * - **A console page opens in place**: the Body console (its Hazards tab with the pin lit, its Access
 *   tab at the put-in or lot), a person, the Inbox item that gathers the item's open flags. The sheet
 *   closes, and Back returns to the person with the sheet open on the same item (`recordFollow`).
 * - **A page of the skater app opens in a new tab**: a Report, a hazard. The sheet stays as it was.
 *   The app shows only what is up — a hidden or removed Report or hazard is no one's to see there,
 *   staff included (`reports.get`, `hazards.get`) — so such a row says why and draws no link.
 * - **Nothing is drawn to follow that the viewer can't open**: a console link needs the page's read
 *   (`body.read`, `people.read`, `inbox.read`); without it the row keeps its words.
 */

/** A console page an item opens on, in place. */
export type RecordLink =
  | { kind: 'body'; bodyId: string; tab?: 'hazards' | 'access'; lit?: string }
  | { kind: 'person'; userId: string }
  /** The Inbox item that gathers the item's open flags: the Inbox resolves a flag's ref to it. */
  | { kind: 'inbox'; flagId: string };

/** What a row's link does: a console page in place, or a page of the skater app in a new tab. */
export type OpensGo =
  | { kind: 'console'; to: RecordLink; label: string }
  | { kind: 'app'; href: string; label: string };

export type OpensRow = {
  key: string;
  /** The row's kicker: *Lake*, *Report*, *On*, *Author*, *Hazard*, *Flags*. */
  label: string;
  title: string;
  /** A person's row draws them as a person (a circle and their name). */
  person?: { name: string; src: string | null };
  sub: string | null;
  /** Dimmed: nothing is left to open (the item's words were erased). */
  off: boolean;
  go: OpensGo | null;
};

/** The console pages this viewer may open; a link to any other isn't drawn. */
export type OpensCan = { body: boolean; people: boolean; inbox: boolean };

/** The console's path for a link — `from` is where that page's own way back returns. */
export function consoleHref(to: RecordLink, from?: string): string {
  const params = new URLSearchParams();
  let path: string;
  switch (to.kind) {
    case 'body':
      path = `/admin/body/${encodeURIComponent(to.bodyId)}`;
      if (to.tab !== undefined) params.set('tab', to.tab);
      if (to.lit !== undefined) params.set('lit', to.lit);
      break;
    case 'person':
      // A person's way back is the People list: no `from`.
      return `/admin/people/${encodeURIComponent(to.userId)}`;
    case 'inbox':
      path = '/admin/inbox';
      params.set('item', `flag:${to.flagId}`);
      break;
  }
  if (from !== undefined) params.set('from', from);
  const query = params.toString();
  return query === '' ? path : `${path}?${query}`;
}

/** "Sun 4 Oct": the day a Report was skated, with the year when it isn't this one. */
const dayOf = (at: number, now: number, tz?: string) =>
  `${weekday(at, tz)} ${dateWords(at, now, tz)}`;

type Status = 'visible' | 'hidden' | 'removed';

/** Why the app doesn't show it: taken down, or deleted by its author. */
function notShown(status: Status, deleted: boolean): string | null {
  if (status === 'visible') return null;
  return deleted ? W.opens.notShown.deleted : W.opens.notShown[status];
}

/** The item's stored status, when its document carries one (an alert's doesn't). */
const statusOf = (published: ItemRead['published']): Status | null => {
  const s = (published as unknown as { moderationStatus?: unknown } | null)?.moderationStatus;
  return s === 'visible' || s === 'hidden' || s === 'removed' ? s : null;
};

const erasedRow = (key: string, label: string): OpensRow => ({
  key,
  label,
  title: W.opens.erased,
  sub: null,
  off: true,
  go: null,
});

/**
 * The *Opens* block's rows, by the item's kind (8.10): its lake first, then where the item itself
 * opens, then its open flags.
 */
export function opensOf(read: ItemRead, can: OpensCan, now: number, tz?: string): OpensRow[] {
  const kind = read.targetType;
  const { opens, content } = read;
  const rows: OpensRow[] = [lakeRow(read, can, now)];
  switch (kind) {
    case 'report': {
      if (content === null) {
        rows.push(erasedRow('self', W.opens.report));
        break;
      }
      const status = statusOf(read.published) ?? 'visible';
      const words = titleOf(kind, content);
      const text = words.gone
        ? null
        : words.from === undefined
          ? words.text
          : `${words.from}: ${words.text}`;
      rows.push({
        key: 'self',
        label: W.opens.report,
        title: [dayOf(content.at, now, tz), text].filter((p) => p !== null).join(' · '),
        sub: notShown(status, read.authorDeletedAt !== null),
        off: false,
        go:
          status === 'visible'
            ? { kind: 'app', href: appHref('report', read.targetId), label: W.opens.openReport }
            : null,
      });
      break;
    }
    case 'post':
    case 'photo': {
      // A Post has no page of its own, and a photo none apart from its Report: each opens through
      // its Reports. A Post erased with its Reports gone says so.
      if (opens.reports.length === 0 && content === null) {
        rows.push(erasedRow('self', KIND_WORDS[kind].head));
        break;
      }
      for (const r of opens.reports) rows.push(reportRow(r, W.opens.report, null, now, tz));
      break;
    }
    case 'comment': {
      const on = opens.reports[0];
      if (on !== undefined) {
        const author = read.reportAuthor === null ? null : personName(read.reportAuthor);
        rows.push(reportRow(on, W.opens.on, author, now, tz));
      }
      if (read.reportAuthor !== null) {
        const name = personName(read.reportAuthor) ?? read.reportAuthor.username ?? W.notRecorded;
        rows.push({
          key: 'author',
          label: W.opens.author,
          title: name,
          person: { name, src: read.reportAuthor.profileImageUrl },
          sub: null,
          off: false,
          go: can.people
            ? {
                kind: 'console',
                to: { kind: 'person', userId: read.reportAuthor.userId },
                label: W.opens.openInPeople,
              }
            : null,
        });
      }
      break;
    }
    case 'hazard': {
      if (content === null) {
        rows.push(erasedRow('self', W.opens.hazard));
        break;
      }
      const status = statusOf(read.published) ?? 'visible';
      const bay = (read.published as unknown as { subAreaName?: unknown } | null)?.subAreaName;
      rows.push({
        key: 'self',
        label: W.opens.hazard,
        title: [
          content.title ? hazardTypeLabel(content.title as HazardType) : KIND_WORDS.hazard.head,
          typeof bay === 'string' && bay.trim() !== '' ? bay : null,
        ]
          .filter((p) => p !== null)
          .join(' · '),
        sub: notShown(status, read.authorDeletedAt !== null),
        off: false,
        go:
          status === 'visible'
            ? { kind: 'app', href: appHref('hazard', read.targetId), label: W.opens.openHazard }
            : null,
      });
      break;
    }
    case 'accessAlert':
      // An alert has no page of its own: it opens on its lake's Access tab (the lake row).
      break;
  }
  const flags = opens.flags;
  if (flags.count > 0) {
    // An open flag holds a withdrawn item back from erasure; on anything else it only waits.
    const holding = read.authorDeletedAt !== null && read.erasedAt === null;
    rows.push({
      key: 'flags',
      label: W.opens.flags,
      title: W.opens.flagsOpen(floorText(flags), KIND_WORDS[kind].one),
      sub: holding ? W.opens.holdErasure : null,
      off: false,
      go:
        can.inbox && flags.flagId !== null
          ? {
              kind: 'console',
              to: { kind: 'inbox', flagId: flags.flagId },
              label: W.opens.openInInbox,
            }
          : null,
    });
  }
  return rows;
}

/** A skater-app page's path: a Report's, a hazard's. */
export const appHref = (kind: 'report' | 'hazard', id: string): string =>
  `/${kind}/${encodeURIComponent(id)}`;

/** The lake row: the body, where on its console the item lands, and what it was on if merged. */
function lakeRow(read: ItemRead, can: OpensCan, now: number): OpensRow {
  const body = read.opens.body;
  if (body === null) {
    return {
      key: 'lake',
      label: W.opens.lake,
      title: W.notRecorded,
      sub: null,
      off: true,
      go: null,
    };
  }
  const on: Omit<Extract<RecordLink, { kind: 'body' }>, 'kind' | 'bodyId'> = {};
  let where: string | null = null;
  if (read.targetType === 'hazard' && read.content !== null) {
    // The pin lit on its Hazards tab, in the winter it was first reported (a past one is named).
    on.tab = 'hazards';
    on.lit = hazardLit(read.targetId, seasonOf(read.content.at), seasonOf(now));
    where = W.opens.hazardsTab;
  }
  const at = read.opens.alertAt;
  if (read.targetType === 'accessAlert') {
    on.tab = 'access';
    if (at !== null) on.lit = at.kind === 'putIn' ? litId.putIn(at.id) : litId.lot(at.id);
    where = W.opens.accessTab(at);
  }
  const sub = [body.mergedFrom === null ? null : W.opens.mergedFrom(body.mergedFrom), where]
    .filter((p) => p !== null)
    .join(' · ');
  return {
    key: 'lake',
    label: W.opens.lake,
    title: body.name ?? W.notRecorded,
    sub: sub === '' ? null : sub,
    off: false,
    // No id: the server leaves it out for a viewer who can't open Body.
    go:
      can.body && body.id !== null
        ? {
            kind: 'console',
            to: { kind: 'body', bodyId: body.id, ...on },
            label: W.opens.openInBody,
          }
        : null,
  };
}

/** A Report the item opens through: its day and lake (or whose it is), and the app's page if up. */
function reportRow(
  r: ItemRead['opens']['reports'][number],
  label: string,
  author: string | null,
  now: number,
  tz?: string,
): OpensRow {
  const key = `report:${r.id}`;
  if (r.status === 'gone') return erasedRow(key, label);
  const whose = author === null ? null : W.opens.reportOf(author);
  const day = r.at === null ? null : dayOf(r.at, now, tz);
  const parts = whose !== null ? [whose, day] : [day, r.waterBodyName];
  const title = parts.filter((p) => p !== null).join(' · ');
  // Not read (past what the pane could read): its page may still show it, so the link stands.
  const status = r.status ?? 'visible';
  return {
    key,
    label,
    title: title === '' ? W.opens.aReport : title,
    sub: notShown(status, false),
    off: false,
    go:
      status === 'visible'
        ? { kind: 'app', href: appHref('report', r.id), label: W.opens.openReport }
        : null,
  };
}
