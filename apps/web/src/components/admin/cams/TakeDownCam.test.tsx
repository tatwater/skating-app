import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { createRef } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Taking a camera down: what is offered, what is sent, and that a refusal keeps the dialog. */

const mocks = vi.hoisted(() => ({
  cam: undefined as unknown,
  calls: [] as [string, unknown][],
  can: true,
  refuse: null as string | null,
  announce: vi.fn(async () => {}),
  toasts: [] as { title: string; description?: string }[],
}));
vi.mock('convex/react', () => ({
  useQueries: (queries: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(queries).map((key) => [key, mocks.cam])),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    mocks.calls.push([getFunctionName(ref), args]);
    if (mocks.refuse !== null) throw new ConvexError(mocks.refuse);
    return { actionId: 'act1' };
  },
}));
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: () => mocks.can }) }));
vi.mock('../shell/undo', () => ({ useUndo: () => ({ announce: mocks.announce }) }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (t: never) => mocks.toasts.push(t),
}));

import { stubJsdomAnimations } from '../body/tabs/jsdomStubs';
import { InspectorProvider } from '../inspector/inspectorContext';
import { resetConsoleReads } from '../reads/consoleReads';
import { hideFacts, takeDownFacts } from './camWords';
import { TakeDownCam } from './TakeDownCam';

beforeAll(stubJsdomAnimations);

const CAM = {
  name: 'Lake Morey Resort',
  waterBodyId: 'morey',
  pageUrl: 'https://example.com/webcam',
  source: { kind: 'youtube', channelId: 'UC1' },
  permission: { basis: 'none_found_against' },
};
const onDone = vi.fn();
beforeEach(() => {
  resetConsoleReads();
  mocks.cam = { camera: CAM };
  mocks.calls.length = 0;
  mocks.toasts.length = 0;
  mocks.can = true;
  mocks.refuse = null;
  mocks.announce.mockClear();
  onDone.mockClear();
});

function draw() {
  const pane = createRef<HTMLDivElement>();
  return render(
    <InspectorProvider value={{ pane, decidedOnOpen: false, now: 0 }}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a pane takes focus, as the console's do. */}
      <div ref={pane} tabIndex={0} data-testid="pane">
        <TakeDownCam
          cameraId={'cam1' as Id<'lakeCams'>}
          cameraName="Lake Morey Resort"
          onDone={onDone}
        />
      </div>
    </InspectorProvider>,
  );
}
const button = (name: RegExp) => screen.queryByRole('button', { name });
const dialog = () => screen.findByRole('alertdialog');

