import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTabChannel } from './tabChannel';

afterEach(() => vi.unstubAllGlobals());

/** A browser's `BroadcastChannel`, enough of it: every open channel of the name but the sender. */
class FakeChannel extends EventTarget {
  static open = new Set<FakeChannel>();
  constructor(readonly name: string) {
    super();
    FakeChannel.open.add(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.open) {
      if (c !== this && c.name === this.name)
        c.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
  close() {
    FakeChannel.open.delete(this);
  }
}

describe('openTabChannel', () => {
  it('carries a message to the other tabs on its name, until they stop', () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    const [a, b, elsewhere] = ['x', 'x', 'y'].map((n) => openTabChannel(n));
    const heard = vi.fn();
    const other = vi.fn();
    const stop = b?.listen(heard);
    elsewhere?.listen(other);
    a?.post('hello');
    expect(heard).toHaveBeenCalledExactlyOnceWith('hello');
    expect(other).not.toHaveBeenCalled();
    stop?.();
    a?.post('again');
    expect(heard).toHaveBeenCalledTimes(1);
    for (const c of [a, b, elsewhere]) c?.close();
    expect(FakeChannel.open.size).toBe(0);
  });

  it('is null in a browser without one, or that refuses one', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(openTabChannel('x')).toBeNull();
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('refused');
        }
      },
    );
    expect(openTabChannel('x')).toBeNull();
  });
});
