import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addressKey,
  cameraSourceKey,
  isCamerasStream,
  isWebAddress,
  isYouTubeChannelId,
  keyWithoutTime,
  mayBeSameStream,
  parseYouTubeAddress,
  toWebAddress,
} from './address';

const ID = 'jB4Iwn2GJS4';
const CHANNEL = `UC${'a'.repeat(22)}`;

describe('parseYouTubeAddress', () => {
  it('knows a video in its usual forms', () => {
    for (const text of [
      `https://www.youtube.com/watch?v=${ID}`,
      `http://youtube.com/watch?t=5&v=${ID}#x`,
      `m.youtube.com/watch?v=${ID}`,
      ` https://youtu.be/${ID}?si=abc `,
      `youtube.com/live/${ID}?feature=share`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
    ]) {
      expect(parseYouTubeAddress(text), text).toEqual({ names: 'video', videoId: ID });
    }
  });
  it('knows a channel, a handle and the old names', () => {
    const channel = { names: 'channel', channelId: CHANNEL };
    expect(parseYouTubeAddress(`youtube.com/channel/${CHANNEL}/live`)).toEqual(channel);
    expect(
      parseYouTubeAddress(`https://www.youtube.com/embed/live_stream?channel=${CHANNEL}`),
    ).toEqual(channel);
    expect(parseYouTubeAddress('youtube.com/@WCAX/streams')).toEqual({
      names: 'handle',
      handle: 'wcax',
    });
    expect(parseYouTubeAddress('youtube.com/c/Lopstick')).toEqual({
      names: 'legacy',
      form: 'c',
      name: 'lopstick',
    });
    expect(isYouTubeChannelId(CHANNEL)).toBe(true);
  });
  it('refuses lookalikes, short ids and pages that name neither', () => {
    for (const text of [
      `https://youtube.com.example.com/watch?v=${ID}`,
      `https://notyoutube.com/watch?v=${ID}`,
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/',
      'https://www.youtube.com/c',
      'https://youtu.be/',
      'https://www.youtube.com/channel/nope',
      'not an address',
    ]) {
      expect(parseYouTubeAddress(text), text).toBeNull();
    }
  });
});

describe('web addresses', () => {
  it('takes a named public host over http or https, and nothing else', () => {
    expect(isWebAddress('http://live-cams.westportmarina.com/')).toBe(true);
    for (const text of [
      undefined,
      null,
      '',
      'example.com',
      'javascript:alert(1)',
      'ftp://example.com',
      'https://me:secret@example.com',
      'http://localhost/x',
      'http://192.168.1.4/cam.jpg',
      'http://[::1]/',
      'http://2130706433/',
      'http://printer.local/',
      'https://exa mple.com',
      'https://',
    ]) {
      expect(isWebAddress(text), String(text)).toBe(false);
    }
  });
  it('makes a typed one whole', () => {
    expect(toWebAddress('example.com:8080/cam')).toBe('https://example.com:8080/cam');
    expect(toWebAddress('http://example.com')).toBe('http://example.com/');
    expect(toWebAddress('mailto:a@example.com')).toBeNull();
  });
});

describe('addressKey', () => {
  it('is one key however an address was typed', () => {
    const key = 'oldforge.net/lake/Webcam.jpg?a=1&b=2';
    for (const text of [
      'http://www.oldforge.net/lake/Webcam.jpg?b=2&a=1',
      'https://OldForge.net/lake/Webcam.jpg/?a=1&b=2&utm_source=x#top',
      'oldforge.net/lake/Webcam.jpg?a=1&b=2&fbclid=9',
    ]) {
      expect(addressKey(text), text).toBe(key);
    }
    expect(addressKey('oldforge.net/lake/webcam.jpg?a=1&b=2')).not.toBe(key);
    expect(addressKey('example.com:8080')).toBe('example.com:8080');
    expect(addressKey('https://example.com/?a=2&a=1')).toBe('example.com?a=2&a=1');
    expect(addressKey('nope')).toBeNull();
  });
  it('is one key for each thing YouTube names', () => {
    expect(addressKey(`youtu.be/${ID}`)).toBe(addressKey(`https://youtube.com/live/${ID}`));
    expect(addressKey(`youtube.com/channel/${CHANNEL}`)).toBe(`youtube:channel/${CHANNEL}`);
    expect(addressKey('youtube.com/@WCAX')).toBe('youtube:@wcax');
    expect(addressKey('youtube.com/user/WCAX')).toBe('youtube:user/wcax');
  });
  it('never throws', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.webUrl()), (text) => {
        addressKey(text);
      }),
    );
  });
});

