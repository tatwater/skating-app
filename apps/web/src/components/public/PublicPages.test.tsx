import type { MarkdownBlock } from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SUPPORT_EMAIL } from '@/lib/links';

import { DevBanner } from '../DevBanner';
import { INK_PRIMARY } from '../skater/styles';
import { MarkdownDocument } from './MarkdownDocument';
import { PublicFrame, WAY_IN } from './PublicFrame';
import { PublicHome } from './PublicHome';
import { DeleteAccountView, PrivacyView, SupportView, TermsView } from './PublicPages';
import { PRIVACY_BLOCKS } from './privacyNotice';
import { DELETE_ACCOUNT, DEV_BANNER, FOOTER, HOME, SUPPORT } from './publicWords';

describe('PublicFrame', () => {
  it('draws the way in as the skater app’s own primary, class for class', () => {
    expect(WAY_IN.split(' ')).toEqual(expect.arrayContaining(INK_PRIMARY.split(' ')));
  });

  it('offers the way in to a visitor, the map to a skater, and nothing while it doesn’t know', () => {
    const { rerender } = render(<PublicFrame signedIn={false}>page</PublicFrame>);
    const header = () => within(screen.getByRole('banner'));
    expect(header().getByRole('link', { name: HOME.signIn })).toHaveAttribute('href', '/sign-in');
    expect(header().getByRole('link', { name: HOME.signUp })).toHaveAttribute('href', '/sign-up');
    expect(header().queryByRole('link', { name: FOOTER.openMap })).toBeNull();

    rerender(<PublicFrame signedIn>page</PublicFrame>);
    expect(header().getByRole('link', { name: FOOTER.openMap })).toHaveAttribute('href', '/');
    expect(header().queryByRole('link', { name: HOME.signIn })).toBeNull();

    rerender(<PublicFrame signedIn={undefined}>page</PublicFrame>);
    expect(header().getAllByRole('link')).toHaveLength(1); // the logo, home
  });

  it('links the terms, the notice, support, deleting an account and About from every page', () => {
    render(<PublicFrame signedIn={false}>page</PublicFrame>);
    const nav = within(screen.getByRole('navigation', { name: FOOTER.navLabel }));
    expect(nav.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/terms',
      '/privacy',
      '/support',
      '/delete-account',
      '/about',
    ]);
    expect(screen.getByRole('link', { name: SUPPORT_EMAIL })).toHaveAttribute(
      'href',
      `mailto:${SUPPORT_EMAIL}`,
    );
  });

  it('hands a plain click to the router, and leaves a new-tab click to the browser', () => {
    const onNavigate = vi.fn();
    render(
      <PublicFrame signedIn={false} onNavigate={onNavigate}>
        page
      </PublicFrame>,
    );
    const privacy = screen.getByRole('link', { name: FOOTER.privacy });
    expect(fireEvent.click(privacy)).toBe(false); // default prevented
    expect(onNavigate).toHaveBeenCalledWith('/privacy');
    onNavigate.mockClear();
    expect(fireEvent.click(privacy, { metaKey: true })).toBe(true);
    expect(fireEvent.click(privacy, { button: 1 })).toBe(true);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('is a plain page load without a router', () => {
    render(<PublicFrame signedIn={false}>page</PublicFrame>);
    expect(fireEvent.click(screen.getByRole('link', { name: FOOTER.support }))).toBe(true);
  });
});

describe('PublicHome', () => {
  it('says what Gli is, asks people to check the ice themselves, and offers the way in', () => {
    const onNavigate = vi.fn();
    render(<PublicHome onNavigate={onNavigate} />);
    expect(screen.getByRole('heading', { level: 1, name: HOME.title })).toBeInTheDocument();
    expect(screen.getByText(HOME.lede)).toBeInTheDocument();
    for (const line of HOME.caution) expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByText(HOME.volunteer)).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    fireEvent.click(main.getByRole('link', { name: HOME.signUp }));
    expect(onNavigate).toHaveBeenLastCalledWith('/sign-up');
    fireEvent.click(main.getByRole('link', { name: HOME.signIn }));
    expect(onNavigate).toHaveBeenLastCalledWith('/sign-in');
  });
});

