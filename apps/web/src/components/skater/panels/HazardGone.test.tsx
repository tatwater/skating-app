import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakes, resetFakes } from '../testMocks';
import { convexWithActions, panelRouter, polyfillAnimate } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);

import { HazardGone } from './HazardGone';
import { InsetCard, PanelColumn } from './InsetCard';

polyfillAnimate();
beforeEach(resetFakes);

const as = (role: string) =>
  fakes.queries.set('profiles:current', { _id: 'me', status: 'active', role });
const told = (answer: unknown) => fakes.queries.set('moderation:hazardTakedown', answer);
const draw = () =>
  render(
    <PanelColumn>
      <InsetCard backTo="Explore" onClose={() => {}} returnKey="hazard:h1" label="Hazard">
        <HazardGone hazardId="h1" />
      </InsetCard>
    </PanelColumn>,
  );
const HIDDEN = { status: 'hidden', by: { me: true, displayName: 'Sam' }, authorId: 'u1' };

describe('a hazard that isn’t there', () => {
  it('reads as ever to a skater, who is never told a moderator hid it, and nothing more is asked', async () => {
    as('member');
    told(HIDDEN);
    draw();
    expect(await screen.findByRole('dialog', { name: 'Hazard not found' })).toBeInTheDocument();
    expect(fakes.calls.some((call) => call.name === 'moderation:hazardTakedown')).toBe(false);
  });

  it.each([
    [HIDDEN, 'You hid this hazard'],
    [{ ...HIDDEN, by: { me: false, displayName: 'Jo' } }, 'Jo hid this hazard'],
    [{ ...HIDDEN, status: 'removed', by: null }, 'This hazard was removed'],
  ])('tells staff who took it down, and where to restore it', async (answer, title) => {
    as('moderator');
    told(answer);
    draw();
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.getByText('Open its author’s page').closest('a')).toHaveAttribute(
      'href',
      '/admin/people/u1',
    );
  });

  it.each([
    ['nobody took it down', null],
    ['it can’t be read', new Error('no such function')],
  ])('reads as ever to staff when %s', async (_when, answer) => {
    as('moderator');
    told(answer);
    draw();
    expect(await screen.findByRole('dialog', { name: 'Hazard not found' })).toBeInTheDocument();
  });

  it('never says it wasn’t found while staff are still being told', async () => {
    as('moderator');
    draw();
    await screen.findByRole('dialog');
    expect(document.querySelector('[data-slot="panel-loading"]')).not.toBeNull();
    expect(screen.queryByText('Hazard not found')).toBeNull();
  });
});
