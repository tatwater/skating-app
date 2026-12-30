/** The browser every part of the lab uses: which device it is, what it may reach, and what it is told of place. */

import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { resolverRules } from './hosts';

export interface BrowserOrder {
  viewport: 'phone' | 'desktop';
  geo: { latitude: number; longitude: number } | null;
  scheme: 'light' | 'dark';
}

export const SIZE = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };

export const phoneAgent = (major: string) =>
  `Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`;

export async function open(order: BrowserOrder) {
  const browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      `--host-resolver-rules=${resolverRules()}`,
      // A run's window is never in front; nothing in it may be slowed for that.
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
    ],
  });
  const phone = order.viewport === 'phone';
  const context = await browser.newContext({
    viewport: SIZE[order.viewport],
    screen: SIZE[order.viewport],
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
    ...(phone ? { userAgent: phoneAgent(browser.version().split('.')[0] ?? '140') } : {}),
    colorScheme: order.scheme,
    locale: 'en-US',
    timezoneId: 'America/New_York',
    ...(order.geo ? { geolocation: { ...order.geo, accuracy: 12 } } : {}),
    // Granted where a place was given; an empty list is a refusal, never a prompt left hanging.
    permissions: order.geo ? ['geolocation'] : [],
  });
  await context.addInitScript({ path: fileURLToPath(new URL('./instrument.js', import.meta.url)) });
  return { browser, context };
}
