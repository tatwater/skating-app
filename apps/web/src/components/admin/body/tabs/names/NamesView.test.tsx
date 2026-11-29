import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NamesView } from './NamesView';
import { MASCOMA_NAMES } from './namesFixtures';

/**
 * The contested line (B01-7b, D330): a body the campaign queues as `class-dissent` — which no Corpus
 * lane lists since the old review page retired — says so under its class, with each refusal's basis.
 */
describe('Body › Names: the contested line', () => {
  it('names the question and each refusal, under the class', () => {
    render(
      <NamesView
        data={{
          ...MASCOMA_NAMES,
          dissent: ['OSM refuses it as water we cover (wetland=tidalflat)'],
        }}
      />,
    );
    const line = document.querySelector('[data-slot="class-dissent"]');
    expect(line).not.toBeNull();
    expect(line?.closest('[data-slot="class"]')).not.toBeNull();
    expect(screen.getByText('A catalog says it isn’t water we cover')).toBeTruthy();
    expect(screen.getByText('OSM refuses it as water we cover (wetland=tidalflat)')).toBeTruthy();
  });

  it('draws nothing for a body that isn’t contested', () => {
    render(<NamesView data={{ ...MASCOMA_NAMES, dissent: [] }} />);
    expect(document.querySelector('[data-slot="class-dissent"]')).toBeNull();
    expect(screen.queryByText('A catalog says it isn’t water we cover')).toBeNull();
  });
});
