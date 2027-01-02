import { type ReactNode, type RefObject, useEffect, useRef } from 'react';

import { isFailed } from '@/components/admin/reads/consoleReads';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { Kbd } from '@/components/kit/kbd';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';
import type { StaffCamRow } from '../../../cams/camTypes';
import { useCameraClock } from '../../../cams/useCameraClock';
import { useTabKeys } from '../../frame/tabKeys';
import { LoadingSection, TabBody } from '../tabParts';
import { ReadFailures } from '../tabStates';
import { type CamsData, camLit, seesWords } from './camsModel';

/** A lake's cameras, and the card of the one that's open (or being added) over them. */
export function CamsView({
  data,
  now,
  lit,
  onLit,
  onAdd,
  over,
  root,
}: {
  data: CamsData;
  now: number;
  lit: string | null;
  onLit: (lit: string) => void;
  /** Absent for a viewer who can only look. */
  onAdd?: (() => void) | undefined;
  over: ReactNode;
  root: RefObject<HTMLDivElement | null>;
}) {
  const { cams, servedAt } = data;
  const at = useCameraClock(now, servedAt);
  const covered = over !== null;
  useTabKeys(root, [{ key: 'A', run: () => onAdd?.(), enabled: onAdd !== undefined && !covered }]);
  // A closed card's focus goes back to its row, or the tab's keys would stop answering.
  const last = useRef<string | null>(null);
  if (lit !== null) last.current = lit;
  useEffect(() => {
    if (covered || last.current === null) return;
    root.current
      ?.querySelector<HTMLElement>(`[data-cam="${CSS.escape(last.current)}"]`)
      ?.focus({ preventScroll: true });
    last.current = null;
  }, [covered, root]);
  return (
    <div ref={root} data-slot="cams-tab" className="relative flex min-h-full flex-col">
      <TabBody
        data-dimmed={covered ? '' : undefined}
        className="transition-opacity duration-(--duration-fast) ease-standard data-dimmed:pointer-events-none data-dimmed:opacity-(--opacity-dim)"
        inert={covered}
      >
        {isFailed(cams) ? (
          <ReadFailures
            failures={[]}
            whole="Couldn’t read this lake’s cameras."
            onRetry={cams.retry}
            pending={cams.pending}
          />
        ) : cams === undefined ? (
          <LoadingSection lines={3} />
        ) : (
          <Section
            title="Lake cams"
            count={cams.length}
            end={
              onAdd !== undefined && (
                <Button size="sm" onClick={onAdd}>
                  Add a camera
                  <Kbd variant="dim" aria-hidden="true">
                    A
                  </Kbd>
                </Button>
              )
            }
          >
            {cams.length > 0 && (
              <ul aria-label="Lake cams" className="m-0 flex list-none flex-col p-0">
                {cams.map((cam) => (
                  <CamRow
                    key={cam._id}
                    cam={cam}
                    lit={lit === camLit(cam._id)}
                    sees={seesWords(cam, at)}
                    onPress={() => onLit(camLit(cam._id))}
                  />
                ))}
              </ul>
            )}
          </Section>
        )}
      </TabBody>
      {over}
    </div>
  );
}

function CamRow({
  cam,
  lit,
  sees,
  onPress,
}: {
  cam: StaffCamRow;
  lit: boolean;
  sees: string;
  onPress: () => void;
}) {
  return (
    <li className="[&:last-child>button]:border-b-0">
      <button
        type="button"
        data-cam={camLit(cam._id)}
        aria-pressed={lit}
        onClick={onPress}
        className={cn(
          'relative flex w-full min-w-0 cursor-pointer flex-col gap-(--space-1) border-0 border-b border-dotted border-line bg-transparent py-(--space-2_5) text-start outline-none',
          'before:pointer-events-none before:absolute before:-inset-x-(--space-2_5) before:inset-y-0 before:content-[""]',
          'hover:before:bg-lift-05 focus-visible:before:bg-lift-05 aria-pressed:before:bg-lift-08',
        )}
      >
        <span className="flex min-w-0 items-center gap-(--space-2)">
          <span className="min-w-0 truncate text-body leading-snug text-fg">{cam.name}</span>
          <span className="ms-auto flex shrink-0 gap-(--space-1_5)">
            {cam.needsALook && (
              <Badge variant="outline" tone="warn">
                Needs a look
              </Badge>
            )}
            {cam.notCheckedYet && <Badge variant="outline">Place not checked</Badge>}
          </span>
        </span>
        <span className="text-assist leading-snug text-fg2">
          {cam.shows.as === 'hidden' ? 'Skaters see nothing of it' : sees}
        </span>
      </button>
    </li>
  );
}
