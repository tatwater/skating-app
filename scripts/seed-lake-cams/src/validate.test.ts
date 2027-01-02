import { describe, expect, test } from 'vitest';
import { readList as read } from './testList';
import type { Camera } from './types';
import { isDay, validateList } from './validate';

/** The real list with one camera changed, so a rule is tested against rows that otherwise pass. */
function withChange(key: string, change: (camera: Camera) => void): string[] {
  const list = read();
  const camera = list.cameras.find((c) => c.key === key);
  if (camera === undefined) throw new Error(`no camera ${key}`);
  change(camera);
  return validateList(list);
}

describe('the launch list', () => {
  const list = read();
  test('passes', () => {
    expect(validateList(list)).toEqual([]);
  });
  test('is the 56 cameras of the plan, and the 36 kept for staff', () => {
    const count = (s: Camera['standing']) => list.cameras.filter((c) => c.standing === s).length;
    expect([count('show'), count('link'), count('off')]).toEqual([34, 9, 13]);
    expect(list.notGoingIn.reduce((n, row) => n + row.covers, 0)).toBe(36);
  });
  test('gives one point for each lake, so a lake never resolves two ways', () => {
    const points = new Map<string, string>();
    for (const { waterBody } of list.cameras) {
      if (waterBody === null) continue;
      const lake = `${waterBody.name}, ${waterBody.state}`;
      const near = JSON.stringify(waterBody.near);
      expect(points.get(lake) ?? near).toBe(near);
      points.set(lake, near);
    }
  });
  test('holds no YouTube video id, title or poster', () => {
    expect(JSON.stringify(list)).not.toMatch(/videoId|"titles?"|watch\?v=|youtu\.be|ytimg/);
  });
  test('calls a placement published only where its owner publishes one', () => {
    const published = list.cameras.filter((c) => c.position?.source === 'published');
    expect(published.map((c) => c.source.type).sort()).toEqual(
      ['picture', 'usgs', 'usgs', ...Array(5).fill('vermontRoads')].sort(),
    );
    const directions = list.cameras.filter((c) => c.direction?.source === 'published');
    expect(directions.map((c) => c.key)).toEqual(['rich-lake-goodnow-mountain']);
  });
  test('asks nothing of a server whose check page we got in place of a picture', () => {
    const asked = list.cameras.filter((c) => c.source.type === 'picture');
    expect(JSON.stringify(asked.map((c) => c.source))).not.toMatch(/trcwebcams|lakemoreyresort/);
  });
  test('holds no database id', () => {
    expect(JSON.stringify(list)).not.toMatch(/"_id"|waterBodyId/);
  });
});

const YT = 'island-pond';
const ROAD = 'champlain-us2-milton';
const USGS = 'champlain-port-henry';
const PICTURE = 'stillwater-reservoir';
const LINK = 'champlain-point-bay-marina';
const HOME = 'west-pond-ebeemee';
const bad = (value: unknown) => value as never;

