import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakes, resetFakes } from '../testMocks';
import { convexWithActions, panelRouter, polyfillAnimate } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);

import { InsetCard, PanelColumn } from './InsetCard';
import { ReportGone } from './ReportGone';

polyfillAnimate();
beforeEach(resetFakes);

const TODAY = 'This report may have been removed, or it isn’t visible to you.';
const as = (role: string) =>
  fakes.queries.set('profiles:current', { _id: 'me', status: 'active', role });
const draw = () =>
  render(
    <PanelColumn>
      <InsetCard backTo="Explore" onClose={() => {}} returnKey="report:r1" label="Report">
        <ReportGone reportId="r1" />
      </InsetCard>
    </PanelColumn>,
  );
const asked = () => fakes.calls.some((call) => call.name === 'moderation:reportTakedown');

describe('a report that isn’t there', () => {
  it('reads as ever to a skater, and nothing more is asked', async () => {
    as('member');
    fakes.queries.set('moderation:reportTakedown', { status: 'hidden', by: null, authorId: 'u1' });
    draw();
    expect(await screen.findByText(TODAY)).toBeInTheDocument();
    expect(asked()).toBe(false);
  });

  it('reads as ever to staff when nobody took it down', async () => {
    as('moderator');
    fakes.queries.set('moderation:reportTakedown', null);
    draw();
    expect(await screen.findByText(TODAY)).toBeInTheDocument();
  });

  it('never says it may have been removed while staff are still being told', async () => {
    as('moderator');
    draw();
    await screen.findByRole('dialog');
    expect(document.querySelector('[data-slot="panel-loading"]')).not.toBeNull();
    expect(screen.queryByText(TODAY)).toBeNull();
  });

  it.each([
    ['hidden', { me: true, displayName: 'Sam' }, 'You hid this report'],
    ['removed', { me: true, displayName: 'Sam' }, 'You removed this report'],
    ['hidden', { me: false, displayName: 'Jo' }, 'Jo hid this report'],
    ['removed', null, 'This report was removed'],
  ])('tells staff it is %s, by whom, and where to restore it', async (status, by, title) => {
    as('moderator');
    fakes.queries.set('moderation:reportTakedown', { status, by, authorId: 'u1' });
    draw();
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.queryByText(TODAY)).toBeNull();
    expect(screen.getByText('Open its author’s page').closest('a')).toHaveAttribute(
      'href',
      '/admin/people/u1',
    );
  });
});
