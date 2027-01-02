/**
 * The eight lab accounts on dev's Clerk, and their way through the app's own first-run screens. Safe to run
 * again: an account that exists is kept, and one that has finished is only checked.
 */

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { KNOW_BEFORE_YOU_GO, knowBeforeYouGoAnswers, ONBOARDING_COPY } from '@skating/core';
import type { Page } from 'playwright';
import { open } from './browser';
import { createUser, findUser, signInTicket } from './clerk';
import { ACCOUNTS_FILE, baseUrl, type LabAccount, RUNS_DIR, readJson, writeJson } from './runs';

interface Cast {
  given: string;
  family: string;
  username: string;
  born: [month: string, day: string, year: string];
}

/** Invented people. Every username starts `uxlab`, so each one is findable and removable later. */
const CAST: readonly Cast[] = [
  { given: 'Maren', family: 'Tolliver', username: 'uxlab1_maren', born: ['March', '14', '1988'] },
  {
    given: 'Desmond',
    family: 'Achterberg',
    username: 'uxlab2_desmond',
    born: ['July', '2', '1961'],
  },
  { given: 'Priya', family: 'Wadekar', username: 'uxlab3_priya', born: ['November', '23', '1994'] },
  { given: 'Walter', family: 'Pelkey', username: 'uxlab4_walter', born: ['January', '9', '1953'] },
  { given: 'Ingrid', family: 'Sowell', username: 'uxlab5_ingrid', born: ['May', '30', '1979'] },
  {
    given: 'Tomas',
    family: 'Quillen',
    username: 'uxlab6_tomas',
    born: ['September', '17', '2001'],
  },
  { given: 'Noreen', family: 'Castellan', username: 'uxlab7_noreen', born: ['April', '6', '1970'] },
  { given: 'Jae', family: 'Whitcombe', username: 'uxlab8_jae', born: ['December', '11', '1998'] },
];

/**
 * An account's address: `UXLAB_ACCOUNT_EMAIL` with its number in place of `{n}`. A mail provider's test
 * inbox suits it: accepted, delivered to nobody, and never a bounce against our domain.
 */
