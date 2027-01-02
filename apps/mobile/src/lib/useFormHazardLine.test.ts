import { HAZARDS_NOT_READ, LOOKING_UP_HAZARDS, NO_KNOWN_HAZARDS } from '@skating/core';
import { getFunctionName } from 'convex/server';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  isConnected: true,
  isAuthenticated: true,
  answers: new Map<string, unknown>(),
  asked: [] as string[],
}));
vi.mock('@react-native-community/netinfo', () => ({
  useNetInfo: () => ({ isConnected: phone.isConnected }),
}));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: phone.isAuthenticated }),
  useQueries: (spec: Record<string, { query: never }>) =>
    Object.fromEntries(
      Object.entries(spec).map(([key, { query }]) => {
        const name = getFunctionName(query);
        phone.asked.push(name);
        return [key, phone.answers.get(name)];
      }),
    ),
}));

const { useFormHazardLine } = await import('./useFormHazardLine');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Body = Parameters<typeof useFormHazardLine>[0];

function lineFor(body: Body, tells = false): string | null {
  let said: string | null = null;
  const Probe = () => {
    said = useFormHazardLine(body, tells);
    return null;
  };
  act(() => {
    create(createElement(Probe));
  });
  return said;
}

const BARE = { waterBodyId: 'b1', hazards: [] };
const UNREAD = { ...BARE, hazardsUnread: true as const };

beforeEach(() => {
  phone.isConnected = true;
  phone.isAuthenticated = true;
  phone.asked = [];
  phone.answers = new Map<string, unknown>([
    ['bodyFeatures:listForBody', []],
    ['accidents:forBody', null],
  ]);
});

describe('what the phone’s form says of a lake with no hazard to ask about', () => {
  it('says none is known once the lake, its weak spots and its accident are all read', () => {
    expect(lineFor(BARE)).toBe(NO_KNOWN_HAZARDS);
    phone.answers.set('bodyFeatures:listForBody', [{ type: 'spring_current' }]);
    phone.answers.set('accidents:forBody', { reportId: 'r9' });
    expect(lineFor(BARE)).toBe(
      'No hazards are marked on this lake now, but someone went through the ice. Weak every season: spring / current.',
    );
  });

  it('takes this report’s own word that someone went through', () => {
    phone.answers.delete('accidents:forBody');
    expect(lineFor(BARE, true)).toBe(
      'No hazards are marked on this lake now, but someone went through the ice.',
    );
  });

  it('never says it of hazards that haven’t been read, and asks nothing more meanwhile (D3)', () => {
    expect(lineFor(UNREAD)).toBe(LOOKING_UP_HAZARDS);
    phone.isConnected = false;
    expect(lineFor(UNREAD)).toBe(HAZARDS_NOT_READ);
    expect(phone.asked).toEqual([]);
  });

  it.each(['bodyFeatures:listForBody', 'accidents:forBody'])(
    'nor while %s hasn’t answered',
    (name) => {
      phone.answers.delete(name);
      expect(lineFor(BARE)).toBe(LOOKING_UP_HAZARDS);
      phone.isConnected = false;
      expect(lineFor(BARE)).toBe(HAZARDS_NOT_READ);
    },
  );

  it.each(['bodyFeatures:listForBody', 'accidents:forBody'])(
    'says it couldn’t look them up when %s fails, and doesn’t take the form with it',
    (name) => {
      phone.answers.set(name, new Error('Server Error'));
      expect(lineFor(BARE)).toBe(HAZARDS_NOT_READ);
    },
  );

  it('nor before Convex knows who’s asking, as the accident isn’t told of until then', () => {
    phone.isAuthenticated = false;
    expect(lineFor(BARE)).toBe(LOOKING_UP_HAZARDS);
  });

  it('says nothing with hazards to ask about, or with no lake', () => {
    expect(lineFor({ ...BARE, hazards: [{}] })).toBeNull();
    expect(lineFor(null)).toBeNull();
    expect(phone.asked).toEqual([]);
  });
});
