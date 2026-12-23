import { describe, expect, it } from 'vitest';
import { inboundClass } from './inboundClass';

/** A Gmail bounce's headers, as the receiving API lists them (lowercase keys). */
const GMAIL_BOUNCE = {
  'return-path': '<>',
  'content-type': 'multipart/report; boundary="000000000000a1b2c3"; report-type=delivery-status',
  subject: 'Delivery Status Notification (Failure)',
  'auto-submitted': 'auto-replied',
};

/** An Outlook out-of-office. */
const OUTLOOK_OUT_OF_OFFICE = {
  'auto-submitted': 'auto-generated',
  'x-auto-response-suppress': 'All',
  'content-type': 'text/plain; charset="us-ascii"',
  subject: 'Automatic reply: Your question about the lake',
  'return-path': '<sam@example.com>',
};

/** A newsletter. */
const NEWSLETTER = {
  'list-id': 'Lake news <news.lakes.example>',
  'list-unsubscribe': '<https://lakes.example/unsub?u=1>, <mailto:unsub@lakes.example>',
  precedence: 'bulk',
  'content-type': 'multipart/alternative; boundary="b1"',
};

/** A person writing from their phone. */
const PERSON = {
  'content-type': 'text/plain; charset=UTF-8',
  'return-path': '<sam@example.com>',
  'auto-submitted': 'no',
  'message-id': '<CAF1234@mail.gmail.com>',
};

