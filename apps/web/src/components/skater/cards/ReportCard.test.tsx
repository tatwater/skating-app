import {
  type FeedCardData,
  type HazardType,
  type PostCardData,
  SUITABILITY_LABELS,
  type Suitability,
} from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CARD_ACCIDENT } from '../accident/accidentFixtures';
import {
  BOARD_NOW,
  CARD_KATE_BLOCKED,
  CARD_PAT,
  CARD_SARAH,
  CARD_THIN,
  POST_ANA,
} from '../panels/panelFixtures';
import { FeedCard } from './FeedCard';
import { ReportCard } from './ReportCard';

const now = BOARD_NOW;

describe('ReportCard', () => {
  it('is one link to the report that routes in-app on a plain click and keys focus return', async () => {
    const onOpen = vi.fn();
    render(<ReportCard report={CARD_PAT} now={now} href="/report/r1" onOpen={onOpen} />);
    const card = screen.getByRole('link', {
      name: /Report on Mascoma South · Mascoma Lake, Today · 11:40 AM/,
    });
    expect(card).toHaveAttribute('href', '/report/r1');
    expect(card).toHaveAttribute('data-panel-trigger', 'report:r1');
    await userEvent.click(card);
    expect(onOpen).toHaveBeenCalledOnce();
    // A modified click is the browser's: a new tab, not an in-app route.
    fireEvent.click(card, { metaKey: true });
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('gives a pond nobody named a heading', () => {
    render(
      <ReportCard
        report={{ ...CARD_PAT, bodyName: '', subAreaName: undefined } as never}
        now={now}
        href="/report/r1"
        onOpen={() => {}}
        variant="block"
      />,
    );
    expect(screen.getByText('Unnamed water')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Report on Unnamed water/ })).toBeInTheDocument();
  });

  it('carries the thin-ice mark, in its name too, and says nothing without one', () => {
    const { rerender } = render(
      <ReportCard report={CARD_THIN} now={now} href="/report/r7" onOpen={vi.fn()} />,
    );
    const card = screen.getByRole('link', {
      name: /10:05 AM\. Experienced only\. Thin ice: 1\.25″$/,
    });
    expect(within(card).getByText('Thin ice: 1.25″')).toBeInTheDocument();
    // How good it was stays the author's.
    expect(within(card).getByText('Great')).toBeInTheDocument();
    rerender(<ReportCard report={CARD_PAT} now={now} href="/report/r1" onOpen={vi.fn()} />);
    expect(screen.queryByText(/thin ice/i)).toBeNull();
  });

  it('names the hazards its author marked, the worst first, in its name too', () => {
    const card = (hazardTypes: HazardType[]) => (
      <ReportCard
        report={{ ...CARD_THIN, thinIce: undefined, thinIceMarked: true, hazardTypes } as never}
        now={now}
        href="/report/r7"
        onOpen={vi.fn()}
      />
    );
    const { rerender } = render(card(['wet_crack', 'open_water']));
    const link = screen.getByRole('link', {
      name: /\. Experienced only\. Thin ice marked\. Open water \/ lead\. Wet \/ working crack$/,
    });
    const marks = () =>
      [...link.querySelectorAll('[data-attr="hazard-mark"]')].map((mark) => mark.textContent);
    expect(marks()).toEqual(['Open water / lead', 'Wet / working crack']);
    rerender(card(['wet_crack', 'open_water', 'gas_hole', 'ice_heave']));
    expect(marks()).toEqual(['Open water / lead', 'Gas hole', '2 more hazards']);
  });

  it('says its report conflicts with another, in the link’s name too, and isn’t a press of its own (D660)', () => {
    render(
      <ReportCard
        report={{ ...CARD_PAT, conflicting: true }}
        now={now}
        href="/report/r1"
        onOpen={vi.fn()}
      />,
    );
    const card = screen.getByRole('link', { name: /\. Conflicting reports/ });
    expect(within(card).getByText('Conflicting reports')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('says someone went through before anything else, Don’t go included (D503)', () => {
    render(<ReportCard report={CARD_ACCIDENT} now={now} href="/report/r9" onOpen={vi.fn()} />);
    const card = screen.getByRole('link', {
      name: /\. Went through the ice\. Don't go\. Thin ice: 1\.5″$/,
    });
    const text = card.textContent ?? '';
    const at = (words: string) => text.indexOf(words);
    expect(at('Went through the ice')).toBeGreaterThan(-1);
    expect(at('Went through the ice')).toBeLessThan(at(SUITABILITY_LABELS.dont_go));
    expect(at('Went through the ice')).toBeLessThan(at('Thin ice'));
  });

  it('says who it isn’t for in its name, before the title, and not that beginners are fine', () => {
    const card = (suitability: Suitability) => (
      <ReportCard
        report={{ ...CARD_PAT, suitability }}
        now={now}
        href="/report/r1"
        onOpen={vi.fn()}
        title="Two bays, one good"
      />
    );
    const { rerender } = render(card('dont_go'));
    const said = () => screen.getByRole('link').getAttribute('aria-label');
    expect(said()).toMatch(/M\. Don't go\. Two bays, one good$/);
    rerender(card('experienced_only'));
    expect(said()).toMatch(/M\. Experienced only\. Two bays, one good$/);
    rerender(card('beginner_friendly'));
    expect(said()).toMatch(/M\. Two bays, one good$/);
  });

  it('says whose and where, then its title, then the badges, and the note', () => {
    const card = (title?: string) => (
      <ReportCard
        report={CARD_ACCIDENT}
        now={now}
        href="/report/r9"
        onOpen={vi.fn()}
        hideBody
        excerpt="Smooth along the east side."
        {...(title !== undefined ? { title } : {})}
      />
    );
    const { rerender } = render(card('Black ice on the broads'));
    const row = screen.getByRole('link');
    const title = within(row).getByText('Black ice on the broads');
    const badges = row.querySelector('[data-slot="claim-badges"]');
    expect(title.previousElementSibling).toHaveTextContent(/on the ice/);
    expect(title.nextElementSibling).toBe(badges);
    expect(badges).toHaveTextContent(/^Went through the ice/);
    expect(badges?.nextElementSibling).toHaveTextContent('Smooth along the east side.');
    // The link's own name has the warnings before the title.
    expect(row).toHaveAccessibleName(/Went through the ice\..*Black ice on the broads$/);
    // With no title the badges are right under where it was, and nothing's kept for one.
    rerender(card());
    expect(badges?.previousElementSibling).toHaveTextContent(/on the ice/);
    expect(row.querySelector('[data-slot="report-title"]')).toBeNull();
  });

  it('draws a row: the face and name, the day, where and how long, the claims, the chips, the counts', () => {
    render(
      <ReportCard
        report={{ ...CARD_PAT, photoThumbUrls: ['https://img/1.jpg'], edited: true }}
        now={now}
        href="/report/r1"
        onOpen={vi.fn()}
        excerpt="Black ice from the launch to the islands."
        helpfulCount={6}
        commentCount={1}
        last
      />,
    );
    const card = screen.getByRole('link');
    expect(within(card).getByText('Pat Lacasse')).toHaveClass('ph-no-capture');
    expect(within(card).getByText('Today · 11:40 AM · edited')).toBeInTheDocument();
    expect(
      within(card).getByText('Mascoma South · Mascoma Lake · on the ice 2h'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Experienced only')).toBeInTheDocument();
    expect(within(card).getByText('Good')).toBeInTheDocument();
    expect(within(card).getByText('Black ice')).toBeInTheDocument();
    expect(within(card).getByText('6 helpful')).toBeInTheDocument();
    expect(within(card).getByText('1 comment')).toBeInTheDocument();
    expect(card.querySelectorAll('img')).toHaveLength(1);
    expect(card).toHaveClass('border-b-0');
  });

  it('shows a capped count as a floor, never as the whole tally', () => {
    render(
      <ReportCard
        report={CARD_PAT}
        now={now}
        href="/report/r1"
        onOpen={vi.fn()}
        helpfulCount={20}
        commentCount={20}
        helpfulCountCapped
        commentCountCapped
      />,
    );
    const counts = screen.getByRole('link').querySelector('[data-slot="report-counts"]');
    expect(counts).toHaveTextContent('20+ helpful');
    expect(counts).toHaveTextContent('20+ comments');
    expect(counts).not.toHaveTextContent(/20 helpful|20 comments/);
  });

  it('says the bay, not the lake, on the lake’s own tab — and nothing when there’s no bay', () => {
    const { rerender } = render(
      <ReportCard report={CARD_PAT} now={now} href="/report/r1" onOpen={vi.fn()} hideBody />,
    );
    expect(screen.getByText('Mascoma South · on the ice 2h')).toBeInTheDocument();
    const { subAreaName: _bay, ...lake } = CARD_PAT;
    rerender(<ReportCard report={lake} now={now} href="/report/r1" onOpen={vi.fn()} hideBody />);
    expect(screen.getByText('on the ice 2h')).toBeInTheDocument();
  });

  it('leads with a red "Don’t go" and says how it was seen', () => {
    render(<ReportCard report={CARD_SARAH} now={now} href="/report/r2" onOpen={vi.fn()} />);
    const badges = screen.getByText("Don't go").parentElement as HTMLElement;
    expect(badges.firstElementChild).toHaveTextContent("Don't go");
    expect(badges.firstElementChild).toHaveClass('bg-bad');
    expect(screen.getByText('From shore')).toBeInTheDocument();
  });

  it('dims a blocked author and says so — the report itself is never hidden (D3)', () => {
    render(<ReportCard report={CARD_KATE_BLOCKED} now={now} href="/report/r3" onOpen={vi.fn()} />);
    const card = screen.getByRole('link');
    expect(card).toHaveAttribute('data-blocked');
    expect(within(card).getByText('Kate Donovan')).toHaveClass('text-fg3');
    expect(within(card).getByText('Blocked')).toBeInTheDocument();
    expect(within(card).getByText('Snow ice')).toBeInTheDocument();
  });

  it('marks the open one, and shows the place first when the author is said elsewhere', () => {
    render(
      <ReportCard
        report={{ ...CARD_PAT, isFavorite: true }}
        now={now}
        href="/latest?report=r1"
        onOpen={vi.fn()}
        showAuthor={false}
        selected
      />,
    );
    const card = screen.getByRole('link');
    expect(card).toHaveAttribute('aria-current', 'true');
    expect(within(card).getByRole('img', { name: 'Favorite' })).toBeInTheDocument();
    expect(within(card).queryByText('Pat Lacasse')).toBeNull();
  });

  it('draws a block: the lake, the silhouette and the hours, the byline only when asked', () => {
    const { rerender } = render(
      <ReportCard report={CARD_PAT} now={now} href="/report/r1" onOpen={vi.fn()} variant="block" />,
    );
    const card = screen.getByRole('link');
    expect(card).toHaveAttribute('data-variant', 'block');
    expect(card.querySelector('[data-slot="report-when"]')).toHaveTextContent('Today9:40–11:40 AM');
    expect(within(card).getByText('On the ice 2h')).toBeInTheDocument();
    expect(card.querySelector('svg')).not.toBeNull();
    rerender(
      <ReportCard
        report={{ ...CARD_SARAH, accessKind: 'hike_in' }}
        now={now}
        href="/report/r2"
        onOpen={vi.fn()}
        variant="block"
        showAuthor
        hideBody
      />,
    );
    expect(screen.getByText('Sarah Berman')).toBeInTheDocument();
    expect(screen.getByText('Hike-in')).toBeInTheDocument();
    expect(screen.getByText('Thu')).toBeInTheDocument();
    expect(screen.getByText('3:15 PM')).toBeInTheDocument();
  });

  it('says "Watched from shore" for a block that wasn’t skated', () => {
    render(
      <ReportCard
        report={CARD_SARAH}
        now={now}
        href="/report/r2"
        onOpen={vi.fn()}
        variant="block"
      />,
    );
    expect(screen.getByText('Watched from shore')).toBeInTheDocument();
  });
});

it('a look has one time, whatever start an older report of one was given', () => {
  const draw = (observedFrom: 'on_ice' | 'secondhand') =>
    render(
      <ReportCard
        report={{
          ...CARD_SARAH,
          skateStartTime: CARD_SARAH.skateEndTime - 60 * 60_000,
          observedFrom,
        }}
        now={now}
        href="/report/r2"
        onOpen={vi.fn()}
        variant="block"
      />,
    );
  draw('on_ice').unmount();
  draw('secondhand');
  expect(screen.getByText('3:15 PM')).toBeInTheDocument();
});

describe('the device credit', () => {
  // The report's own silhouette, or Pat's for one drawn without one, with the device's credit.
  const credited = <C extends { silhouette?: FeedCardData['silhouette'] }>(
    card: C,
    credit: string,
  ) => {
    const silhouette = card.silhouette ?? CARD_PAT.silhouette;
    if (!silhouette) throw new Error('a silhouette');
    return { ...card, silhouette: { ...silhouette, pathCredit: credit } };
  };
  const watch = credited(CARD_PAT, 'Garmin fēnix 8');

  it('follows the author on a row and a block, and is absent for our own recordings', () => {
    const { container, rerender } = render(
      <ReportCard report={watch} now={now} href="/report/r1" onOpen={vi.fn()} />,
    );
    expect(container.querySelector('[data-slot="device-credit"]')).toHaveTextContent(
      'via Garmin fēnix 8',
    );
    rerender(<ReportCard report={CARD_PAT} now={now} href="/report/r1" onOpen={vi.fn()} />);
    expect(container.querySelector('[data-slot="device-credit"]')).toBeNull();
  });

  it('names its own device on each block the post’s byline doesn’t, and on a date-headed post', () => {
    const [first, second, ...rest] = POST_ANA.reports;
    if (!first || !second) throw new Error('two reports');
    const post = {
      ...POST_ANA,
      reports: [
        credited(first, 'Garmin fēnix 8'),
        credited(second, 'Garmin Forerunner 965'),
        ...rest,
      ],
    };
    const { container, rerender } = render(
      <FeedCard
        post={post}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    const credits = () =>
      [...container.querySelectorAll('[data-slot="device-credit"]')].map((c) => c.textContent);
    // The byline names the first; the second block names its own; the first block doesn't repeat it.
    expect(credits()).toEqual(['via Garmin fēnix 8', 'Recorded on Garmin Forerunner 965']);
    rerender(
      <FeedCard
        post={post}
        now={now}
        head="date"
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    expect(credits()).toEqual(['Recorded on Garmin fēnix 8', 'Recorded on Garmin Forerunner 965']);
  });

  it('names the device on a row shown without its author', () => {
    const { container } = render(
      <ReportCard report={watch} now={now} href="/report/r1" onOpen={vi.fn()} showAuthor={false} />,
    );
    expect(container.querySelector('[data-slot="device-credit"]')).toHaveTextContent(
      'Recorded on Garmin fēnix 8',
    );
  });

  // The credit flows in the line's own text, so a narrow column wraps the words rather than squeezing
  // the credit beside a wrapped place (the screenshot review, 2026-12-21).
  it('runs in one line of text with the place on a row and the time on the ice on a block', () => {
    const { container } = render(
      <ReportCard report={watch} now={now} href="/report/r1" onOpen={vi.fn()} showAuthor={false} />,
    );
    const where = container.querySelector('[data-slot="report-where"]');
    expect(where?.querySelector('[data-slot="device-credit"]')).not.toBeNull();
    expect(where?.textContent).toBe(
      'Mascoma South · Mascoma Lake · on the ice 2h · Recorded on Garmin fēnix 8',
    );
    const [first, second] = POST_ANA.reports;
    if (!first || !second) throw new Error('two reports');
    const post = { ...POST_ANA, reports: [first, credited(second, 'Garmin')] };
    const { container: feed } = render(
      <FeedCard
        post={post}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    const times = [...feed.querySelectorAll('[data-slot="report-time-on-ice"]')].map(
      (line) => line.textContent,
    );
    expect(times).toEqual(['On the ice 45m', 'On the ice 30m · Recorded on Garmin']);
  });

  it("ends a post's byline on its first report's device", () => {
    const [first, ...rest] = POST_ANA.reports;
    if (!first) throw new Error('a report');
    const post = { ...POST_ANA, reports: [credited(first, 'Garmin'), ...rest] };
    const { container } = render(
      <FeedCard
        post={post}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    const byline = container.querySelector('[data-slot="device-credit"]');
    expect(byline).toHaveTextContent('via Garmin');
    expect(byline?.parentElement).toHaveTextContent(/Ana Morales\s*via Garmin/);
  });
});

describe('FeedCard', () => {
  it('draws a post over two lakes as an itinerary, with the author once', async () => {
    const onOpenReport = vi.fn();
    render(
      <FeedCard
        post={POST_ANA}
        now={now}
        reportHref={(id) => `/latest?report=${id}`}
        onOpenReport={onOpenReport}
        selectedReportId="r5"
        helpfulCount={9}
        commentCount={1}
        last
      />,
    );
    const post = screen.getByRole('article');
    expect(post).toHaveClass('ph-no-capture', 'border-b-0');
    expect(within(post).getAllByText('Ana Morales')).toHaveLength(1);
    expect(
      within(post).getByRole('heading', { name: 'Two stops on the way home' }),
    ).toBeInTheDocument();
    const [title, ...reports] = within(post).getAllByRole('link');
    expect(title).toHaveTextContent('Two stops on the way home');
    expect(reports.map((r) => r.getAttribute('href'))).toEqual([
      '/latest?report=r4',
      '/latest?report=r5',
    ]);
    expect(reports[1]).toHaveAttribute('aria-current', 'true');
    expect(within(post).getByText('Hike-in')).toBeInTheDocument();
    expect(within(post).getByText('9 helpful')).toBeInTheDocument();
    await userEvent.click(reports[0] as HTMLElement);
    expect(onOpenReport).toHaveBeenCalledWith('r4');
  });

  describe('its title and its words', () => {
    const TITLE = 'Two stops on the way home';
    const WORDS = 'Mill Pond first, then over the hill.';
    const draw = (over: Partial<PostCardData> = {}) => {
      const onOpenReport = vi.fn();
      const view = render(
        <FeedCard
          post={{ ...POST_ANA, body: WORDS, ...over }}
          now={now}
          reportHref={(id) => `/latest?report=${id}`}
          onOpenReport={onOpenReport}
        />,
      );
      return { onOpenReport, ...view };
    };
    const choose = (node: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      window.getSelection()?.addRange(range);
    };
    afterEach(() => {
      window.getSelection()?.removeAllRanges();
      vi.useRealTimers();
    });

    it('open the post’s first report, and the title is a link to it', async () => {
      const { onOpenReport } = draw();
      const title = screen.getByRole('link', { name: TITLE });
      expect(title).toHaveAttribute('href', '/latest?report=r4');
      await userEvent.click(title);
      expect(onOpenReport).toHaveBeenLastCalledWith('r4');
      fireEvent.click(screen.getByText(WORDS));
      expect(onOpenReport).toHaveBeenCalledTimes(2);
      expect(onOpenReport).toHaveBeenLastCalledWith('r4');
      // Pressed for a new tab, the link is the browser's own, and the words do nothing.
      fireEvent.click(title, { metaKey: true });
      fireEvent.click(screen.getByText(WORDS), { metaKey: true });
      expect(onOpenReport).toHaveBeenCalledTimes(2);
    });

    it('are one stop for a keyboard, that says what the report’s own link says', async () => {
      const { container } = draw();
      const title = screen.getByRole('link', { name: TITLE });
      const [first, second] = [...container.querySelectorAll('[data-slot="report-card"]')];
      expect(first?.id).toBeTruthy();
      expect(title).toHaveAttribute('aria-describedby', first?.id);
      await userEvent.tab();
      expect(title).toHaveFocus();
      await userEvent.tab();
      expect(second).toHaveFocus();
      expect(container.querySelector('a a, a button')).toBeNull();
    });

    it('leave the report its own stop on a post with words and no title', async () => {
      const { title: _title, ...untitled } = POST_ANA;
      const { container, onOpenReport } = draw({ ...untitled, title: undefined } as never);
      await userEvent.tab();
      expect(container.querySelector('[data-slot="report-card"]')).toHaveFocus();
      fireEvent.click(screen.getByText(WORDS));
      expect(onOpenReport).toHaveBeenCalledWith('r4');
    });

    it('can be chosen from, by a drag or a double click, without opening it', () => {
      vi.useFakeTimers();
      const { onOpenReport, unmount } = draw();
      const words = screen.getByText(WORDS);
      // Not every browser says of a click that it was a mouse's: the press before it does.
      const press = () =>
        fireEvent(
          words,
          Object.assign(new MouseEvent('pointerdown', { bubbles: true }), { pointerType: 'mouse' }),
        );
      const mouse = (detail: number) => {
        press();
        fireEvent.click(words, { detail });
      };
      // A drag ends in a click, with the words chosen.
      press();
      choose(words);
      fireEvent.click(words, { detail: 1 });
      // The next click lets them go: the browser has, by the time it's a click.
      press();
      window.getSelection()?.removeAllRanges();
      fireEvent.click(words, { detail: 1 });
      vi.advanceTimersByTime(1000);
      // Two clicks choose a word.
      mouse(1);
      mouse(2);
      vi.advanceTimersByTime(1000);
      expect(onOpenReport).not.toHaveBeenCalled();
      // One alone is a press.
      mouse(1);
      vi.advanceTimersByTime(1000);
      expect(onOpenReport).toHaveBeenCalledTimes(1);
      // And one the card left behind is nothing.
      mouse(1);
      unmount();
      vi.advanceTimersByTime(1000);
      expect(onOpenReport).toHaveBeenCalledTimes(1);
    });

    it('open a post that came without its reports too', async () => {
      const { onOpenReport } = draw({
        reports: [],
        notLoaded: { reportId: 'r9', bodyName: 'Goose Pond', others: false },
      });
      await userEvent.tab();
      const title = screen.getByRole('link', { name: TITLE });
      expect(title).toHaveFocus();
      expect(title).toHaveAccessibleDescription(/any warnings in it aren’t showing/);
      fireEvent.click(screen.getByText(WORDS));
      expect(onOpenReport).toHaveBeenCalledWith('r9');
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    });
  });

  it('folds a long body behind Read more', async () => {
    const body = 'A long day. '.repeat(40);
    const onOpenReport = vi.fn();
    render(
      <FeedCard
        post={{ ...POST_ANA, body, edited: true, omittedCount: 1 }}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={onOpenReport}
      />,
    );
    const more = screen.getByRole('button', { name: 'Read more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(onOpenReport).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByText('1 more lake outside your filters')).toBeInTheDocument();
    expect(screen.getByText(/· edited/)).toBeInTheDocument();
  });

  it('puts the day first on the profile, where whose it is is the page', () => {
    render(
      <FeedCard
        post={{ ...POST_ANA, blocked: true }}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
        head="date"
      />,
    );
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('4:50 PM')).toBeInTheDocument();
  });

  it('draws a blocked author dimmed in the head', () => {
    render(
      <FeedCard
        post={{ ...POST_ANA, blocked: true }}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    expect(screen.getByText('Ana Morales')).toHaveClass('text-fg3');
    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('is just its report, with the byline, when the post has no words and one lake', () => {
    const { title: _title, ...wordless } = POST_ANA;
    render(
      <FeedCard
        post={{ ...wordless, reports: [CARD_PAT] }}
        now={now}
        reportHref={(id) => `/report/${id}`}
        onOpenReport={vi.fn()}
      />,
    );
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Pat Lacasse')).toBeInTheDocument();
  });

  describe('which day each report was', () => {
    const on = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime();
    const whens = (post: PostCardData, head: 'author' | 'date' = 'author') => {
      const { container, unmount } = render(
        <FeedCard
          post={post}
          now={now}
          head={head}
          reportHref={(id) => `/report/${id}`}
          onOpenReport={vi.fn()}
        />,
      );
      const said = [...container.querySelectorAll('[data-slot="report-when"]')].map((when) =>
        [...when.children].map((line) => line.textContent),
      );
      unmount();
      return said;
    };
    const { title: _title, ...wordless } = POST_ANA;
    const { skateStartTime: _start, ...ended } = CARD_PAT;

    it.each(['author', 'date'] as const)('is on a post with no words (head: %s)', (head) => {
      const report = { ...ended, skateEndTime: on(14, 8, 5) };
      const post = { ...wordless, latestSkateEndTime: report.skateEndTime, reports: [report] };
      expect(whens(post, head)).toEqual([['Thu', '8:05 AM']]);
    });

    it.each(['author', 'date'] as const)('isn’t said again under its head (head: %s)', (head) => {
      expect(whens(POST_ANA, head)).toEqual([['2:10–2:55 PM'], ['3:40–4:10 PM']]);
    });

    it('is on each report of another day than the head’s, and on one past midnight', () => {
      const [first, second] = POST_ANA.reports;
      if (!first || !second) throw new Error('two reports');
      const post = {
        ...POST_ANA,
        reports: [
          { ...first, skateStartTime: on(8, 11), skateEndTime: on(8, 13, 15) },
          { ...second, skateStartTime: on(15, 23), skateEndTime: on(16, 0, 45) },
          second,
        ],
      };
      expect(whens(post)).toEqual([
        ['Jan 8', '11:00 AM–1:15 PM'],
        ['Fri–Today', '11:00 PM–12:45 AM'],
        ['3:40–4:10 PM'],
      ]);
    });
  });
});
