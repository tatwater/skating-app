import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** The lake cams tab, wired: what each button sends, where adding leads, and what a refusal leaves open. */

const m = vi.hoisted(() => ({
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  calls: [] as [string, Record<string, unknown>][],
  refuse: null as string | null,
  hold: null as Promise<void> | null,
  can: true,
  announce: vi.fn(async () => {}),
  toasts: [] as { title: string; description?: string }[],
  went: [] as unknown[],
}));
vi.mock('convex/react', () => ({
  useQueries: (
    queries: Record<
      string,
      { query: Parameters<typeof getFunctionName>[0]; args: Record<string, unknown> }
    >,
  ) =>
    Object.fromEntries(
      Object.entries(queries).map(([k, q]) => [k, m.answers[getFunctionName(q.query)]?.(q.args)]),
    ),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: never) => {
    m.calls.push([getFunctionName(ref), args]);
    await m.hold;
    if (m.refuse !== null) throw new ConvexError(m.refuse);
    return getFunctionName(ref) === 'lakeCamsStaff:add' ? { cameraId: 'new1' } : null;
  },
}));
vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: () => m.can }) }));
vi.mock('@/components/admin/shell/undo', () => ({ useUndo: () => ({ announce: m.announce }) }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: (t: never) => m.toasts.push(t),
}));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => (to: unknown) => m.went.push(to),
  Link: ({ to, search, ...rest }: { to: string; search: Record<string, string> }) => (
    <a href={`${to}?${new URLSearchParams(search)}`} {...rest} />
  ),
}));

import type { ReactNode } from 'react';
import { KeysProvider } from '@/lib/keys';
import { CAM_NOW, LAKE_ID, staffCam } from '../../../cams/camFixtures';
import type { StaffCam } from '../../../cams/camTypes';
import { resetConsoleReads } from '../../../reads/consoleReads';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import { dayMonthYear } from '../../../shell/timeWords';
import { stubJsdomAnimations } from '../jsdomStubs';
import { CAMS_TAB, CamsTab } from './CamsTab';
import { BEACH, DOWN, HIDDEN, LINK, LIVE, MASCOMA_CAMS } from './camsFixtures';
import { camLit, troubleDetail } from './camsModel';

beforeAll(stubJsdomAnimations);

let lit: string | null;
let cams: StaffCam[];
let draw: () => void;
beforeEach(() => {
  resetConsoleReads();
  m.calls.length = 0;
  m.toasts.length = 0;
  m.went.length = 0;
  m.refuse = null;
  m.hold = null;
  m.can = true;
  m.announce.mockClear();
  lit = null;
  cams = [...MASCOMA_CAMS, LINK];
  m.answers = {
    'lakeCamsStaff:listForBody': () => ({ cams, servedAt: CAM_NOW }),
    'lakeCamsStaff:get': ({ cameraId }) => cams.find((c) => c._id === cameraId) ?? null,
    'waterBodies:searchByName': () => [
      { waterBodyId: LAKE_ID, name: 'Mascoma Lake', states: ['NH'] },
      { waterBodyId: 'other', name: 'Crystal Lake', states: ['NH'] },
    ],
  };
});

