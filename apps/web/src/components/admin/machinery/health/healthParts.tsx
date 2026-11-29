import type { HealthTone } from '@skating/core';
import { type ReactElement, useState } from 'react';

import { Button } from '@/components/kit/button';
import { StatusDot } from '@/components/kit/status-dot';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';

import type { RunNowGate } from './healthModel';
import * as H from './healthWords';

/**
 * **Health's small shared pieces**: a tone's ink and square, the outlined link chip (*Weather →*,
 * *Runs →*) every section draws, and *Run now* (one control, in a *Needs a look* row and the runs
 * drawer's foot).
 */

/** How the page renders a link to `href` (the router's `Link` in the app, an anchor in a story). */
export type LinkTo = (href: string) => ReactElement;

/** A tone's ink: red needs a person, amber is late or retrying, running lit, the rest quiet. */
export const TONE_TEXT: Readonly<Record<HealthTone, string>> = {
  red: 'text-bad',
  amber: 'text-warn',
  live: 'text-fg',
  ok: 'text-fg2',
  quiet: 'text-fg3',
};

/** A tone's square (the boards' `.sq`): running is lit, a job not recorded yet hollow. */
export function ToneDot({ tone, className }: { tone: HealthTone; className?: string }) {
  return (
    <StatusDot
      data-health-tone={tone}
      tone={
        tone === 'red' ? 'bad' : tone === 'amber' ? 'warn' : tone === 'quiet' ? 'hollow' : 'quiet'
      }
      className={cn(tone === 'live' && 'bg-fg', className)}
    />
  );
}

/** The outlined link chip ending in its arrow, to `href`. */
export function GoLink({
  href,
  label,
  linkTo,
  className,
  slot = 'health-go',
}: {
  href: string;
  label: string;
  linkTo: LinkTo;
  className?: string;
  slot?: string;
}) {
  return (
    <Button
      variant="link"
      size="row"
      data-slot={slot}
      nativeButton={false}
      render={linkTo(href)}
      className={className}
    >
      {label}
    </Button>
  );
}

/**
 * ***Run now*** for one of Health's six: busy while its press is out; drawn disabled with the
 * summary's known refusal as its tooltip; every other refusal is the server's toast at the press.
 */
export function RunNowButton({
  gate,
  title,
  onPress,
  wide = false,
}: {
  gate: NonNullable<RunNowGate>;
  /** The cron it starts, by its title (the tooltip says so). */
  title: string;
  onPress: (job: NonNullable<RunNowGate>['job']) => Promise<boolean>;
  wide?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const refused = gate.refusal !== null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={wide ? 'primary' : 'outline'}
            size={wide ? 'default' : 'row'}
            data-slot="health-run-now"
            data-job={gate.job}
            disabled={refused}
            focusableWhenDisabled
            loading={busy}
            className={cn(wide && 'w-full')}
            onClick={() => {
              if (refused || busy) return;
              setBusy(true);
              void onPress(gate.job).finally(() => setBusy(false));
            }}
          />
        }
      >
        {H.RUN_NOW}
      </TooltipTrigger>
      <TooltipContent>{gate.refusal ?? H.runNowWhat(title)}</TooltipContent>
    </Tooltip>
  );
}
