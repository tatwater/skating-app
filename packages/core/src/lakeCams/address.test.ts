import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addressKey,
  cameraSourceKey,
  isWebAddress,
  isYouTubeChannelId,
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
        cameraSourceKey({ kind: 'link' }, text);
      }),
    );
  });
});

describe('cameraSourceKey', () => {
  it('tells a channel’s cameras apart by title, and the rest by what they name', () => {
    const source = { kind: 'youtube', channelId: CHANNEL } as const;
    expect(cameraSourceKey(source)).toBe(`youtube:channel/${CHANNEL}`);
    expect(cameraSourceKey({ ...source, titleMatch: '  Cam  1 ' })).toBe(
      `youtube:channel/${CHANNEL}#cam 1`,
    );
    expect(cameraSourceKey({ kind: 'link' }, 'https://www.lcyc.info/cams/')).toBe(
      'page:lcyc.info/cams',
    );
    expect(cameraSourceKey({ kind: 'link' })).toBeNull();
    expect(cameraSourceKey({ kind: 'still', from: 'address', url: 'http://a.com/b.jpg' })).toBe(
      'a.com/b.jpg',
    );
    expect(cameraSourceKey({ kind: 'still', from: 'usgs', cameraId: 'NY_X ' })).toBe('usgs:NY_X');
    expect(
      cameraSourceKey({ kind: 'still', from: 'vermont_roads', cameraName: 'HARDWICK  VT-14' }),
    ).toBe('vermont_roads:hardwick vt-14');
  });
});