describe('a time after a picture’s address', () => {
  const still = (url: string) => cameraSourceKey({ kind: 'still', from: 'address', url });
  it('doesn’t count, for a picture we show and for one a link showed before', () => {
    const times = [
      '1735900000',
      't=1735900000123',
      '_=1735900000',
      'rnd=0.8234',
      'ts=1735900000.12',
      '0.8234',
      '.8234',
      'rand=482910573',
      't=20270102153045',
      'nocache=638713456789012345',
      'x=1735900000123',
    ];
    for (const time of ['', ...times.map((t) => `?${t}`)]) {
      const url = `http://www.a.com/b.jpg${time}`;
      expect(still(url)).toBe('a.com/b.jpg');
      expect(cameraSourceKey({ kind: 'link' }, url)).toBe('a.com/b.jpg');
      expect(keyWithoutTime(addressKey(url) as string)).toBe('a.com/b.jpg');
    }
  });
  it('leaves everything else there, which may say which camera it is', () => {
    expect(still('https://a.com/get?t=1735800000&cam=1')).toBe('a.com/get?cam=1');
    for (const rest of ['cam=1', 'id=1735900000', 't=2', '100200301=', '2075551234=']) {
      expect(still(`https://a.com/get?${rest}`)).toBe(`a.com/get?${rest}`);
    }
  });
});

describe('cameraSourceKey', () => {
  const channel = { kind: 'youtube', channelId: CHANNEL } as const;
  it('tells a channel’s cameras apart by our words, in any order', () => {
    expect(cameraSourceKey({ ...channel, matchWords: [' Cam  1 ', 'birches'] })).toBe(
      `youtube:channel/${CHANNEL}#birches|cam 1`,
    );
    expect(cameraSourceKey({ ...channel, matchWords: ['sunset'], onlyStream: true })).toBe(
      `youtube:channel/${CHANNEL}`,
    );
  });
  it('is none where the source doesn’t single a camera out', () => {
    expect(cameraSourceKey({ ...channel, matchWords: [' '] })).toBeNull();
    expect(cameraSourceKey({ kind: 'link' })).toBeNull();
    expect(cameraSourceKey({ kind: 'link' }, 'http://www.a.com/b.jpg?utm_source=x')).toBe(
      'a.com/b.jpg',
    );
    expect(cameraSourceKey({ kind: 'still', from: 'usgs', cameraId: 'x' }, 'a.com/b.jpg')).toBe(
      'usgs:x',
    );
  });
  it('names a still by its address, or by the feed’s own id', () => {
    for (const url of ['http://a.com/b.jpg', 'https://www.a.com/b.jpg']) {
      expect(cameraSourceKey({ kind: 'still', from: 'address', url })).toBe('a.com/b.jpg');
    }
    expect(cameraSourceKey({ kind: 'still', from: 'usgs', cameraId: 'NY_X ' })).toBe('usgs:NY_X');
    expect(
      cameraSourceKey({
        kind: 'still',
        from: 'vermont_roads',
        netId: 'Vermont',
        id: 'HARDWICK  VT-14',
      }),
    ).toBe('vermont_roads:vermont/hardwick vt-14');
  });
  it('takes two for one stream when one title could be either’s', () => {
    const words = (...matchWords: string[]) => ({ ...channel, matchWords });
    expect(mayBeSameStream(words('birches'), words('Cam 1', 'Birches'))).toBe(true);
    expect(mayBeSameStream(words('cam 1', 'birches'), words('birches'))).toBe(true);
    expect(mayBeSameStream(words('cam'), words('cam 1'))).toBe(true);
    expect(mayBeSameStream(words(), words('sunset'))).toBe(true);
    expect(mayBeSameStream({ ...words('a'), onlyStream: true }, words('b'))).toBe(true);
    expect(mayBeSameStream(words('b'), { ...words('a'), onlyStream: true })).toBe(true);
    expect(mayBeSameStream(words('cam 1'), words('cam 2'))).toBe(false);
    const elsewhere = { ...words('birches'), channelId: `UC${'b'.repeat(22)}` };
    expect(mayBeSameStream(words('birches'), elsewhere)).toBe(false);
    expect(mayBeSameStream({ kind: 'link' }, words('birches'))).toBe(false);
    expect(mayBeSameStream(words('birches'), { kind: 'link' })).toBe(false);
  });
  it('matches a stream only when its title has every word, or nothing else is on the channel', () => {
    const cam1 = { ...channel, matchWords: ['birches', 'cam 1'] };
    expect(isCamerasStream(cam1, 'The BIRCHES  Resort | Cam 1, live')).toBe(true);
    expect(isCamerasStream(cam1, 'The Birches Resort | Cam 2')).toBe(false);
    expect(isCamerasStream({ ...channel, matchWords: [] }, 'anything')).toBe(false);
    expect(isCamerasStream({ ...channel, matchWords: [], onlyStream: true }, 'anything')).toBe(
      true,
    );
  });
});
