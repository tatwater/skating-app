import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { InspectorProvider } from '../../../inspector/inspectorContext';
import { type BayDecision, BaysInspector } from './BaysInspector';
import { BAYS_NOW, HEBRON, HEBRON_PARENTS } from './baysFixtures';
import type { BaysItem } from './baysModel';

/**
 * *Not a bay ▾* draws its pick against the class the body had when the menu opened (`shown`), so a
 * Body console reclass that lands while it is open is refused by the write, never written over.
 */

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () =>
      ({
        cancel() {},
        pause() {},
        play() {},
        currentTime: 0,
        finished: Promise.resolve(),
      }) as unknown as Animation,
  });
  stubJsdomAnimations();
});

function Pane({
  item,
  onDecide,
}: {
  item: BaysItem;
  onDecide: (d: BayDecision) => Promise<boolean>;
}) {
  const pane = useRef<HTMLElement | null>(null);
  return (
    <section ref={pane} tabIndex={-1}>
      <InspectorProvider value={{ pane, decidedOnOpen: false, now: BAYS_NOW }}>
        <BaysInspector
          item={item}
          locked={null}
          now={BAYS_NOW}
          parents={HEBRON_PARENTS}
          map={() => null}
          bodyLink={<a href="/admin/body/wbhebronbay?tab=names">x</a>}
          onDecide={onDecide}
          pending={null}
          pane={pane}
          timeZone="America/New_York"
        />
      </InspectorProvider>
    </section>
  );
}

describe('Not a bay', () => {
  it('sends the class its menu opened on, even once the body is reclassed under it', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn(async () => true);
    const { rerender } = render(<Pane item={HEBRON} onDecide={onDecide} />);
    await user.click(screen.getByRole('button', { name: /Not a bay/ }));
    // The menu opens a frame later: the reclass lands once it is open.
    await screen.findByRole('menuitem', { name: 'Lake or pond' });
    const reclassed = { ...HEBRON, body: { ...HEBRON.body, cls: 'wetland' } } as BaysItem;
    rerender(<Pane item={reclassed} onDecide={onDecide} />);
    await user.click(await screen.findByRole('menuitem', { name: 'Lake or pond' }));
    expect(onDecide).toHaveBeenCalledWith({
      verb: 'notABay',
      bodyClass: 'lakePond',
      shown: 'bay',
      evidence: 'outline:hebron-bay',
    });
  });

  it('draws a menu opened after the reclass on the class the body has then', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn(async () => true);
    const { rerender } = render(<Pane item={HEBRON} onDecide={onDecide} />);
    const reclassed = { ...HEBRON, body: { ...HEBRON.body, cls: 'wetland' } } as BaysItem;
    rerender(<Pane item={reclassed} onDecide={onDecide} />);
    await user.click(screen.getByRole('button', { name: /Not a bay/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Lake or pond' }));
    expect(onDecide).toHaveBeenCalledWith({
      verb: 'notABay',
      bodyClass: 'lakePond',
      shown: 'wetland',
      evidence: 'outline:hebron-bay',
    });
  });
});
