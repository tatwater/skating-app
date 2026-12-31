import { limitRefusal } from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { EMPTY_HAZARD_DRAFT, type HazardDraft } from '@/stores/hazardDraftStore';

import { SHEET_PHONE_QUERY } from '../sheet/sheetLayout';
import { HazardFlowView, type HazardFlowViewProps } from './HazardFlowView';
import { POST_SETTLE_MS } from './useMeantPress';

vi.mock('../../photoPipeline', () => ({
  processPhoto: vi.fn(async (file: File) => ({ full: file, thumb: file })),
  uploadToStorage: vi.fn(async () => 'storage_1'),
}));

import { uploadHazardPhotos } from './hazardPhotos';

function props(draft: Partial<HazardDraft> = {}): HazardFlowViewProps {
  const noop = vi.fn();
  return {
    draft: { ...EMPTY_HAZARD_DRAFT, waterBodyId: 'mascoma', ...draft },
    photos: [],
    lostPhotos: 0,
    nudge: null,
    error: null,
    submitting: false,
    onChooseType: vi.fn(),
    onClearType: noop,
    onChooseDrawKind: noop,
    onStopPlacing: noop,
    undoable: true,
    redoable: false,
    onUndo: noop,
    onRedo: noop,
    onFlipShore: noop,
    onResize: noop,
    onNoteChange: noop,
    onAddPhotos: noop,
    onRemovePhoto: noop,
    onConfirmNearby: noop,
    onFileDistinct: noop,
    onPost: vi.fn(),
    onCancel: noop,
  };
}

const PLACED_SPOT = {
  hazardType: 'thin_ice' as const,
  drawKind: 'spot' as const,
  step: 'details' as const,
  shape: { geometryKind: 'point_radius' as const, coord: { lat: 1, lng: 2 }, radiusMeters: 20 },
};

