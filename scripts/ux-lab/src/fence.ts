/**
 * Keeps the lab's browser on the app. A tester's blind tap has twice opened an outside sign-in, and the
 * text meant for the app was typed into it, so three things now stand in the way, each on its own:
 *
 * - a page sent somewhere else is refused before the request goes out, and stays where it was; a tab or
 *   popup opened for somewhere else is closed (here);
 * - no step that touches a page is done while the page in front isn't the app's (`daemon.ts`);
 * - the sign-in and photo-picker hosts the app knows don't resolve at all (`hosts.ts`).
 *
 * What is the app and what isn't is `outside.ts`. Only whole pages and frames are watched, through
 * Chrome's own protocol: Playwright's routing would switch the browser's cache off for everything.
 */

import type { BrowserContext, CDPSession, Page } from 'playwright';
import {
  type Attempt,
  frameMayShow,
  pageMayGo,
  passesThrough,
  placeOf,
  shownPlace,
} from './outside';
import { shownRequest } from './redact';

/** A window opened blank gets this long to say where it is going; the app opens one for no other end. */
const BLANK_MS = 2_000;
/**
 * How long a window Chrome was asked for is waited for. It is heard of only once its first page has
 * answered, and somebody else's can take its time; any other that isn't there by then never comes.
 */
const OUTSIDE_SHOW_MS = 10_000;
const NO_SHOW_MS = 3_000;
/** The most a step waits for all of that. Whatever is later is the next step's to tell. */
const QUIET_CAP_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Fence {
  private left: Attempt[] = [];
  /** Frames refused inside the app's own page: told as failed requests, not as leaving. */
  private frames: string[] = [];
  /** Windows not yet known to be the app's, and pages being closed or turned back. */
  private going = new Set<Promise<void>>();
  private shutting = new WeakSet<Page>();
  /** What Chrome was asked to open, oldest first: a page that never loads can't say itself. */
  private asked: { url: string; at: number }[] = [];
  private main: Page | null = null;

  constructor(
    private context: BrowserContext,
    private home: string,
    /** Takes in a new tab that is the app's own. */
    private admit: (page: Page) => Promise<void>,
  ) {}

  /** Watches the app's page, and everything opened from now on. */
  async around(main: Page): Promise<void> {
    this.main = main;
    await this.keep(main);
    this.context.on('page', (page) => {
      // It throws for a tab that went while it was looked at, or that can't be watched: neither stays.
      this.waitFor(this.judge(page).catch(() => page.close().catch(() => {})));
    });
  }

  private waitFor(work: Promise<void>): void {
    this.going.add(work);
    void work.finally(() => this.going.delete(work));
  }

  /** Waits until every window opened so far has been taken in or closed. */
  async quiet(): Promise<void> {
    const until = Date.now() + QUIET_CAP_MS;
    while (Date.now() < until) {
      this.asked = this.asked.filter(({ url, at }) => {
        const outside = placeOf(url, this.home) === 'outside';
        return Date.now() - at < (outside ? OUTSIDE_SHOW_MS : NO_SHOW_MS);
      });
      if (this.going.size === 0 && this.asked.length === 0) return;
      await sleep(20);
    }
  }

  /** The tries at leaving since this was last asked. */
  taken = (): Attempt[] => this.left.splice(0);
  framesRefused = (): string[] => this.frames.splice(0);

  private async judge(page: Page): Promise<void> {
    const asked = this.asked.shift()?.url;
    // On Clerk's hop it is still on its way, as a blank one is.
    const there = () => (passesThrough(page.url()) ? 'blank' : placeOf(page.url(), this.home));
    // Blank so far, but asked for an address of the app's: it is only slow.
    const ours = () =>
      there() === 'app' ||
      (there() === 'blank' && asked !== undefined && placeOf(asked, this.home) === 'app');
    if (!ours() && (there() !== 'blank' || (asked && placeOf(asked, this.home) === 'outside'))) {
      return this.shut(page, there() === 'outside' ? page.url() : asked);
    }
    await this.keep(page);
    const until = Date.now() + BLANK_MS;
    const undecided = () => there() === 'blank' && !page.isClosed() && !this.shutting.has(page);
    while (!ours() && undecided() && Date.now() < until) await sleep(20);
    if (page.isClosed() || this.shutting.has(page)) return;
    if (!ours()) return this.shut(page, page.url());
    await this.admit(page);
  }

  private async keep(page: Page): Promise<void> {
    const cdp = await this.context.newCDPSession(page);
    await cdp.send('Page.enable');
    cdp.on('Page.windowOpen', ({ url }) => this.asked.push({ url, at: Date.now() }));
    const { frameTree } = await cdp.send('Page.getFrameTree');
    cdp.on('Fetch.requestPaused', ({ requestId, request, frameId }) => {
      void this.pass(page, cdp, requestId, request.url, frameId === frameTree.frame.id);
    });
    // Each hop of a redirect is asked about again. Files the page fetches aren't: the cache stays on.
    await cdp.send('Fetch.enable', {
      patterns: [{ resourceType: 'Document', requestStage: 'Request' }],
    });
    // And if one gets by, it doesn't stay. Clerk's hop may show a page of its own before it comes back;
    // no step can touch it meanwhile (`needsTheApp`).
    page.on('framenavigated', (frame) => {
      const place = placeOf(page.url(), this.home);
      if (frame === page.mainFrame() && place === 'outside' && !passesThrough(page.url())) {
        this.waitFor(this.turnBack(page));
      }
    });
  }

  private async pass(page: Page, cdp: CDPSession, requestId: string, url: string, whole: boolean) {
    if (whole ? pageMayGo(url, this.home) : frameMayShow(url, this.home)) {
      await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
      return;
    }
    if (!whole) this.frames.push(`refused by the lab, a frame of ${shownRequest(url)}`);
    else if (page !== this.main && placeOf(page.url(), this.home) !== 'app') {
      this.waitFor(this.shut(page, url));
    } else this.left.push({ to: shownPlace(url), did: 'kept' });
    // Aborted, a page stays as it was, with everything the person had entered.
    await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {});
  }

  private async shut(page: Page, url: string | undefined): Promise<void> {
    if (this.shutting.has(page) || page.isClosed()) return;
    this.shutting.add(page);
    this.left.push({ to: shownPlace(url), did: 'closed' });
    await page.close().catch(() => {});
  }

  private async turnBack(page: Page): Promise<void> {
    if (page !== this.main) return this.shut(page, page.url());
    this.left.push({ to: shownPlace(page.url()), did: 'kept' });
    await page.goBack({ waitUntil: 'commit', timeout: 5_000 }).catch(() => null);
    if (placeOf(page.url(), this.home) !== 'app') {
      await page.goto(this.home, { waitUntil: 'commit', timeout: 10_000 }).catch(() => null);
    }
  }
}
