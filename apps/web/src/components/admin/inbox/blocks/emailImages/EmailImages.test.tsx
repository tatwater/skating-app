import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { EmailImages } from './EmailImages';
import {
  type EmailImageSource,
  EmailImageSourceContext,
  type HeicConversion,
  type ImageAsk,
  type ImageFetch,
} from './emailImageSource';
import {
  FIVE_IMAGES,
  HEIC_PHOTO,
  keptImage,
  LONG_IMAGE_NAME,
  SHORE_JPEG,
  TURNED_WEBP,
  IMAGE_WORDS as W,
} from './imageFixtures';
import { MAX_SHOWN_PIXELS, MAX_SHOWN_PIXELS_TOGETHER } from './imageLimits';
import type { EmailImage } from './imageModel';
import { useEmailImages } from './useEmailImages';

/**
 * **A message's images in the DOM** (the hook and its tiles, with the source stood in): nothing is
 * asked before a press; every object URL made is revoked when its image is hidden, deleted, gone
 * from the message, or the tiles unmount — even one let go mid-draw, whose later steps make nothing;
 * a loading tile's Hide stops it; a refusal is a toast; a file the browser can't draw is converted
 * (HEIC) or said in words; orientation is turned only where the probe says the browser doesn't;
 * Delete waits for its confirm and lands only on the server's say; and no attribute ever carries a
 * file's name. The real fetch, decode, probe and turn are the stories' (Chromium) and
 * `emailImageSource.test.ts`'s.
 */

beforeAll(stubJsdomAnimations);

