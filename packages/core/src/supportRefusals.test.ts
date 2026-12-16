import { describe, expect, it } from 'vitest';
import {
  SUPPORT_REFUSAL_CODES,
  SUPPORT_REFUSAL_MESSAGES,
  SUPPORT_STAFF_BEFORE_SEND,
  SUPPORT_STAFF_REFUSAL_CODES,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
} from './supportRefusals';

describe('what support says when it refuses a ticket (B06)', () => {
  it('has words for every code, and no words without a code', () => {
    expect(Object.keys(SUPPORT_REFUSAL_MESSAGES).sort()).toEqual([...SUPPORT_REFUSAL_CODES].sort());
    for (const code of SUPPORT_REFUSAL_CODES) {
      expect(SUPPORT_REFUSAL_MESSAGES[code].length).toBeGreaterThan(10);
    }
  });

  it('says the plan’s words over the hourly cap', () => {
    expect(SUPPORT_REFUSAL_MESSAGES.support_rate_limited).toBe(
      'You’ve sent a few already — give us a bit to catch up.',
    );
  });

  it('names each cap the way a person writes a number', () => {
    expect(SUPPORT_REFUSAL_MESSAGES.feedback_too_long).toContain('2,000 characters');
    expect(SUPPORT_REFUSAL_MESSAGES.support_too_long).toBe(
      'That’s a bit long — could you trim it to 5,000 characters?',
    );
  });

  it('never says anything about the ice', () => {
    for (const words of [
      ...Object.values(SUPPORT_REFUSAL_MESSAGES),
      ...Object.values(SUPPORT_STAFF_REFUSAL_MESSAGES),
    ]) {
      expect(words).not.toMatch(/\b(ice|safe|skate)/i);
    }
  });
});

describe('what the console’s support writes say when they refuse (B06, answers out)', () => {
  it('has words for every code, and no words without a code', () => {
    expect(Object.keys(SUPPORT_STAFF_REFUSAL_MESSAGES).sort()).toEqual(
      [...SUPPORT_STAFF_REFUSAL_CODES].sort(),
    );
  });

  it('says an erase already gone and one still running apart', () => {
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_gone).toBe(
      'This conversation is already gone.',
    );
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_erasing).toBe(
      'This conversation is being erased.',
    );
  });

  it('says why an Erase was refused before it took anything, never as a narrowed press', () => {
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_erase_address_unconfirmed).toBe(
      'We couldn’t confirm who sent this, so only this conversation can be erased.',
    );
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_erase_changed).toBe(
      'This changed while you were looking. Check it and try again.',
    );
  });

  it('says the own-address refusal in its own words, never “You filed this”', () => {
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_own_address).toBe(
      'This came from your own email address, so another staff member handles it.',
    );
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_reply_own_domain).toContain('Nothing was sent.');
  });

  it('says a refusal before a send without saying a send was refused, from the same words', () => {
    expect(Object.keys(SUPPORT_STAFF_BEFORE_SEND).sort()).toEqual([
      'support_own_address',
      'support_reply_own_domain',
    ]);
    expect(SUPPORT_STAFF_BEFORE_SEND.support_reply_own_domain).toBe(
      'This address is one of ours, so a reply would only land back in the Inbox.',
    );
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_reply_own_domain).toBe(
      'This address is one of ours, so a reply would only land back in the Inbox. Nothing was sent.',
    );
    for (const code of ['support_own_address', 'support_reply_own_domain'] as const) {
      expect(SUPPORT_STAFF_BEFORE_SEND[code]).not.toContain('Nothing was sent');
      expect(SUPPORT_STAFF_REFUSAL_MESSAGES[code].startsWith(SUPPORT_STAFF_BEFORE_SEND[code])).toBe(
        true,
      );
    }
  });

  it('says an emailed image, its message or its ticket is gone, plainly (B06-6)', () => {
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_image_gone).toBe('This image is already gone.');
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_message_gone).toBe(
      'This message no longer exists.',
    );
    expect(SUPPORT_STAFF_REFUSAL_MESSAGES.support_ticket_gone).toBe(
      'This ticket no longer exists.',
    );
  });
});
