import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The older pages' lake search in its two components: what the keyboard may pick while it waits. */

const h = vi.hoisted(() => ({ go: vi.fn(), answers: {} as Record<string, unknown[]> }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => h.go }));
vi.mock('convex/react', () => ({
  useQuery: (_ref: unknown, args: 'skip' | { query: string }) =>
    args === 'skip' ? undefined : h.answers[args.query],
}));

const { LakeSearch } = await import('./LakeSearch');
const { BodyPicker } = await import('./sheet/BodyPicker');

const hit = (id: string, name: string) => ({
  kind: 'body',
  _id: id,
  waterBodyId: id,
  name,
  type: 'lakePond',
  centroid: { lat: 0, lng: 0 },
  bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
  states: ['NH'],
});

const box = () => screen.getByLabelText('Search lakes by name');
const type = (value: string) =>
  fireEvent.input(box(), { target: { value }, inputType: 'insertText' });
const press = (key: string) => fireEvent.keyDown(box(), { key });
const rest = () => act(async () => void (await vi.advanceTimersByTimeAsync(200)));

beforeEach(() => {
  vi.useFakeTimers();
  h.go.mockReset();
  h.answers = {
    mas: [hit('w1', 'Mascoma Lake'), hit('w2', 'Mascuppic Lake')],
    sunap: [hit('w3', 'Lake Sunapee'), hit('w4', 'Little Sunapee Lake')],
  };
});
afterEach(() => vi.useRealTimers());

const onPick = vi.fn();
const PLACES = [
  {
    name: 'the header’s search',
    draw: () => <LakeSearch />,
    took: () => h.go.mock.calls.map(([to]) => to.params.id),
  },
  {
    name: 'the older sheet’s lake picker',
    draw: () => <BodyPicker open onClose={() => {}} onPick={onPick} />,
    took: () => onPick.mock.calls.map(([body]) => body.waterBodyId),
  },
];

describe.each(PLACES)('$name', ({ draw, took }) => {
  beforeEach(() => onPick.mockReset());

  it('picks nothing from the last results with the keyboard, then picks from the new ones', async () => {
    render(draw());
    type('mas');
    await rest();
    type('sunap');
    press('ArrowDown');
    press('Enter');
    expect(took()).toEqual([]);
    await rest();
    press('ArrowDown');
    press('Enter');
    expect(took()).toEqual(['w3']);
  });

  it.each([
    ['before the server’s answer', 'mascom'],
    ['with one letter typed', 'm'],
  ])('keeps what was typed when Enter comes %s', async (_when, typed) => {
    render(draw());
    type(typed);
    await rest();
    press('Enter');
    expect(box()).toHaveValue(typed);
    expect(took()).toEqual([]);
  });

  it('keeps the results and what was typed when Enter comes with no row chosen', async () => {
    render(draw());
    type('mas');
    await rest();
    press('Enter');
    expect(box()).toHaveValue('mas');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(took()).toEqual([]);
    press('ArrowDown');
    press('Enter');
    expect(took()).toEqual(['w1']);
  });

  it('says there’s no such lake only about what’s in the field', async () => {
    h.answers.zzz = [];
    render(draw());
    type('zzz');
    await rest();
    expect(screen.getByText('No lakes found.')).toBeInTheDocument();
    press('Enter');
    expect(box()).toHaveValue('zzz');
    type('mas');
    expect(screen.queryByText('No lakes found.')).toBeNull();
    await rest();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('a press on a row still picks it', async () => {
    render(draw());
    type('mas');
    await rest();
    type('sunap');
    fireEvent.click(screen.getByRole('option', { name: /Mascuppic/ }));
    expect(took()).toEqual(['w2']);
  });
});
