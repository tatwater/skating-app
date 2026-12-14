import { describe, expect, it } from 'vitest';
import { emailText, MAX_QUOTE_DEPTH } from './emailText';
import { inboundBody, openingExcerpt } from './inbound';
import { splitQuoted } from './quoted';

/**
 * An email with only an HTML part, brought in as the ingest brings it: the body from
 * `inboundBody`, then the split the console folds by and the excerpt the ticket row keeps.
 */
function ingest(html: string) {
  const { body } = inboundBody({ html });
  const { fresh, quoted } = splitQuoted(body);
  expect(fresh + quoted).toBe(body);
  return { body, fresh, quoted, excerpt: openingExcerpt(body) };
}

// ── Replies as each mail program writes them, with nothing but an HTML part ──────────────────────

/** A Gmail reply's HTML part, as Gmail writes it (the same part `emailText.test.ts` reads). */
const GMAIL_HTML = [
  '<div dir="ltr"><div>Hi there,</div><div><br></div>',
  '<div>The lot at the north end is plowed &amp; the gate&#39;s open.</div>',
  '<div>Thanks,<br>Sam</div></div><br><div class="gmail_quote">',
  '<div dir="ltr" class="gmail_attr">On Sun, Dec 13, 2026 at 9:41 AM Gli Support &lt;',
  '<a href="mailto:support@skate.report">support@skate.report</a>&gt; wrote:<br></div>',
  '<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex">Which lot?</blockquote></div>',
].join('');

/** Apple Mail on a Mac: the attribution sits inside the quote, then Apple's interchange break. */
const APPLE_MAIL_HTML = [
  '<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"></head>',
  '<body style="overflow-wrap: break-word; -webkit-nbsp-mode: space;">',
  '<div>Near the boat launch, about 50 m out.</div><div><br></div><div>Pat</div>',
  '<div><br><blockquote type="cite"><div>On Dec 13, 2026, at 9:41 AM, Gli Support ',
  '&lt;support@skate.report&gt; wrote:</div><br class="Apple-interchange-newline">',
  '<div><div>Where on the lake?</div></div></blockquote></div><br></body></html>',
].join('');

/** Mail on an iPhone: the attribution in a quote of its own, the message in a second one. */
const IOS_MAIL_HTML = [
  '<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"></head>',
  '<body dir="auto"><div dir="ltr">Near the boat launch.</div><div dir="ltr"><br>',
  '<blockquote type="cite">On Dec 13, 2026, at 9:41 AM, Gli Support ',
  '&lt;support@skate.report&gt; wrote:<br><br></blockquote></div>',
  '<blockquote type="cite"><div dir="ltr">\u{feff}<div>Where on the lake?</div></div>',
  '</blockquote></body></html>',
].join('');

/** Thunderbird: the attribution in a `moz-cite-prefix` div, above a cited quote. */
const THUNDERBIRD_HTML = [
  '<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">',
  '</head><body><p>It was the east shore, by the big rock.</p><p>Pat<br></p>',
  '<div class="moz-cite-prefix">On 12/13/26 9:41 AM, Gli Support wrote:<br></div>',
  '<blockquote type="cite" cite="mid:abc123@skate.report"><p>Which shore was it?</p>',
  '</blockquote></body></html>',
].join('');

/** Yahoo Mail: the quoted history in a `yahoo_quoted` div, with no quote element in it. */
const YAHOO_HTML = [
  '<html><head></head><body><div class="ydp3f1c yahoo-style-wrap" ',
  'style="font-family:Helvetica Neue, Helvetica, Arial, sans-serif;font-size:13px;">',
  '<div dir="ltr" data-setdir="false">Thanks, I&#39;ll look again Saturday.</div></div>',
  '<div id="yahoo_quoted_8812345678" class="yahoo_quoted">',
  '<div style="font-family:\'Helvetica Neue\', Helvetica, Arial, sans-serif;color:#26282a;">',
  '<div>On Sunday, December 13, 2026 at 09:41:12 AM EST, Gli Support ',
  '&lt;support@skate.report&gt; wrote:</div><div><br></div><div><br></div>',
  '<div><div id="yiv0123456789"><div>Is the north end still open water?</div></div></div>',
  '</div></div></body></html>',
].join('');

