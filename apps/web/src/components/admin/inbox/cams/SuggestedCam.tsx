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
import { type Placement, samePlacement } from '../../cams/placing/placing';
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
import {
  placementAsked,
  placementToSend,
  type Suggestion,
  suggestedDraft,
  unsettled,
} from './suggestionModel';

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

  // What this person moved or is editing is this item's. Somebody else sending the same link makes theirs
  // the newest ask, and the read starts over: what was held is shown until it's in, or the form would go.
  const { itemId } = item;
  const [moved, setMoved] = useState<{ of: string; to: Placement; opensOn: string } | null>(null);
  // The form has no map, so it sends the place that was on it: a newer ask's pin waits to be seen.
  const [editing, setEditing] = useState<{ of: string; shown: Placement } | null>(null);
  const [putBack, setPutBack] = useState(0);
  const last = useRef<{ of: string; held: Suggestion | null } | null>(null);
  const latest = loaded(suggestion);
  if (latest !== undefined) last.current = { of: itemId, held: latest };
  const [adding, setAdding] = useState(false);
  const held = last.current?.of === itemId ? last.current.held : null;
  const waiting = suggestion === undefined && last.current?.of !== itemId;
  const mine = moved?.of === itemId ? moved : null;
  const open = locked === null && item.can.approve === null;
  const edited = open && editing?.of === itemId ? editing : null;
  const shown = held === null ? null : (edited?.shown ?? mine?.to ?? placementAsked(held));
  // The map opens again on another person's pin, or on one put back, and never on what's moved here.
  const opensOn = mine?.opensOn ?? `${held?.placed?.requestId ?? ''} ${putBack}`;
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
    if (draft === null || shown === null) return false;
    if (unsettled(draft) === null) return add(draft);
    setEditing({ of: itemId, shown });
    return false;
  };

  const form = edited !== null && draft !== null;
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
      {isFailed(lake) || (isFailed(suggestion) && last.current?.of !== itemId) ? (
        <ReadNote reads={[suggestion, lake]} className="px-gutter pt-(--space-4)">
          This suggestion couldn’t be read.
        </ReadNote>
      ) : waiting || (lakeId !== null && lake === undefined) ? (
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
              // Added, so an undo comes back to the request and not to this.
              if (await add(chosen)) setEditing((was) => (was?.of === itemId ? null : was));
              setAdding(false);
            }}
          />
        </div>
      ) : (
        <SuggestedCamView
          key={itemId}
          opensOn={opensOn}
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
            onPlace: (to: Placement) => setMoved({ of: itemId, to, opensOn }),
            onEdit: () => setEditing({ of: itemId, shown }),
            ...(held.placed !== null &&
              !samePlacement(shown, placementAsked(held)) && {
                onPutBack: () => {
                  setMoved(null);
                  setPutBack((n) => n + 1);
                },
              }),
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
