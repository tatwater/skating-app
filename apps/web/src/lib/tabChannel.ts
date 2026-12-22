/** The slice of `BroadcastChannel` this app uses between its own tabs. Nothing is ever stored. */
export interface TabChannel {
  post: (message: unknown) => void;
  listen: (heard: (message: unknown) => void) => () => void;
  close: () => void;
}

/** This browser's channel `name` between tabs, or `null` where it has none. */
export function openTabChannel(name: string): TabChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(name);
  } catch {
    // A browser can refuse the channel (where this site's storage is blocked): it can't reach its
    // tabs, and says so — a tab listening, mounted under every page, never throws.
    return null;
  }
  return {
    post: (m) => channel.postMessage(m),
    listen: (heard) => {
      const on = (e: MessageEvent) => heard(e.data);
      channel.addEventListener('message', on);
      return () => channel.removeEventListener('message', on);
    },
    close: () => channel.close(),
  };
}