function emailOf(lab: number): string {
  const pattern = process.env.UXLAB_ACCOUNT_EMAIL ?? '';
  if (!pattern.includes('{n}')) {
    throw new Error('Set UXLAB_ACCOUNT_EMAIL to the accounts’ address, with {n} for the number.');
  }
  return pattern.replace('{n}', String(lab));
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The app's first-run screens, pressed as a person would: account, terms, questions, two optional steps. */
async function onboard(page: Page, who: Cast): Promise<void> {
  const copy = ONBOARDING_COPY;
  const at = () => new URL(page.url()).pathname;
  for (let screens = 0; at() !== '/'; screens++) {
    if (screens > 40) throw new Error(`Still at ${at()} after ${screens} screens`);
    const next = page
      .getByRole('heading', { name: copy.account.heading })
      .or(page.getByRole('heading', { name: copy.terms.heading }))
      .or(button(page, copy.receipt.start))
      .or(button(page, copy.done.continue))
      .or(button(page, copy.questions.next))
      .or(button(page, copy.questions.finish))
      .or(button(page, copy.home.skip))
      .or(button(page, copy.profile.skip))
      .first();
    await Promise.race([
      next.waitFor({ timeout: 45_000 }),
      page.waitForURL((u) => u.pathname === '/', { timeout: 45_000 }),
    ]);
    if (at() === '/') return;

    if (await page.getByRole('heading', { name: copy.account.heading }).isVisible()) {
      await page.getByLabel(copy.account.givenName).fill(who.given);
      await page.getByLabel(copy.account.familyName).fill(who.family);
      await page.getByLabel(copy.account.username).fill(who.username);
      await page.getByRole('combobox', { name: copy.account.month }).click();
      await page.getByRole('option', { name: who.born[0] }).click();
      await page.getByLabel(copy.account.day, { exact: true }).fill(who.born[1]);
      await page.getByLabel(copy.account.year, { exact: true }).fill(who.born[2]);
      await page.waitForTimeout(1_200);
      await button(page, copy.account.continue).click();
      await page.getByRole('heading', { name: copy.terms.heading }).waitFor();
    } else if (await page.getByRole('heading', { name: copy.terms.heading }).isVisible()) {
      const box = page.getByRole('checkbox');
      const end = page.locator('[data-slot="terms-end"]').first();
      for (let i = 0; i < 40 && !(await box.isEnabled()); i++) {
        await end.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
      }
      await box.check();
      await button(page, copy.terms.submit).click();
      await page.getByRole('heading', { name: copy.receipt.heading }).waitFor();
    } else if (await button(page, copy.receipt.start).isVisible()) {
      await button(page, copy.receipt.start).click();
    } else if (await button(page, copy.home.skip).isVisible()) {
      await button(page, copy.home.skip).click();
      await page.waitForTimeout(800);
    } else if (await button(page, copy.profile.skip).isVisible()) {
      await button(page, copy.profile.skip).click();
      await page.waitForTimeout(800);
    } else if (await button(page, copy.done.continue).isVisible()) {
      await button(page, copy.done.continue).click();
      await page.waitForTimeout(800);
    } else {
      // A question: the right answer, by the app's own list, then on.
      for (const q of KNOW_BEFORE_YOU_GO.questions) {
        const right = knowBeforeYouGoAnswers(q).find((a) => a.right)?.text ?? '';
        const choice = page.getByRole('button', { name: right }).or(page.getByText(right)).first();
        if (await choice.isVisible()) {
          await choice.click();
          break;
        }
      }
      const go = button(page, copy.questions.next).or(button(page, copy.questions.finish)).first();
      await go.click();
      await page.waitForTimeout(300);
    }
  }
}

/** Signs one account in, sees it through onboarding if it hasn't been, and says where it got to. */
async function visit(clerkUserId: string, who: Cast, shot: string) {
  const { browser, context } = await open({ viewport: 'desktop', geo: null, scheme: 'light' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const ticket = await signInTicket(clerkUserId);
    await page.goto(`${baseUrl()}/sign-in?__clerk_ticket=${encodeURIComponent(ticket)}`);
    await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 60_000 });
    await page.waitForTimeout(3_000);
    const onboardedNow = new URL(page.url()).pathname !== '/';
    if (onboardedNow) {
      try {
        await onboard(page, who);
      } catch (err) {
        await page.screenshot({ path: `${shot}-stuck.jpg`, type: 'jpeg' }).catch(() => {});
        throw err;
      }
    }
    await page.waitForSelector('canvas', { timeout: 30_000 });
    await page.waitForTimeout(3_000);
    const signedInAs = await page.evaluate('window.Clerk?.user?.id ?? null');
    await page.screenshot({ path: `${shot}.jpg`, type: 'jpeg', quality: 70 });
    return { path: new URL(page.url()).pathname, right: signedInAs === clerkUserId, onboardedNow };
  } finally {
    await browser.close();
  }
}

export async function makeAccounts(say: (line: object) => void, create: boolean): Promise<void> {
  const done: LabAccount[] = readJson<LabAccount[]>(ACCOUNTS_FILE) ?? [];
  for (const [i, who] of CAST.entries()) {
    const lab = i + 1;
    const email = emailOf(lab);
    let user = await findUser(email);
    const made = user === null;
    if (user === null) {
      if (!create) throw new Error(`Lab account ${lab} doesn’t exist yet. Run lab accounts.`);
      user = await createUser({
        email_address: [email],
        first_name: who.given,
        last_name: who.family,
        // Registration wants one and sign-in never takes it, so it is random and kept nowhere.
        password: randomBytes(24).toString('base64url'),
        private_metadata: { uxlab: true },
      });
    }
    const seen = await visit(user.id, who, join(RUNS_DIR, 'accounts', `lab${lab}`));
    const account: LabAccount = {
      lab,
      clerkUserId: user.id,
      username: who.username,
      displayName: `${who.given} ${who.family}`,
    };
    const rest = done.filter((a) => a.lab !== lab);
    done.splice(0, done.length, ...rest, account);
    done.sort((a, b) => a.lab - b.lab);
    writeJson(ACCOUNTS_FILE, done);
    say({ lab, username: who.username, made, ...seen });
    if (!seen.right) process.exitCode = 1;
  }
}
