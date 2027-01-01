import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLocationDot, faMagnifyingGlass } from '@fortawesome/sharp-light-svg-icons';
import { ADDRESS_FIELD_COPY } from '@skating/core';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';

import {
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupIcon,
} from '../../kit/input';
import { Kbd, KbdHint } from '../../kit/kbd';
import { PLATE } from '../styles';
import type { AddressLookup, AddressSuggestion } from './geocoder';

/** "14 School Street, Hanover, NH 03755, USA" → the street, then the rest. */
export function splitAddress(label: string): { street: string; rest: string | null } {
  const at = label.indexOf(',');
  if (at === -1) return { street: label, rest: null };
  const rest = label
    .slice(at + 1)
    .trim()
    .replace(/(^|,\s*)(USA|United States)$/i, '')
    .trim();
  return { street: label.slice(0, at).trim(), rest: rest || null };
}

/**
 * The credits a geocoder attribution may link, each to its canonical page. Only these names become
 * links, and only to these URLs — a URL inside the attribution string itself is never followed, so
 * whatever the provider sends stays plain text apart from the two names its terms ask us to credit.
 */
const CREDIT_LINKS: ReadonlyArray<readonly [name: string, href: string]> = [
  ['Geoapify', 'https://www.geoapify.com/'],
  ['OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
];
const CREDIT_PATTERN = new RegExp(CREDIT_LINKS.map(([name]) => name).join('|'), 'g');

/**
 * "Powered by Geoapify | © OpenStreetMap contributors" → the same text with each known credit a
 * new-tab link to its canonical page; anything else is left as text.
 */
export function linkifyAttribution(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(CREDIT_PATTERN)) {
    const href = CREDIT_LINKS.find(([name]) => name === match[0])?.[1];
    if (match.index > at) parts.push(text.slice(at, match.index));
    parts.push(
      <a
        key={match.index}
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-fg3 underline underline-offset-2 hover:text-fg1"
      >
        {match[0]}
      </a>,
    );
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

/**
 * A typed address with the provider's suggestions under it (7.18): the primary way to set a home
 * or a traveling base. A combobox — ↑↓ move through the suggestions and Enter takes the lit one, both
 * only once they are for what's typed; Esc closes the list — and the provider's attribution sits
 * under the suggestions wherever they show. What's typed is someone's address: `ph-no-capture`,
 * never in the URL, never in an event.
 */
export function AddressField({
  label,
  hint,
  value,
  onValueChange,
  lookup,
  onPick,
  onOpenChange,
  autoFocus = false,
}: {
  label: string;
  hint: string;
  value: string;
  onValueChange: (value: string) => void;
  lookup: AddressLookup;
  onPick: (suggestion: AddressSuggestion) => void;
  /** Told when the suggestion list opens or closes (the Home step clears room for it). */
  onOpenChange?: (open: boolean) => void;
  autoFocus?: boolean;
}) {
  const listId = useId();
  const [lit, setLit] = useState(0);
  const [closed, setClosed] = useState(false);
  /** A press inside the open list is under way: the blur it causes isn't the skater leaving. */
  const pressingList = useRef(false);
  const suggestions = lookup.state === 'ok' || lookup.state === 'loading' ? lookup.suggestions : [];
  const open = !closed && suggestions.length > 0;
  // The list is an earlier address's until the field's own answer lands: it stays to be read and
  // pressed, and the keyboard takes nothing from it.
  const stale = lookup.state === 'loading';
  useEffect(() => onOpenChange?.(open), [open, onOpenChange]);
  // A phone's keyboard covers the half of the screen the list opens into, so the field goes to the
  // top and the list gets the room under it.
  const field = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();
  useEffect(() => {
    if (open && phone) field.current?.scrollIntoView?.({ block: 'start' });
  }, [open, phone]);
  const attribution =
    lookup.state === 'ok'
      ? lookup.attribution
      : 'attribution' in lookup
        ? lookup.attribution
        : null;

  // A new list starts lit at its top (adjusted during render, not in an effect).
  const listKey = suggestions.map((s) => s.label).join('\n');
  const [seen, setSeen] = useState(listKey);
  if (seen !== listKey) {
    setSeen(listKey);
    setLit(0);
  }

  const pick = (s: AddressSuggestion) => {
    setClosed(true);
    onPick(s);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) {
      // One Esc closes the list; the page underneath never sees it.
      event.preventDefault();
      event.stopPropagation();
      setClosed(true);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) {
        // Reopened from the keyboard: the list starts at its top again.
        if (suggestions.length > 0) {
          setClosed(false);
          setLit(0);
        }
        return;
      }
      event.preventDefault();
      if (stale) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setLit((at) => (at + step + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (stale) return;
      const chosen = suggestions[lit];
      if (chosen) pick(chosen);
    }
  };

  const typed = value.trim().toLowerCase();
  return (
    <Field ref={field} className="ph-no-capture relative scroll-mt-(--space-3) gap-0">
      <FieldLabel className="mb-(--space-1_5)">{label}</FieldLabel>
      <InputGroup>
        <InputGroupIcon>
          <FontAwesomeIcon icon={faMagnifyingGlass} />
        </InputGroupIcon>
        <Input
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${lit}` : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={ADDRESS_FIELD_COPY.placeholder}
          value={value}
          data-attr="settings-address"
          onChange={(e) => {
            setClosed(false);
            onValueChange(e.target.value);
          }}
          onKeyDown={onKeyDown}
          // Leaving the field closes the list: a click elsewhere can never land on a place the
          // skater didn't see open. A press inside the list (an option, the credits' links) isn't
          // leaving: it keeps the list for its click, in browsers that move the focus and those that don't.
          onBlur={() => {
            if (pressingList.current) {
              pressingList.current = false;
              return;
            }
            setClosed(true);
          }}
        />
      </InputGroup>
      {open && (
        <div
          data-slot="address-suggestions"
          className={cn(PLATE, 'relative z-4 mt-(--space-1) py-(--space-1_5)')}
          onPointerDown={() => {
            pressingList.current = true;
          }}
          // A press that never moved the focus leaves nothing to excuse.
          onPointerUp={() => {
            pressingList.current = false;
          }}
        >
          <div id={listId} role="listbox" aria-label="Suggested addresses">
            {suggestions.map((s, i) => {
              const { street, rest } = splitAddress(s.label);
              // How much of the street is what's typed, and so drawn bold: none of it without a match.
              const lead =
                typed.length > 0 && street.toLowerCase().startsWith(typed) ? typed.length : 0;
              return (
                // The keyboard drives the list from the input (aria-activedescendant); a press picks.
                // biome-ignore lint/a11y/useKeyWithClickEvents: keys are the input's, by design
                <div
                  key={`${s.label}-${s.lat}-${s.lng}`}
                  tabIndex={-1}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === lit}
                  data-lit={i === lit ? '' : undefined}
                  className="flex min-h-[2.875rem] cursor-pointer max-md:py-(--space-2) items-center gap-(--space-3) px-(--space-3_5) data-lit:bg-raise"
                  onPointerMove={() => setLit(i)}
                  // Keep the input focused through the press.
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(s)}
                >
                  <FontAwesomeIcon
                    icon={faLocationDot}
                    aria-hidden="true"
                    className="h-[0.8125rem] flex-none text-fg2"
                  />
                  {/* A phone hasn't the width for both on a line: the street, then its town under it. */}
                  <span className="min-w-0 max-md:flex max-md:flex-col max-md:gap-(--space-0_5) max-md:leading-snug md:contents">
                    {/* Keyed by how much is bold, so the line is drawn whole each time the match
                        changes and is never edited in place: React takes out the old element, not a
                        bare run of text inside it. A page translator (or a phone's address
                        detection) swaps a run of text for an element of its own, and a run React
                        then tried to remove was no longer there to remove, which crashed the page
                        mid-typing (SKATING-WEB-2D). */}
                    <span key={lead} className="text-body text-fg">
                      {lead > 0 ? (
                        <>
                          <b className="font-semibold">{street.slice(0, lead)}</b>
                          {street.slice(lead)}
                        </>
                      ) : (
                        street
                      )}
                    </span>
                    {rest && <span className="text-assist text-fg2 md:ml-(--space-2)">{rest}</span>}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-(--space-1) flex flex-wrap items-center gap-(--space-4) border-0 border-line border-t border-solid px-(--space-3_5) pt-(--space-2) pb-(--space-1) text-assist text-fg3">
            <KbdHint>
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              Move
            </KbdHint>
            <KbdHint>
              <Kbd>↵</Kbd>
              Choose
            </KbdHint>
            <KbdHint>
              <Kbd>Esc</Kbd>
              Close
            </KbdHint>
            {attribution && (
              <span data-slot="geocoder-attribution" className="ml-auto text-fg3">
                {linkifyAttribution(attribution)}
              </span>
            )}
          </div>
        </div>
      )}
      <FieldDescription className="mt-(--space-2)">
        {lookup.state === 'error' ? ADDRESS_FIELD_COPY.suggestionsFailed : hint}
      </FieldDescription>
    </Field>
  );
}
