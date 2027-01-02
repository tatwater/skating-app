import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';
import { CAM_VIEW } from '../../cams/camFixtures';
import { CamPlaceMapStill } from '../../cams/placing/CamPlaceMap';
import { MeasuredWidth } from '../../corpus/handlers/CorpusInspectorStory';
import { InspectorFrame } from '../../inspector/InspectorFrame';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { RequestActions, RequestHead } from '../handlers/Request/RequestView';
import { activate, admit, restore, rowOf } from '../handlers/Request/requestFixtures';
import type { RequestItem } from '../handlers/Request/requestModel';
import { InboxBoard } from '../inboxBoard';
import { queryOf } from '../inboxSearch';
import type { HandlerKey, InboxHandler } from '../inspector/handlerRegistry';
import { resetInboxScroll } from '../list/InboxList';
import type { InboxItemView } from '../list/inboxTypes';
import { SuggestedCamView } from './SuggestedCamView';
import { LIVE, PAGE, SUGGEST_NOW, SUGGESTED_ITEM, SUGGESTED_TWICE } from './suggestionFixtures';
import { placementAsked, type Suggestion, suggestedDraft } from './suggestionModel';

/** A suggested camera (board 4.4) in the Inbox's own page, at 1440 × 900 and at a phone's 390 px. */
const onWrite = fn(async () => true);

const handlerOf =
  (suggestion: Suggestion): InboxHandler =>
  ({ item, locked }) => {
    // The fixtures' own noon: the board's is the runner's, and what YouTube said has an age.
    const now = SUGGEST_NOW;
    const { pane } = useInspectorContext();
    const [shown, setShown] = useState(placementAsked(suggestion));
    if (item.kind !== 'request') return null;
    return (
      <InspectorFrame
        locked={locked}
        head={<RequestHead item={item} now={now} bodyLink={<a href="#/admin/body" />} />}
        actions={<RequestActions item={item} onWrite={onWrite} pane={pane} />}
      >
        <SuggestedCamView
          item={item}
          suggestion={suggestion}
          lake={MASCOMA_POLYGON}
          now={now}
          draft={suggestedDraft(suggestion, 'Mascoma Lake', now)}
          shown={shown}
          onPlace={setShown}
          onEdit={() => {}}
          {...(suggestion.youTubeLink === 'video' && { onLookAgain: async () => {} })}
          renderMap={(props) => (
            <MeasuredWidth width={undefined}>
              {(w) => <CamPlaceMapStill {...props} width={w} height={320} />}
            </MeasuredWidth>
          )}
          player={() => <img src={CAM_VIEW} alt="" className="size-full object-cover" />}
        />
      </InspectorFrame>
    );
  };

const OTHERS = [restore(), admit(), activate()];
const page = (suggestion: Suggestion, item: RequestItem = SUGGESTED_ITEM) => ({
  initialQuery: queryOf({ lane: 'requests' as const, item: item.itemId }, true),
  list: { status: 'done' as const, rows: [item, ...OTHERS].map(rowOf), pending: false },
  items: { [item.itemId]: item as InboxItemView },
  registry: new Map<HandlerKey, InboxHandler>([['request', handlerOf(suggestion)]]),
});

const meta = {
  title: 'Admin/Inbox/Suggested camera',
  component: InboxBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { ...page(LIVE), canReadSupport: true, tail: { rows: [] } },
  beforeEach: () => {
    resetInboxScroll();
    onWrite.mockClear();
  },
} satisfies Meta<typeof InboxBoard>;
export default meta;
type Story = StoryObj<typeof meta>;

const PHONE = { className: 'h-[50rem] w-[24.375rem]' };
const detail = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="inbox-page"] > [data-pane="detail"]'));

/** Board 4.4: a live stream, placed by the skater, one press from going up. */
export const Live: Story = {
  play: async ({ canvasElement }) => {
    const pane = within(detail(canvasElement));
    await expect(pane.getByText('Yes, its owner allows it')).toBeVisible();
    await expect(pane.getByText('The camera, live, on Mascoma Lake')).toBeVisible();
  },
};
export const LiveLight: Story = { globals: { surface: 'admin', mode: 'light' } };
/** A page we don't open: a link to it, and the map to put it on. */
export const AWebPage: Story = { args: page(PAGE) };
/** Two people sent it in, and its owner had said no to the one on file. */
export const SaidNoBefore: Story = {
  args: page(
    {
      ...LIVE,
      onFile: [
        {
          cameraId: 'cam1' as never,
          waterBodyId: LIVE.waterBodyId,
          name: 'Enfield beach camera',
          saidNo: true,
          hidden: false,
        },
      ],
    },
    SUGGESTED_TWICE,
  ),
};
export const AtPhone: Story = {
  args: PHONE,
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};
