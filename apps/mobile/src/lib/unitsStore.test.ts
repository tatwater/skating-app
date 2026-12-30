import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rows: new Map<string, string>(), broken: false }));
vi.mock('./prefsDb', () => ({
  readPref: (key: string) => {
    if (db.broken) throw new Error('sqlite');
    return db.rows.get(key);
  },
  writePref: (key: string, value: string) => {
    if (db.broken) throw new Error('sqlite');
    db.rows.set(key, value);
  },
}));

/** The module as a launch finds it. */
async function launch() {
  vi.resetModules();
  return import('./unitsStore');
}

beforeEach(() => {
  db.rows.clear();
  db.broken = false;
});

describe('the units kept on the phone (D558)', () => {
  it('are US until chosen, then there at the next launch with no signal', async () => {
    const first = await launch();
    expect(first.currentUnits()).toBe('us');
    first.keepUnits('metric');
    expect(first.currentUnits()).toBe('metric');
    expect((await launch()).currentUnits()).toBe('metric');
  });

  it('are US when what’s kept is nothing this build knows', async () => {
    db.rows.set('units', 'furlongs');
    expect((await launch()).currentUnits()).toBe('us');
  });

  it('still change for the session when the phone can’t keep them', async () => {
    db.broken = true;
    const store = await launch();
    expect(store.currentUnits()).toBe('us');
    store.keepUnits('metric');
    expect(store.currentUnits()).toBe('metric');
  });

  it('write nothing when nothing changed', async () => {
    (await launch()).keepUnits('us');
    expect(db.rows.size).toBe(0);
  });
});
