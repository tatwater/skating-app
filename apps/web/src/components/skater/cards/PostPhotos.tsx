import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { isLeaving, type PostCardData, waterBodyDisplayName } from '@skating/core';
import { useQueries, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';

import { PhotoThumbButton, PhotoViewer, type ViewerPhoto } from '../../kit/photo-viewer';
import type { FlagPhoto } from '../panels/FlagDialog';

type Served = FunctionReturnType<typeof api.photos.getUrls>;

/** A post's photo, opened: which, and the thumbnail that focus goes back to. */
interface OpenPostPhoto {
  post: PostCardData;
  photoId: string;
  opener: HTMLElement;
}

/**
 * Every photo of a post in the order its card draws them, each with the report it's from. The feed
 * is sent thumbnails only, so this is all there is until a photo is opened. The lake is named where
 * the post is over more than one.
 */
function postPhotos(post: PostCardData): Array<ViewerPhoto & { reportId: string }> {
  return post.reports.flatMap((report) =>
    report.photoThumbUrls.map((thumb) => ({
      id: `${report.reportId}:${thumb}`,
      reportId: report.reportId,
      thumb,
      by: post.author.displayName,
      ...(post.reports.length > 1 ? { place: waterBodyDisplayName(report.bodyName) } : {}),
    })),
  );
}

/**
 * The thumbnails with what the report's own read answered: the full photo and its caption, matched
 * by the thumbnail both were served. A photo that read leaves out has been taken down since the
 * feed was sent, so it goes; one whose read failed stays as its thumbnail.
 */
export function withServed(
  photos: ReturnType<typeof postPhotos>,
  served: Record<string, Served | Error | undefined>,
  /** Flags one of them, once its id is in; absent on their own post. */
  flag?: FlagPhoto,
): ViewerPhoto[] {
  return photos.flatMap(({ reportId, ...photo }) => {
    const answer = served[reportId];
    if (answer === undefined) return [photo];
    if (answer instanceof Error) return [{ ...photo, src: photo.thumb }];
    const full = answer.find((p) => p.thumbUrl === photo.thumb);
    if (full === undefined) return [];
    return [
      {
        ...photo,
        src: full.url ?? photo.thumb,
        caption: full.caption?.trim() || undefined,
        ...(flag === undefined ? {} : { action: flag(full.photoId) }),
      },
    ];
  });
}

/**
 * Where the open photo stands among those still up. By the photo, not by its place: one taken down
 * ahead of it would put another in that place. If it's the one taken down, the next one along has it.
 */
export function placeOf(
  photoId: string,
  all: ReturnType<typeof postPhotos>,
  up: readonly ViewerPhoto[],
): number | null {
  if (up.length === 0) return null;
  const before = all.slice(
    0,
    all.findIndex((p) => p.id === photoId),
  );
  const ahead = before.filter((p) => up.some((q) => q.id === p.id)).length;
  return Math.min(ahead, up.length - 1);
}

/** Opens a post's photo; `null` where no page above holds a viewer, and the photos are only drawn. */
const OpenPhotoContext = createContext<((photo: OpenPostPhoto) => void) | null>(null);

/**
 * **A feed's one photo viewer**, around the feed: any post's card in it opens its photos here
 * (`PostThumbs`), so the cards stay props only and no list carries a viewer a row. The page hands it the
 * photo's `flag` (`flagPhoto`): the live one needs Clerk, and every story with a card in it imports this.
 */
export function PostPhotoHost({ flag, children }: { flag: FlagPhoto; children: ReactNode }) {
  const [open, setOpen] = useState<OpenPostPhoto | null>(null);
  return (
    <OpenPhotoContext.Provider value={setOpen}>
      {children}
      <PostPhotoViewer open={open} onChange={setOpen} flag={flag} />
    </OpenPhotoContext.Provider>
  );
}

/**
 * The viewer over one post's photos. It asks for the full photos only when it opens, through the
 * read the report's own card uses, so the same gate decides who sees them.
 */
function PostPhotoViewer({
  open,
  onChange,
  flag,
}: {
  open: OpenPostPhoto | null;
  onChange: (next: OpenPostPhoto | null) => void;
  flag: FlagPhoto;
}) {
  const post = open?.post;
  // Outlives `open`: the focus goes back once the viewer has closed.
  const opener = useRef<HTMLElement | null>(null);
  if (open !== null) opener.current = open.opener;
  // `useQueries` re-subscribes on a new object: the same one for as long as the same post is open.
  const queries = useMemo(
    () =>
      Object.fromEntries(
        (post?.reports ?? [])
          .filter((report) => report.photoThumbUrls.length > 0)
          .map((report) => [
            report.reportId,
            { query: api.photos.getUrls, args: { reportId: report.reportId as Id<'reports'> } },
          ]),
      ),
    [post],
  );
  const served = useQueries(useSignedInQueries(queries)) as Record<
    string,
    Served | Error | undefined
  >;
  const all = post === undefined ? [] : postPhotos(post);
  // Who's looking is asked only once a photo is open, like the photos.
  const me = useQuery(api.profiles.current, post === undefined ? 'skip' : {});
  // Somebody leaving has no name on their own posts any more, so a nameless one could be theirs.
  const theirs =
    me != null &&
    post !== undefined &&
    me.username !== post.author.username &&
    !(post.author.deleted === true && isLeaving(me));
  const photos = withServed(all, served, theirs ? flag : undefined);
  const index = open === null ? null : placeOf(open.photoId, all, photos);
  const onClose = useCallback(() => onChange(null), [onChange]);
  return (
    <PhotoViewer
      photos={photos}
      index={index}
      onIndexChange={(next) => {
        const to = photos[next];
        if (open !== null && to !== undefined) onChange({ ...open, photoId: to.id });
      }}
      onClose={onClose}
      returnFocus={() => (opener.current?.isConnected ? opener.current : null)}
    />
  );
}

/** A post's photos in one line under its lakes; more than fit scroll sideways. */
export function PostThumbs({ post }: { post: PostCardData }) {
  const onOpen = useContext(OpenPhotoContext);
  const photos = postPhotos(post);
  if (photos.length === 0) return null;
  return (
    <ol
      data-slot="post-thumbs"
      // The padding is the focus ring's room: a scroller clips what's drawn outside it.
      className="-m-(--space-1) flex list-none gap-(--space-1_5) overflow-x-auto p-(--space-1) [scrollbar-width:thin]"
    >
      {photos.map((photo, i) => (
        <li key={photo.id} className="size-24 flex-none">
          {onOpen === null ? (
            <img
              src={photo.thumb}
              alt=""
              className="block size-full border border-solid border-line bg-raise object-cover"
            />
          ) : (
            <PhotoThumbButton
              photo={photo}
              index={i}
              count={photos.length}
              onOpen={(_, opener) => onOpen({ post, photoId: photo.id, opener })}
              attr="feed-photo"
            />
          )}
        </li>
      ))}
    </ol>
  );
}
