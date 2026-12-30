import { afterEach, describe, expect, it } from 'vitest';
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
        '<div data-no-figure><input id="figure"></div><div data-gap><button data-slot="sheet-section-trigger" id="needed"></button></div>',
      ),
    ).toBe('needed');
  });

  it('is the reading with no number, in its box, and not the reading before it', () => {
    const reading = (id: string, mark = '') =>
      `<div ${mark}><button id="mode-${id}"></button><input id="${id}"></div>`;
    expect(at(reading('fine') + reading('empty', 'data-no-figure'))).toBe('empty');
  });

  it('is that reading’s first button when it’s entered with no box', () => {
    expect(at('<div data-no-figure><button id="number"></button></div>')).toBe('number');
  });

  it('is the line that’s too long', () => {
    expect(at('<textarea data-too-long id="line"></textarea>')).toBe('line');
  });
});
