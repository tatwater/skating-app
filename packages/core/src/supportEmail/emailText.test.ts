import { describe, expect, it } from 'vitest';
import { emailText, emailTextWithin, lineDepth, MAX_QUOTE_DEPTH } from './emailText';
import { decodeEntities } from './entities';

/** A Gmail message's HTML part, as Gmail writes it. */
const GMAIL_HTML = [
  '<div dir="ltr"><div>Hi there,</div><div><br></div>',
  '<div>The lot at the north end is plowed &amp; the gate&#39;s open.</div>',
  '<div>Thanks,<br>Sam</div></div><br><div class="gmail_quote">',
  '<div dir="ltr" class="gmail_attr">On Sun, Dec 13, 2026 at 9:41 AM Gli Support &lt;',
  '<a href="mailto:support@skate.report">support@skate.report</a>&gt; wrote:<br></div>',
  '<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex">Which lot?</blockquote></div>',
].join('');

/** An Outlook message's HTML part: a head full of styles, Word's markup, a signature logo. */
const OUTLOOK_HTML = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<title>Re: Lake Morey</title>
<style><!--
p.MsoNormal {margin:0in; font-size:11.0pt;}
--></style>
<!--[if gte mso 9]><xml><o:shapedefaults v:ext="edit" spidmax="1026" /></xml><![endif]-->
</head>
<body lang="EN-US">
<div class="WordSection1">
<p class="MsoNormal">The ice by the boat launch looked &#8220;gray&#8221; this morning.<o:p></o:p></p>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
<p class="MsoNormal">Pat<o:p></o:p></p>
<p class="MsoNormal"><img width="80" src="cid:image001.png@01DB" alt="Logo"></p>
</div>
</body>
</html>`;

describe('emailText: real mail', () => {
  it('reads a Gmail message', () => {
    expect(emailText(GMAIL_HTML)).toBe(
      [
        'Hi there,',
        '',
        "The lot at the north end is plowed & the gate's open.",
        'Thanks,',
        'Sam',
        '',
        'On Sun, Dec 13, 2026 at 9:41 AM Gli Support <support@skate.report> wrote:',
        '',
        '> Which lot?',
      ].join('\n'),
    );
  });

  it('reads an Outlook message: no head, no style, no conditional comment, no logo', () => {
    expect(emailText(OUTLOOK_HTML)).toBe(
      'The ice by the boat launch looked “gray” this morning.\n\nPat',
    );
  });
});

describe('emailText: what is removed with its content', () => {
  it('drops script, style, title, template, noscript, svg, math and comments', () => {
    const html = [
      'a<script type="text/javascript">alert("x")</script>',
      'b<style>p { color: red }</style>',
      'c<title>T</title>',
      'd<template><p>T</p></template>',
      'e<noscript>N</noscript>',
      'f<svg viewBox="0 0 1 1"><text>S</text></svg>',
      'g<math><mi>M</mi></math>',
      'h<!-- C -->i',
    ].join('');
    expect(emailText(html)).toBe('abcdefghi');
  });

  it('ignores a tag inside a script, and a script tag’s case', () => {
    expect(emailText('a<SCRIPT>document.write("<p>x</p>")</SCRIPT >b')).toBe('ab');
    expect(emailText('a<script>"</scriptx>" still script</script>b')).toBe('ab');
  });

  it('lets an unclosed script, style, title, comment or tag take the rest', () => {
    expect(emailText('a<script>alert(1)')).toBe('a');
    expect(emailText('a<style>p{}')).toBe('a');
    expect(emailText('a<title>t')).toBe('a');
    expect(emailText('a<!-- never closed')).toBe('a');
    expect(emailText('a<p class="x')).toBe('a');
    expect(emailText('a<p class=x')).toBe('a');
    expect(emailText('a<script>x</script')).toBe('a');
    expect(emailText('a<!doctype')).toBe('a');
  });

  it('hides everything after an unclosed hidden element, but `<svg/>` hides nothing', () => {
    expect(emailText('a<template>b')).toBe('a');
    expect(emailText('a<svg/>b')).toBe('ab');
    expect(emailText('a<svg><svg></svg>hidden</svg>b')).toBe('ab');
    expect(emailText('a<svg><script>x</script></svg>b')).toBe('ab');
    expect(emailText('a</svg>b')).toBe('ab');
    expect(emailText('a<svg><g><path/>x</g></svg>b')).toBe('ab');
    expect(emailText('a<math><mrow>x</mrow></math>b')).toBe('ab');
  });

  it('ends the head at its close, any body tag, or its first words, as a browser does', () => {
    expect(emailText('<head>\n  </head>hi')).toBe('hi');
    expect(emailText('<head><style>x</style><div>hi</div>')).toBe('hi');
    // Words in an unclosed head are the body's first words, never lost.
    expect(emailText('<html><head><meta charset=utf-8>Hi, my account is locked<br>Sam')).toBe(
      'Hi, my account is locked\nSam',
    );
    expect(emailText('<head>junk</head>hi')).toBe('junkhi');
    expect(emailText('<head><meta charset="utf-8">junk<body>hi')).toBe('junk\nhi');
    expect(emailText('<head><link rel="x"><title>t</title>words')).toBe('words');
    // Raw text and hidden content in a head stay out, and whitespace keeps the head open.
    expect(emailText('<head> <title>T</title> <style>s</style> <script>x</script> </head>hi')).toBe(
      'hi',
    );
    expect(emailText('<head><noscript>n</noscript><meta x>\n<title>t</title>hi')).toBe('hi');
  });

  it('reads the empty comments and the bogus ones as HTML does', () => {
    expect(emailText('a<!-->b<!--->c')).toBe('abc');
    expect(emailText('a<!DOCTYPE html>b<?xml version="1.0"?>c</>d</ x>e')).toBe('abcde');
    expect(emailText('a<![CDATA[x]]>b')).toBe('ab');
  });
});

describe('emailText: structure becomes lines', () => {
  it('makes paragraphs stand apart and lines break', () => {
    expect(emailText('<p>one</p><p>two</p>')).toBe('one\n\ntwo');
    expect(emailText('<div>one</div><div>two</div>')).toBe('one\ntwo');
    expect(emailText('one<br>two<br/>three<BR />four')).toBe('one\ntwo\nthree\nfour');
    expect(emailText('<ul><li>a</li><li>b</li></ul>after')).toBe('a\nb\n\nafter');
    expect(emailText('<h1>Title</h1>body')).toBe('Title\n\nbody');
    expect(emailText('a<hr>b')).toBe('a\n\nb');
  });

  it('keeps table cells apart and rows on lines', () => {
    expect(
      emailText(
        '<table><tr><td>Lake</td><td>Morey</td></tr><tr><th>Ice</th><td>gray</td></tr></table>',
      ),
    ).toBe('Lake Morey\nIce gray');
  });

  it('collapses runs of blank lines to one', () => {
    expect(emailText('a<br><br><br><br>b')).toBe('a\n\nb');
    expect(emailText('<p></p><p></p>a<p></p><p></p><p></p>b<p></p>')).toBe('a\n\nb');
  });

  it('collapses whitespace like a browser, except in pre', () => {
    expect(emailText('  one\n   two \t three  ')).toBe('one two three');
    expect(emailText('a <b> b </b> c')).toBe('a b c');
    expect(emailText('<pre>  x\n    y</pre>z')).toBe('x\ny\n\nz');
    expect(emailText('<pre>a  b</pre>c  d')).toBe('a  b\n\nc d');
    expect(emailText('</pre>a  b')).toBe('a b');
  });

  it('reads CR, CRLF and form feed as a browser does', () => {
    expect(emailText('<pre>a\r\nb\rc</pre>')).toBe('a\nb\nc');
    expect(emailText('a\fb')).toBe('a b');
  });

  it('drops other tags and keeps their text, links and images included', () => {
    expect(
      emailText('<a href="https://evil.test">click</a> <img src="x" alt="y"> <span>z</span>'),
    ).toBe('click z');
    expect(emailText('<a title="x>y" href=\'a>b\'>ok</a>')).toBe('ok');
    expect(emailText('<a title = "x>y">ok</a>')).toBe('ok');
    expect(emailText('<p class=a"b>ok</p>')).toBe('ok');
  });
});

describe('emailText: text and characters', () => {
  it('keeps a less-than sign that starts no tag', () => {
    expect(emailText('2 < 3 and 5 <= 6, <3')).toBe('2 < 3 and 5 <= 6, <3');
    expect(emailText('a<')).toBe('a<');
    expect(emailText('a</')).toBe('a</');
  });

  it('decodes after stripping, so a decoded tag is text and never a tag', () => {
    expect(emailText('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>');
    expect(emailText('&lt;b&gt;bold&lt;/b&gt;')).toBe('<b>bold</b>');
    expect(emailText('&amp;lt;p&amp;gt;')).toBe('&lt;p&gt;');
  });

  it('removes control characters, raw or numeric', () => {
    expect(emailText('a\u0000b\u0007c\u007fd')).toBe('abcd');
    expect(emailText('a&#0;b&#7;c&#x7f;d&#10;e')).toBe('abcde');
  });

  it('is empty for nothing, whitespace or a non-string', () => {
    expect(emailText('')).toBe('');
    expect(emailText(' \n\t ')).toBe('');
    expect(emailText('<p> </p>')).toBe('');
    expect(emailText(undefined as unknown as string)).toBe('');
  });
});

describe('emailText: svg and math, as a browser ends them', () => {
  it('reads a `/` before the `>` as closing an svg or a math, so the words after it show', () => {
    expect(
      emailText(
        '<div>Hi</div><svg width=16 height=16/><div>The ice by the launch is cracked.</div>',
      ),
    ).toBe('Hi\nThe ice by the launch is cracked.');
    expect(emailText('<svg width=16 height=16/>words')).toBe('words');
    expect(emailText('<math display=block/>x')).toBe('x');
    expect(emailText('<svg viewBox="0 0 1 1" />y')).toBe('y');
  });

  it('ends them at an HTML tag a browser ends them at, and reads that tag as HTML', () => {
    expect(emailText('<svg><div>words</div>')).toBe('words');
    expect(emailText('<svg>hidden<p>shown</p>')).toBe('shown');
    expect(emailText('<svg><g><text>label</text></g><b>bold</b> after')).toBe('bold after');
    expect(emailText('<math><mrow>m</mrow><span>s</span>')).toBe('s');
    expect(emailText('<svg><math><svg>deep<div>out</div>')).toBe('out');
    expect(emailText('a<svg><br><p>x</p></svg>b')).toBe('a\n\nx\n\nb');
    expect(emailText('<svg><blockquote>q</blockquote>')).toBe('> q');
    // `<font>` ends them only with some attributes in a browser; here never.
    expect(emailText('<svg><font color=red>f</font></svg>z')).toBe('z');
  });

  it('keeps hidden what a browser keeps hidden', () => {
    expect(emailText('<svg><style><div>x</div></style></svg>a')).toBe('a');
    expect(emailText('<svg><script><p>x</p></script></svg>a')).toBe('a');
    expect(emailText('<svg><title><div>t</div></title></svg>a')).toBe('a');
    expect(emailText('<svg><text>t</text><desc>d</desc></svg>a')).toBe('a');
    expect(emailText('<template><svg><div>x</div></svg></template>y')).toBe('y');
    expect(emailText('<noscript><svg><div>x</div></svg></noscript>y')).toBe('y');
    expect(emailText('<script><svg><div>x</div></script>y')).toBe('y');
    expect(emailText('<head><title><div>x</div></title></head>y')).toBe('y');
  });

  it('ends nothing inside the elements a browser reads as HTML', () => {
    expect(emailText('<svg><desc>d<div>x</div></desc></svg>after')).toBe('after');
    expect(emailText('<svg><foreignObject><p>f</p></foreignObject></svg>z')).toBe('z');
    expect(emailText('<math><mi><div>x</div></mi></math>y')).toBe('y');
    expect(emailText('<math><annotation-xml><p>x</p></annotation-xml></math>y')).toBe('y');
    // Closed, or closing themselves, they hold nothing back.
    expect(emailText('<svg><desc>d</desc><div>x</div>')).toBe('x');
    expect(emailText('<svg><desc/><div>x</div>')).toBe('x');
    // An svg `<title/>` holds nothing, so the breakout after it ends the svg.
    expect(emailText('<svg><title/><div>x</div>')).toBe('x');
    expect(emailText('<svg></desc><div>x</div>')).toBe('x');
  });

  it('counts an integration point only under its own root', () => {
    // An `<mi>` in an svg, or a `<desc>` in a math, is a plain foreign element: a breakout ends it.
    expect(emailText('<svg><mi><span>a</span>')).toBe('a');
    expect(emailText('<math><desc><div>b</div>')).toBe('b');
    expect(emailText('<math><mi></mi><div>c</div>')).toBe('c');
    expect(emailText('<svg><math><mi><p>d</p>')).toBe('d');
  });

  it('closes an integration point only at its own end tag', () => {
    // A `</foreignObject>` closes no `<desc>`: the `<p>` is still inside it, so nothing shows.
    expect(emailText('<svg><desc></foreignObject><p>D2')).toBe('');
    expect(emailText('<svg><foreignObject></desc><p>F2')).toBe('');
    expect(emailText('<math><mi></mo><p>M')).toBe('');
    expect(emailText('<math><mo></mi><p>M')).toBe('');
    expect(emailText('<math><mn></ms><p>N')).toBe('');
    expect(emailText('<math><ms></mtext><p>S')).toBe('');
    expect(emailText('<math><mtext></mn><p>T')).toBe('');
    expect(emailText('<math><annotation-xml encoding="text/html"></mi><p>X')).toBe('');
    expect(emailText('<math><mi></annotation-xml><p>Y')).toBe('');
    // Its own end tag closes it, once: a second goes below nothing.
    expect(emailText('<svg><desc></desc><p>D')).toBe('D');
    expect(emailText('<math><mi></mi></mi><p>E')).toBe('E');
    expect(emailText('<svg><desc><desc></desc><p>still in</p></desc><p>out')).toBe('out');
    // An svg's close closes what it holds: a later svg starts with none open.
    expect(emailText('<svg><desc></svg><svg></desc><div>x</div>')).toBe('x');
    expect(emailText('<math><mi></math><math></mi><p>y')).toBe('y');
  });

  it('reads a self-closed title, style or script in svg or math as empty', () => {
    expect(emailText('<p>Hi</p><svg><title/><path d="M0"/></svg><p>The ice is cracked.</p>')).toBe(
      'Hi\n\nThe ice is cracked.',
    );
    expect(emailText('<svg><style/></svg>a')).toBe('a');
    expect(emailText('<math><script/></math>b')).toBe('b');
    // What a real one holds stays hidden.
    expect(emailText('<svg><style/><style>x</style></svg>a')).toBe('a');
    expect(emailText('<svg><script/><script>x</script></svg>a')).toBe('a');
    // In HTML, and in an integration point's HTML, the `/` means nothing: raw text to its close.
    expect(emailText('<title/>x</title>y')).toBe('y');
    expect(emailText('<p>a</p><title/><p>b</p>')).toBe('a');
    expect(emailText('<svg><desc><style/>x</desc><p>y')).toBe('');
  });

  it('shows what follows a self-closed style in svg once a breakout ends the svg, as a browser does', () => {
    // A browser: `<svg><style/>` is an empty SVG element, `<b/>` ends the svg, and `QZJX` is the
    // bold text of the body; the `</style>` after it is a stray end tag and ignored. (The case a
    // property found when its generator called that `<style />` a removed block.)
    expect(emailText('<svg a=b><style /><b/>QZJX</style>')).toBe('QZJX');
    // Without the breakout the text is the svg's own, which a browser doesn't draw.
    expect(emailText('<svg a=b><style />QZJX</style>')).toBe('');
    // And in HTML the same `<style />` is raw text to its close.
    expect(emailText('<style /><b/>QZJX</style>')).toBe('');
  });

  it('hides a self-closed block again once its svg or math has closed, as a browser does', () => {
    // After `</svg>` a browser is back in HTML, where `<style />` is raw text to its close. The
    // hidden-block property's generator doesn't make these: once an svg or math opens, it drops
    // any self-closed block after it rather than track when the svg ends.
    expect(emailText('<svg></svg><style />QZJX</style>after')).toBe('after');
    expect(emailText('<math></math><title/>QZJX</title>x')).toBe('x');
    expect(emailText('<svg><g>s</g></svg><script />QZJX</script>y')).toBe('y');
  });

  it('ends them at `</p>` and `</br>` too, as a browser does', () => {
    expect(emailText('<p><svg>hidden</p>a')).toBe('a');
    expect(emailText('<math>m</br>b')).toBe('b');
    expect(emailText('<svg><desc></p>x</desc></svg>y')).toBe('y');
  });
});

describe('emailTextWithin: a limit on what it builds', () => {
  it('stops once its text reaches the limit, and says so', () => {
    expect(emailTextWithin('abc', 3)).toEqual({ text: 'abc', stopped: false });
    expect(emailTextWithin('abc', 2)).toEqual({ text: 'ab', stopped: true });
    expect(emailTextWithin('ab<br>c', 3)).toEqual({ text: 'ab', stopped: true });
    expect(emailTextWithin('ab<p>', 3)).toEqual({ text: 'ab', stopped: true });
    expect(emailTextWithin('<p>ab</p>', 10)).toEqual({ text: 'ab', stopped: false });
    // Never half an emoji.
    expect(emailTextWithin('a\u{1F600}', 2)).toEqual({ text: 'a', stopped: true });
  });

  it('reads a limit that is no count as 0, and anything but a string as empty', () => {
    expect(emailTextWithin('abc', -1)).toEqual({ text: '', stopped: true });
    expect(emailTextWithin('abc', Number.NaN)).toEqual({ text: '', stopped: true });
    expect(emailTextWithin('', 0)).toEqual({ text: '', stopped: false });
    expect(emailTextWithin(42 as unknown as string, 10)).toEqual({ text: '', stopped: false });
  });

  it('bounds the lines it keeps by the limit, however many lines the email has', () => {
    const deep = `${'<blockquote>'.repeat(MAX_QUOTE_DEPTH)}<pre>${'x\n'.repeat(500_000)}`;
    const { text, stopped } = emailTextWithin(deep, 1_000);
    expect(stopped).toBe(true);
    const lines = text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(1_001);
    expect(text.length).toBeLessThanOrEqual(1_000 + 2 * MAX_QUOTE_DEPTH * lines.length);
    expect(lines[0]).toBe(`${'> '.repeat(MAX_QUOTE_DEPTH)}x`);
  });
});

describe('lineDepth', () => {
  it('is a line’s depth, capped, and 0 for a line with no words or no entry', () => {
    expect(lineDepth([2], 0)).toBe(2);
    expect(lineDepth([MAX_QUOTE_DEPTH + 4], 0)).toBe(MAX_QUOTE_DEPTH);
    expect(lineDepth([-1], 0)).toBe(0);
    expect(lineDepth([], 3)).toBe(0);
  });
});

describe('decodeEntities', () => {
  it('decodes the named set, case-sensitively, only with a semicolon', () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&apos;')).toBe('&<>"\'');
    expect(decodeEntities('&nbsp;&mdash;&hellip;&rsquo;&eacute;&Ouml;&aring;&shy;')).toBe(
      ' —…’éÖå',
    );
    expect(decodeEntities('&amp &AMP; &bogus; &constructor; &valueOf; &;')).toBe(
      '&amp &AMP; &bogus; &constructor; &valueOf; &;',
    );
    expect(decodeEntities('&verylongname;')).toBe('&verylongname;');
  });

  it('decodes numbers, decimal and hex, with or without the semicolon', () => {
    expect(decodeEntities('&#39;&#x2019;&#X201C;&#65&#x41;')).toBe("'’“AA");
    expect(decodeEntities('&#x1F6FC;')).toBe('\u{1f6fc}');
    expect(decodeEntities('&#0000065;')).toBe('A');
  });

  it('reads 128–159 as Windows-1252, as browsers do, and drops its holes', () => {
    expect(decodeEntities('&#146;&#150;&#128;')).toBe('’–€');
    expect(decodeEntities('a&#129;&#141;&#143;&#144;&#157;b')).toBe('ab');
  });

  it('drops controls, surrogates, zero and anything past U+10FFFF', () => {
    expect(decodeEntities('a&#1;&#31;&#127;&#xD800;&#xDFFF;&#0;&#x110000;&#99999999999;b')).toBe(
      'ab',
    );
  });

  it('leaves a reference with no number as typed', () => {
    expect(decodeEntities('&#;&#x;&#xg;&#a')).toBe('&#;&#x;&#xg;&#a');
    expect(decodeEntities('a&')).toBe('a&');
    expect(decodeEntities('plain')).toBe('plain');
  });
});
