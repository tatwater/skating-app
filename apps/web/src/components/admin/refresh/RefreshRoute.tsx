import { api } from '@skating/convex/api';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../reads/consoleReads';
import { useFailureToast } from '../reads/useFailureToast';
import { useMinuteNow } from '../shell/presence';
import { RefreshPage } from './RefreshPage';
import { type RefreshStatus, refreshView } from './refreshModel';
import * as W from './refreshWords';
import { useRefreshServer, useRefreshStart } from './useRefreshStart';

/**
 * **Refresh, wired** — the page `/admin/refresh` mounts on dev. It reads `devRefresh.status` (any
 * staff member) through the console's read layer: a failed read is a toast with *Try again*. The
 * press goes through `useRefreshStart` (a refusal is a toast). Off dev the server answers
 * `available: false` and the page sends the viewer to the Overview, as the layout does once it
 * knows the tier; the server refuses every refresh function there regardless.
 *
 * The run's state is the server's, followed live; the page's minute clock only decides when a
 * press that GitHub never picked up, or a run that stopped answering, frees the button.
 */
export function RefreshRoute() {
  const navigate = useNavigate();
  const { can } = useRole();
  const now = useMinuteNow();
  const { reads } = useConsoleReadSet({
    status: can('refresh.read') ? read(api.devRefresh.status, {}) : null,
  });
  const asked = reads.status as Loadable<RefreshStatus>;
  useFailureToast(isFailed(asked) ? asked : null, W.READ_FAILED, 'dev-refresh');
  const status = isFailed(asked) ? undefined : asked;

  const off = status !== undefined && !status.available;
  useEffect(() => {
    if (off) void navigate({ to: '/admin' });
  }, [off, navigate]);

  const server = useRefreshServer();
  const { start, starting } = useRefreshStart(server);
  const [dialogOpen, setDialogOpen] = useState(false);
  const view = useMemo(
    () => (status?.available === true ? refreshView(status, now) : null),
    [status, now],
  );
  if (view === null) return null;
  return (
    <RefreshPage
      view={view}
      now={now}
      starting={starting}
      dialogOpen={dialogOpen}
      onDialogOpenChange={setDialogOpen}
      onStart={() => {
        void start().then(() => setDialogOpen(false));
      }}
    />
  );
}
