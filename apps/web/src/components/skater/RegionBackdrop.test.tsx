import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';

import { RegionBackdrop } from './RegionBackdrop';

it('a picture that can’t be fetched shows nothing, not the browser’s broken one', () => {
  const { container } = render(<RegionBackdrop />);
  const [dark, light] = container.querySelectorAll('img');
  fireEvent.error(light as Element);
  expect(light).not.toBeVisible();
  expect(dark?.style.visibility).toBe('');
});
