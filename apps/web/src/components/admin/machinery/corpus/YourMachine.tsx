import { CommandBlock, CopyButton } from '@/components/kit/command-block';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { MACHINE_WORDS as W } from '../runs/commandWords';
import { copyCommand } from '../runs/diagnosisPrompt';
import { copyTextOf, type YourMachineModel } from './machineModel';

/**
 * **Your machine** (board 6.2, under a campaign) and **Run it again** (under a pass) — the commands
 * to type on the laptop, from `machineModel.ts`: a line saying what they do and where to run them,
 * the notes the page owes (a new campaign row, the merge output read as it is now, a stop not picked
 * up, runs listing on their own), the block with a copy per command, and *Copy* at the section's end
 * for all of them — the commands alone, never a comment line. A campaign still going draws nothing;
 * one with nothing to copy says why in a line. The console runs none of it (D353).
 */
export function YourMachine({
  model,
  onCopy,
  className,
}: {
  model: YourMachineModel;
  /** Where a copy goes (a story's own); the clipboard otherwise. */
  onCopy?: (text: string) => Promise<boolean> | boolean | undefined;
  className?: string;
}) {
  if (model.kind === 'hidden') return null;
  const again = model.kind === 'commands' ? model.lead === 'again' : model.again;
  const copy = { onCopy: onCopy ?? copyCommand };
  return (
    <Section
      data-slot="your-machine"
      data-kind={model.kind}
      title={again ? W.again : W.title}
      level={3}
      className={className}
      {...(model.kind === 'commands' && {
        end: <CopyButton text={copyTextOf(model.commands)} label={W.copy} {...copy} />,
      })}
    >
      {model.kind === 'commands' ? (
        <div className="flex flex-col gap-(--space-2_5)">
          <p
            data-slot="your-machine-lead"
            className="m-0 text-assist leading-(--lead-list) text-fg2"
          >
            {W.lead[model.lead]}
          </p>
          {model.reason !== null && <Note data-slot="your-machine-reason">{model.reason}</Note>}
          {model.notes.length > 0 && (
            <ul
              data-slot="your-machine-notes"
              className="m-0 flex list-none flex-col gap-(--space-1) p-0 text-assist leading-(--lead-list) text-fg3"
            >
              {model.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <CommandBlock lines={model.commands} {...copy} />
        </div>
      ) : (
        <p data-slot="your-machine-none" className="m-0 text-assist leading-(--lead-list) text-fg3">
          {model.reason}
        </p>
      )}
    </Section>
  );
}