describe('each rule', () => {
  const cases: [string, string, (c: Camera) => void, string][] = [
    [
      'a malformed key',
      YT,
      (c) => {
        c.key = 'Island Pond';
      },
      'needs a key',
    ],
    [
      'an unknown standing',
      YT,
      (c) => {
        c.standing = bad('maybe');
      },
      'unknown standing',
    ],
    [
      'an unknown kind',
      YT,
      (c) => {
        c.kind = bad('movie');
      },
      'unknown kind',
    ],
    [
      'a missing name',
      YT,
      (c) => {
        c.name = ' ';
      },
      'needs a name',
    ],
    [
      'a claim about ice',
      YT,
      (c) => {
        c.name = 'Safe ice cam';
      },
      'says something about ice',
    ],
    [
      'a missing owner',
      YT,
      (c) => {
        c.owner.name = '';
      },
      'needs an owner',
    ],
    [
      "a missing owner's page",
      YT,
      (c) => {
        c.owner.page = 'island pond';
      },
      "needs its owner's page",
    ],
    [
      'a source of another kind',
      YT,
      (c) => {
        c.kind = 'still';
      },
      "can't come from youtube",
    ],
    [
      'a handle for a channel id',
      YT,
      (c) => {
        if (c.source.type === 'youtube') c.source.channelId = '@island';
      },
      'YouTube channel id',
    ],
    [
      'a shown stream with no words',
      YT,
      (c) => {
        if (c.source.type === 'youtube') c.source.matchWords = [];
      },
      'needs the words',
    ],
    [
      'an off stream with no words and nothing to say why',
      'winnisquam-marine-1',
      (c) => {
        c.notes = ' ';
      },
      'its notes must say why',
    ],
    [
      'match words in capitals',
      YT,
      (c) => {
        if (c.source.type === 'youtube') c.source.matchWords = ['Island Pond'];
      },
      'in lowercase',
    ],
    [
      'a road camera with no id',
      ROAD,
      (c) => {
        if (c.source.type === 'vermontRoads') c.source.cameraId = '';
      },
      'needs a camera id',
    ],
    [
      'a USGS camera with no id',
      USGS,
      (c) => {
        if (c.source.type === 'usgs') c.source.camId = '';
      },
      'needs a camera id',
    ],
    [
      'a picture with no address',
      PICTURE,
      (c) => {
        if (c.source.type === 'picture') c.source.url = 'ftp://x/y';
      },
      'needs a web address',
    ],
    [
      'a picture robots may not fetch',
      PICTURE,
      (c) => {
        if (c.source.type === 'picture') c.source.robotsDisallowed = true;
      },
      'rules out fetching',
    ],
    [
      'no permission basis',
      YT,
      (c) => {
        c.permission.basis = bad('');
      },
      'needs a permission basis',
    ],
    [
      'no evidence for it',
      YT,
      (c) => {
        c.permission.evidence = '';
      },
      'needs a permission basis',
    ],
    [
      'no day we looked',
      YT,
      (c) => {
        c.permission.lookedOn = '2027-02-30';
      },
      'needs the day we looked',
    ],
    [
      'a shown link',
      LINK,
      (c) => {
        c.standing = 'show';
      },
      'a link is never shown',
    ],
    [
      'a picture shown on a link-only basis',
      PICTURE,
      (c) => {
        c.permission.basis = 'linkOnly';
      },
      'can\'t be shown on "linkOnly"',
    ],
    [
      'a stream filed as a link',
      YT,
      (c) => {
        c.standing = 'link';
      },
      'is not one',
    ],
    [
      'a refused picture, even when off',
      'rich-lake-goodnow-mountain',
      (c) => {
        c.permission.basis = 'ownerForbids';
      },
      'allows only a link',
    ],
    [
      "Point Bay's picture",
      PICTURE,
      (c) => {
        c.owner.page = 'https://www.pointbaymarina.com/marina-webcam';
      },
      'allows only a link',
    ],
    [
      "Hero's Welcome's video",
      PICTURE,
      (c) => {
        if (c.source.type === 'picture') c.source.url = 'https://g1.ipcamlive.com/snapshot.jpg';
      },
      'allows only a link',
    ],
    [
      'no water body and no reason',
      YT,
      (c) => {
        c.waterBody = null;
      },
      'needs a water body',
    ],
    [
      'an unknown state',
      YT,
      (c) => {
        if (c.waterBody) c.waterBody.state = 'QC';
      },
      'by name and state',
    ],
    [
      'a lake elsewhere',
      YT,
      (c) => {
        if (c.waterBody) c.waterBody.near = { lat: 10, lng: 10 };
      },
      'water body is outside',
    ],
    [
      'a position with no source',
      USGS,
      (c) => {
        if (c.position) c.position.source = bad(undefined);
      },
      'neither published nor a guess',
    ],
    [
      'a placement that claims to be a person',
      YT,
      (c) => {
        if (c.direction) c.direction.source = bad('person');
      },
      'neither published nor a guess',
    ],
    [
      'a guess with no confidence',
      YT,
      (c) => {
        if (c.position?.source === 'guess') c.position.confidence = bad('sure');
      },
      'without a confidence',
    ],
    [
      'a guess with no reason',
      YT,
      (c) => {
        if (c.width?.source === 'guess') c.width.reason = '';
      },
      'guesses its width without',
    ],
    [
      'a published position that names nobody',
      USGS,
      (c) => {
        if (c.position?.source === 'published') c.position.publisher = bad('them');
      },
      "doesn't say whose",
    ],
    [
      'a position somebody else published',
      PICTURE,
      (c) => {
        c.position = {
          lat: 43.9,
          lng: -72.1,
          source: 'published',
          publisher: 'usgs',
          checkedOn: '2027-01-01',
          check: 'x',
        };
      },
      "isn't their camera",
    ],
    [
      'an unchecked position',
      USGS,
      (c) => {
        if (c.position?.source === 'published') c.position.check = '';
      },
      'nobody checked',
    ],
    [
      'a position elsewhere',
      USGS,
      (c) => {
        if (c.position) c.position.lat = 0;
      },
      'position is outside',
    ],
    [
      'a direction past the circle',
      YT,
      (c) => {
        if (c.direction) c.direction.degrees = 360;
      },
      'direction from 0',
    ],
    [
      'a direction that is not a number',
      YT,
      (c) => {
        if (c.direction) c.direction.degrees = bad(undefined);
      },
      'direction from 0',
    ],
    [
      'a width of nothing',
      YT,
      (c) => {
        if (c.width) c.width.degrees = 0;
      },
      'width above 0',
    ],
    [
      'a width with no direction',
      YT,
      (c) => {
        c.direction = null;
      },
      'width but no direction',
    ],
    [
      'a pace faster than the checker goes',
      PICTURE,
      (c) => {
        c.source = { type: 'picture', url: 'https://x.example/a.jpg', checkEveryMinutes: 1 };
      },
      'has a pace outside',
    ],
    [
      'a missing pin with no reason',
      YT,
      (c) => {
        c.position = null;
      },
      'why it has none',
    ],
    [
      'a missing direction with no reason',
      LINK,
      (c) => {
        delete c.noDirection;
      },
      'needs either a direction',
    ],
    [
      'a pin at a private home',
      HOME,
      (c) => {
        c.position = { lat: 45.4, lng: -69, source: 'guess', confidence: 'low', reason: 'x' };
      },
      "can't be placed",
    ],
    [
      'a direction at a private home',
      HOME,
      (c) => {
        c.direction = { degrees: 10, source: 'guess', confidence: 'low', reason: 'x' };
      },
      "can't be placed",
    ],
    [
      'an off camera with no last-seen',
      'schoodic-third',
      (c) => {
        delete c.lastSeen;
      },
      'needs the day it was last seen',
    ],
    [
      'a last-seen day on a working camera',
      YT,
      (c) => {
        c.lastSeen = '2026-12-01';
      },
      'is not off',
    ],
  ];
  test.each(cases)('refuses %s', (_, key, change, says) => {
    expect(withChange(key, change).join('\n')).toContain(says);
  });

  test('refuses a key or a camera listed twice', () => {
    const list = read();
    const first = list.cameras[0] as Camera;
    list.cameras.push(structuredClone(first), { ...structuredClone(first), key: 'again' });
    const problems = validateList(list).join('\n');
    expect(problems).toContain(`${first.key}: the key is used twice`);
    expect(problems).toContain(`again: the same camera as ${first.key}`);
  });

  test('refuses a link whose old picture is another camera’s, or no address', () => {
    const list = read();
    const link = list.cameras.find((c) => c.source.type === 'page') as Camera;
    const still = list.cameras.find((c) => c.source.type === 'picture') as Camera;
    const url = still.source.type === 'picture' ? still.source.url : '';
    Object.assign(link.source, { pictureWas: url });
    expect(validateList(list).join('\n')).toContain('the same camera as');
    Object.assign(link.source, { pictureWas: 'cam.jpg' });
    expect(validateList(list)).toEqual([
      `${link.key}: the picture it used to show needs a full address`,
    ]);
  });

  test('refuses an incomplete staff-only row', () => {
    const list = read();
    list.notGoingIn = [
      {
        key: 'X',
        name: '',
        place: '',
        hidden: bad('because'),
        reason: '',
        address: '',
        covers: 0,
        lookedOn: '',
      },
    ];
    expect(validateList(list)).toHaveLength(6);
  });

  test('refuses a camera both shown and kept for staff', () => {
    const list = read();
    const shown = list.cameras.find((c) => c.key === YT);
    if (shown?.source.type !== 'youtube') throw new Error('the list has no such YouTube camera');
    const { channelId, matchWords } = shown.source;
    Object.assign(list.notGoingIn[0] as object, { channelId, matchWords });
    shown.source.onlyStreamOnChannel = false;
    expect(validateList(list)).toContain(`averill-park: the same camera as ${YT}`);
  });
});

test.each([
  ['2027-01-01', true],
  ['2027-02-30', false],
  ['2027-13-01', false],
  ['January 1', false],
  [null, false],
])('isDay(%s) is %s', (value, expected) => {
  expect(isDay(value)).toBe(expected);
});
