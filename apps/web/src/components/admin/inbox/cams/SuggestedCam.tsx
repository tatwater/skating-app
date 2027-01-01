import { api } from '@skating/convex/api';
import { Link, useRouterState } from '@tanstack/react-router';
import { useAction, useMutation } from 'convex/react';
import { useMemo, useRef, useState } from 'react';

import { SkeletonBlock } from '@/components/kit/skeleton';
import { useTheme } from '@/components/theme-provider';
import { useRole } from '@/lib/useRole';
import { CamForm } from '../../body/tabs/cams/CamForm';
import { type CamDraft, fieldsOf } from '../../body/tabs/cams/camDraft';
import { CamPlaceMap } from '../../cams/placing/CamPlaceMap';
import type { Placement } from '../../cams/placing/placing';
import { embedOutline } from '../../corpus/map/headMapScene';
import { InspectorFrame } from '../../inspector/InspectorFrame';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import { said } from '../../said';
import { RequestActions, RequestHead } from '../handlers/Request/RequestView';
import type { RequestItem, RequestWrite } from '../handlers/Request/requestModel';
import {
  type RequestServer,
  useRequestServer,
  useRequestWrites,
} from '../handlers/Request/useRequestWrites';
import type { InboxHandlerProps } from '../inspector/handlerRegistry';
import { SuggestedCamView } from './SuggestedCamView';
import { placementAsked, placementToSend, suggestedDraft, unsettled } from './suggestionModel';

/** The request handler for a suggested camera: its own read and lake, and *Approve* adds the camera. */
export function SuggestedCam({
  item,
  locked,
  now,
}: Omit<InboxHandlerProps, 'item'> & { item: RequestItem }) {
  const { pane } = useInspectorContext();
  const { can } = useRole();
  const { resolvedTheme } = useTheme();
  const here = useRouterState({ select: (s) => s.location.href });
  const may = can('body.read');
  const requestId = item.primaryRequestId;
  const lakeId = item.body?.waterBodyId ?? null;
  const { suggestion, lake } = useConsoleReadSet({
    suggestion: may ? read(api.lakeCamsAsks.suggestion, { requestId }) : null,
    lake: may && lakeId !== null ? read(api.waterBodies.get, { waterBodyId: lakeId }) : null,
  }).reads;
  const shore = useMemo(() => {
    const got = loaded(lake);
    return got?.available ? embedOutline(got.body.polygon) : null;
  }, [lake]);

  // What this person moved or is editing is this request's, and starts over with another.
  const [moved, setMoved] = useState<{ of: string; to: Placement } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const held = loaded(suggestion) ?? null;
  const shown = held === null ? null : moved?.of === requestId ? moved.to : placementAsked(held);
  const draft = held === null ? null : suggestedDraft(held, item.body?.name ?? 'Lake', now);

  const sending = useRef<Omit<Parameters<typeof approveSuggestion>[0], 'requestId'> | null>(null);
  const approveSuggestion = useMutation(api.lakeCamsAsks.approveSuggestion);
  const lookAgain = useAction(api.lakeCamsAsks.lookAgain);
  const asAsked = useRequestServer();
  const server = useMemo<RequestServer>(
    () => ({
      ...asAsked,
      approve: async ({ requestId }) => {
        if (sending.current === null) throw new Error('Nothing to add');
        return approveSuggestion({ requestId, ...sending.current });
      },
    }),
    [asAsked, approveSuggestion],
  );
  const write = useRequestWrites({ item, server });
  const add = async (chosen: CamDraft): Promise<boolean> => {
    if (shown === null) return false;
    const { source, ...fields } = fieldsOf(chosen, now);
    if (source === undefined) return false;
    const placement = placementToSend(shown);
    sending.current = { ...fields, source, ...(placement !== undefined && { placement }) };
    return write({ kind: 'approve' });
  };
  const onWrite = async (w: RequestWrite): Promise<boolean> => {
    if (w.kind !== 'approve') return write(w);
    if (draft === null) return false;
    if (unsettled(draft) === null) return add(draft);
    setEditing(requestId);
    return false;
  };

  const open = locked === null && item.can.approve === null;
  const form = open && editing === requestId && draft !== null;
  return (
    <InspectorFrame
      locked={locked}
      fill={form}
      head={
        <RequestHead
          item={item}
          now={now}
          bodyLink={
            lakeId === null ? null : (
              <Link to="/admin/body/$id" params={{ id: lakeId }} search={{ from: here }} />
            )
          }
        />
      }
      actions={
        form || held === null ? undefined : (
          <RequestActions item={item} onWrite={onWrite} pane={pane} />
        )
      }
    >
      {isFailed(suggestion) || isFailed(lake) ? (
        <ReadNote reads={[suggestion, lake]} className="px-gutter pt-(--space-4)">
          This suggestion couldn’t be read.
        </ReadNote>
      ) : suggestion === undefined || (lakeId !== null && lake === undefined) ? (
        <SkeletonBlock aria-label="Loading the suggestion" className="m-gutter h-[24rem]" />
      ) : held === null || shown === null || draft === null ? (
        <p className="m-0 px-gutter pt-(--space-5) text-row text-fg2">
          That suggestion isn’t here any more.
        </p>
      ) : form ? (
        <div className="relative min-h-0 flex-1">
          <CamForm
            adding
            opensOn={draft}
            busy={adding}
            back="Back to the request"
            className="absolute inset-(--space-3)"
            onBack={() => setEditing(null)}
            onSave={async (chosen) => {
              setAdding(true);
              await add(chosen);
              setAdding(false);
            }}
          />
        </div>
      ) : (
        <SuggestedCamView
          key={requestId}
          item={item}
          suggestion={held}
          lake={shore}
          now={now}
          draft={draft}
          shown={shown}
          renderMap={(props) => (
            <CamPlaceMap {...props} mode={resolvedTheme === 'light' ? 'light' : 'dark'} />
          )}
          {...(open && {
            onPlace: (to: Placement) => setMoved({ of: requestId, to }),
            onEdit: () => setEditing(requestId),
          })}
          {...(open &&
            held.youTubeLink === 'video' && {
              onLookAgain: async () => {
                await said(
                  () => lookAgain({ requestId }),
                  (description) => ({ title: 'YouTube wasn’t asked', description }),
                );
              },
            })}
        />
      )}
    </InspectorFrame>
  );
}
