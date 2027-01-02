import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef, useState } from 'react';
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test';

import { expectControlsInside } from '@/components/kit/storyKit';
import { KeysProvider } from '@/lib/keys';
import { CAM_NOW } from '../../../cams/camFixtures';
import type { StaffCam } from '../../../cams/camTypes';
import { TakeDownView } from '../../../cams/TakeDownView';
import { BodyBoard } from '../../frame/bodyBoard';
import { type CamActions, CamCard } from './CamCard';
import { CamForm } from './CamForm';
import { CamsView } from './CamsView';
import { draftOf, emptyDraft } from './camDraft';
import { MASCOMA_CAMS } from './camsFixtures';
import { camLit, camsMapScene } from './camsModel';

const landed = fn(async () => true);
const ACTIONS: CamActions = {
  edit: fn(),
  ownersYes: landed,
  unhide: landed,
  sayOff: landed,
  sayOn: landed,
  remove: landed,
};

/** The lake cams tab in the Body console, over Mascoma's still map. */
function Board({
  cams = MASCOMA_CAMS,
  open = null,
  form = null,
  phone = false,
}: {
  cams?: readonly StaffCam[];
  open?: StaffCam | null;
  form?: 'add' | 'edit' | null;
  phone?: boolean;
}) {
  const [lit, setLit] = useState<string | null>(open === null ? null : camLit(open._id));
  const [typing, setTyping] = useState(form);
  const root = useRef<HTMLDivElement>(null);
  const data = { cams: [...cams], servedAt: CAM_NOW };
  const cam = cams.find((c) => camLit(c._id) === lit);
  const { camera } = cam ?? {};
  const panel = (
    <CamsView
      data={data}
      now={CAM_NOW}
      lit={lit}
      onLit={setLit}
      onAdd={() => setTyping('add')}
      root={root}
      over={
        typing !== null ? (
          <CamForm
            adding={typing === 'add'}
            opensOn={typing === 'edit' && camera ? draftOf(camera, CAM_NOW) : emptyDraft(CAM_NOW)}
            busy={false}
            onSave={() => setTyping(null)}
            onBack={() => setTyping(null)}
          />
        ) : cam !== undefined ? (
          <CamCard
            cam={cam}
            now={CAM_NOW}
            check={{ checking: false, startsAt: null, checkNow: () => {} }}
            pane={root}
            placeLink={<a href="#place" />}
            takeDown={
              <TakeDownView
                cameraName={cam.name}
                state={{
                  standing: 'play',
                  hasLink: true,
                  isDown: cam.camera.ownerNo !== undefined,
                  isHidden: cam.camera.hidden !== undefined,
                }}
                pane={root}
                onTakeDown={async () => true}
                onHide={async () => true}
              />
            }
            actions={{ ...ACTIONS, edit: () => setTyping('edit') }}
            player={() => <div className="size-full bg-lift-12" />}
            onBack={() => setLit(null)}
          />
        ) : null
      }
    />
  );
  return (
    <KeysProvider>
      <BodyBoard
        tab="cams"
        tabPanel={panel}
        tabScene={camsMapScene(data, lit)}
        aerial
        // A phone's console opens on the tab only where something in it is lit.
        {...(phone && {
          bare: true,
          lit: lit ?? 'camera:new',
          className: 'h-[52.75rem] w-[24.375rem]',
        })}
      />
    </KeysProvider>
  );
}

const meta = {
  title: 'Admin/Body/Lake cams',
  component: Board,
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta<typeof Board>;
export default meta;
type Story = StoryObj<typeof meta>;

const [BEACH, LIVE, DOWN] = MASCOMA_CAMS as [StaffCam, StaffCam, StaffCam];

/** Every camera and what skaters see of it; a press opens one. */
export const List: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Shaker Hill live/ }));
    await expect(await canvas.findByRole('heading', { name: 'Shaker Hill live' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: /Shaker Hill live/ })).toHaveFocus(),
    );
  },
};

export const OneCamera: Story = { args: { open: BEACH } };

/** Down since its owner asked: only their yes brings it back. */
export const TakenDown: Story = {
  args: { open: DOWN },
  play: async ({ canvas }) => {
    const off = await canvas.findByRole('button', { name: /It’s off/ });
    const foot = off.closest('[data-slot=inset-card-foot]') as HTMLElement;
    const pad = Number.parseFloat(getComputedStyle(foot).paddingRight);
    await expect(off.getBoundingClientRect().right).toBeLessThanOrEqual(
      foot.getBoundingClientRect().right - pad + 0.5,
    );
    await userEvent.click(await canvas.findByRole('button', { name: /Bring it back/ }));
    const ask = await screen.findByRole('alertdialog');
    await expect(ask).toHaveTextContent('Only its owner’s yes does this.');
  },
};

export const Adding: Story = {
  args: { form: 'add' },
  play: async ({ canvas }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Address' }),
      'https://www.youtube.com/watch?v=aaaaaaaaaaa',
    );
    await expect(canvas.getByRole('radio', { name: 'A YouTube stream' })).toBeChecked();
    await expect(canvas.getByRole('textbox', { name: 'Channel' })).toBeVisible();
  },
};

export const Editing: Story = { args: { open: BEACH, form: 'edit' } };

/** A phone's width: the tab is the whole page, and nothing runs off it. */
export const OnAPhone: Story = {
  args: { open: LIVE, phone: true },
  play: async ({ canvasElement, canvas }) => {
    await canvas.findByRole('heading', { name: 'Shaker Hill live' });
    const card = canvasElement.querySelector<HTMLElement>('[data-slot=cam-card]');
    if (card === null) throw new Error('no card');
    await expectControlsInside(canvasElement, card);
  },
};
export const AddingOnAPhone: Story = {
  args: { form: 'add', phone: true },
  play: async (context) => {
    await Adding.play?.(context);
    const form = context.canvasElement.querySelector<HTMLElement>('[data-slot=cam-form]');
    if (form === null) throw new Error('no form');
    await expectControlsInside(context.canvasElement, form);
  },
};
