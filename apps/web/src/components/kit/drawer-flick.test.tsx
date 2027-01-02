import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useWholeFlick } from './drawer-flick';

function Sheet() {
  const viewport = useRef<HTMLDivElement>(null);
  useWholeFlick(viewport);
  return (
    <>
      <div ref={viewport}>
        <p>In the sheet</p>
      </div>
      <p>On the map</p>
    </>
  );
}

interface At {
  x: number;
  y: number;
  id?: number;
}

/** A touch as a browser sends one: jsdom makes no `TouchEvent`. */
function touch(el: Element, type: string, ms: number, fingers: At[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = fingers.map(({ x, y, id = 0 }) => ({
    identifier: id,
    target: el,
    clientX: x,
    clientY: y,
  }));
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'timeStamp', { value: ms });
  el.dispatchEvent(event);
}

const heard: { x: number; y: number; at: number; cancelable: boolean }[] = [];
const hear = (event: Event) => {
  const [first] = (event as TouchEvent).touches;
  heard.push({
    x: first?.clientX ?? Number.NaN,
    y: first?.clientY ?? Number.NaN,
    at: event.timeStamp,
    cancelable: event.cancelable,
  });
};

const sheet = () => {
  heard.length = 0;
  document.addEventListener('touchmove', hear, true);
  const view = render(<Sheet />);
  return { ...view, inside: view.getByText('In the sheet'), outside: view.getByText('On the map') };
};

describe('a flick on a page too busy to hear its moves', () => {
  afterEach(() => document.removeEventListener('touchmove', hear, true));

  it('is heard from a little way along, and then whole', () => {
    const { inside } = sheet();
    touch(inside, 'touchstart', 1000, [{ x: 100, y: 400 }]);
    touch(inside, 'touchmove', 1060, [{ x: 100, y: 640 }]);
    expect(heard).toEqual([
      { x: 100, y: 412, at: 1003, cancelable: true },
      { x: 100, y: 640, at: 1060, cancelable: true },
    ]);
  });

  it('is only the first move’s: the rest are as they come', () => {
    const { inside } = sheet();
    touch(inside, 'touchstart', 0, [{ x: 100, y: 400 }]);
    touch(inside, 'touchmove', 10, [{ x: 100, y: 410 }]);
    touch(inside, 'touchmove', 90, [{ x: 100, y: 600 }]);
    expect(heard.map(({ y }) => y)).toEqual([410, 600]);
  });

  it('is nothing for two fingers, or for one that came down elsewhere', () => {
    const { inside, outside } = sheet();
    touch(inside, 'touchstart', 0, [{ x: 100, y: 400 }]);
    touch(inside, 'touchstart', 5, [
      { x: 100, y: 400 },
      { x: 200, y: 400, id: 1 },
    ]);
    touch(inside, 'touchmove', 60, [
      { x: 100, y: 500 },
      { x: 200, y: 300, id: 1 },
    ]);
    touch(outside, 'touchstart', 100, [{ x: 100, y: 400 }]);
    touch(outside, 'touchmove', 160, [{ x: 100, y: 600 }]);
    expect(heard.map(({ y }) => y)).toEqual([500, 600]);
  });

  it('is heard by nobody once the sheet has gone', () => {
    const { inside, unmount } = sheet();
    touch(inside, 'touchstart', 0, [{ x: 100, y: 400 }]);
    unmount();
    document.body.append(inside);
    touch(inside, 'touchmove', 60, [{ x: 100, y: 600 }]);
    expect(heard.map(({ y }) => y)).toEqual([600]);
    inside.remove();
  });
});