describe('the type picker (3.1)', () => {
  it('every danger and the one crossing are pickable; Post sleeps with its reason', () => {
    const p = props();
    render(<HazardFlowView {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Drain hole' }));
    expect(p.onChooseType).toHaveBeenCalledWith('drain_hole');
    fireEvent.click(screen.getByRole('button', { name: /Ridge crossing/ }));
    expect(p.onChooseType).toHaveBeenCalledWith('ridge_crossing');
    expect(screen.getByText('Where you got across, not a warning')).toBeInTheDocument();
    const post = screen.getByRole('button', { name: 'Post hazard' });
    fireEvent.click(post);
    expect(p.onPost).not.toHaveBeenCalled();
  });

  it('Cancel and Post sit in the named foot, the last thing in the flow', () => {
    render(<HazardFlowView {...props()} />);
    const flow = document.querySelector('[data-slot="hazard-flow"]');
    const foot = document.querySelector('[data-slot="hazard-flow-foot"]');
    expect(foot).not.toBeNull();
    expect(flow?.lastElementChild).toBe(foot);
    const inFoot = within(foot as HTMLElement);
    expect(inFoot.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(inFoot.getByRole('button', { name: 'Post hazard' })).toBeInTheDocument();
  });

  it('the optional questions are open from the start', () => {
    render(<HazardFlowView {...props()} />);
    expect(screen.getByRole('heading', { name: /Photos/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Anything worth adding?' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { expanded: false })).toBeNull();
  });

  it('Post waits for a pick at Google, and says for what', () => {
    const p = { ...props({ ...PLACED_SPOT }), googlePhotos: <button type="button">Google</button> };
    const { rerender } = render(<HazardFlowView {...p} picking="idle" />);
    const post = () => screen.getByRole('button', { name: 'Post thin ice' });
    expect(screen.getByRole('button', { name: 'Google' })).toBeInTheDocument();
    expect(post()).not.toHaveAttribute('aria-disabled');
    rerender(<HazardFlowView {...p} picking="waiting" />);
    expect(post()).toHaveAccessibleDescription(/still picking in Google Photos/);
    rerender(<HazardFlowView {...p} picking="adding" />);
    expect(post()).toHaveAccessibleDescription('Your photos are still coming over.');
    fireEvent.click(post());
    expect(p.onPost).not.toHaveBeenCalled();
  });

  it('Add opens the file picker', () => {
    render(<HazardFlowView {...props({ note: 'x' })} />);
    const input = screen.getByTestId('hazard-photo-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(click).toHaveBeenCalled();
  });

  it('no size question until there is something to size', () => {
    render(
      <HazardFlowView {...props({ hazardType: 'thin_ice', drawKind: 'line', shape: null })} />,
    );
    expect(screen.queryByRole('heading', { name: /Roughly/ })).toBeNull();
  });
});

describe('the nudge, asked where Post was (3.8)', () => {
  const asked = () => ({
    ...props({
      hazardType: 'thin_ice',
      drawKind: 'spot',
      shape: { geometryKind: 'point_radius', coord: { lat: 1, lng: 2 }, radiusMeters: 25 },
      nearbyHazardId: 'h_old',
      step: 'confirm',
    }),
    onConfirmNearby: vi.fn(),
    onFileDistinct: vi.fn(),
  });

  it('takes Post’s place and the focus, and gives both back', () => {
    const p = asked();
    const onBack = vi.fn();
    const { rerender } = render(<HazardFlowView {...p} />);
    rerender(<HazardFlowView {...p} nudge={{ text: 'There is one here.', onBack }} />);
    const question = screen.getByRole('group', {
      name: 'There is one here. Is that the one you mean?',
    });
    expect(question).toHaveFocus();
    expect(question.closest('[data-slot="hazard-flow-foot"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Post thin ice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(onBack).toHaveBeenCalledOnce();
    rerender(<HazardFlowView {...p} />);
    expect(screen.getByRole('button', { name: 'Post thin ice' })).toHaveFocus();
  });

  it('the second half of a double press on Post answers nothing', () => {
    const p = asked();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => {
      draw(1_000);
      return 1;
    });
    const { rerender } = render(<HazardFlowView {...p} />);
    rerender(<HazardFlowView {...p} nudge={{ text: 'There is one here.', onBack: vi.fn() }} />);
    const press = (name: string, timeStamp: number) => {
      const event = new MouseEvent('click', { bubbles: true, detail: 1 });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(screen.getByRole('button', { name }), event);
    };
    press('It’s a different one: post thin ice', 1_000 + POST_SETTLE_MS - 1);
    press('Confirm that one', 1_000 + POST_SETTLE_MS - 1);
    expect(p.onFileDistinct).not.toHaveBeenCalled();
    expect(p.onConfirmNearby).not.toHaveBeenCalled();
    press('It’s a different one: post thin ice', 1_000 + POST_SETTLE_MS);
    press('Confirm that one', 1_000 + POST_SETTLE_MS);
    expect(p.onFileDistinct).toHaveBeenCalledOnce();
    expect(p.onConfirmNearby).toHaveBeenCalledOnce();
    clock.mockRestore();
    vi.restoreAllMocks();
  });

  it('what couldn’t be posted as it is can’t be posted from here either', () => {
    render(
      <HazardFlowView
        {...asked()}
        offLake
        nudge={{ text: 'There is one here.', onBack: vi.fn() }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'It’s a different one: post thin ice' }),
    ).toBeDisabled();
  });
});

describe('on a phone (B10)', () => {
  const wasMedia = window.matchMedia;
  const phone = () => {
    window.matchMedia = ((query: string) => ({
      ...wasMedia(query),
      matches: [SHEET_PHONE_QUERY, '(pointer: coarse)'].includes(query),
    })) as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = wasMedia;
  });
  const foot = () =>
    within(document.querySelector('[data-slot="hazard-flow-foot"]') as HTMLElement);

  it('the optional questions fold until opened, or until a pick at Google is on', () => {
    phone();
    const { rerender } = render(<HazardFlowView {...props()} />);
    const folded = screen.getByRole('button', { name: /Anything worth adding/ });
    expect(folded).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(folded);
    expect(screen.getByRole('textbox', { name: 'Anything worth adding?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Photos/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    rerender(<HazardFlowView {...props()} picking="waiting" />);
    expect(screen.getByRole('heading', { name: /Photos/ })).toBeInTheDocument();
  });
  const LINE = {
    geometryKind: 'line' as const,
    vertices: [
      { lat: 1, lng: 2 },
      { lat: 1.001, lng: 2 },
    ],
    bufferMeters: 15,
  };
  const tracing: Partial<HazardDraft> = {
    hazardType: 'pressure_ridge',
    drawKind: 'line',
    placing: true,
    shape: { geometryKind: 'line', vertices: [{ lat: 1, lng: 2 }], bufferMeters: 15 },
  };

  it('says why Post is asleep, and names it as Post’s reason', () => {
    phone();
    const { rerender } = render(<HazardFlowView {...props()} />);
    expect(screen.getByRole('button', { name: 'Post hazard' })).toHaveAccessibleDescription(
      'Pick what you saw, then place it on the map.',
    );
    // It wears the disabled face, and still takes the press that opens its reason.
    expect(screen.getByRole('button', { name: 'Post hazard' })).toHaveAttribute('data-disabled');
    expect(screen.getByRole('button', { name: 'Post hazard' })).toBeEnabled();
    rerender(
      <HazardFlowView
        {...props(tracing)}
        nudge={{ text: 'There is one here.', onBack: vi.fn() }}
      />,
    );
    expect(foot().getByText('Place it on the map first.')).toBeInTheDocument();
  });

  it('gives the foot to Undo and Done while a line is drawn', () => {
    phone();
    const p = { ...props(tracing), onUndo: vi.fn(), onStopPlacing: vi.fn() };
    render(<HazardFlowView {...p} />);
    fireEvent.click(foot().getByRole('button', { name: 'Undo' }));
    fireEvent.click(foot().getByRole('button', { name: 'Done' }));
    expect(p.onUndo).toHaveBeenCalledOnce();
    expect(p.onStopPlacing).toHaveBeenCalledOnce();
    // One of each on the screen, and no Cancel or Post that can't be pressed.
    expect(screen.getAllByRole('button', { name: 'Done' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Post/ })).toBeNull();
  });

  it('keeps a way back and forward once it’s drawn, asleep until there is one, and none before', () => {
    phone();
    const p = { ...props({ ...tracing, placing: false, shape: LINE }), onRedo: vi.fn() };
    const { rerender } = render(<HazardFlowView {...p} redoable />);
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(p.onRedo).toHaveBeenCalledOnce();
    expect(foot().getByRole('button', { name: 'Post pressure ridge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    // Coming up with the first change, they'd push the size's − and + down from under the finger.
    rerender(<HazardFlowView {...p} undoable={false} />);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    rerender(
      <HazardFlowView
        {...p}
        undoable={false}
        draft={{ ...p.draft, shape: { ...LINE, vertices: [] } as typeof LINE }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  describe('when Post takes Done’s place', () => {
    const SHOWN = 5_000;
    let clock: MockInstance<typeof performance.now>;
    let frame: FrameRequestCallback | null = null;
    beforeEach(() => {
      clock = vi.spyOn(performance, 'now').mockReturnValue(SHOWN - 700);
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => {
        frame = draw;
        return 1;
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    /** Asked for before `SHOWN`, on a page too busy to draw it until then. */
    const swap = () => {
      phone();
      const p = props(tracing);
      const { rerender } = render(<HazardFlowView {...p} />);
      rerender(<HazardFlowView {...p} draft={{ ...p.draft, placing: false, shape: LINE }} />);
      const post = foot().getByRole('button', { name: 'Post pressure ridge' });
      return { p, post };
    };
    const draw = () => {
      clock.mockReturnValue(SHOWN);
      frame?.(SHOWN);
    };
    const at = (type: string, timeStamp: number, detail = 1) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      return event;
    };
    const tap = (el: HTMLElement, landed: number) => {
      fireEvent(el, at('pointerdown', landed));
      fireEvent(el, at('click', landed + 80));
    };

    it('a finger that landed before Post was there to read never posts, however late it’s heard', () => {
      const { p, post } = swap();
      // Heard before Post is even drawn, and then long after, when the page catches up.
      tap(post, SHOWN - 500);
      draw();
      clock.mockReturnValue(SHOWN + 20 * POST_SETTLE_MS);
      for (const landed of [SHOWN - 600, SHOWN - 1, SHOWN + 90, SHOWN + POST_SETTLE_MS - 1])
        tap(post, landed);
      // Down on what was there before, and up on Post.
      fireEvent(document.body, at('pointerdown', SHOWN - 40));
      fireEvent(post, at('click', SHOWN + POST_SETTLE_MS + 100));
      expect(p.onPost).not.toHaveBeenCalled();
      // Never disabled: a keyboard and a screen reader can land on it from the start.
      expect(post).toBeEnabled();
      expect(post).not.toHaveAttribute('aria-disabled', 'true');
      tap(post, SHOWN + POST_SETTLE_MS);
      expect(p.onPost).toHaveBeenCalledOnce();
    });

    it('takes a key at once, and a press with no finger seen by its own time', () => {
      const { p, post } = swap();
      draw();
      fireEvent(post, at('click', SHOWN + 90));
      expect(p.onPost).not.toHaveBeenCalled();
      fireEvent(post, at('click', SHOWN + 95, 0));
      expect(p.onPost).toHaveBeenCalledOnce();
      fireEvent(post, at('click', SHOWN + POST_SETTLE_MS));
      expect(p.onPost).toHaveBeenCalledTimes(2);
    });
  });

  it('takes the first press on Post when nothing was swapped for it', () => {
    phone();
    const p = props({ ...tracing, placing: false, shape: LINE });
    render(<HazardFlowView {...p} />);
    fireEvent.click(foot().getByRole('button', { name: 'Post pressure ridge' }));
    expect(p.onPost).toHaveBeenCalledOnce();
  });

  it('leaves them beside the question at a laptop’s width', () => {
    render(<HazardFlowView {...props(tracing)} />);
    expect(foot().queryByRole('button', { name: 'Done' })).toBeNull();
    expect(foot().getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('keeps Cancel and Post for a spot, which has no Done', () => {
    phone();
    render(<HazardFlowView {...props({ ...tracing, drawKind: 'spot' })} />);
    expect(foot().getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('the pieces under it', () => {
  it('a failed photo upload deletes the rows already made, then fails', async () => {
    const deletePhoto = vi.fn().mockResolvedValue(null);
    const createPhoto = vi.fn().mockResolvedValueOnce('p1').mockRejectedValueOnce(new Error('x'));
    await expect(
      uploadHazardPhotos([new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')], {
        generateUploadUrl: vi.fn().mockResolvedValue('https://upload'),
        createPhoto,
        deletePhoto,
      }),
    ).rejects.toThrow('x');
    expect(deletePhoto).toHaveBeenCalledWith({ photoId: 'p1' });
  });

  it('a thumbnail refused (the hour’s photos spent) frees the full image already sent', async () => {
    const removeBlob = vi.fn().mockResolvedValue(null);
    const refused = new Error('rate_limited');
    const generateUploadUrl = vi
      .fn()
      .mockResolvedValueOnce('https://upload')
      .mockRejectedValueOnce(refused);
    await expect(
      uploadHazardPhotos([new File(['a'], 'a.jpg')], {
        generateUploadUrl,
        createPhoto: vi.fn(),
        deletePhoto: vi.fn(),
        removeBlob,
      }),
    ).rejects.toBe(refused);
    expect(removeBlob).toHaveBeenCalledWith({ storageId: 'storage_1' });
  });

  it('a photo limit leaves the rest off and keeps what went: the hazard is never held (B07-2, D3)', async () => {
    const removeBlob = vi.fn().mockResolvedValue(null);
    const createPhoto = vi.fn().mockResolvedValue('p1');
    const refused = Object.assign(new Error('rate_limited'), {
      name: 'ConvexError',
      data: limitRefusal('hazardPhotoUpload', Date.now() + 60_000, Date.now()),
    });
    const generateUploadUrl = vi
      .fn()
      .mockResolvedValueOnce('https://upload')
      .mockResolvedValueOnce('https://upload')
      .mockResolvedValueOnce('https://upload')
      .mockRejectedValueOnce(refused);
    const files = ['a', 'b', 'c'].map((n) => new File([n], `${n}.jpg`));
    const result = await uploadHazardPhotos(files, {
      generateUploadUrl,
      createPhoto,
      deletePhoto: vi.fn(),
      removeBlob,
    });
    expect(result).toEqual({ ids: ['p1'], leftOff: 2 });
    // The second photo's full image went before its thumbnail was refused; the third never tried.
    expect(removeBlob).toHaveBeenCalledTimes(1);
    expect(generateUploadUrl).toHaveBeenCalledTimes(4);
  });
});
