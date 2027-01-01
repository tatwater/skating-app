import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakes, resetFakes } from '../testMocks';
import { convexWithActions } from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);

import { OwnCommentTakedowns } from './OwnTakedowns';

beforeEach(resetFakes);

const NOW = Date.UTC(2027, 0, 4, 17);

describe('somebody’s own comments a moderator took down', () => {
  it('draws nothing when there are none, or before it is known', () => {
    const { container, rerender } = render(<OwnCommentTakedowns reportId="r1" now={NOW} />);
    expect(container).toBeEmptyDOMElement();
    fakes.queries.set('moderation:ownCommentTakedowns', []);
    rerender(<OwnCommentTakedowns reportId="r1" now={NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('draws nothing, and leaves the report standing, on a server that hasn’t got the read yet', () => {
    fakes.queries.set('moderation:ownCommentTakedowns', new Error('no such function'));
    const { container } = render(<OwnCommentTakedowns reportId="r1" now={NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says what happened to each, with the words of a hidden one', () => {
    fakes.queries.set('moderation:ownCommentTakedowns', [
      { id: 'c2', status: 'removed', body: null, createdAt: NOW },
      { id: 'c1', status: 'hidden', body: 'Went round the point', createdAt: NOW },
    ]);
    render(<OwnCommentTakedowns reportId="r1" now={NOW} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'A moderator removed your comment from today. Only the moderators can see it now.',
      'A moderator hid your comment from today. Only you and the moderators can see it.Went round the point',
    ]);
  });
});
