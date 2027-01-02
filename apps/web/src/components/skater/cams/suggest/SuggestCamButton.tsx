import { Button } from '../../../kit/button';
import { Section } from '../../../kit/section-slug';
import { SUGGEST as W } from './suggestWords';

/** Opens the form. `another` where the lake has a camera already. */
export function SuggestCamButton({ another, onOpen }: { another: boolean; onOpen: () => void }) {
  return (
    <Button
      size="sm"
      data-attr="cam-suggest"
      data-panel-trigger="cam:suggest"
      onClick={onOpen}
      className="max-md:min-h-11"
    >
      {another ? W.another : W.first}
    </Button>
  );
}

/** *About*, on a lake with no camera (board 4.1). */
export function NoCamsYet({ onOpen }: { onOpen: () => void }) {
  return (
    <Section title={W.section} level={2}>
      <div className="flex flex-col items-start gap-(--space-3)">
        <p className="m-0 text-row leading-list text-fg1">{W.none}</p>
        <SuggestCamButton another={false} onOpen={onOpen} />
      </div>
    </Section>
  );
}
