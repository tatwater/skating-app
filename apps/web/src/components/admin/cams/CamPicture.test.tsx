import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CamPicture, CamPlayer } from './CamPicture';
import { CAM_NOW, staffCam } from './camFixtures';
import type { StaffCam } from './camTypes';
import { placedWords } from './camWords';
import { whenWords } from './checkNow';

vi.mock('convex/react', () => ({ useMutation: () => async () => null }));

/** What staff see of a camera: its picture or video, or why there's neither, and where else to look. */
const draw = (cam: StaffCam, now = CAM_NOW) =>
  render(
    <CamPicture
      cam={cam}
      now={now}
      check={{ checking: false, startsAt: null, checkNow: () => {} }}
    />,
  );
const OFF = { as: 'off', lastSeenAt: null } as const;

describe('what it shows', () => {
  it('shows the picture and when it last changed', () => {
    draw(staffCam());
    expect(screen.getByRole('img', { name: 'What Town beach camera shows' })).toBeInTheDocument();
    expect(screen.getByText('Picture changed 12 minutes ago')).toBeInTheDocument();
  });

  it('says when YouTube didn’t answer', () => {
    draw(staffCam({}, { shows: OFF, storedPicture: null, noAnswerAt: CAM_NOW - 5 * 60_000 }));
    expect(
      screen.getByText('YouTube didn’t answer when we last asked, 5 minutes ago'),
    ).toBeInTheDocument();
  });

  it('takes an old picture down on a page left open', () => {
    draw(staffCam({}, { storedPicture: null }), CAM_NOW + 4 * 86_400_000);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('keeps one too old for skaters up for staff, and says so', () => {
    draw(staffCam(), CAM_NOW + 4 * 86_400_000);
    expect(screen.getByRole('img')).toBeInTheDocument();
    expect(screen.getByText('Too old for skaters. Last seen 4 days ago')).toBeInTheDocument();
  });

  it('plays a live video quietly, without cookies', () => {
    const youtube = { kind: 'youtube', channelId: 'UC1', matchWords: [] } as const;
    draw(
      staffCam(
        { source: { ...youtube, matchWords: [] } },
        { shows: { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: CAM_NOW } },
      ),
    );
    const src = screen.getByTitle('Town beach camera, live').getAttribute('src');
    expect(src).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/aaaaaaaaaaa\?.*mute=1/);
    expect(screen.getByRole('link', { name: /Their YouTube channel/ })).toHaveAttribute(
      'href',
      'https://www.youtube.com/channel/UC1/streams',
    );
  });

  it('keeps an odd video id inside the address', () => {
    render(<CamPlayer videoId="../x?y" name="Cam" />);
    expect(screen.getByTitle('Cam, live').getAttribute('src')).toContain('/embed/..%2Fx%3Fy?');
  });

  it.each([
    [{}, { visitedAt: null }, 'Nobody has checked it yet'],
    [{}, { lastSeenAt: null }, 'Nothing came back when we last checked'],
    [{}, { lastSeenAt: CAM_NOW - 7_200_000 }, 'Off right now. Last seen 2 hours ago'],
    [{}, { canCheck: false }, 'We don’t check this one, so look at it on their page'],
    [
      { ownerNo: { how: 'asked', at: 1 } } as const,
      { canCheck: false },
      'Taken down, so we don’t show its picture',
    ],
  ])('says why there’s no picture (%#)', (camera, rest, words) => {
    draw(staffCam(camera, { shows: OFF, storedPicture: null, ...rest }));
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('offers no check of one we never check, and no link to a page we mustn’t link to', () => {
    draw(
      staffCam(
        { source: { kind: 'link' }, noLink: 'Their page asks nobody to link to it.' },
        { shows: OFF, canCheck: false, storedPicture: null },
      ),
    );
    expect(screen.queryByRole('button', { name: /Check now/ })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Their page asks nobody to link to it.')).toBeInTheDocument();
  });
});

describe('the words', () => {
  it('says who says so', () => {
    const nameOf = (id: string) => (id === 'jo' ? 'Jo Marsh' : null);
    expect(placedWords({ from: 'guess', confidence: 'high' }, nameOf)).toBe('We’re fairly sure');
    expect(placedWords({ from: 'guess' }, nameOf)).toBe('Our best guess');
    expect(placedWords({ from: 'published', publisher: 'USGS' }, nameOf)).toBe('From USGS');
    expect(placedWords({ from: 'published', publisher: 'vermontRoadFeed' }, nameOf)).toBe(
      'From Vermont’s list of road cameras',
    );
    expect(placedWords({ from: 'published' }, nameOf)).toBe('From its owner');
    expect(placedWords({ from: 'person', byUserId: 'jo', at: 1 }, nameOf)).toBe(
      'Checked by Jo Marsh',
    );
    expect(placedWords({ from: 'person', byUserId: 'x', at: 1 }, nameOf)).toBe('Checked by staff');
  });

  it('says when it can look again, with the day where it isn’t today', () => {
    expect(whenWords(CAM_NOW + 60_000, CAM_NOW)).toMatch(/^at /);
    expect(whenWords(CAM_NOW + 3 * 86_400_000, CAM_NOW)).toMatch(/^on .* at /);
  });
});