/** Outlook on Windows: no quote element, a top-bordered div, then the header lines. */
const OUTLOOK_HTML = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<style><!-- p.MsoNormal {margin:0in; font-size:11.0pt;} --></style></head>
<body lang="EN-US" link="#0563C1"><div class="WordSection1">
<p class="MsoNormal">Yes, that was me. I&#8217;ll send a photo.<o:p></o:p></p>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
<p class="MsoNormal">Pat<o:p></o:p></p>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in">
<p class="MsoNormal"><b>From:</b> Gli Support &lt;support@skate.report&gt; <br>
<b>Sent:</b> Sunday, December 13, 2026 9:41 AM<br>
<b>To:</b> Pat &lt;pat@example.com&gt;<br>
<b>Subject:</b> RE: Lake Morey<o:p></o:p></p></div>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
<p class="MsoNormal">Was that your report from this morning?<o:p></o:p></p>
</div></body></html>`;

/** Outlook on the web: a rule, `divRplyFwdMsg` holding the header lines, the message after it. */
const OUTLOOK_WEB_HTML = [
  '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8">',
  '<style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style>',
  '</head><body dir="ltr"><div class="elementToProof" style="font-family: Aptos, sans-serif;">',
  'The east side, past the island.</div><div id="appendonsend"></div>',
  '<hr style="display:inline-block;width:98%" tabindex="-1">',
  '<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt">',
  '<b>From:</b> Gli Support &lt;support@skate.report&gt;<br><b>Sent:</b> Sunday, December 13, ',
  '2026 9:41 AM<br><b>To:</b> Pat Doe &lt;pat@example.com&gt;<br><b>Subject:</b> Re: Lake Morey',
  '</font><div>&nbsp;</div></div><div>Could you say where on the lake?</div></body></html>',
].join('');

describe('an HTML-only reply folds its quoted history as plain text does', () => {
  it('Gmail: the excerpt is the new words, the full body keeps the quote', () => {
    const { body, fresh, quoted, excerpt } = ingest(GMAIL_HTML);
    expect(excerpt).toBe(
      "Hi there,\n\nThe lot at the north end is plowed & the gate's open.\nThanks,\nSam",
    );
    expect(fresh.trim()).toBe(excerpt);
    expect(quoted).toBe(
      'On Sun, Dec 13, 2026 at 9:41 AM Gli Support <support@skate.report> wrote:\n\n> Which lot?',
    );
    expect(body).toContain('Which lot?');
  });

  it('Apple Mail on a Mac: the quote holds its attribution, and folds whole', () => {
    const { body, quoted, excerpt } = ingest(APPLE_MAIL_HTML);
    expect(body).toBe(
      [
        'Near the boat launch, about 50 m out.',
        '',
        'Pat',
        '',
        '> On Dec 13, 2026, at 9:41 AM, Gli Support <support@skate.report> wrote:',
        '>',
        '> Where on the lake?',
      ].join('\n'),
    );
    expect(excerpt).toBe('Near the boat launch, about 50 m out.\n\nPat');
    expect(quoted.startsWith('> On Dec 13')).toBe(true);
  });

  it('Mail on an iPhone: two quotes in a row read as one', () => {
    const { body, excerpt } = ingest(IOS_MAIL_HTML);
    expect(body).toBe(
      [
        'Near the boat launch.',
        '',
        '> On Dec 13, 2026, at 9:41 AM, Gli Support <support@skate.report> wrote:',
        '>',
        '> Where on the lake?',
      ].join('\n'),
    );
    expect(excerpt).toBe('Near the boat launch.');
  });

  it('Thunderbird: the attribution above the quote introduces it', () => {
    const { body, quoted, excerpt } = ingest(THUNDERBIRD_HTML);
    expect(excerpt).toBe('It was the east shore, by the big rock.\n\nPat');
    expect(quoted).toBe('On 12/13/26 9:41 AM, Gli Support wrote:\n\n> Which shore was it?');
    expect(body.endsWith('> Which shore was it?')).toBe(true);
  });

  it('Yahoo: its yahoo_quoted div is read as a quote', () => {
    const { body, quoted, excerpt } = ingest(YAHOO_HTML);
    expect(excerpt).toBe("Thanks, I'll look again Saturday.");
    expect(quoted).toBe(
      [
        '> On Sunday, December 13, 2026 at 09:41:12 AM EST, Gli Support <support@skate.report> wrote:',
        '>',
        '> Is the north end still open water?',
      ].join('\n'),
    );
    expect(body).toContain('Is the north end still open water?');
  });

  it('Outlook on Windows: its header lines are found as text, with no quote marks', () => {
    const { quoted, excerpt } = ingest(OUTLOOK_HTML);
    expect(excerpt).toBe('Yes, that was me. I’ll send a photo.\n\nPat');
    expect(quoted).toBe(
      [
        'From: Gli Support <support@skate.report>',
        'Sent: Sunday, December 13, 2026 9:41 AM',
        'To: Pat <pat@example.com>',
        'Subject: RE: Lake Morey',
        '',
        'Was that your report from this morning?',
      ].join('\n'),
    );
  });

  it('Outlook on the web: its divRplyFwdMsg is not marked, so its header lines still split it', () => {
    const { quoted, excerpt } = ingest(OUTLOOK_WEB_HTML);
    expect(excerpt).toBe('The east side, past the island.');
    expect(quoted.startsWith('From: Gli Support <support@skate.report>\nSent:')).toBe(true);
    expect(quoted.endsWith('Could you say where on the lake?')).toBe(true);
  });
});

describe('a quote never takes the person’s words from the excerpt', () => {
  it('a message that is all quote is all new words', () => {
    const { body, quoted, excerpt } = ingest(
      '<blockquote>The ice was gray<br>near the launch<br>this morning</blockquote>',
    );
    expect(body).toBe('> The ice was gray\n> near the launch\n> this morning');
    expect(quoted).toBe('');
    expect(excerpt).toBe(body);
  });

  it('a passage quoted and answered below keeps the answer, and the passage, new', () => {
    const { body, quoted, excerpt } = ingest(
      '<blockquote>Is the north lot plowed?<br>And the gate?<br>And the ramp?</blockquote>' +
        '<div>Yes to all three, as of this morning.</div>',
    );
    expect(body).toBe(
      '> Is the north lot plowed?\n> And the gate?\n> And the ramp?\n\nYes to all three, as of this morning.',
    );
    expect(quoted).toBe('');
    expect(excerpt).toBe(body);
  });

  it('an answer written between quoted passages keeps the whole message new', () => {
    const { quoted, excerpt } = ingest(
      '<div>Hi,</div><blockquote>Which lot?</blockquote><div>The north one.</div>' +
        '<blockquote>And when?</blockquote><div>At noon.</div>',
    );
    expect(quoted).toBe('');
    expect(excerpt).toBe('Hi,\n\n> Which lot?\n\nThe north one.\n\n> And when?\n\nAt noon.');
  });

  it('a short bare quote at the end stays the person’s, as in plain text', () => {
    const { quoted } = ingest(
      '<div>It said:</div><blockquote>TypeError: x is undefined</blockquote>',
    );
    expect(quoted).toBe('');
  });

  it('an unclosed quote runs to the end, as in a browser, and folds only by the usual rules', () => {
    const tail = ingest('<div>Reply</div><blockquote>one<br>two<br>three');
    expect(tail.body).toBe('Reply\n\n> one\n> two\n> three');
    expect(tail.excerpt).toBe('Reply');
    // With nothing above it, it is the whole message: all new words.
    const whole = ingest('<blockquote>question<div>my answer</div>');
    expect(whole.body).toBe('> question\n> my answer');
    expect(whole.excerpt).toBe(whole.body);
  });

  it('a gmail_quote div is not a quote: its words stay new', () => {
    const { body, quoted, excerpt } = ingest(
      '<div>Hi</div><div class="gmail_quote">line one<br>line two<br>line three</div>',
    );
    expect(body).toBe('Hi\nline one\nline two\nline three');
    expect(quoted).toBe('');
    expect(excerpt).toBe(body);
  });

  it('a yahoo_quoted div around the person’s own words folds them, and loses none', () => {
    const { body, quoted, excerpt } = ingest(
      '<div>Hi</div><div class="yahoo_quoted">line one<br>line two<br>line three</div>',
    );
    expect(body).toBe('Hi\n> line one\n> line two\n> line three');
    expect(excerpt).toBe('Hi');
    expect(quoted).toBe('> line one\n> line two\n> line three');
    // As the whole message, it is new words.
    expect(ingest('<div class="yahoo_quoted">my words</div>').excerpt).toBe('> my words');
  });
});

describe('an editor’s indent is not a quote', () => {
  const GMAIL_INDENT = '<blockquote style="margin:0 0 0 40px;border:none;padding:0px">';
  const APPLE_INDENT = '<blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;">';
  const GMAIL_QUOTE =
    '<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">';
  const APPLE_QUOTE = '<blockquote type="cite">';

  it('Gmail’s and Apple Mail’s Indent keep the person’s words unmarked, and in the excerpt', () => {
    for (const indent of [GMAIL_INDENT, APPLE_INDENT]) {
      const html = `<div dir="ltr">Hi,${indent}<div>The north end is open water.</div><div>Stay off it.</div></blockquote><div>Pat</div></div>`;
      expect(emailText(html)).toBe('Hi,\n\nThe north end is open water.\nStay off it.\n\nPat');
      expect(ingest(html).excerpt).toContain('Stay off it.');
    }
  });

  it('reads `border: none` in any case and spacing, among other declarations', () => {
    expect(emailText('<blockquote STYLE=" Border : NONE ">mine</blockquote>')).toBe('mine');
    expect(emailText("<blockquote style='color:red;border:none'>mine</blockquote>")).toBe('mine');
    expect(emailText('<blockquote style="border:none 0">q</blockquote>')).toBe('> q');
    expect(emailText('<blockquote style="border-left:none">q</blockquote>')).toBe('> q');
    expect(emailText('<blockquote style="border">q</blockquote>')).toBe('> q');
  });

  it('a real quote stays one: Gmail’s gmail_quote, Apple’s type=cite, styled any way', () => {
    expect(emailText(`${GMAIL_QUOTE}old</blockquote>`)).toBe('> old');
    expect(emailText(`${APPLE_QUOTE}old</blockquote>`)).toBe('> old');
    expect(emailText('<blockquote type=cite style="border:none">old</blockquote>')).toBe('> old');
    expect(
      emailText('<blockquote class="x gmail_quote" style="border:none">old</blockquote>'),
    ).toBe('> old');
  });

  it('an indent inside a real quote, or a real quote inside an indent, keeps the depths balanced', () => {
    expect(
      emailText(
        `new${APPLE_QUOTE}old${GMAIL_INDENT}indented old</blockquote>more old</blockquote>after`,
      ),
    ).toBe('new\n\n> old\n>\n> indented old\n>\n> more old\n\nafter');
    expect(
      emailText(`${GMAIL_INDENT}mine${GMAIL_QUOTE}theirs</blockquote>mine again</blockquote>end`),
    ).toBe('mine\n\n> theirs\n\nmine again\n\nend');
  });
});

describe('emailText: how a quote is marked', () => {
  it('nests the prefix, and marks a blank line inside a quote as its bare >', () => {
    expect(
      emailText(
        '<div>Reply</div><blockquote>On Sat, Pat wrote:<br><blockquote>On Fri, Sam wrote:<br>' +
          '<blockquote>first</blockquote></blockquote></blockquote>after',
      ),
    ).toBe(
      [
        'Reply',
        '',
        '> On Sat, Pat wrote:',
        '>',
        '> > On Fri, Sam wrote:',
        '> >',
        '> > > first',
        '',
        'after',
      ].join('\n'),
    );
    expect(emailText('<blockquote>a<br><br><br><br>b</blockquote>')).toBe('> a\n>\n> b');
  });

  it(`gives a line at most ${MAX_QUOTE_DEPTH} levels, however deep the nesting`, () => {
    const deep = `${'<blockquote>'.repeat(MAX_QUOTE_DEPTH + 3)}deep${'</blockquote>'.repeat(MAX_QUOTE_DEPTH + 3)}out`;
    expect(emailText(deep)).toBe(`${'> '.repeat(MAX_QUOTE_DEPTH)}deep\n\nout`);
  });

  it('marks a quote inside a list, a table or a pre, line by line', () => {
    expect(emailText('<ul><li>Lot A<blockquote>quoted</blockquote>mine</li></ul>')).toBe(
      'Lot A\n\n> quoted\n\nmine',
    );
    expect(
      emailText('<table><tr><td>Lake</td><td><blockquote>Morey</blockquote></td></tr></table>'),
    ).toBe('Lake\n\n> Morey');
    expect(emailText('<blockquote><pre>a\n\n\nb</pre></blockquote>')).toBe('> a\n>\n> b');
  });

  it('lets a stray close change nothing, and a quote opened unseen mark nothing', () => {
    expect(emailText('a</blockquote>b</div>c')).toBe('a\n\nb\nc');
    expect(emailText('<template><blockquote></template>words')).toBe('words');
    expect(emailText('<blockquote>q<template></blockquote></template>still')).toBe('> qstill');
  });

  it('reads a wrapper div’s class as HTML does', () => {
    const wrapped = (open: string) => emailText(`${open}w</div>after`);
    expect(wrapped('<div class="yahoo_quoted">')).toBe('> w\nafter');
    expect(wrapped("<div class='a yahoo_quoted b'>")).toBe('> w\nafter');
    expect(wrapped('<div class=yahoo_quoted>')).toBe('> w\nafter');
    expect(wrapped('<DIV CLASS = "x\tYAHOO_QUOTED">')).toBe('> w\nafter');
    expect(wrapped('<div hidden data-x=1 / class="yahoo_quoted">')).toBe('> w\nafter');
    expect(wrapped('<div =x class="yahoo_quoted">')).toBe('> w\nafter');
    // Only the first class attribute counts; a class named in another value is no class.
    expect(wrapped('<div class="a" class="yahoo_quoted">')).toBe('w\nafter');
    expect(wrapped('<div title="class=yahoo_quoted">')).toBe('w\nafter');
    expect(wrapped('<div class="yahoo_quoted_x">')).toBe('w\nafter');
    expect(wrapped('<div id="yahoo_quoted">')).toBe('w\nafter');
    expect(wrapped('<div class>')).toBe('w\nafter');
    expect(wrapped('<p class="yahoo_quoted">')).toBe('w\nafter');
    // `b='x` is an unquoted value, so its `'` opens nothing; `c="` does, and is never closed, so
    // the tag takes the rest of the email, as in a browser.
    expect(wrapped("<div a=b='x c=\"y' class=yahoo_quoted>")).toBe('');
  });

  it('ends a wrapper at its own close, past the divs inside it', () => {
    expect(emailText('<div class="yahoo_quoted"><div>a</div><div><div>b</div></div>c</div>d')).toBe(
      '> a\n> b\n> c\nd',
    );
  });

  it('keeps a person’s own > text as typed', () => {
    expect(emailText('&gt; 5 cm cracks<br>&gt; stay off')).toBe('> 5 cm cracks\n> stay off');
    expect(emailText('<blockquote>&gt; own</blockquote>')).toBe('> > own');
  });
});
