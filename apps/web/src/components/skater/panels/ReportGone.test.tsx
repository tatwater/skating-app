import { cleanup, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';
import { fakes, resetFakes } from '../testMocks';
import { convexWithActions, panelRouter, polyfillAnimate } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);

import { InsetCard, PanelColumn } from './InsetCard';
import { ReportGone } from './ReportGone';

polyfillAnimate();
pinBoardClock();
beforeEach(() => {
  resetFakes();
  fakes.queries.set('moderation:ownReportTakedown', null);
});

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

  it.each([
    ['staff are still being told', () => as('moderator')],
    ['it isn’t known who is staff', () => fakes.queries.delete('profiles:current')],
  ])('never says it may have been removed while %s', async (_when, set) => {
    set();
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

  it.each(['member', 'moderator'])(
    'reads as ever to a %s when neither can be read',
    async (role) => {
      as(role);
      fakes.queries.set('moderation:reportTakedown', new Error('no such function'));
      fakes.queries.set('moderation:ownReportTakedown', new Error('no such function'));
      draw();
      expect(await screen.findByText(TODAY)).toBeInTheDocument();
    },
  );

  const MINE = {
    status: 'hidden',
    title: 'Before the wind',
    notes: 'Glass to the island',
    lake: 'Lake Morey',
    skateEndTime: BOARD_NOON,
  };

  it.each(['member', 'moderator'])(
    'tells a %s who wrote it that it was hidden, with their copy, and not by whom',
    async (role) => {
      as(role);
      // Nothing is told the staffer who wrote it as staff.
      fakes.queries.set('moderation:reportTakedown', null);
      fakes.queries.set('moderation:ownReportTakedown', MINE);
      draw();
      expect(
        await screen.findByRole('dialog', { name: 'A moderator hid this report' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/Only you and the moderators can see it\./)).toBeInTheDocument();
      expect(screen.getByText('Lake Morey · Today')).toBeInTheDocument();
      expect(screen.getByText('Glass to the island')).toBeInTheDocument();
      expect(screen.queryByText(TODAY)).toBeNull();
    },
  );

  it('shows what they typed in the main box, and which words were the whole post’s', async () => {
    as('member');
    fakes.queries.set('moderation:reportTakedown', null);
    const post = { title: 'Two lakes', body: 'Gray ice past the point', several: true };
    fakes.queries.set('moderation:ownReportTakedown', { ...MINE, title: 'Two lakes', post });
    draw();
    expect(await screen.findByText('Gray ice past the point')).toBeInTheDocument();
    expect(screen.getAllByText('Two lakes')).toHaveLength(1);
    expect(screen.getByText('What you wrote for the whole post')).toBeInTheDocument();
    expect(screen.getByText('What you wrote for this one')).toBeInTheDocument();
    cleanup();
    fakes.queries.set('moderation:ownReportTakedown', {
      ...MINE,
      post: { ...post, several: false },
    });
    draw();
    expect(await screen.findByText('Gray ice past the point')).toBeInTheDocument();
    expect(screen.queryByText(/^What you wrote/)).toBeNull();
  });

  it('tells them it was removed, and that they can’t see it now', async () => {
    as('member');
    fakes.queries.set('moderation:ownReportTakedown', {
      ...MINE,
      status: 'removed',
      title: null,
      notes: null,
    });
    draw();
    expect(
      await screen.findByRole('dialog', { name: 'A moderator removed this report' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Only the moderators can see it now\./)).toBeInTheDocument();
  });
});
