import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { loadPhotosAtOnce, photosIn } from '@/test/loadedPhotos';

import { YourBounties } from './YourBounties';

describe('YourBounties', () => {
  loadPhotosAtOnce();

  it('draws whoever answered by their photo, initials without one', () => {
    const { container } = render(
      <YourBounties
        open={[
          {
            id: 'b1',
            place: 'Smith Pond',
            posted: 'Posted today',
            meta: '',
            candidates: [
              { id: 'r1', name: 'Ana Morales', imageUrl: 'https://img/a.jpg', line: 'Today' },
              { id: 'r2', name: 'Pat Lacasse', line: 'Today' },
            ],
          },
        ]}
        past={[]}
        canceling={null}
        onReview={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(photosIn(container)).toEqual(['https://img/a.jpg', null]);
  });
});