describe('inboundClass: real mail', () => {
  it('reads a bounce, an out-of-office, a newsletter and a person', () => {
    expect(
      inboundClass(GMAIL_BOUNCE, 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>'),
    ).toBe('bounce');
    expect(inboundClass(OUTLOOK_OUT_OF_OFFICE, 'Sam Lee <sam@example.com>')).toBe('autoReply');
    expect(inboundClass(NEWSLETTER, 'Lake News <news@lakes.example>')).toBe('bulk');
    expect(inboundClass(PERSON, 'Sam Lee <sam@example.com>')).toBe('person');
    expect(inboundClass({}, 'sam@example.com')).toBe('person');
  });
});

describe('inboundClass: each marker alone', () => {
  const sam = 'sam@example.com';

  it('bounce: a delivery report, an empty return path, a daemon’s sender', () => {
    expect(inboundClass({ 'content-type': 'multipart/report' }, sam)).toBe('bounce');
    expect(inboundClass({ 'content-type': ' Multipart/Report ; report-type=x' }, sam)).toBe(
      'bounce',
    );
    expect(inboundClass({ 'return-path': '<>' }, sam)).toBe('bounce');
    expect(inboundClass({ 'return-path': ' < > ' }, sam)).toBe('bounce');
    expect(inboundClass({ 'return-path': '' }, sam)).toBe('bounce');
    for (const from of [
      'MAILER-DAEMON@mx.example',
      'MAILER-DAEMON',
      'postmaster@example.com',
      'bounce@example.com',
      'bounces+12345@mail.example',
      'Bounce-Handler <bounce-abc@example.com>',
      // VERP and tagged shapes: the name, then `+`, `-`, `=` or `.`.
      'bounces+abc=example.com@mail.example',
      'bounce-123@example.com',
      'bounces=sam=example.com@mail.example',
      'postmaster.alerts@example.com',
      'MAILER-DAEMON+x@mx.example',
    ]) {
      expect(inboundClass({}, from), from).toBe('bounce');
    }
  });

  it('a person whose address merely starts with an automated name is a person', () => {
    for (const from of [
      'bouncehouse@gmail.com',
      'bouncer.sam@example.com',
      'Sam <bounced@example.com>',
      'postmasters@example.com',
      'noreplyneeded@example.com',
      'no-replying@example.com',
    ]) {
      expect(inboundClass({}, from), from).toBe('person');
    }
    // Header evidence is read as before, whatever the address.
    expect(inboundClass({ 'auto-submitted': 'auto-replied' }, 'bouncehouse@gmail.com')).toBe(
      'autoReply',
    );
    expect(inboundClass({ 'return-path': '<>' }, 'bouncer.sam@example.com')).toBe('bounce');
  });

  it('bulk: a bulk precedence, a list header', () => {
    for (const p of ['bulk', 'junk', 'list', ' LIST ']) {
      expect(inboundClass({ precedence: p }, sam), p).toBe('bulk');
    }
    expect(inboundClass({ 'list-id': '<x.example>' }, sam)).toBe('bulk');
    expect(inboundClass({ 'list-unsubscribe': '' }, sam)).toBe('bulk');
  });

  it('autoReply: auto-submitted but not no, the suppress and autoreply headers, a no-reply sender', () => {
    expect(inboundClass({ 'auto-submitted': 'auto-replied' }, sam)).toBe('autoReply');
    expect(inboundClass({ 'auto-submitted': '' }, sam)).toBe('autoReply');
    expect(inboundClass({ 'auto-submitted': 'auto-replied; owner-email="x@y"' }, sam)).toBe(
      'autoReply',
    );
    expect(inboundClass({ 'auto-submitted': ' NO ' }, sam)).toBe('person');
    expect(inboundClass({ 'auto-submitted': 'no; reason=x' }, sam)).toBe('person');
    expect(inboundClass({ 'x-auto-response-suppress': 'OOF' }, sam)).toBe('autoReply');
    expect(inboundClass({ 'x-autoreply': 'yes' }, sam)).toBe('autoReply');
    expect(inboundClass({ 'x-autorespond': '' }, sam)).toBe('autoReply');
    for (const from of [
      'no-reply@example.com',
      'NoReply@example.com',
      'donotreply@example.com',
      'Shop <do-not-reply@shop.example>',
      'noreply+alerts@example.com',
      'no-reply.billing@shop.example',
    ]) {
      expect(inboundClass({}, from), from).toBe('autoReply');
    }
  });

  it('is not fooled by near misses', () => {
    expect(inboundClass({ precedence: 'first-class' }, sam)).toBe('person');
    expect(inboundClass({ 'content-type': 'multipart/mixed' }, sam)).toBe('person');
    expect(inboundClass({ 'return-path': '<sam@example.com>' }, sam)).toBe('person');
    expect(inboundClass({}, 'reply@example.com')).toBe('person');
    expect(inboundClass({}, 'sam.bounce@example.com')).toBe('person');
    expect(inboundClass({ 'list-id': undefined }, sam)).toBe('person');
  });
});

describe('inboundClass: how headers are read', () => {
  it('matches names however cased and padded', () => {
    expect(inboundClass({ 'List-Id': 'x' }, 'sam@example.com')).toBe('bulk');
    expect(inboundClass({ ' AUTO-SUBMITTED ': 'auto-replied' }, 'sam@example.com')).toBe(
      'autoReply',
    );
    expect(inboundClass({ 'Content-Type': 'multipart/report' }, 'sam@example.com')).toBe('bounce');
  });

  it('reads every copy of a header, and every value of a repeated one', () => {
    expect(
      inboundClass({ 'auto-submitted': 'no', 'Auto-Submitted': 'auto-replied' }, 'sam@example.com'),
    ).toBe('autoReply');
    const repeated = { precedence: ['first-class', 'bulk'] } as unknown as Record<string, string>;
    expect(inboundClass(repeated, 'sam@example.com')).toBe('bulk');
  });

  it('ranks a bounce first, and tells list mail that is also automatic from list mail that isn’t', () => {
    expect(
      inboundClass(
        { 'return-path': '<>', precedence: 'bulk', 'auto-submitted': 'auto-replied' },
        'x@y.z',
      ),
    ).toBe('bounce');
    expect(inboundClass({ precedence: 'bulk', 'auto-submitted': 'auto-replied' }, 'x@y.z')).toBe(
      'autoReply',
    );
    expect(inboundClass({ 'list-id': 'x' }, 'no-reply@y.z')).toBe('bulkAuto');
    expect(inboundClass({ 'list-id': 'x', 'auto-submitted': 'no' }, 'sam@y.z')).toBe('bulk');
    expect(inboundClass({}, 'Mailer-Daemon@y.z')).toBe('bounce');
  });

  it('an out-of-office marked bulk is an automatic reply, not list mail a machine sent', () => {
    for (const headers of [
      { precedence: 'bulk', 'auto-submitted': 'auto-generated' },
      { precedence: 'junk', 'x-auto-response-suppress': 'All' },
      { precedence: 'bulk', 'x-autoreply': 'yes' },
      { 'list-id': 'x', 'auto-submitted': 'auto-replied; owner-email="x@y"' },
      { 'list-unsubscribe': '<https://x.example>', 'x-autoreply': 'yes' },
      { 'list-unsubscribe': '<https://x.example>', 'x-autorespond': '' },
    ]) {
      expect(inboundClass(headers, 'sam@y.z'), JSON.stringify(headers)).toBe('autoReply');
    }
    for (const headers of [
      { 'list-id': 'x', 'auto-submitted': 'auto-generated' },
      { 'list-unsubscribe': '<https://x.example>', 'x-auto-response-suppress': 'All' },
    ]) {
      expect(inboundClass(headers, 'news@y.z'), JSON.stringify(headers)).toBe('bulkAuto');
    }
  });

  it('never throws on junk', () => {
    expect(inboundClass(null as unknown as Record<string, string>, 'sam@example.com')).toBe(
      'person',
    );
    expect(inboundClass({ precedence: 7 } as unknown as Record<string, string>, '')).toBe('person');
    expect(inboundClass({}, undefined as unknown as string)).toBe('person');
  });
});
