import type { api } from '@skating/convex/api';
import {
  type CameraPermission,
  type CameraSource,
  isYouTubeChannelId,
  parseYouTubeAddress,
  toWebAddress,
} from '@skating/core';
import type { FunctionArgs } from 'convex/server';

import type { StaffCam } from '../../../cams/camTypes';
import { isoDay } from '../../../shell/timeWords';

/**
 * A camera as somebody types it, and the fields that makes. Pure: the form draws a draft, and the server
 * has the last word on what it takes.
 */

/** `feed` is a road network's or USGS's own camera: it came with the launch list, and can't be retyped. */
export type CamDraftKind = 'youtube' | 'still' | 'link' | 'feed';

export interface CamDraft {
  /** What was pasted: the channel or a stream, the picture, or the page. */
  address: string;
  /** What somebody picked; `null` goes by the address. */
  picked: Exclude<CamDraftKind, 'feed'> | 'feed' | null;
  /** The channel, where the pasted address doesn't name it. */
  channel: string;
  matchWords: string[];
  onlyStream: boolean;
  robotsSayNo: boolean;
  name: string;
  place: string;
  ownerName: string;
  /** The owner's page, where the address isn't it already; on a link, what its picture's address was. */
  page: string;
  credit: string;
  basis: CameraPermission | null;
  evidence: string;
  /** The day somebody looked: `YYYY-MM-DD`. */
  lookedOn: string;
  privateHome: boolean;
  weakView: boolean;
  /** No day back: only the picture that's up now. */
  newestOnly: boolean;
  /** Why we don't link to its page. Cleared, skaters get the link. */
  noLink: string;
  toConfirm: string;
  notes: string;
}

export const emptyDraft = (now: number): CamDraft => ({
  address: '',
  picked: null,
  channel: '',
  matchWords: [],
  onlyStream: false,
  robotsSayNo: false,
  name: '',
  place: '',
  ownerName: '',
  page: '',
  credit: '',
  basis: null,
  evidence: '',
  lookedOn: isoDay(now),
  privateHome: false,
  weakView: false,
  newestOnly: false,
  noLink: '',
  toConfirm: '',
  notes: '',
});

type Camera = StaffCam['camera'];

const kindOfSource = (source: CameraSource): CamDraftKind =>
  source.kind === 'still' && source.from !== 'address' ? 'feed' : source.kind;

/** A camera already here, as the form opens on it. */
export function draftOf(camera: Camera, now: number): CamDraft {
  const { source, permission } = camera;
  const youtube = source.kind === 'youtube' ? source : null;
  const still = source.kind === 'still' && source.from === 'address' ? source : null;
  return {
    address:
      still?.url ??
      (youtube !== null
        ? `https://www.youtube.com/channel/${youtube.channelId}`
        : source.kind === 'link'
          ? (camera.pageUrl ?? '')
          : ''),
    picked: kindOfSource(source),
    channel: '',
    matchWords: youtube?.matchWords ?? [],
    onlyStream: youtube?.onlyStream === true,
    robotsSayNo: still?.robotsDisallowed === true,
    name: camera.name,
    place: camera.place ?? '',
    ownerName: camera.ownerName ?? '',
    page: source.kind === 'link' ? '' : (camera.pageUrl ?? ''),
    credit: camera.credit ?? '',
    basis: permission?.basis ?? null,
    evidence: permission?.evidence ?? '',
    lookedOn: isoDay(permission?.lookedAt ?? now),
    privateHome: camera.privateHome === true,
    weakView: camera.weakView === true,
    newestOnly: camera.newestOnly === true,
    noLink: camera.noLink ?? '',
    toConfirm: camera.toConfirm ?? '',
    notes: camera.notes ?? '',
  };
}

const PICTURE = /\.(jpe?g|png|webp|gif)$/i;

/** What the camera is, going by its address until somebody says otherwise. */
export function kindOf({ address, picked }: Pick<CamDraft, 'address' | 'picked'>): CamDraftKind {
  if (picked !== null) return picked;
  if (parseYouTubeAddress(address) !== null) return 'youtube';
  const url = toWebAddress(address);
  return url !== null && PICTURE.test(new URL(url).pathname) ? 'still' : 'link';
}

/**
 * The draft as another kind of camera. A link's address **is** its page, so turning into one or out of one
 * swaps the two. A pasted address with no page beside it stays put: it's the same address, better described.
 */
export function asKind(
  draft: CamDraft,
  picked: Exclude<CamDraftKind, 'feed'>,
  editing: boolean,
): CamDraft {
  const turns = (kindOf(draft) === 'link') !== (picked === 'link');
  return turns && (editing || draft.page.trim() !== '')
    ? { ...draft, picked, address: draft.page, page: draft.address }
    : { ...draft, picked };
}

