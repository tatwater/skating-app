import { describe, expect, it } from 'vitest';
import { isSupportRecipient, replyThreading } from './outbound';
import { mintThreadToken } from './routing';

const TOKEN = mintThreadToken(new Uint8Array(16).fill(7));
const PROD = 'support@skate.report';
const DEV = 'support+dev@skate.report';

describe('isSupportRecipient: the support address in every form, and nothing else', () => {
  it('knows the configured address, bare or token-tagged, regardless of case', () => {
    expect(isSupportRecipient('support@skate.report', PROD)).toBe(true);
    expect(isSupportRecipient(' SUPPORT@Skate.Report ', PROD)).toBe(true);
    expect(isSupportRecipient(`support+t-${TOKEN}@skate.report`, PROD)).toBe(true);
    expect(isSupportRecipient('Gli Support <support@skate.report>', PROD)).toBe(true);
    expect(isSupportRecipient(DEV, DEV)).toBe(true);
    expect(isSupportRecipient(`support+dev-t-${TOKEN}@skate.report`, DEV)).toBe(true);
  });

  it('knows production’s forms from dev’s address, and any tag or subdomain of ours', () => {
    expect(isSupportRecipient('support@skate.report', DEV)).toBe(true);
    expect(isSupportRecipient(`support+t-${TOKEN}@skate.report`, DEV)).toBe(true);
    expect(isSupportRecipient('support+anything@skate.report', PROD)).toBe(true);
    expect(isSupportRecipient('support@post.skate.report', PROD)).toBe(true);
    expect(isSupportRecipient('support@skate.report.', PROD)).toBe(true);
  });

  it('leaves every other address alone: another local part, another domain, a lookalike', () => {
    expect(isSupportRecipient('teagan@skate.report', PROD)).toBe(false);
    expect(isSupportRecipient('supporter@skate.report', PROD)).toBe(false);
    expect(isSupportRecipient('support-desk@skate.report', PROD)).toBe(false);
    expect(isSupportRecipient('support@example.test', PROD)).toBe(false);
    expect(isSupportRecipient('support@notskate.report', PROD)).toBe(false);
    expect(isSupportRecipient('support@skate.report.evil.test', PROD)).toBe(false);
  });

  it('answers false for anything that is not one plausible address, on either side', () => {
    expect(isSupportRecipient('', PROD)).toBe(false);
    expect(isSupportRecipient('not an address', PROD)).toBe(false);
    expect(isSupportRecipient('support@skate.report', '')).toBe(false);
    expect(isSupportRecipient(null as unknown as string, PROD)).toBe(false);
    expect(isSupportRecipient('support@skate.report', 7 as unknown as string)).toBe(false);
  });
});

describe('replyThreading: the reply address, subject and headers of one reply', () => {
  const base = {
    supportAddress: PROD,
    token: TOKEN,
    theirSubject: null,
    references: [] as string[],
    fallbackSubject: 'A reply to your message to Gli support',
  };

  it('tags the support address with the ticket’s token', () => {
    expect(replyThreading(base)?.replyTo).toBe(`support+t-${TOKEN}@skate.report`);
    expect(replyThreading({ ...base, supportAddress: ' Support+Dev@Skate.Report ' })?.replyTo).toBe(
      `support+dev-t-${TOKEN}@skate.report`,
    );
  });

  it('answers their subject as `Re:`, and an app ticket with the fixed subject', () => {
    expect(replyThreading({ ...base, theirSubject: 'Lost my password' })?.subject).toBe(
      'Re: Lost my password',
    );
    expect(replyThreading({ ...base, theirSubject: 'RE: re: Lost' })?.subject).toBe('Re: Lost');
    expect(replyThreading(base)?.subject).toBe('A reply to your message to Gli support');
    expect(replyThreading({ ...base, theirSubject: ' \r\n ' })?.subject).toBe(
      'A reply to your message to Gli support',
    );
  });

  it('names the newest id it has seen in In-Reply-To and the chain in References', () => {
    const headers = replyThreading({ ...base, references: ['<a@x>', '<b@x>', '<c@x>'] })?.headers;
    expect(headers).toEqual({ 'In-Reply-To': '<c@x>', References: '<a@x> <b@x> <c@x>' });
  });

  it('carries neither header when the ticket has seen no message id', () => {
    expect(replyThreading(base)?.headers).toEqual({});
    expect(replyThreading({ ...base, references: 'nope' as unknown as string[] })?.headers).toEqual(
      {},
    );
    expect(
      replyThreading({ ...base, references: [7, '<a@x>'] as unknown as string[] })?.headers,
    ).toEqual({ 'In-Reply-To': '<a@x>', References: '<a@x>' });
  });

  it('is null when the support address or the token could not make an answerable reply', () => {
    expect(replyThreading({ ...base, supportAddress: 'not an address' })).toBeNull();
    expect(
      replyThreading({ ...base, supportAddress: 'support@skate.report\r\nBcc: x@y' }),
    ).toBeNull();
    expect(replyThreading({ ...base, token: 'short' })).toBeNull();
    expect(replyThreading({ ...base, token: TOKEN.toUpperCase() })).toBeNull();
  });
});
