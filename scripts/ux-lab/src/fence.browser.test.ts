/** The one trip the fence lets through, with a stand-in for Clerk's host: nothing outside is reached. */

import type { Browser, BrowserContext, Page } from 'playwright';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { open } from './browser';
import { serveControl } from './control';
import { Fence } from './fence';

const CLERK = 'https://some-name-12.clerk.accounts.dev';

let browser: Browser;
let context: BrowserContext;
let page: Page;
let fence: Fence;
let home: string;
/** What was asked of the stand-in, by path. */
let asked: string[];

beforeEach(async () => {
  home = await serveControl();
  ({ browser, context } = await open({ viewport: 'desktop', geo: null, scheme: 'light' }));
  asked = [];
  await context.route(`${CLERK}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    // A page of its own that goes back by itself, where Clerk today answers with a bare redirect.
    return route.fulfill({
      contentType: 'text/html',
      body: `<p>One moment</p><script>setTimeout(() => location.replace('${home}/tab'), 500)</script>`,
    });
  });
  page = await context.newPage();
  fence = new Fence(context, home, async () => {});
  await fence.around(page);
  await page.goto(home);
});
afterEach(() => browser.close());

it('lets Clerk’s hop show a page and come back', async () => {
  await page.goto(`${CLERK}/v1/client/handshake?redirect_url=x`);
  await page.waitForURL(`${home}/tab`);
  expect(asked).toEqual(['/v1/client/handshake']);
  expect(fence.taken()).toEqual([]);
});

it('takes in a tab of the app’s that goes by way of it', async () => {
  await context.route(`${home}/hop`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>location.replace('${CLERK}/v1/client/touch')</script>`,
    }),
  );
  const opened = context.waitForEvent('page');
  await page.evaluate(`void window.open('/hop')`);
  const tab = await opened;
  await tab.waitForURL(`${home}/tab`);
  await fence.quiet();
  expect(tab.isClosed()).toBe(false);
  expect(fence.taken()).toEqual([]);
});

it('goes to no other page of Clerk’s', async () => {
  await expect(page.goto(`${CLERK}/sign-in`)).rejects.toThrow(/ERR_ABORTED/);
  expect(page.url()).toBe(`${home}/`);
  expect(asked).toEqual([]);
  expect(fence.taken()).toEqual([{ to: `${new URL(CLERK).host}/sign-in`, did: 'kept' }]);
});