/** The channel an address or a pasted id names; `null` for a stream's own address, or a handle's. */
export function channelIdIn(text: string): string | null {
  if (isYouTubeChannelId(text.trim())) return text.trim();
  const named = parseYouTubeAddress(text);
  return named?.names === 'channel' ? named.channelId : null;
}

/** Whether the channel has to be asked for apart from the address. */
export const needsChannel = (draft: CamDraft): boolean =>
  kindOf(draft) === 'youtube' && channelIdIn(draft.address) === null;

/**
 * What's still missing before it can be sent, or `null`. One already here may lack a page, its words or
 * anybody's having looked: an edit of something else isn't held up by that.
 */
export function blockerOf(draft: CamDraft, editing = false): string | null {
  const kind = kindOf(draft);
  const pageless = editing && kind === 'link' && draft.address.trim() === '';
  if (kind !== 'feed' && !pageless && toWebAddress(draft.address) === null) {
    return draft.address.trim() === '' ? 'Paste its address' : 'That isn’t a web address';
  }
  if (kind === 'youtube') {
    if ((channelIdIn(draft.address) ?? channelIdIn(draft.channel)) === null) {
      return 'We need the channel it streams on';
    }
    if (!editing && !draft.onlyStream && draft.matchWords.length === 0) {
      return 'Add the words its title has, or say it’s the channel’s only stream';
    }
  }
  if (draft.name.trim() === '') return 'It needs a name';
  if (kind !== 'link' && draft.page.trim() !== '' && toWebAddress(draft.page) === null) {
    return 'The owner’s page isn’t a web address';
  }
  if (draft.basis === null) return editing ? null : 'Say why we may show it';
  return draft.lookedOn === '' ? 'Say when you looked' : null;
}

/** The moment a picked day stands for: now for today, else its noon. */
export function dayAt(day: string, now: number): number {
  if (day === isoDay(now)) return now;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).getTime();
}

type AddArgs = FunctionArgs<typeof api.lakeCamsStaff.add>;
export type CamFields = Omit<AddArgs, 'waterBodyId' | 'placement' | 'source'> & {
  source?: AddArgs['source'];
};

function sourceOf(draft: CamDraft): AddArgs['source'] | undefined {
  switch (kindOf(draft)) {
    case 'youtube':
      return {
        kind: 'youtube',
        channelId: channelIdIn(draft.address) ?? channelIdIn(draft.channel) ?? '',
        matchWords: draft.matchWords,
        ...(draft.onlyStream && { onlyStream: true }),
      };
    case 'still':
      return {
        kind: 'still',
        from: 'address',
        url: toWebAddress(draft.address) ?? draft.address,
        ...(draft.robotsSayNo && { robotsDisallowed: true }),
      };
    case 'link':
      return { kind: 'link' };
    case 'feed':
      return undefined;
  }
}

/** The fields a draft makes; one left empty isn't there. */
export function fieldsOf(draft: CamDraft, now: number): CamFields {
  const text = (key: 'place' | 'ownerName' | 'credit' | 'noLink' | 'toConfirm' | 'notes') => {
    const typed = draft[key].trim();
    return typed === '' ? {} : { [key]: typed };
  };
  const source = sourceOf(draft);
  const typedPage = source?.kind === 'link' ? draft.address : draft.page;
  const pageUrl = toWebAddress(typedPage);
  const evidence = draft.evidence.trim();
  return {
    name: draft.name.trim(),
    ...(source !== undefined && { source }),
    ...(pageUrl !== null && { pageUrl }),
    ...text('place'),
    ...text('ownerName'),
    ...text('credit'),
    ...text('noLink'),
    ...text('toConfirm'),
    ...text('notes'),
    ...(draft.basis !== null && {
      permission: {
        basis: draft.basis,
        ...(evidence !== '' && { evidence }),
        lookedAt: dayAt(draft.lookedOn, now),
      },
    }),
    ...(draft.privateHome && { privateHome: true }),
    ...(draft.weakView && { weakView: true }),
    ...(draft.newestOnly && { newestOnly: true }),
  };
}

type EditArgs = Omit<FunctionArgs<typeof api.lakeCamsStaff.edit>, 'cameraId'>;

/**
 * Only what somebody changed, `null` for what they cleared, so a colleague's edit to another field stands.
 * Compared as the form reads them both: the server's own tidying is never sent back as a change.
 */
export function editsOf(camera: Camera, draft: CamDraft, now: number): EditArgs {
  const was = draftOf(camera, now);
  const before = fieldsOf(was, now) as Record<string, unknown>;
  const after = fieldsOf(draft, now) as Record<string, unknown>;
  const edits: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) edits[key] = after[key] ?? null;
  }
  // The time of day they looked at is the record's, unless the day moved.
  const { permission } = edits as { permission?: { lookedAt: number } };
  if (permission !== undefined && camera.permission && draft.lookedOn === was.lookedOn) {
    edits.permission = { ...permission, lookedAt: camera.permission.lookedAt };
  }
  return edits as EditArgs;
}
