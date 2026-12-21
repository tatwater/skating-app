/**
 * Story support: the Refresh page at a console page's size (1180 × 820 beside the rail) or a phone's
 * 360, drawn from the fixtures through the page's own view, and the press through its own write path
 * over a fake server (never the real action: it starts a real run). A press GitHub turns down for
 * its token lays the refused run over the board's status before the toast, as the real server's
 * row reaches the page's live read; the status passed in stays live under it, so a story's args
 * still change what the board shows. Story-only; nothing in the app imports it.
 */
import { ConvexError } from 'convex/values';
import { useMemo, useState } from 'react';

import { Toaster } from '@/components/kit/toast';
import { RefreshPage } from './RefreshPage';
import { NOW, TOKEN_REFUSED as REFUSED_RUN, status as statusOf, ZONE } from './refreshFixtures';
import type { RefreshAvailable } from './refreshModel';
import { refreshView } from './refreshModel';
import { useRefreshStart } from './useRefreshStart';

/** How the fake server answers a press. */
export type FakeAnswer = 'accepted' | 'busy' | 'github' | 'token' | 'hang';

/** The server's refusals, mirrored (`storyRefusals.test.ts` holds them to `REFRESH_REFUSALS`). */
export const BUSY_REFUSED = 'A refresh is already going. This page follows it.';
export const GITHUB_REFUSED =
  'GitHub didn’t take the start, so nothing changed on dev. Try again in a minute.';
export const TOKEN_REFUSED =
  'GitHub turned down the refresh’s token, so nothing changed on dev. It has most likely expired: the steps for a new one are on this page.';

export function RefreshBoard({
  status = statusOf(),
  answer = 'accepted',
  open = false,
  className = 'h-[51.25rem] w-[73.75rem]',
}: {
  status?: RefreshAvailable;
  answer?: FakeAnswer;
  /** The confirm drawn open. */
  open?: boolean;
  className?: string;
}) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [dialogOpen, setDialogOpen] = useState(open);
  const [started, setStarted] = useState(0);
  /** The run a fake token refusal wrote, laid over the status passed in. */
  const [refused, setRefused] = useState(false);
  const server = useMemo(
    () => ({
      start: async () => {
        if (answer === 'hang') return await new Promise<never>(() => {});
        if (answer === 'busy') throw new ConvexError(BUSY_REFUSED);
        if (answer === 'github') throw new ConvexError(GITHUB_REFUSED);
        if (answer === 'token') {
          setRefused(true);
          throw new ConvexError(TOKEN_REFUSED);
        }
        return { run: 'k17refreshrun0002' };
      },
    }),
    [answer],
  );
  const { start, starting } = useRefreshStart(server);
  return (
    <>
      <div
        ref={setFrame}
        data-slot="refresh-board"
        data-started={started}
        className={`relative border border-solid border-line bg-bg ${className}`}
      >
        <RefreshPage
          view={refreshView(refused ? { ...status, run: REFUSED_RUN } : status, NOW, ZONE)}
          now={NOW}
          timeZone={ZONE}
          starting={starting}
          dialogOpen={dialogOpen}
          onDialogOpenChange={setDialogOpen}
          container={frame}
          onStart={() => {
            void start().then((landed) => {
              if (landed) setStarted((n) => n + 1);
              setDialogOpen(false);
            });
          }}
        />
      </div>
      <Toaster />
    </>
  );
}