function open(at: StaffCam | null = null) {
  lit = at === null ? null : camLit(at._id);
  const ui = (): ReactNode => (
    <KeysProvider>
      <CamsTab
        bodyId={LAKE_ID}
        lit={lit}
        onLitChange={(next) => {
          lit = next;
          draw();
        }}
      />
    </KeysProvider>
  );
  const { rerender } = render(ui());
  draw = () => act(() => rerender(ui()));
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (name: string) =>
  m.calls.filter(([n]) => n === `lakeCamsStaff:${name}`).map(([, a]) => a);

describe('the list', () => {
  it('has every camera, hidden ones too, and opens one and closes it again', async () => {
    open();
    const list = within(screen.getByRole('list', { name: 'Lake cams' }));
    expect(list.getAllByRole('button')).toHaveLength(5);
    expect(list.getByText('Skaters see nothing of it')).toBeInTheDocument();
    expect(list.getByText('Place not checked')).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: /Town beach camera/ }));
    expect(screen.getByRole('heading', { name: 'Town beach camera' })).toBeInTheDocument();
    fireEvent.click(button(/Back to lake cams/));
    expect(screen.queryByRole('heading', { name: 'Town beach camera' })).toBeNull();
    expect(button(/Town beach camera/)).toHaveFocus();
  });

  it('holds its place, and says when it couldn’t be read', () => {
    m.answers['lakeCamsStaff:listForBody'] = () => undefined;
    open();
    expect(screen.queryByRole('list')).toBeNull();
    m.answers['lakeCamsStaff:listForBody'] = () => FAILED_READ;
    draw();
    expect(screen.getByText(/Couldn’t read this lake’s cameras/)).toBeInTheDocument();
  });

  it('only shows things to a viewer who can’t change them', () => {
    m.can = false;
    open(BEACH);
    for (const name of [/Add a camera/, /^Edit/, /^Remove/, /Take it down/, /Hide it/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('gives the map the same cameras', () => {
    expect(CAMS_TAB.map?.describe({ cams, servedAt: CAM_NOW }, null).items).toHaveLength(3);
  });
});

describe('adding one', () => {
  const fill = () => {
    fireEvent.click(button(/Add a camera/));
    type('Address', 'example.com/cam.jpg');
    type('Name', 'Dock');
    fireEvent.click(screen.getByRole('radio', { name: 'We looked and found nothing against it' }));
  };

  it('sends what was typed, then goes straight to placing it', async () => {
    open();
    fill();
    fireEvent.click(button(/Add it/));
    await waitFor(() => expect(m.went).toHaveLength(1));
    expect(sent('add')[0]).toMatchObject({
      waterBodyId: LAKE_ID,
      name: 'Dock',
      source: { kind: 'still', from: 'address', url: 'https://example.com/cam.jpg' },
      permission: { basis: 'none_found_against' },
    });
    expect(m.went[0]).toMatchObject({
      to: '/admin/corpus',
      search: {
        lane: 'camera-places',
        item: 'new1',
        from: `/admin/body/${LAKE_ID}?tab=cams&lit=camera%3Anew1`,
      },
    });
    expect(m.announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Added · Dock',
        target: { targetType: 'lakeCam', targetId: 'new1' },
      }),
    );
  });

  it('asks for no place for one at somebody’s home', async () => {
    open();
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: /somebody’s home/ }));
    fireEvent.click(button(/Add it/));
    await waitFor(() => expect(lit).toBe('camera:new1'));
    expect(m.went).toHaveLength(0);
    expect(sent('add')[0]).toMatchObject({ privateHome: true });
  });

  it('leads nowhere for somebody who went back while it was being added', async () => {
    let land = () => {};
    m.hold = new Promise<void>((done) => {
      land = done;
    });
    open();
    fill();
    fireEvent.click(button(/Add it/));
    fireEvent.click(button(/Back to lake cams/));
    await act(async () => land());
    await waitFor(() => expect(m.announce).toHaveBeenCalled());
    expect(m.went).toHaveLength(0);
  });

  it('keeps what was typed when it’s refused', async () => {
    m.refuse = 'We already have that camera: Beach.';
    open();
    fill();
    fireEvent.click(button(/Add it/));
    await waitFor(() => expect(m.toasts).toHaveLength(1));
    expect(m.toasts[0]?.description).toContain('We already have that camera');
    expect(screen.getByLabelText('Name')).toHaveValue('Dock');
  });

  it('says what’s missing and sends nothing until it’s there, by button or key', () => {
    open();
    fireEvent.click(button(/Add a camera/));
    expect(screen.getByText('Paste its address')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter', metaKey: true });
    expect(sent('add')).toHaveLength(0);
    // Esc leaves the field and keeps the form; outside a field it goes back.
    const name = screen.getByLabelText('Name');
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name).not.toHaveFocus();
    fireEvent.keyDown(button(/Back to lake cams/), { key: 'Escape' });
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('asks a stream for its channel and its words', async () => {
    open();
    fireEvent.click(button(/Add a camera/));
    type('Address', 'https://youtu.be/aaaaaaaaaaa');
    type('Channel', 'UC0000000000000000000000');
    fireEvent.click(screen.getByRole('checkbox', { name: /only stream/ }));
    type('Name', 'Live');
    fireEvent.click(screen.getByRole('radio', { name: 'The owner said yes' }));
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(sent('add')).toHaveLength(1));
    expect(sent('add')[0]).toMatchObject({
      source: {
        kind: 'youtube',
        channelId: 'UC0000000000000000000000',
        matchWords: [],
        onlyStream: true,
      },
    });
  });
});