describe('PrivacyView', () => {
  it('is PRIVACY.md: its title, every section, and its own anchors landing', () => {
    render(<PrivacyView blocks={PRIVACY_BLOCKS} signedIn={false} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy notice' })).toBeInTheDocument();
    const sections = PRIVACY_BLOCKS.filter((b) => b.kind === 'heading' && b.level === 2);
    expect(sections.length).toBeGreaterThan(5);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(sections.length);
    for (const link of screen.getAllByRole('link')) {
      const href = link.getAttribute('href') ?? '';
      if (href.startsWith('#')) expect(document.getElementById(href.slice(1)), href).not.toBeNull();
    }
    expect(document.getElementById('retention-deletion-and-export')).not.toBeNull();
  });

  it('makes every mention of the support address a link to write to it, the words unchanged', () => {
    render(<PrivacyView blocks={PRIVACY_BLOCKS} signedIn={false} />);
    const main = within(screen.getByRole('main'));
    const text = screen.getByRole('main').textContent ?? '';
    const mentions = text.split(SUPPORT_EMAIL).length - 1;
    expect(mentions).toBeGreaterThan(1);
    const mails = main.getAllByRole('link', { name: SUPPORT_EMAIL });
    expect(mails).toHaveLength(mentions);
    for (const a of mails) expect(a).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    // Bold stays bold: the link sits inside the document's own `<strong>`.
    expect(mails.some((a) => a.parentElement?.tagName === 'STRONG')).toBe(true);
  });
});

describe('MarkdownDocument', () => {
  it('draws every mark with the app’s own elements, and opens a link off the site in a new tab', () => {
    const blocks: MarkdownBlock[] = [
      { kind: 'heading', level: 1, id: 'doc', inline: [{ kind: 'text', text: 'Doc' }] },
      { kind: 'heading', level: 3, id: 'part', inline: [{ kind: 'text', text: 'Part' }] },
      { kind: 'heading', level: 4, id: 'bit', inline: [{ kind: 'text', text: 'Bit' }] },
      {
        kind: 'paragraph',
        inline: [
          { kind: 'strong', children: [{ kind: 'text', text: 'Bold' }] },
          { kind: 'em', children: [{ kind: 'text', text: 'lean' }] },
          { kind: 'code', text: 'code' },
          { kind: 'link', href: 'https://example.org', children: [{ kind: 'text', text: 'out' }] },
          { kind: 'link', href: '#part', children: [{ kind: 'text', text: 'in' }] },
          {
            kind: 'link',
            href: 'mailto:support@skate.report',
            children: [{ kind: 'text', text: 'write' }],
          },
        ],
      },
      { kind: 'list', items: [[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two' }]] },
    ];
    render(<MarkdownDocument blocks={blocks} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Part' })).toHaveAttribute('id', 'part');
    expect(screen.getByRole('heading', { level: 4, name: 'Bit' })).toBeInTheDocument();
    expect(screen.getByText('Bold').tagName).toBe('STRONG');
    expect(screen.getByText('lean').tagName).toBe('EM');
    expect(screen.getByText('code').tagName).toBe('CODE');
    const out = screen.getByRole('link', { name: /out/ });
    expect(out).toHaveAttribute('target', '_blank');
    expect(out).toHaveAttribute('rel', 'noreferrer');
    expect(out).toHaveTextContent('(opens in a new tab)');
    expect(screen.getByRole('link', { name: 'in' })).not.toHaveAttribute('target');
    // A mail link opens the mail app, not an empty tab.
    expect(screen.getByRole('link', { name: 'write' })).not.toHaveAttribute('target');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('SupportView', () => {
  it('names one address, as a link to write to it, and points at deleting an account', () => {
    const onNavigate = vi.fn();
    render(<SupportView signedIn={false} onNavigate={onNavigate} />);
    expect(screen.getByRole('heading', { level: 1, name: SUPPORT.title })).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    const mails = main.getAllByRole('link', { name: SUPPORT_EMAIL });
    expect(mails).toHaveLength(3);
    for (const a of mails) expect(a).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    expect(main.getByText(SUPPORT.signedIn)).toBeInTheDocument();
    // Signed in but kept from Settings (suspended, or held on a step): the address is the way.
    expect(
      main.getByText(/If you can’t get to Settings, or the app won’t let you/),
    ).toHaveTextContent(SUPPORT.stuck);
    fireEvent.click(main.getByRole('link', { name: SUPPORT.data.link }));
    expect(onNavigate).toHaveBeenCalledWith('/delete-account');
    const text = screen.getByRole('main').textContent ?? '';
    expect(text.match(/[^\s@]+@[^\s@]+\.[a-z]+/gi)?.every((a) => a === SUPPORT_EMAIL)).toBe(true);
  });
});

describe('DeleteAccountView', () => {
  it('says how, signed in or not, and what happens, with the notice’s section a click away', () => {
    const onNavigate = vi.fn();
    render(<DeleteAccountView signedIn onNavigate={onNavigate} />);
    expect(
      screen.getByRole('heading', { level: 1, name: DELETE_ACCOUNT.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(DELETE_ACCOUNT.how)).toBeInTheDocument();
    const stuck = screen.getByText(/If you can’t get to Settings, or the app won’t let you/);
    expect(stuck).toHaveTextContent(DELETE_ACCOUNT.stuck);
    expect(within(stuck).getByRole('link', { name: SUPPORT_EMAIL })).toHaveAttribute(
      'href',
      `mailto:${SUPPORT_EMAIL}`,
    );
    expect(
      within(screen.getByRole('main'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([...DELETE_ACCOUNT.what]);
    fireEvent.click(screen.getByRole('link', { name: DELETE_ACCOUNT.more }));
    expect(onNavigate).toHaveBeenCalledWith('/privacy#retention-deletion-and-export');
    // The anchor it lands on is the notice's own heading.
    expect(
      PRIVACY_BLOCKS.some((b) => b.kind === 'heading' && b.id === 'retention-deletion-and-export'),
    ).toBe(true);
  });
});

describe('TermsView', () => {
  it('is the terms the Terms step asks a new account to accept', () => {
    render(<TermsView signedIn={false} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Terms of Use' })).toBeInTheDocument();
    expect(screen.getByText(/Gli is not a safety authority/i)).toBeInTheDocument();
  });

  it('makes the support address a link to write to it', () => {
    render(<TermsView signedIn={false} />);
    const main = within(screen.getByRole('main'));
    const text = screen.getByRole('main').textContent ?? '';
    const mails = main.getAllByRole('link', { name: SUPPORT_EMAIL });
    expect(mails.length).toBeGreaterThan(0);
    expect(mails).toHaveLength(text.split(SUPPORT_EMAIL).length - 1);
    for (const a of mails) expect(a).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
  });
});

describe('DevBanner', () => {
  it('says this is the test site, long and short, with room for when it was refreshed', () => {
    const { rerender } = render(<DevBanner />);
    const note = screen.getByRole('note', { name: 'Test site' });
    expect(note).toHaveTextContent(DEV_BANNER.label);
    expect(note).toHaveTextContent(DEV_BANNER.text);
    expect(note).toHaveTextContent(DEV_BANNER.short);
    expect(note).not.toHaveTextContent('Last refreshed');
    rerender(<DevBanner refreshed="Dec 17" />);
    expect(screen.getByRole('note')).toHaveTextContent('Last refreshed Dec 17.');
  });
});
