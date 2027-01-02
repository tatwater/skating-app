import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { goToFirstGap } from './firstGap';

const sheet = (html: string) => {
  document.body.innerHTML = html;
  return document.body;
};
const at = (html: string) => {
  goToFirstGap(sheet(html));
  return document.activeElement?.id;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('where a refused Post goes', () => {
  it('is a question left out before anything wrong with an answer', () => {
    expect(
      at(
        '<div data-to-fix><input id="figure"></div><div data-gap><button data-slot="sheet-section-trigger" id="needed"></button></div>',
      ),
    ).toBe('needed');
  });

  it('is the reading with no number, in its box, and not the reading before it', () => {
    const reading = (id: string, mark = '') =>
      `<div ${mark}><button id="mode-${id}"></button><input id="${id}"></div>`;
    expect(at(reading('fine') + reading('empty', 'data-to-fix'))).toBe('empty');
  });

  it('is that reading’s first button when it’s entered with no box', () => {
    expect(at('<div data-to-fix><button id="number"></button></div>')).toBe('number');
  });

  const section = (open: boolean, id: string) =>
    `<div data-slot="sheet-section"><button data-slot="sheet-section-trigger" aria-expanded="${open}" id="line-${id}"></button><div data-to-fix><input id="${id}"></div></div>`;

  it('is the first of two things to fix, down the page', () => {
    expect(at(section(true, 'seen') + section(true, 'number'))).toBe('seen');
  });

  it('is never an answer nobody can see, behind a folded line', () => {
    expect(at(section(false, 'seen') + section(true, 'number'))).toBe('number');
  });

  it('is the line that opens it, where every one of them is folded away', () => {
    expect(at(section(false, 'seen') + section(false, 'number'))).toBe('line-seen');
  });

  it('is the line that’s too long', () => {
    expect(at('<textarea data-too-long id="line"></textarea>')).toBe('line');
  });

  it('is the first answer of one of the three at the top, with its title in view', () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'));
    expect(
      at(
        '<div data-slot="sheet-question" id="seen" data-gap><p>Needed</p><button id="ice"></button><button id="shore"></button></div>',
      ),
    ).toBe('ice');
    expect(scrolled.map((el) => el.id)).toEqual(['seen']);
  });
});