describe('a picture’s address', () => {
  it('can be said to be something else, or off limits to fetch', async () => {
    open();
    fireEvent.click(button(/Add a camera/));
    type('Address', 'https://example.com/view');
    fireEvent.click(screen.getByRole('radio', { name: 'A picture that keeps changing' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /robots.txt/ }));
    type('Name', 'Pier');
    fireEvent.click(screen.getByRole('radio', { name: 'We may only link to it' }));
    fireEvent.click(button(/Add it/));
    await waitFor(() => expect(sent('add')).toHaveLength(1));
    expect(sent('add')[0]).toMatchObject({
      source: { kind: 'still', robotsDisallowed: true },
      permission: { basis: 'link_only' },
    });
  });
});

describe('editing one', () => {
  it('sends only what changed', async () => {
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    type('Owner', 'The town');
    fireEvent.click(screen.getByRole('checkbox', { name: /hard to see/ }));
    type('Still to settle', 'Who mows the bank');
    type('Notes', 'Ring them in May');
    type('Looked on', '2026-12-29');
    fireEvent.click(button(/^Save/));
    await waitFor(() => expect(sent('edit')).toHaveLength(1));
    expect(sent('edit')[0]).toEqual({
      cameraId: BEACH._id,
      ownerName: 'The town',
      weakView: true,
      toConfirm: 'Who mows the bank',
      notes: 'Ring them in May',
      permission: {
        ...BEACH.camera.permission,
        lookedAt: new Date(2026, 11, 29, 12).getTime(),
      },
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull());
  });

  it('sets a picture camera to its newest only and back, and asks it of no stream', async () => {
    open(BEACH);
    expect(screen.getByText('31 earlier pictures, from the last day')).toBeInTheDocument();
    fireEvent.click(button(/^Edit/));
    fireEvent.click(screen.getByRole('checkbox', { name: /Show only its newest picture/ }));
    fireEvent.click(button(/^Save/));
    await waitFor(() => expect(sent('edit')).toEqual([{ cameraId: BEACH._id, newestOnly: true }]));
    cleanup();

    const only = { ...BEACH, camera: { ...BEACH.camera, newestOnly: true } };
    cams = [only];
    open(only);
    expect(screen.getByText('Its newest picture only')).toBeInTheDocument();
    fireEvent.click(button(/^Edit/));
    fireEvent.click(screen.getByRole('checkbox', { name: /Show only its newest picture/ }));
    fireEvent.click(button(/^Save/));
    await waitFor(() =>
      expect(sent('edit').at(-1)).toEqual({ cameraId: BEACH._id, newestOnly: null }),
    );
    cleanup();

    cams = [LIVE];
    open(LIVE);
    fireEvent.click(button(/^Edit/));
    expect(screen.queryByRole('checkbox', { name: /newest picture/ })).toBeNull();
  });

  it('clears why we don’t link to a page, and asks it of no other camera', async () => {
    const warned = { ...BEACH, camera: { ...BEACH.camera, noLink: 'A bad certificate' } };
    cams = [warned];
    open(warned);
    fireEvent.click(button(/^Edit/));
    type('Why we don’t link to their page', ' ');
    fireEvent.click(button(/^Save/));
    await waitFor(() => expect(sent('edit')).toEqual([{ cameraId: BEACH._id, noLink: null }]));
    cleanup();
    cams = [BEACH];
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    expect(screen.queryByLabelText('Why we don’t link to their page')).toBeNull();
  });

  it('sends nothing when nothing changed', () => {
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    fireEvent.click(button(/^Save/));
    expect(sent('edit')).toHaveLength(0);
    expect(button(/^Edit/)).toBeInTheDocument();
  });

  it('goes back without saving', () => {
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    type('Name', 'Other');
    fireEvent.click(button(/Back to the camera/));
    expect(button(/^Edit/)).toBeInTheDocument();
    expect(m.calls).toHaveLength(0);
  });

  it('moves one to the lake it’s really on', async () => {
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'crystal' } });
    const hit = await screen.findByRole('button', { name: /Crystal Lake/ });
    expect(screen.queryByRole('button', { name: /Mascoma Lake/ })).toBeNull();
    fireEvent.click(hit);
    fireEvent.click(hit);
    expect(screen.queryByText(/It moves to/)).toBeNull();
    fireEvent.click(hit);
    expect(screen.getByText('It moves to Crystal Lake')).toBeInTheDocument();
    expect(m.calls).toHaveLength(0);
    // What else was typed goes with it.
    type('Name', 'Crystal dock');
    fireEvent.click(button(/^Save/));
    await waitFor(() =>
      expect(sent('edit')).toEqual([
        { cameraId: BEACH._id, name: 'Crystal dock', waterBodyId: 'other' },
      ]),
    );
  });

  it('leaves alone what a colleague changed while it was open', async () => {
    open(BEACH);
    fireEvent.click(button(/^Edit/));
    cams = [{ ...BEACH, camera: { ...BEACH.camera, ownerName: 'The yacht club' } }];
    draw();
    type('Notes', 'Ring them in May');
    fireEvent.click(button(/^Save/));
    await waitFor(() =>
      expect(sent('edit')).toEqual([{ cameraId: BEACH._id, notes: 'Ring them in May' }]),
    );
  });

  it('won’t save with a title word half typed', () => {
    open(LIVE);
    fireEvent.click(button(/^Edit/));
    type('Words its title always has', 'north');
    expect(screen.getByText('Add “north” or clear it')).toBeInTheDocument();
    expect(button(/^Save/)).toBeDisabled();
  });

  it('leaves a feed’s own camera id alone', () => {
    const feed = staffCam({
      source: { kind: 'still', from: 'vermont_roads', netId: 'vt', id: '4' },
    });
    cams = [feed];
    open(feed);
    fireEvent.click(button(/^Edit/));
    expect(screen.queryByText('Where it is online')).toBeNull();
    expect(screen.getByLabelText('The owner’s page')).toBeInTheDocument();
  });
});

