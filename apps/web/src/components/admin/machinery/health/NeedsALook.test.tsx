import { healthVerdict } from '@skating/core';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { NeedsALookRow } from './healthModel';
import { NeedsALook } from './NeedsALook';

/**
 * **A laptop run's row goes to its own page** (B05-3): a stalled summer aerial stage reads
 * *Summer aerial →* and opens its build, beside a corpus run's *Corpus →* and an enrichment run's
 * *Enrichment →*.
 */

const row = (key: 'corpus' | 'enrichment' | 'aerial', to: string): NeedsALookRow => ({
  key,
  title: `${key} run`,
  verdict: healthVerdict('stalled'),
  since: 1,
  detail: 'No word since 16:10 · check on your machine',
  link: { kind: 'page', family: 'onYourMachine', to },
  runNow: null,
});

describe('Needs a look’s laptop rows', () => {
  it('link each to its page, the summer aerial build by its stage row', () => {
    render(
      <NeedsALook
        rows={[
          row('aerial', '/admin/machinery/aerial?run=r1'),
          row('enrichment', '/admin/machinery/enrichment?run=r2'),
          row('corpus', '/admin/machinery/corpus?run=r3'),
        ]}
        // biome-ignore lint/a11y/useAnchorContent: the button renders its label into it
        linkTo={(href) => <a href={href} />}
        gateOf={() => null}
        titleOf={(j) => j}
        onRunNow={async () => true}
      />,
    );
    const links = [...document.querySelectorAll('[data-slot="health-go"]')];
    expect(screen.getByText('aerial run')).toBeInTheDocument();
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      [expect.stringContaining('Summer aerial'), '/admin/machinery/aerial?run=r1'],
      [expect.stringContaining('Enrichment'), '/admin/machinery/enrichment?run=r2'],
      [expect.stringContaining('Corpus'), '/admin/machinery/corpus?run=r3'],
    ]);
  });
});