/** Every object URL made and revoked, by the order they were made. */
let made: string[] = [];
let revoked: string[] = [];
beforeEach(() => {
  made = [];
  revoked = [];
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++n}`;
    made.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const jpeg = (label = 'x') => new Blob([label], { type: 'image/jpeg' });
/** Every URL made was revoked, each once. */
const allLetGo = () => expect([...revoked].sort()).toEqual([...made].sort());

/** A fetch a test answers when it likes, and what it was asked. */
type Asked = {
  imageId: string;
  type: string;
  signal: AbortSignal;
  answer: (got: ImageFetch) => void;
};

/** A step a test answers when it likes. */
function held<T>() {
  let answer: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

function fakeSource(over: Partial<EmailImageSource> = {}) {
  const asked: Asked[] = [];
  const source: EmailImageSource = {
    fetchImage: vi.fn(
      ({ imageId, type }: ImageAsk, signal: AbortSignal) =>
        new Promise<ImageFetch>((resolve) => {
          asked.push({ imageId, type, signal, answer: resolve });
        }),
    ),
    convertHeic: vi.fn(async (): Promise<HeicConversion> => ({ ok: false, why: 'failed' })),
    // Drawn, unless a test says otherwise.
    decode: vi.fn(async () => ({ width: 1600, height: 1200 })),
    // A browser that draws every format's orientation itself, unless a test says otherwise.
    drawsOrientation: vi.fn(async () => true),
    turn: vi.fn(async () => null),
    ...over,
  };
  return { source, asked };
}

function draw(
  source: EmailImageSource,
  images: readonly EmailImage[],
  props: Partial<Parameters<typeof EmailImages>[0]> = {},
) {
  const tree = (imgs: readonly EmailImage[], p = props): ReactNode => (
    <Toaster>
      <EmailImageSourceContext.Provider value={source}>
        <EmailImages images={imgs} pending={0} words={W} canDelete={false} {...p} />
      </EmailImageSourceContext.Provider>
    </Toaster>
  );
  const view = render(tree(images));
  return {
    ...view,
    redraw: (imgs: readonly EmailImage[], p = props) => view.rerender(tree(imgs, p)),
  };
}

const tileOf = (image: EmailImage) =>
  within(document.querySelector<HTMLElement>(`[data-image="${image.imageId}"]`) as HTMLElement);

const press = (image: EmailImage, name: string) =>
  fireEvent.click(tileOf(image).getByRole('button', { name }));

const stateOf = (image: EmailImage) =>
  document
    .querySelector(`[data-image="${image.imageId}"] [data-email-image-control="image"]`)
    ?.getAttribute('data-state');

describe('showing and hiding', () => {
  test('nothing is asked before a press; Show fetches it by id and type, draws it, and Hide revokes it', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    expect(source.fetchImage).not.toHaveBeenCalled();
    expect(document.querySelector('img')).toBeNull();
    // One image: no Show all.
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();

    press(SHORE_JPEG, W.showImage);
    expect(asked.map((a) => [a.imageId, a.type])).toEqual([[SHORE_JPEG.imageId, 'jpeg']]);
    expect(stateOf(SHORE_JPEG)).toBe('loading');
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    const img = await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    expect(img).toHaveAttribute('src', 'blob:test/1');
    expect(source.decode).toHaveBeenCalledWith('blob:test/1');

    press(SHORE_JPEG, W.hideImage);
    expect(revoked).toEqual(['blob:test/1']);
    expect(document.querySelector('img')).toBeNull();
    expect(tileOf(SHORE_JPEG).getByRole('button', { name: W.showImage })).toBeInTheDocument();
  });

  test('a loading tile’s lever is Hide: pressed, its fetch is aborted and a late answer makes nothing', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    expect(tileOf(SHORE_JPEG).queryByRole('button', { name: W.showImage })).toBeNull();
    press(SHORE_JPEG, W.hideImage);
    const first = asked[0] as Asked;
    expect(first.signal.aborted).toBe(true);
    expect(stateOf(SHORE_JPEG)).toBe('rest');
    await act(async () => first.answer({ ok: true, blob: jpeg() }));
    expect(made).toEqual([]);
    expect(source.decode).not.toHaveBeenCalled();
  });

  test('dropped from the message while it loads: its fetch is aborted, and a late answer makes nothing', async () => {
    const { source, asked } = fakeSource();
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP]);
    press(SHORE_JPEG, W.showImage);
    const first = asked[0] as Asked;
    redraw([TURNED_WEBP]);
    expect(first.signal.aborted).toBe(true);
    await act(async () => first.answer({ ok: true, blob: jpeg() }));
    expect(made).toEqual([]);
    expect(source.decode).not.toHaveBeenCalled();
  });

  test('Show all asks for every image at rest, and goes once none is', async () => {
    const { source, asked } = fakeSource();
    draw(source, FIVE_IMAGES);
    press(must(FIVE_IMAGES[0]), W.showImage);
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    // The one already out isn't asked twice.
    expect(asked.map((a) => a.imageId)).toEqual(FIVE_IMAGES.map((i) => i.imageId));
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
  });
});

describe('let go mid-draw: nothing made after, everything made before revoked', () => {
  test('unmounted while a HEIC converts: its conversion is aborted, and its answer makes no URL', async () => {
    const conversion = held<HeicConversion>();
    let signal: AbortSignal | null = null;
    const { source, asked } = fakeSource({
      decode: vi.fn(async () => null),
      convertHeic: vi.fn((_blob: Blob, s: AbortSignal) => {
        signal = s;
        return conversion.promise;
      }),
    });
    const { unmount } = draw(source, [HEIC_PHOTO]);
    press(HEIC_PHOTO, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.convertHeic).toHaveBeenCalledTimes(1));
    unmount();
    // The converter is told at once (`convertHeic.test.ts`: its worker ends, or never starts).
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    await act(async () => conversion.answer({ ok: true, blob: jpeg('converted') }));
    expect(made).toEqual(['blob:test/1']);
    allLetGo();
  });

  test('unmounted while a WebP is turned: the upright copy is never kept', async () => {
    const turning = held<Blob | null>();
    const { source, asked } = fakeSource({
      drawsOrientation: vi.fn(async () => false),
      turn: vi.fn(() => turning.promise),
    });
    const { unmount } = draw(source, [TURNED_WEBP]);
    press(TURNED_WEBP, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.turn).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => turning.answer(jpeg('upright')));
    expect(made).toEqual(['blob:test/1']);
    allLetGo();
  });

  test('hidden while the browser is probed: never turned, and its URL goes', async () => {
    const probing = held<boolean | null>();
    const { source, asked } = fakeSource({
      drawsOrientation: vi.fn(() => probing.promise),
      turn: vi.fn(async () => jpeg('upright')),
    });
    draw(source, [TURNED_WEBP]);
    press(TURNED_WEBP, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.drawsOrientation).toHaveBeenCalledTimes(1));
    press(TURNED_WEBP, W.hideImage);
    await act(async () => probing.answer(false));
    expect(source.turn).not.toHaveBeenCalled();
    expect(made).toEqual(['blob:test/1']);
    allLetGo();
  });

  test('deleted by someone else mid-decode: nothing after it is made, and its URL goes', async () => {
    const decoding = held<{ width: number; height: number } | null>();
    const { source, asked } = fakeSource({
      decode: vi.fn(() => decoding.promise),
      drawsOrientation: vi.fn(async () => false),
      turn: vi.fn(async () => jpeg('upright')),
    });
    const { redraw } = draw(source, [TURNED_WEBP, SHORE_JPEG]);
    press(TURNED_WEBP, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.decode).toHaveBeenCalledTimes(1));
    redraw([SHORE_JPEG]);
    await act(async () => decoding.answer({ width: 128, height: 96 }));
    expect(source.drawsOrientation).not.toHaveBeenCalled();
    expect(source.turn).not.toHaveBeenCalled();
    expect(made).toEqual(['blob:test/1']);
    allLetGo();
  });

  test('hidden while its converted copy decodes: the tile stays at rest, and both URLs go', async () => {
    const decoding = held<{ width: number; height: number } | null>();
    const { source, asked } = fakeSource({
      // The HEIC itself isn't drawn; its converted copy's drawing is held.
      decode: vi
        .fn<EmailImageSource['decode']>()
        .mockResolvedValueOnce(null)
        .mockImplementationOnce(() => decoding.promise),
      convertHeic: vi.fn(async (): Promise<HeicConversion> => ({ ok: true, blob: jpeg('jpeg') })),
    });
    draw(source, [HEIC_PHOTO]);
    press(HEIC_PHOTO, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.decode).toHaveBeenCalledTimes(2));
    press(HEIC_PHOTO, W.hideImage);
    await act(async () => decoding.answer({ width: 3024, height: 4032 }));
    expect(stateOf(HEIC_PHOTO)).toBe('rest');
    expect(document.querySelector('img')).toBeNull();
    expect(made).toEqual(['blob:test/1', 'blob:test/2']);
    allLetGo();
  });

  test('a drawing that threw after the image was let go says nothing', async () => {
    let fail: (e: Error) => void = () => {};
    const { source, asked } = fakeSource({
      decode: vi.fn(
        () =>
          new Promise<{ width: number; height: number } | null>((_resolve, reject) => {
            fail = reject;
          }),
      ),
    });
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.decode).toHaveBeenCalledTimes(1));
    redraw([TURNED_WEBP]);
    await act(async () => fail(new Error('decoder crashed')));
    allLetGo();
    expect(screen.queryByText(W.imageCantShow)).toBeNull();
  });
});

describe('upright', () => {
  test('turned only where this browser draws the format without its orientation', async () => {
    const turned = jpeg('upright');
    const { source, asked } = fakeSource({
      drawsOrientation: vi.fn(async () => false),
      turn: vi.fn(async () => turned),
    });
    draw(source, [TURNED_WEBP]);
    press(TURNED_WEBP, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    const img = await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    expect(source.drawsOrientation).toHaveBeenCalledWith('webp');
    expect(source.turn).toHaveBeenCalledWith('blob:test/1', 6);
    expect(img).toHaveAttribute('src', 'blob:test/2');
    // Both the stored and the upright copy are let go on Hide.
    press(TURNED_WEBP, W.hideImage);
    allLetGo();

    // A turn that fails: shown as drawn.
    vi.mocked(source.turn).mockResolvedValueOnce(null);
    press(TURNED_WEBP, W.showImage);
    await act(async () => asked[1]?.answer({ ok: true, blob: jpeg() }));
    expect(await screen.findByRole('img', { name: W.imageAlt(1, 1) })).toHaveAttribute(
      'src',
      'blob:test/3',
    );
  });

  test('a browser that draws it, or a probe that couldn’t tell: never turned', async () => {
    for (const drawsIt of [true, null]) {
      const { source, asked } = fakeSource({ drawsOrientation: vi.fn(async () => drawsIt) });
      const { unmount } = draw(source, [TURNED_WEBP]);
      press(TURNED_WEBP, W.showImage);
      await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
      await screen.findByRole('img', { name: W.imageAlt(1, 1) });
      expect(source.turn).not.toHaveBeenCalled();
      unmount();
    }
  });

  test('a mirrored or upside-down image (2 to 4) and a square one are turned too', async () => {
    const square = keptImage('square.webp', 'webp', 10, 64, 64, 6);
    const mirrored = keptImage('mirrored.jpg', 'jpeg', 10, 64, 48, 2);
    const { source, asked } = fakeSource({
      drawsOrientation: vi.fn(async () => false),
      turn: vi.fn(async () => jpeg('upright')),
    });
    draw(source, [square, mirrored]);
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    for (const a of asked) await act(async () => a.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(source.turn).toHaveBeenCalledTimes(2));
    expect(
      vi
        .mocked(source.turn)
        .mock.calls.map(([, o]) => o)
        .sort(),
    ).toEqual([2, 6]);
  });

  test('upright as stored, or a HEIC (drawn upright by its reader): no probe, no turn', async () => {
    const upright = keptImage('upright.webp', 'webp', 10, 64, 48, 1);
    const { source, asked } = fakeSource({ drawsOrientation: vi.fn(async () => false) });
    draw(source, [upright, { ...HEIC_PHOTO, orientation: 6 }]);
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    for (const a of asked) await act(async () => a.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(document.querySelectorAll('[data-image] img')).toHaveLength(2));
    expect(source.turn).not.toHaveBeenCalled();
    // The HEIC drew natively: never probed (only JPEG, PNG and WebP are).
    expect(vi.mocked(source.drawsOrientation).mock.calls.map(([t]) => t)).toEqual(['webp']);
  });
});

describe('what can’t be shown', () => {
  test('the route’s 404 is a toast in words, and the tile is back at rest', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: false, why: 'gone' }));
    expect(await screen.findAllByText(W.imageGone)).not.toHaveLength(0);
    expect(tileOf(SHORE_JPEG).getByRole('button', { name: W.showImage })).toBeInTheDocument();
    expect(made).toEqual([]);
  });

  test('a fetch that failed, or a source that threw, is the other toast; a press tries again', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: false, why: 'failed' }));
    expect(await screen.findAllByText(W.imageFailed)).not.toHaveLength(0);

    vi.mocked(source.fetchImage).mockRejectedValueOnce(new Error('offline'));
    press(SHORE_JPEG, W.showImage);
    await waitFor(() => expect(stateOf(SHORE_JPEG)).toBe('rest'));
    expect(source.fetchImage).toHaveBeenCalledTimes(2);
  });

  test('five failed loads are one toast of each kind, updated in place, never stacked', async () => {
    const { source, asked } = fakeSource();
    draw(source, FIVE_IMAGES);
    press(FIVE_IMAGES[0] as EmailImage, W.showImage);
    await act(async () => asked[0]?.answer({ ok: false, why: 'failed' }));
    const once = (await screen.findAllByText(W.imageFailed)).length;
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    expect(asked).toHaveLength(6);
    await act(async () => {
      for (const x of asked.slice(1, 5)) x.answer({ ok: false, why: 'failed' });
    });
    await waitFor(() =>
      expect(FIVE_IMAGES.slice(0, 4).map(stateOf)).toEqual(['rest', 'rest', 'rest', 'rest']),
    );
    expect(screen.getAllByText(W.imageFailed)).toHaveLength(once);
    // A 404 is its own toast, beside the other, and one however many say it.
    await act(async () => asked[5]?.answer({ ok: false, why: 'gone' }));
    const gone = (await screen.findAllByText(W.imageGone)).length;
    press(FIVE_IMAGES[1] as EmailImage, W.showImage);
    await act(async () => asked[6]?.answer({ ok: false, why: 'gone' }));
    expect(screen.getAllByText(W.imageGone)).toHaveLength(gone);
    expect(screen.getAllByText(W.imageFailed)).toHaveLength(once);
  });

  test('a file the browser can’t draw is said in words; a drawing that threw, the same', async () => {
    const { source, asked } = fakeSource({ decode: vi.fn(async () => null) });
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(await tileOf(SHORE_JPEG).findByText(W.imageCantShow)).toBeInTheDocument();
    expect(source.convertHeic).not.toHaveBeenCalled();
    // Hide from a note: back at rest, its URL let go.
    press(SHORE_JPEG, W.hideImage);
    expect(revoked).toEqual(['blob:test/1']);

    vi.mocked(source.decode).mockRejectedValueOnce(new Error('decoder crashed'));
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[1]?.answer({ ok: true, blob: jpeg() }));
    expect(await tileOf(SHORE_JPEG).findByText(W.imageCantShow)).toBeInTheDocument();
  });

  test('a HEIC the browser can’t draw is converted (told its abort) and shown', async () => {
    const converted = jpeg('converted');
    const { source, asked } = fakeSource({
      // The HEIC itself isn't drawn; its converted copy is.
      decode: vi
        .fn<EmailImageSource['decode']>(async () => null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ width: 4032, height: 3024 }),
      convertHeic: vi.fn(async (): Promise<HeicConversion> => ({ ok: true, blob: converted })),
    });
    draw(source, [HEIC_PHOTO]);
    press(HEIC_PHOTO, W.showImage);
    const heic = new Blob(['heic'], { type: 'image/heic' });
    await act(async () => asked[0]?.answer({ ok: true, blob: heic }));
    const img = await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    expect(source.convertHeic).toHaveBeenCalledWith(heic, (asked[0] as Asked).signal);
    expect(img).toHaveAttribute('src', 'blob:test/2');
  });

  test('HEIC’s own words only when the converter can’t start here; any other failure, the general note', async () => {
    const { source, asked } = fakeSource({
      decode: vi.fn(async () => null),
      convertHeic: vi.fn(async (): Promise<HeicConversion> => ({ ok: false, why: 'unsupported' })),
    });
    draw(source, [HEIC_PHOTO]);
    press(HEIC_PHOTO, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(await tileOf(HEIC_PHOTO).findByText(W.heicCantShow)).toBeInTheDocument();

    press(HEIC_PHOTO, W.hideImage);
    vi.mocked(source.convertHeic).mockResolvedValueOnce({ ok: false, why: 'failed' });
    press(HEIC_PHOTO, W.showImage);
    await act(async () => asked[1]?.answer({ ok: true, blob: jpeg() }));
    expect(await tileOf(HEIC_PHOTO).findByText(W.imageCantShow)).toBeInTheDocument();
    expect(screen.queryByText(W.heicCantShow)).toBeNull();
  });

  test('a HEIC converted to something the browser still can’t draw is the general note', async () => {
    const { source, asked } = fakeSource({
      decode: vi.fn(async () => null),
      convertHeic: vi.fn(
        async (): Promise<HeicConversion> => ({ ok: true, blob: jpeg('converted') }),
      ),
    });
    draw(source, [HEIC_PHOTO]);
    press(HEIC_PHOTO, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(await tileOf(HEIC_PHOTO).findByText(W.imageCantShow)).toBeInTheDocument();
  });

  test('a type this build doesn’t know: its size alone, Download, never Show', async () => {
    const newer = { ...keptImage('scan.avif', 'jpeg', 2_202_010, 40, 30), type: 'avif' };
    const { source, asked } = fakeSource();
    const { redraw } = draw(source, [newer as unknown as EmailImage, SHORE_JPEG]);
    const tile = tileOf(newer as unknown as EmailImage);
    expect(tile.getByText('2.1 MB')).toBeInTheDocument();
    expect(tile.queryByText(/undefined/u)).toBeNull();
    expect(tile.queryByRole('button', { name: W.showImage })).toBeNull();
    expect(tile.getByRole('button', { name: W.downloadImage })).toBeInTheDocument();
    // One showable image beside it: no Show all.
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    // Two: Show all asks for those two, never for it.
    redraw([newer as unknown as EmailImage, SHORE_JPEG, TURNED_WEBP]);
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    expect(asked.map((a) => a.imageId)).toEqual([SHORE_JPEG.imageId, TURNED_WEBP.imageId]);
    expect(stateOf(newer as unknown as EmailImage)).toBe('rest');
  });
});

describe('when the photo was taken', () => {
  test('a second line of its facts, on the camera’s clock as written; none where the file named none', () => {
    const { source } = fakeSource();
    const taken = { ...SHORE_JPEG, takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 } };
    const shot = { ...TURNED_WEBP, takenAt: { local: '2026-12-02T07:41:09' } };
    const { container } = draw(source, [
      taken,
      shot,
      HEIC_PHOTO,
      keptImage('logo.png', 'png', 1204, 32, 32),
    ]);
    const line = (image: EmailImage) =>
      container.querySelector(`[data-image="${image.imageId}"] [data-slot="email-image-taken"]`);
    expect(line(taken)).toHaveTextContent('Shot 3 Dec 2026, 14:14 UTC−5, by its camera');
    expect(line(shot)).toHaveTextContent('Shot 2 Dec 2026, 07:41, by its camera');
    // Under the type and size, inside the same facts.
    expect(line(taken)?.closest('[data-slot="image-tile-facts"]')).toHaveTextContent(
      /^JPEG, 2\.1 MBShot 3 Dec/u,
    );
    expect(tileOf(HEIC_PHOTO).getByText(/^Shot 2 Dec 2026, 07:41/u)).toBeInTheDocument();
    expect(
      container.querySelector('[data-image="img_logo_png"] [data-slot="email-image-taken"]'),
    ).toBeNull();
  });
});

describe('the drawing budget, by each image’s stored size', () => {
  /** A PNG of `width` × `height` as stored: a few bytes can claim any size. */
  const sized = (name: string, width: number, height: number) =>
    keptImage(`${name}.png`, 'png', 4_096, width, height);
  /** Nothing of the image was fetched to be shown, decoded, converted, turned or made a URL. */
  const nothingStarted = (source: EmailImageSource) => {
    expect(source.fetchImage).not.toHaveBeenCalled();
    expect(source.decode).not.toHaveBeenCalled();
    expect(source.convertHeic).not.toHaveBeenCalled();
    expect(source.drawsOrientation).not.toHaveBeenCalled();
    expect(source.turn).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  };
  const noteOf = (image: EmailImage) =>
    document.querySelector(`[data-image="${image.imageId}"] [data-slot="image-tile-note"]`)
      ?.textContent ?? null;

  test('one image at the budget is shown; one pixel past it is never fetched, decoded or drawn', async () => {
    const at = sized('at', 8_000, 8_000);
    expect(at.width * at.height).toBe(MAX_SHOWN_PIXELS);
    const past = sized('past', 1, MAX_SHOWN_PIXELS + 1);
    const { source, asked } = fakeSource();
    draw(source, [past]);
    // Decided by its stored size at the draw: no Show is offered to refuse.
    expect(tileOf(past).queryByRole('button', { name: W.showImage })).toBeNull();
    nothingStarted(source);
    expect(stateOf(past)).toBe('cant');
    expect(noteOf(past)).toBe(W.imageTooLarge);
    // Its bytes can still be had: Download asks for them, and nothing decodes them.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    press(past, W.downloadImage);
    expect(asked.map((a) => a.imageId)).toEqual([past.imageId]);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(source.decode).not.toHaveBeenCalled();

    const fits = fakeSource();
    const { unmount } = draw(fits.source, [at]);
    unmount();
    draw(fits.source, [at]);
    press(at, W.showImage);
    expect(fits.asked.map((a) => a.imageId)).toEqual([at.imageId]);
  });

  test('a stored size that isn’t two positive integers is past the budget: nothing is started', () => {
    for (const [width, height] of [
      [0, 1200],
      [1600, -1],
      [1600.5, 1200],
      [Number.NaN, 1200],
      [Number.POSITIVE_INFINITY, 1],
      [undefined, 1200],
    ] as const) {
      const odd = { ...sized(`odd-${width}-${height}`, 1, 1), width, height } as EmailImage;
      const { source } = fakeSource();
      const { unmount } = draw(source, [odd]);
      expect(tileOf(odd).queryByRole('button', { name: W.showImage })).toBeNull();
      nothingStarted(source);
      expect(noteOf(odd)).toBe(W.imageTooLarge);
      unmount();
    }
  });

  test('together: a Show past what may be open is refused before it is fetched, keeps its Show, and goes once one is hidden', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`full-${n}`, 8_000, 8_000));
    const fifth = sized('fifth', 10, 10);
    expect(4 * MAX_SHOWN_PIXELS).toBe(MAX_SHOWN_PIXELS_TOGETHER);
    const { source, asked } = fakeSource();
    draw(source, [...four, fifth]);
    for (const image of four) press(image, W.showImage);
    press(fifth, W.showImage);
    expect(asked.map((a) => a.imageId)).toEqual(four.map((i) => i.imageId));
    expect(noteOf(fifth)).toBe(W.imageTooMany);
    // Refused, not failed: its lever is still Show, and pressed again it is refused again.
    press(fifth, W.showImage);
    expect(asked).toHaveLength(4);
    press(must(four[0]), W.hideImage);
    // Room again: its stale note is gone at once, before any press.
    expect(noteOf(fifth)).toBeNull();
    expect(stateOf(fifth)).toBe('rest');
    press(fifth, W.showImage);
    expect(asked.map((a) => a.imageId).at(-1)).toBe(fifth.imageId);
    expect(noteOf(fifth)).toBeNull();
  });

  test('a refused note clears only once it would fit: one still too many keeps it', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`keep-${n}`, 8_000, 8_000));
    const [a] = four as [EmailImage];
    const small = sized('small-one', 10, 10);
    // As large as one image may be: it fits only beside three whole ones, nothing more.
    const whole = sized('whole', 8_000, 8_000);
    const half = sized('half', 4_000, 8_000);
    const decode = vi
      .fn<EmailImageSource['decode']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ width: 1, height: 1 });
    const { source, asked } = fakeSource({ decode });
    draw(source, [...four, small, whole, half]);
    for (const image of four) press(image, W.showImage);
    press(small, W.showImage);
    press(whole, W.showImage);
    expect(noteOf(small)).toBe(W.imageTooMany);
    expect(noteOf(whole)).toBe(W.imageTooMany);
    // One the browser can't draw gives its pixels back: both fit again, and both notes go.
    await act(async () =>
      asked.find((x) => x.imageId === a.imageId)?.answer({ ok: true, blob: jpeg() }),
    );
    await waitFor(() => expect(noteOf(a)).toBe(W.imageCantShow));
    expect(noteOf(small)).toBeNull();
    expect(noteOf(whole)).toBeNull();
    // Half an image's worth taken: the whole one is refused again, the small one fits.
    press(half, W.showImage);
    press(whole, W.showImage);
    press(small, W.showImage);
    expect(noteOf(whole)).toBe(W.imageTooMany);
    // The small one let go is not room enough: the note stays, still true.
    press(small, W.hideImage);
    expect(noteOf(whole)).toBe(W.imageTooMany);
    // The half let go is: the note goes.
    press(half, W.hideImage);
    expect(noteOf(whole)).toBeNull();
  });

  test('counted from the press, not the draw: two presses in one turn can’t both slip under', () => {
    const big = sized('big', 8_000, 8_000);
    const rest = [1, 2, 3].map((n) => sized(`more-${n}`, 8_000, 8_000));
    const last = sized('last', 1, 1);
    const { source, asked } = fakeSource();
    draw(source, [big, ...rest, last]);
    // Nothing has answered yet: every one is still loading when the next is pressed.
    act(() => {
      for (const image of [big, ...rest, last]) press(image, W.showImage);
    });
    expect(asked.map((a) => a.imageId)).toEqual([big, ...rest].map((i) => i.imageId));
    expect(noteOf(last)).toBe(W.imageTooMany);
  });

  test('Show all is the same rule in the images’ order: it shows what fits and says why for the rest', () => {
    const sixty = [1, 2, 3, 4, 5].map((n) => sized(`sixty-${n}`, 6_000, 10_000));
    const small = sized('small', 2_000, 5_000);
    const huge = sized('huge', 9_000, 9_000);
    const { source, asked } = fakeSource();
    draw(source, [...sixty, huge, small]);
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    // Four at 60 MP make 240; the fifth would pass 256, the huge one is past one image's budget,
    // and the small one's 10 MP still fits.
    expect(asked.map((a) => a.imageId)).toEqual(
      [...sixty.slice(0, 4), small].map((i) => i.imageId),
    );
    expect(noteOf(must(sixty[4]))).toBe(W.imageTooMany);
    expect(noteOf(huge)).toBe(W.imageTooLarge);
    // Only refused and too large are left: Show all could show neither, so it goes…
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    // …and comes back once one is hidden, the refused one at rest again.
    press(must(sixty[0]), W.hideImage);
    expect(noteOf(must(sixty[4]))).toBeNull();
    expect(screen.getByRole('button', { name: W.showAllImages })).toBeInTheDocument();
  });

  test('what is let go gives its pixels back: failed, can’t be drawn, hidden, deleted here or elsewhere', async () => {
    const full = [1, 2, 3, 4].map((n) => sized(`back-${n}`, 8_000, 8_000));
    const [a, b, c, d] = full as [EmailImage, EmailImage, EmailImage, EmailImage];
    const extra = sized('extra', 10, 10);
    // The first image drawn is one the browser can't draw.
    const decode = vi
      .fn<EmailImageSource['decode']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ width: 1, height: 1 });
    const onDelete = vi.fn(async () => true);
    const { source, asked } = fakeSource({ decode });
    const { redraw } = draw(source, [...full, extra], { canDelete: true, onDelete });
    const askedFor = (image: EmailImage) => asked.filter((x) => x.imageId === image.imageId);
    /** Whether `extra` fits now; either way it is left at rest, holding nothing. */
    const extraFits = () => {
      const before = askedFor(extra).length;
      press(extra, W.showImage);
      const fits = askedFor(extra).length > before;
      if (fits) press(extra, W.hideImage);
      return fits;
    };
    for (const image of full) press(image, W.showImage);
    expect(extraFits()).toBe(false);

    // A fetch that failed.
    await act(async () => askedFor(a)[0]?.answer({ ok: false, why: 'failed' }));
    expect(extraFits()).toBe(true);
    press(a, W.showImage);
    expect(extraFits()).toBe(false);

    // One the browser can't draw.
    await act(async () => askedFor(b)[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(noteOf(b)).toBe(W.imageCantShow));
    expect(extraFits()).toBe(true);
    press(b, W.hideImage);
    press(b, W.showImage);
    expect(extraFits()).toBe(false);

    // Deleted here, once shown.
    await act(async () => askedFor(c)[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(3, 5) });
    press(c, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    const action = within(confirm).getByRole('button', { name: new RegExp(W.deleteImageConfirm) });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(c.imageId));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(extraFits()).toBe(true);
    press(c, W.showImage);
    expect(extraFits()).toBe(false);

    // Deleted elsewhere: the message redraws without it.
    redraw([a, b, c, extra], { canDelete: true, onDelete });
    expect(askedFor(d)[0]?.signal.aborted).toBe(true);
    expect(extraFits()).toBe(true);
  });

  test('a shown image keeps counting: full of shown images, the next Show is refused until one is hidden', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`shown-${n}`, 8_000, 8_000));
    const fifth = sized('after', 10, 10);
    const { source, asked } = fakeSource();
    draw(source, [...four, fifth]);
    for (const image of four) press(image, W.showImage);
    for (const ask of asked.slice()) await act(async () => ask.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => {
      for (const image of four) expect(stateOf(image)).toBe('shown');
    });
    press(fifth, W.showImage);
    expect(asked.map((a) => a.imageId)).not.toContain(fifth.imageId);
    expect(noteOf(fifth)).toBe(W.imageTooMany);
    press(must(four[2]), W.hideImage);
    press(fifth, W.showImage);
    expect(asked.at(-1)?.imageId).toBe(fifth.imageId);
  });

  test('too large is the can’t-show tile with Download alone from the first draw: no Show, and no Hide of nothing', () => {
    const past = sized('past-shape', 1, MAX_SHOWN_PIXELS + 1);
    const { source } = fakeSource();
    draw(source, [past]);
    expect(stateOf(past)).toBe('cant');
    expect(noteOf(past)).toBe(W.imageTooLarge);
    expect(
      tileOf(past)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([W.downloadImage]);
  });

  test('a too-large image doesn’t count toward Show all: beside one other, there is no Show all', () => {
    const past = sized('alone-past', 1, MAX_SHOWN_PIXELS + 1);
    const small = sized('alone-small', 10, 10);
    const { source } = fakeSource();
    draw(source, [past, small]);
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    expect(tileOf(small).getByRole('button', { name: W.showImage })).toBeInTheDocument();
  });

  test('Show all goes as it is pressed: focus moves to the first lever, past a too-large image, never to the page', () => {
    const past = sized('focus-past', 1, MAX_SHOWN_PIXELS + 1);
    const [a, b] = [1, 2].map((n) => sized(`focus-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    draw(source, [past, a, b]);
    const all = screen.getByRole('button', { name: W.showAllImages });
    all.focus();
    fireEvent.click(all);
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    // The first image it acted on: its lever, now Hide.
    expect(document.activeElement).toBe(tileOf(a).getByRole('button', { name: W.hideImage }));
  });

  test('Show all that leaves only refused images goes too: focus moves to the first one’s Show', () => {
    const four = [1, 2, 3, 4].map((n) => sized(`full-focus-${n}`, 8_000, 8_000));
    const [x, y] = [1, 2].map((n) => sized(`refused-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    draw(source, [...four, x, y]);
    for (const image of four) press(image, W.showImage);
    // Only the two that can't fit beside the four are at rest; Show all would refuse both.
    const all = screen.getByRole('button', { name: W.showAllImages });
    all.focus();
    fireEvent.click(all);
    expect(noteOf(x)).toBe(W.imageTooMany);
    expect(noteOf(y)).toBe(W.imageTooMany);
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    // The first lever in the list: the first of the four's Hide.
    expect(document.activeElement).toBe(
      tileOf(must(four[0])).getByRole('button', { name: W.hideImage }),
    );
  });

  test('Show all gone while focus is elsewhere moves nothing', () => {
    const [a, b] = [1, 2].map((n) => sized(`elsewhere-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    draw(source, [a, b]);
    const download = tileOf(b).getByRole('button', { name: W.downloadImage });
    download.focus();
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    expect(document.activeElement).toBe(download);
  });

  test('Show all’s focus move is made once: focus later left on the page stays there through a redraw', () => {
    const [a, b] = [1, 2].map((n) => sized(`once-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    const { redraw } = draw(source, [a, b]);
    const all = screen.getByRole('button', { name: W.showAllImages });
    all.focus();
    fireEvent.click(all);
    const hide = tileOf(a).getByRole('button', { name: W.hideImage });
    expect(document.activeElement).toBe(hide);
    hide.blur();
    expect(document.activeElement).toBe(document.body);
    // Any later draw (here, an image starts coming in) never pulls focus into the list again.
    redraw([a, b], { pending: 1 });
    expect(document.activeElement).toBe(document.body);
  });

  test('Show all gone in the same draw that hands focus elsewhere: focus stays where that put it', () => {
    const [a, b] = [1, 2].map((n) => sized(`taken-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    // A field ahead of the block that mounts focused: its focus lands before the block's own move.
    const tree = (images: readonly EmailImage[], field: boolean): ReactNode => (
      <Toaster>
        {/* biome-ignore lint/a11y/noAutofocus: the test is a field that takes focus as it mounts */}
        {field && <input aria-label="field" autoFocus />}
        <EmailImageSourceContext.Provider value={source}>
          <EmailImages images={images} pending={0} words={W} canDelete={false} />
        </EmailImageSourceContext.Provider>
      </Toaster>
    );
    const view = render(tree([a, b], false));
    screen.getByRole('button', { name: W.showAllImages }).focus();
    // b deleted elsewhere: one image is left, so Show all goes, while the field mounts focused.
    view.rerender(tree([a], true));
    expect(screen.queryByRole('button', { name: W.showAllImages })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'field' }));
  });

  test('Show all gone with no lever left to take focus: the list’s first control, else the fallback', () => {
    const [a, b] = [1, 2].map((n) => sized(`last-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const pane = document.createElement('div');
    pane.tabIndex = -1;
    document.body.append(pane);
    const fallbackFocus = { current: pane };
    const { source } = fakeSource();
    const { redraw } = draw(source, [a, b], { fallbackFocus });
    // Both deleted elsewhere while Show all has focus: the block has nothing left to focus.
    screen.getByRole('button', { name: W.showAllImages }).focus();
    redraw([], { fallbackFocus });
    expect(document.activeElement).toBe(pane);
    pane.remove();
  });

  /** The live region, and each change to it as what it added, one entry per change. */
  const watchRegion = () => {
    const region = must(
      document.querySelector<HTMLElement>('[data-email-image-control="notes"]') ?? undefined,
    );
    const changes: string[][] = [];
    const observer = new MutationObserver((records) => {
      const added = records.flatMap((r) =>
        [...r.addedNodes].flatMap((n) =>
          n instanceof HTMLElement
            ? [...(n.matches('p') ? [n] : n.querySelectorAll('p'))].map((p) => p.textContent ?? '')
            : [],
        ),
      );
      if (added.length > 0) changes.push(added);
    });
    observer.observe(region, { childList: true, subtree: true, characterData: true });
    const said = () => [...region.querySelectorAll('p')].map((p) => p.textContent);
    // The observer reports at the next microtask: a press is one change once it is let through.
    const settle = () => act(async () => {});
    return { region, changes, said, settle, stop: () => observer.disconnect() };
  };

  test('a note a press brings is said in the block’s polite live region, place and note joined by a colon; a too-large one is the tile’s alone', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`said-${n}`, 8_000, 8_000));
    const past = sized('said-past', 1, MAX_SHOWN_PIXELS + 1);
    const fifth = sized('said-fifth', 10, 10);
    const images = [...four, past, fifth];
    const decode = vi.fn<EmailImageSource['decode']>().mockResolvedValue(null);
    const { source, asked } = fakeSource({ decode });
    draw(source, images);
    const { region, changes, said, settle, stop } = watchRegion();
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region.textContent).toBe('');
    // The too-large tile says so on itself from the first draw; no press brought it.
    expect(noteOf(past)).toBe(W.imageTooLarge);
    for (const image of four) press(image, W.showImage);
    press(fifth, W.showImage);
    expect(said()).toEqual([`${W.imageAlt(6, 6)}: ${W.imageTooMany}`]);
    await settle();
    // One can't be drawn: said alone (the refused one, room made, is no longer so, and goes).
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await waitFor(() => expect(said()).toEqual([`${W.imageAlt(1, 6)}: ${W.imageCantShow}`]));
    expect(changes).toEqual([
      [`${W.imageAlt(6, 6)}: ${W.imageTooMany}`],
      [`${W.imageAlt(1, 6)}: ${W.imageCantShow}`],
    ]);
    stop();
  });

  test('the region holds only the new note: an earlier one isn’t read again with it', async () => {
    const three = [1, 2, 3].map((n) => sized(`new-${n}`, 8_000, 8_000));
    const [x, y] = [1, 2].map((n) => sized(`new-x-${n}`, 8_000, 8_000)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    draw(source, [...three, x, y]);
    const { changes, said, settle, stop } = watchRegion();
    for (const image of three) press(image, W.showImage);
    press(x, W.showImage);
    // The fourth whole image fits; the fifth doesn't.
    press(y, W.showImage);
    expect(said()).toEqual([`${W.imageAlt(5, 5)}: ${W.imageTooMany}`]);
    await settle();
    // A second note, for another image: the region says it alone, not the first again.
    press(x, W.hideImage);
    await settle();
    press(y, W.showImage);
    await settle();
    press(x, W.showImage);
    expect(said()).toEqual([`${W.imageAlt(4, 5)}: ${W.imageTooMany}`]);
    await settle();
    expect(changes).toEqual([
      [`${W.imageAlt(5, 5)}: ${W.imageTooMany}`],
      [`${W.imageAlt(4, 5)}: ${W.imageTooMany}`],
    ]);
    stop();
  });

  test('a Show refused again is said again, though its note is the same words', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`again-${n}`, 8_000, 8_000));
    const fifth = sized('again-fifth', 10, 10);
    const { source } = fakeSource();
    draw(source, [...four, fifth]);
    const { changes, said, settle, stop } = watchRegion();
    for (const image of four) press(image, W.showImage);
    for (const _ of [1, 2, 3]) {
      press(fifth, W.showImage);
      await settle();
    }
    expect(said()).toEqual([`${W.imageAlt(5, 5)}: ${W.imageTooMany}`]);
    // Three presses, three changes to the region: a reader hears each.
    expect(changes).toEqual([
      [`${W.imageAlt(5, 5)}: ${W.imageTooMany}`],
      [`${W.imageAlt(5, 5)}: ${W.imageTooMany}`],
      [`${W.imageAlt(5, 5)}: ${W.imageTooMany}`],
    ]);
    stop();
  });

  test('Show all’s refusals are said together, in one change', async () => {
    const four = [1, 2, 3, 4].map((n) => sized(`together-${n}`, 8_000, 8_000));
    const [x, y] = [1, 2].map((n) => sized(`together-x-${n}`, 10, 10)) as [EmailImage, EmailImage];
    const { source } = fakeSource();
    draw(source, [...four, x, y]);
    const { changes, settle, stop } = watchRegion();
    fireEvent.click(screen.getByRole('button', { name: W.showAllImages }));
    expect(noteOf(x)).toBe(W.imageTooMany);
    await settle();
    expect(changes).toEqual([
      [`${W.imageAlt(5, 6)}: ${W.imageTooMany}`, `${W.imageAlt(6, 6)}: ${W.imageTooMany}`],
    ]);
    stop();
  });

  test('an aborted show (hidden while it loads) gives its pixels back at once', () => {
    const full = [1, 2, 3, 4].map((n) => sized(`abort-${n}`, 8_000, 8_000));
    const extra = sized('extra', 10, 10);
    const { source, asked } = fakeSource();
    draw(source, [...full, extra]);
    for (const image of full) press(image, W.showImage);
    press(must(full[3]), W.hideImage);
    expect(asked[3]?.signal.aborted).toBe(true);
    press(extra, W.showImage);
    expect(asked.at(-1)?.imageId).toBe(extra.imageId);
  });
});

describe('download', () => {
  test('a shown image downloads its own bytes under its cleaned name; nothing is asked again', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    vi.useFakeTimers();
    press(SHORE_JPEG, W.downloadImage);
    expect(source.fetchImage).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    const a = click.mock.contexts[0] as HTMLAnchorElement;
    expect(a.download).toBe('shore.jpg');
    expect(a.href).toBe('blob:test/2');
    // Its temporary URL lives long enough for the browser to take the file, then goes.
    expect(revoked).toEqual([]);
    act(() => vi.advanceTimersByTime(10_000));
    expect(revoked).toEqual(['blob:test/2']);
  });

  test('one at rest is fetched for the download alone, by its type; a refusal is a toast', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.downloadImage);
    expect(asked.map((x) => x.type)).toEqual(['jpeg']);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(click).toHaveBeenCalledTimes(1);
    // The tile stays at rest: a download doesn't show it.
    expect(document.querySelector('img')).toBeNull();

    press(SHORE_JPEG, W.downloadImage);
    await act(async () => asked[1]?.answer({ ok: false, why: 'gone' }));
    expect(await screen.findAllByText(W.imageGone)).not.toHaveLength(0);
  });

  test('saved under the extension its stored type gives, shown or at rest, whatever name it came with', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const odd = keptImage('shore.html', 'jpeg', 2_000, 40, 30);
    const { source, asked } = fakeSource();
    draw(source, [odd]);
    press(odd, W.downloadImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    press(odd, W.showImage);
    await act(async () => asked[1]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    press(odd, W.downloadImage);
    expect(click.mock.contexts.map((a) => (a as HTMLAnchorElement).download)).toEqual([
      'shore.jpg',
      'shore.jpg',
    ]);
  });

  test('a download that failed (or threw) is the failed toast', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source } = fakeSource({
      fetchImage: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.downloadImage);
    expect(await screen.findAllByText(W.imageFailed)).not.toHaveLength(0);
  });
});

describe('letting go', () => {
  test('unmounted: every fetch aborted, every URL revoked, a download’s too', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    const [one, two] = [SHORE_JPEG, TURNED_WEBP];
    const { unmount } = draw(source, [one, two]);
    press(one, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 2) });
    press(one, W.downloadImage);
    press(two, W.showImage);
    const pending = asked[1] as Asked;
    unmount();
    expect(pending.signal.aborted).toBe(true);
    expect([...revoked].sort()).toEqual(['blob:test/1', 'blob:test/2']);
  });

  test('unmounted while a download fetches: its fetch aborted, and its late answer saves and says nothing', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    const { unmount } = draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.downloadImage);
    const pending = asked[0] as Asked;
    unmount();
    expect(pending.signal.aborted).toBe(true);
    await act(async () => pending.answer({ ok: true, blob: jpeg() }));
    expect(click).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });

  test('deleted here while its download fetches: the fetch is aborted, and its answer saves and says nothing', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const onDelete = vi.fn(async () => true);
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG, TURNED_WEBP], { canDelete: true, onDelete });
    press(SHORE_JPEG, W.downloadImage);
    const out = asked[0] as Asked;
    press(SHORE_JPEG, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    const action = within(confirm).getByRole('button', { name: new RegExp(W.deleteImageConfirm) });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(SHORE_JPEG.imageId));
    await waitFor(() => expect(out.signal.aborted).toBe(true));
    await act(async () => out.answer({ ok: true, blob: jpeg() }));
    expect(click).not.toHaveBeenCalled();
    expect(made).toEqual([]);
    // The staffer deleted it: nothing to say about the file that won't come.
    expect(screen.queryByText(W.imageGone)).toBeNull();
    expect(screen.queryByText(W.imageFailed)).toBeNull();
  });

  test('deleted elsewhere while its download fetches: aborted, never saved; another image’s download goes on', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP]);
    press(SHORE_JPEG, W.downloadImage);
    press(TURNED_WEBP, W.downloadImage);
    const [gone, kept] = asked as [Asked, Asked];
    redraw([TURNED_WEBP]);
    expect(gone.signal.aborted).toBe(true);
    expect(kept.signal.aborted).toBe(false);
    await act(async () => gone.answer({ ok: true, blob: jpeg('gone') }));
    expect(click).not.toHaveBeenCalled();
    await act(async () => kept.answer({ ok: true, blob: jpeg('kept') }));
    expect(click.mock.contexts.map((a) => (a as HTMLAnchorElement).download)).toEqual([
      'sideways.webp',
    ]);
    expect(screen.queryByText(W.imageGone)).toBeNull();
  });

  test('an answer already in when its image left the message is dropped too', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP]);
    press(SHORE_JPEG, W.downloadImage);
    const out = asked[0] as Asked;
    // The fetch resolves, and the message redraws without the image before its answer is read.
    act(() => {
      out.answer({ ok: true, blob: jpeg() });
      redraw([TURNED_WEBP]);
    });
    await act(async () => {});
    expect(out.signal.aborted).toBe(true);
    expect(click).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });

  test('a dropped download leaves no Download loading, deleted here or elsewhere; an image back under its id starts clean', async () => {
    const onDelete = vi.fn(async () => true);
    const { source } = fakeSource();
    const props = { canDelete: true, onDelete };
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP], props);
    const downloadOf = (image: EmailImage) =>
      must(
        document.querySelector<HTMLElement>(
          `[data-image="${image.imageId}"] [data-email-image-control="download"]`,
        ) ?? undefined,
      );
    // Deleted here.
    press(SHORE_JPEG, W.downloadImage);
    expect(downloadOf(SHORE_JPEG)).toHaveAttribute('aria-busy', 'true');
    press(SHORE_JPEG, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    const action = within(confirm).getByRole('button', { name: new RegExp(W.deleteImageConfirm) });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(SHORE_JPEG.imageId));
    await waitFor(() => expect(downloadOf(SHORE_JPEG)).not.toHaveAttribute('aria-busy'));
    // Deleted elsewhere, then back under the same id: it starts clean.
    press(TURNED_WEBP, W.downloadImage);
    expect(downloadOf(TURNED_WEBP)).toHaveAttribute('aria-busy', 'true');
    redraw([SHORE_JPEG], props);
    redraw([SHORE_JPEG, TURNED_WEBP], props);
    expect(downloadOf(TURNED_WEBP)).not.toHaveAttribute('aria-busy');
  });

  test('hiding a shown image leaves its download be', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.downloadImage);
    press(SHORE_JPEG, W.showImage);
    press(SHORE_JPEG, W.hideImage);
    const download = asked[0] as Asked;
    expect(download.signal.aborted).toBe(false);
    await act(async () => download.answer({ ok: true, blob: jpeg() }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  test('an image deleted from the message lets go of what it held', async () => {
    const { source, asked } = fakeSource();
    const { redraw } = draw(source, [SHORE_JPEG, TURNED_WEBP]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 2) });
    redraw([TURNED_WEBP]);
    expect(revoked).toEqual(['blob:test/1']);
  });
});

describe('a source that can never fetch', () => {
  test('Show, Show all and Download are drawn unavailable; nothing is asked, and nothing is said', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source } = fakeSource({ available: false });
    draw(source, [SHORE_JPEG, TURNED_WEBP], { canDelete: true, onDelete: async () => true });
    const buttons = [
      screen.getByRole('button', { name: W.showAllImages }),
      tileOf(SHORE_JPEG).getByRole('button', { name: W.showImage }),
      tileOf(SHORE_JPEG).getByRole('button', { name: W.downloadImage }),
    ];
    for (const b of buttons) {
      expect(b).toBeDisabled();
      fireEvent.click(b);
    }
    expect(source.fetchImage).not.toHaveBeenCalled();
    expect(screen.queryByText(W.imageFailed)).toBeNull();
    // A delete is the server's write, not a fetch: still offered.
    expect(tileOf(SHORE_JPEG).getByRole('button', { name: W.deleteImage })).toBeEnabled();
  });

  test('two downloads of one image: it is downloading until the last answer, not the first', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { source, asked } = fakeSource();
    const { result } = renderHook(() => useEmailImages([SHORE_JPEG], source, W));
    act(() => {
      result.current.download(SHORE_JPEG);
      result.current.download(SHORE_JPEG);
    });
    expect(asked).toHaveLength(2);
    expect(result.current.downloading(SHORE_JPEG.imageId)).toBe(true);
    await act(async () => asked[1]?.answer({ ok: true, blob: jpeg() }));
    expect(result.current.downloading(SHORE_JPEG.imageId)).toBe(true);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    expect(result.current.downloading(SHORE_JPEG.imageId)).toBe(false);
  });

  test('asked anyway (a caller past the buttons), the hook asks nothing either', () => {
    const { source } = fakeSource({ available: false });
    const { result } = renderHook(() => useEmailImages([SHORE_JPEG], source, W));
    act(() => {
      result.current.show(SHORE_JPEG);
      result.current.showAll();
      result.current.download(SHORE_JPEG);
    });
    expect(source.fetchImage).not.toHaveBeenCalled();
    expect(result.current.stateOf(SHORE_JPEG.imageId).kind).toBe('rest');
  });
});

describe('the kit’s own slots stay the kit’s', () => {
  test('every control keeps its kit slot, and the block finds its own by a separate hook', async () => {
    const { source } = fakeSource();
    draw(source, [SHORE_JPEG, TURNED_WEBP], { canDelete: true, onDelete: async () => true });
    fireEvent.click(tileOf(SHORE_JPEG).getByRole('button', { name: W.deleteImage }));
    // The confirm's action is found by the kit's slot for its ⌘⏎ shortcut.
    const action = await waitFor(() =>
      must(
        document.querySelector<HTMLElement>('[data-email-image-control="delete-action"]') ??
          undefined,
      ),
    );
    expect(action.dataset.slot).toBe('alert-dialog-action');
    const controls = [...document.querySelectorAll<HTMLElement>('[data-email-image-control]')];
    // Show all, each tile and its Show, Download and Delete, the notes' live region, the confirm
    // and its action.
    expect(controls.map((c) => c.dataset.emailImageControl).sort()).toEqual([
      'delete',
      'delete',
      'delete-action',
      'delete-confirm',
      'download',
      'download',
      'image',
      'image',
      'notes',
      'show',
      'show',
      'show-all',
    ]);
    /** The kit's own slot each keeps: none on the live region, the block's own element. */
    const KIT: Record<string, string | undefined> = {
      'delete-action': 'alert-dialog-action',
      'delete-confirm': 'alert-dialog-content',
      image: 'image-tile',
      notes: undefined,
    };
    for (const c of controls) {
      const name = c.dataset.emailImageControl ?? '';
      expect(c.dataset.slot).toBe(name in KIT ? KIT[name] : 'button');
    }
  });

  test('the viewer keeps the kit’s dialog slot, found by the block’s own hook', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    fireEvent.click(await screen.findByRole('button', { name: W.openImage(1, 1) }));
    const viewer = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-email-image-control="viewer"]') ?? undefined),
    );
    expect(viewer.dataset.slot).toBe('dialog-content');
  });
});

describe('out of analytics and error reports', () => {
  test('the list, each tile and the attachments are out of analytics', () => {
    const { source } = fakeSource();
    const { container } = draw(source, FIVE_IMAGES);
    expect(container.querySelector('[data-slot="email-images"]')).toHaveClass('ph-no-capture');
    const tiles = [...container.querySelectorAll('[data-image]')];
    expect(tiles).toHaveLength(5);
    for (const tile of tiles) expect(tile).toHaveClass('ph-no-capture');
  });

  test('no attribute anywhere names a file — shown, opened, or asked to delete', async () => {
    const name = LONG_IMAGE_NAME;
    const long = keptImage(name, 'png', 2_202_010, 40, 30);
    const { source, asked } = fakeSource();
    draw(source, [long, SHORE_JPEG], {
      canDelete: true,
      onDelete: async () => true,
    });
    press(long, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    fireEvent.click(await screen.findByRole('button', { name: W.openImage(1, 2) }));
    await screen.findByRole('dialog');
    const attributes = () =>
      [...document.querySelectorAll('*')].flatMap((el) =>
        [...el.attributes].map((a) => `${el.tagName} ${a.name}=${a.value}`),
      );
    // The name is on the page as text…
    expect(document.body.textContent).toContain('shore.jpg');
    // …and in no attribute (alt, aria-label, title, data-…): a click's trail records them.
    for (const n of [name, 'shore.jpg', name.slice(0, 24)]) {
      expect(attributes().filter((a) => a.includes(n))).toEqual([]);
    }
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Close/u }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press(SHORE_JPEG, W.deleteImage);
    await screen.findByRole('alertdialog');
    expect(attributes().filter((a) => a.includes('shore.jpg'))).toEqual([]);
  });
});

describe('the viewer', () => {
  test('a shown image opens larger, its name the title; Close shuts it', async () => {
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG]);
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    fireEvent.click(await screen.findByRole('button', { name: W.openImage(1, 1) }));
    const viewer = await screen.findByRole('dialog');
    expect(viewer).toHaveClass('ph-no-capture');
    expect(within(viewer).getByRole('heading')).toHaveTextContent('shore.jpg');
    expect(within(viewer).getByRole('img', { name: W.imageAlt(1, 1) })).toHaveAttribute(
      'src',
      'blob:test/1',
    );
    fireEvent.click(within(viewer).getByRole('button', { name: /Close/u }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('delete', () => {
  const small = keptImage('n.jpg', 'jpeg', 10, 10, 10);

  test('drawn only where the server allows it, and only with a write to call', () => {
    const { source } = fakeSource();
    const { redraw } = draw(source, [small]);
    expect(tileOf(small).queryByRole('button', { name: W.deleteImage })).toBeNull();
    redraw([small], { canDelete: true });
    expect(tileOf(small).queryByRole('button', { name: W.deleteImage })).toBeNull();
    redraw([small], { canDelete: true, onDelete: async () => true });
    expect(tileOf(small).getByRole('button', { name: W.deleteImage })).toBeInTheDocument();
    // A delete out for another image: every Delete waits.
    redraw([small], { canDelete: true, onDelete: async () => true, deleting: 'other' });
    expect(tileOf(small).getByRole('button', { name: W.deleteImage })).toBeDisabled();
  });

  test('asks first; landed, the shown copy and the viewer go', async () => {
    const onDelete = vi.fn(async () => true);
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG], { canDelete: true, onDelete });
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 1) });

    press(SHORE_JPEG, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(W.deleteImageTitle)).toBeInTheDocument();
    expect(within(confirm).getByText(W.deleteImageBody)).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    // A destructive action arms on its first press and acts on its second.
    const action = within(confirm).getByRole('button', { name: new RegExp(W.deleteImageConfirm) });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(SHORE_JPEG.imageId));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(revoked).toEqual(['blob:test/1']);
    expect(document.querySelector('[data-image] img')).toBeNull();
  });

  test('refused (the toast is the handler’s): the image stays shown, and the confirm closes', async () => {
    const onDelete = vi.fn(async () => false);
    const { source, asked } = fakeSource();
    draw(source, [SHORE_JPEG], { canDelete: true, onDelete });
    press(SHORE_JPEG, W.showImage);
    await act(async () => asked[0]?.answer({ ok: true, blob: jpeg() }));
    await screen.findByRole('img', { name: W.imageAlt(1, 1) });
    press(SHORE_JPEG, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    const action = within(confirm).getByRole('button', { name: new RegExp(W.deleteImageConfirm) });
    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(revoked).toEqual([]);
    expect(screen.getByRole('img', { name: W.imageAlt(1, 1) })).toBeInTheDocument();
  });

  test('Cancel closes the confirm and deletes nothing', async () => {
    const onDelete = vi.fn(async () => true);
    const { source } = fakeSource();
    draw(source, [SHORE_JPEG], { canDelete: true, onDelete });
    press(SHORE_JPEG, W.deleteImage);
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: /Cancel/u }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('what’s still coming', () => {
  test('a pending count alone is a line; nothing kept and nothing pending is nothing', () => {
    const { source } = fakeSource();
    const { container, unmount } = render(
      <EmailImageSourceContext.Provider value={source}>
        <EmailImages images={[]} pending={2} words={W} canDelete={false} />
      </EmailImageSourceContext.Provider>,
    );
    expect(container.querySelector('[data-slot="email-images-pending"]')).toHaveTextContent(
      W.imagesPending(2),
    );
    expect(screen.queryByRole('list')).toBeNull();
    unmount();
    const empty = render(<EmailImages images={[]} pending={0} words={W} canDelete={false} />);
    expect(empty.container).toBeEmptyDOMElement();
  });
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}