describe('its keys', () => {
  const press = (key: string) => fireEvent.keyDown(button(/Back to lake cams/), { key });

  it('edits with E, and asks before removing with R', async () => {
    open(BEACH);
    press('r');
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    press('e');
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(m.calls).toHaveLength(0);
  });

  it('stops hiding with U, says a link is off with O, and asks for the owner’s yes with B', async () => {
    open(HIDDEN);
    press('u');
    await waitFor(() => expect(sent('unhide')).toHaveLength(1));
    lit = camLit(LINK._id);
    draw();
    await waitFor(() => expect(button(/It’s off/)).toBeEnabled());
    press('o');
    await waitFor(() => expect(sent('sayOff')).toHaveLength(1));
    lit = camLit(DOWN._id);
    draw();
    press('b');
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(sent('restore')).toHaveLength(0);
  });

  it('does nothing for a key whose button isn’t there', () => {
    open(BEACH);
    for (const key of ['b', 'u', 'o']) press(key);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(m.calls).toHaveLength(0);
  });
});

describe('down, hidden, off and gone', () => {
  it('says who took one down and why, and brings it back only on the owner’s yes', async () => {
    open(DOWN);
    expect(screen.getByText('The owner asked')).toBeInTheDocument();
    expect(
      screen.getByText(`${dayMonthYear(DOWN.camera.ownerNo?.at ?? 0)}, by Jo Marsh`),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    fireEvent.click(button(/Bring it back/));
    const ask = within(await screen.findByRole('alertdialog'));
    type('They said yes on', '2026-12-31');
    fireEvent.change(ask.getByPlaceholderText(/./) ?? ask.getAllByRole('textbox')[0], {
      target: { value: 'They wrote back' },
    });
    fireEvent.click(ask.getByRole('button', { name: /Bring it back/ }));
    await waitFor(() =>
      expect(sent('restore')).toEqual([
        {
          cameraId: DOWN._id,
          ownersYes: { note: 'They wrote back', at: new Date(2026, 11, 31, 12).getTime() },
        },
      ]),
    );
  });

  it('stops hiding one', async () => {
    open(HIDDEN);
    expect(screen.getByText('It shows somebody’s home')).toBeInTheDocument();
    fireEvent.click(button(/Unhide it/));
    await waitFor(() => expect(sent('unhide')).toEqual([{ cameraId: HIDDEN._id }]));
  });

  it('says a link is off, and on again', async () => {
    open(LINK);
    fireEvent.click(button(/It’s off/));
    await waitFor(() => expect(sent('sayOff')).toEqual([{ cameraId: LINK._id }]));
    cams = [{ ...LINK, camera: { ...LINK.camera, saidOff: { at: CAM_NOW } } }];
    draw();
    expect(screen.getByText(`${dayMonthYear(CAM_NOW)}, by staff`)).toBeInTheDocument();
    expect(screen.queryByText('One says it’s back')).toBeNull();
    cams = cams.map((cam) => ({ ...cam, saysBack: true }));
    draw();
    expect(screen.getByText('One says it’s back')).toBeInTheDocument();
    await waitFor(() => expect(button(/It’s on again/)).toBeEnabled());
    fireEvent.click(button(/It’s on again/));
    await waitFor(() => expect(sent('sayOn')).toHaveLength(1));
  });

  it('can say a taken-down one is off, and any that was said off is on again', async () => {
    open(DOWN);
    fireEvent.click(button(/It’s off/));
    await waitFor(() => expect(sent('sayOff')).toHaveLength(1));
    cams = [{ ...BEACH, camera: { ...BEACH.camera, saidOff: { at: CAM_NOW } } }];
    lit = camLit(BEACH._id);
    draw();
    fireEvent.click(button(/It’s on again/));
    await waitFor(() => expect(sent('sayOn')).toHaveLength(1));
  });

  it('removes one only on a second press', async () => {
    open(BEACH);
    fireEvent.click(button(/^Remove/));
    const ask = within(await screen.findByRole('alertdialog'));
    fireEvent.click(ask.getByRole('button', { name: /Remove it/ }));
    expect(sent('remove')).toHaveLength(0);
    await new Promise((done) => setTimeout(done, 20));
    fireEvent.click(ask.getByRole('button', { name: /Remove it/ }));
    await waitFor(() => expect(sent('remove')).toEqual([{ cameraId: BEACH._id }]));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});

describe('the card', () => {
  it('leads to its place on the map, and back here', () => {
    open(BEACH);
    const link = screen.getByRole('link', { name: /Check its place/ });
    const url = new URL(link.getAttribute('href') as string, 'https://x.invalid');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      lane: 'camera-places',
      item: BEACH._id,
      from: `/admin/body/${LAKE_ID}?tab=cams&lit=${encodeURIComponent(camLit(BEACH._id))}`,
    });
  });

  it('says what’s wrong, what’s to settle, and no place for one at a home', () => {
    const { pin: _p, direction: _d, permission: _q, ...bare } = BEACH.camera;
    cams = [
      {
        ...BEACH,
        openFlags: 2,
        troubles: [
          { trouble: 'stuck', startedAt: CAM_NOW },
          { trouble: 'dark', startedAt: 1, endedAt: 2 },
        ] as never,
        camera: { ...bare, privateHome: true, toConfirm: 'Is it theirs?', notes: 'Ask Jo' },
      },
    ];
    open(cams[0]);
    expect(screen.getByText(/keeps sending the same picture/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has come back/)).toBeNull();
    for (const words of [
      '2 open flags from skaters',
      'Is it theirs?',
      'Ask Jo',
      'Nobody has looked yet',
      'At somebody’s home, so it gets no pin',
    ]) {
      expect(screen.getByText(words)).toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: /place/i })).toBeNull();
  });

  it('says where an address went, as words and never a link, and when a certificate ends', () => {
    cams = [
      {
        ...BEACH,
        movedTo: 'https://new.example.com/cam.jpg',
        certificateEndsAt: CAM_NOW,
        troubles: [
          { trouble: 'address_moved', startedAt: 1 },
          { trouble: 'certificate', startedAt: 1 },
        ] as never,
      },
    ];
    open(cams[0]);
    expect(screen.getByText('https://new.example.com/cam.jpg').closest('a')).toBeNull();
    expect(screen.getByText(`Ran out on ${dayMonthYear(CAM_NOW)}`)).toBeInTheDocument();
    expect(
      troubleDetail({ ...BEACH, certificateEndsAt: CAM_NOW }, 'certificate', CAM_NOW - 1),
    ).toBe(`Good until ${dayMonthYear(CAM_NOW)}`);
  });

  it('waits for its camera, and says when it couldn’t be read', () => {
    m.answers['lakeCamsStaff:get'] = () => undefined;
    open(BEACH);
    expect(screen.getByLabelText('Loading the camera')).toBeInTheDocument();
    m.answers['lakeCamsStaff:get'] = () => FAILED_READ;
    draw();
    expect(screen.getByText('This camera couldn’t be read.')).toBeInTheDocument();
    fireEvent.click(button(/Back to lake cams/));
    expect(screen.queryByText('This camera couldn’t be read.')).toBeNull();
  });
});