describe('TakeDownCam', () => {
  it('takes one down because the owner asked, and offers Undo from the write’s own answer', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: /Take it down/ }));
    const box = await dialog();
    expect(box).toHaveTextContent('Can’t be added back without their yes');
    await userEvent.click(within(box).getByRole('button', { name: 'Take it down' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(mocks.calls).toEqual([
      [getFunctionName(api.lakeCamsStaff.takeDown), { cameraId: 'cam1', how: 'asked' }],
    ]);
    expect(mocks.announce).toHaveBeenCalledWith({
      title: 'Taken down · Lake Morey Resort',
      target: { targetType: 'lakeCam', targetId: 'cam1' },
      actionId: 'act1',
      undoNeedsReason: false,
    });
  });

  it('records that their terms say no, with the note', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: /Take it down/ }));
    const box = await dialog();
    await userEvent.click(within(box).getByRole('radio', { name: /Their terms say no/ }));
    await userEvent.type(within(box).getByRole('textbox'), 'Section 4 of their site');
    await userEvent.click(within(box).getByRole('button', { name: 'Take it down' }));
    await waitFor(() =>
      expect(mocks.calls[0]?.[1]).toEqual({
        cameraId: 'cam1',
        how: 'terms',
        note: 'Section 4 of their site',
      }),
    );
  });

  it('hides one only once a reason is picked', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: /Hide it completely/ }));
    const box = await dialog();
    await userEvent.click(within(box).getByRole('button', { name: 'Hide it completely' }));
    expect(mocks.calls).toEqual([]);
    await userEvent.click(within(box).getByRole('radio', { name: /want the link either/ }));
    expect(box).toHaveTextContent('Their picture can’t come back without their yes');
    await userEvent.click(within(box).getByRole('button', { name: 'Hide it completely' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(mocks.calls).toEqual([
      [
        getFunctionName(api.lakeCamsStaff.hide),
        { cameraId: 'cam1', reason: 'owner_wants_no_link' },
      ],
    ]);
  });

  it.each([/Take it down/, /Hide it completely/])(
    'a refusal to %s is a toast, and the dialog stays',
    async (name) => {
      mocks.refuse = 'That one is already down. Only the link shows.';
      draw();
      await userEvent.click(screen.getByRole('button', { name }));
      const box = await dialog();
      const radio = within(box).getAllByRole('radio')[0] as HTMLElement;
      await userEvent.click(radio);
      await userEvent.click(within(box).getByRole('button', { name }));
      await waitFor(() =>
        expect(mocks.toasts).toMatchObject([
          { title: 'Not saved · Lake Morey Resort', description: mocks.refuse },
        ]),
      );
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      expect(onDone).not.toHaveBeenCalled();
      await userEvent.click(within(box).getByRole('button', { name: /Cancel/ }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    },
  );

  it('T and H press them from the pane around it', async () => {
    draw();
    screen.getByTestId('pane').focus();
    await userEvent.keyboard('h');
    expect(await dialog()).toHaveTextContent('Hide Lake Morey Resort');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    screen.getByTestId('pane').focus();
    await userEvent.keyboard('t');
    expect(await dialog()).toHaveTextContent('Take down Lake Morey Resort');
  });

  it.each([
    ['one already down', { ...CAM, ownerNo: { how: 'asked' } }, [false, true]],
    ['one already hidden', { ...CAM, hidden: { reason: 'gone_for_good' } }, [true, false]],
  ])('offers only what still applies to %s', (_, camera, [down, hide]) => {
    mocks.cam = { camera };
    draw();
    expect(button(/Take it down/) !== null).toBe(down);
    expect(button(/Hide it completely/) !== null).toBe(hide);
  });

  it('draws nothing while it loads, once the camera is gone, or for somebody who can’t', () => {
    mocks.cam = undefined;
    const { unmount } = draw();
    expect(button(/./)).toBeNull();
    unmount();
    mocks.cam = null;
    const gone = draw();
    expect(button(/./)).toBeNull();
    gone.unmount();
    mocks.can = false;
    mocks.cam = { camera: CAM };
    draw();
    expect(button(/./)).toBeNull();
  });

  it('says so when the camera couldn’t be read', async () => {
    mocks.cam = new Error('down');
    draw();
    await waitFor(() =>
      expect(screen.getByTestId('pane')).toHaveTextContent('This camera couldn’t be read.'),
    );
  });
});

describe('what each does, in words', () => {
  it('promises a link only where there is one, and a deletion only where there is a picture', () => {
    const values = (facts: { value: string }[]) => facts.map((f) => f.value).join(' | ');
    expect(values(takeDownFacts('play', true))).toContain('our copies are deleted');
    expect(values(takeDownFacts('play', true))).toContain('a link to their site');
    expect(values(takeDownFacts('hidden', true))).toContain('Skaters still see nothing of it');
    expect(values(takeDownFacts('link', false))).not.toMatch(/deleted|with a link/);
    expect(values(hideFacts('play', null))).toContain('our copies are deleted');
    expect(values(hideFacts('link', 'gone_for_good'))).not.toContain('deleted');
    expect(values(hideFacts('link', 'gone_for_good'))).toContain('You can stop hiding it');
  });
});
