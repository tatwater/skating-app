import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCar,
  faLocationCrosshairs,
  faLocationDot,
  faPen,
} from '@fortawesome/sharp-light-svg-icons';
import { DRIVE_TIME_ZONES_COPY, type DriveTimeZones, type LocateReadState } from '@skating/core';

import { Button } from '../../kit/button';
import { Field, FieldLabel } from '../../kit/input';
import { Section } from '../../kit/section-slug';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../kit/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../kit/tooltip';
import { FormLine } from '../auth/SystemStage';
import { INK_PRIMARY } from '../styles';
import { AddressField } from './AddressField';
import type { AddressLookup, AddressSuggestion } from './geocoder';
import { Actions, Block, BlockText, OrSplit, PaneHead, Row, Rows } from './SettingsParts';

export type HomeView = 'summary' | 'edit' | 'travel';
/** Where *Use my current location* stands (core's `LocateReadState`, the phone's too). */
export type LocateState = LocateReadState;

/** "30 · 60 · 90 min" */
export function bandsLabel(bands: readonly number[]): string {
  return `${bands.join(' · ')} min`;
}

/**
 * The days a traveling base can run to: tomorrow through four weeks out, as the picker lists them.
 * Each `value` is the viewer's own calendar date (`YYYY-MM-DD` in `timeZone`, the browser's when
 * omitted) — read from today's date there and counted on as calendar days, never through UTC, which
 * at UTC+12 and beyond gave the day before.
 */
export function travelDays(
  now: number,
  count = 28,
  timeZone?: string,
): { value: string; label: string }[] {
  // From the parts, never `en-CA`'s whole string, whose shape is ICU's to change.
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    timeZone,
  }).formatToParts(now);
  const [y, m, d] = (['year', 'month', 'day'] as const).map((type) =>
    Number(parts.find((p) => p.type === type)?.value),
  );
  const today = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const out: { value: string; label: string }[] = [];
  for (let i = 1; i <= count; i++) {
    // A calendar day held at its UTC midnight: written and named in UTC, so it never shifts.
    const day = new Date(today + i * 86_400_000);
    out.push({
      value: day.toISOString().slice(0, 10),
      label: day.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      }),
    });
  }
  return out;
}

export interface HomeSectionProps {
  view: HomeView;
  hasHome: boolean;
  /** The drive-time bands the home feeds. */
  bands: readonly number[];
  /** Where the 30 and 60 minute ones stand (core's `driveTimeZones`). */
  zones: DriveTimeZones;
  /** The typed address: what's in the field, what the provider said, and what was picked. */
  address: string;
  onAddressChange: (value: string) => void;
  lookup: AddressLookup;
  chosen: AddressSuggestion | null;
  onPick: (suggestion: AddressSuggestion) => void;
  locate: LocateState;
  saving: boolean;
  onUseLocation: () => void;
  onSave: () => void;
  onClear: () => void;
  onEdit: () => void;
  onCancel: () => void;
  /**
   * Traveling (7.19): only when the server can hold a temporary base. Absent, the section draws
   * no Traveling block at all rather than a control that can't save.
   */
  travel?: {
    days: { value: string; label: string }[];
    until: string;
    onUntilChange: (value: string) => void;
    onOpen: () => void;
    onStart: () => void;
  };
}

/**
 * Home and drive time (7.5, 7.6, 7.18, 7.19). Home is typed as an address with suggestions; "Use my
 * current location" is the second way — and the only one while no address provider is on, or once
 * the provider's limit is reached. It stays private: only the drive-time zones derived from it are
 * kept (D11).
 */
export function HomeSection(props: HomeSectionProps) {
  const { view, hasHome } = props;
  return (
    <>
      <PaneHead title="Home and drive time">
        Your home anchors the drive-time filter and nearby notifications. It stays private — no one
        else ever sees it, and your profile shows only the town you set manually.
      </PaneHead>
      {view === 'edit' || (view === 'summary' && !hasHome) ? (
        <>
          {!hasHome && (
            <Block>
              <Rows label="Home">
                <Row
                  label="Home"
                  muted
                  sub="Drive time on Latest and the nearby notifications won’t work until you set this"
                >
                  Not set
                </Row>
              </Rows>
            </Block>
          )}
          {view === 'edit' ? (
            <Section title="Change home">
              <HomeForm {...props} />
            </Section>
          ) : (
            <Block>
              <HomeForm {...props} />
            </Block>
          )}
        </>
      ) : view === 'travel' && props.travel ? (
        <>
          <HomeSummary {...props} />
          <Section title="Traveling">
            <TravelForm {...props} travel={props.travel} />
          </Section>
        </>
      ) : (
        <>
          <HomeSummary {...props} />
          {props.travel && (
            <Section title="Traveling">
              <div className="flex flex-col gap-(--space-4) border border-line2 border-solid px-(--space-5) pt-(--space-4_5) pb-(--space-5)">
                <BlockText>
                  Away from home for a while? Set a temporary base and drive time measures from
                  there instead, until the day you pick.
                </BlockText>
                <Actions>
                  <Button onClick={props.travel.onOpen} data-attr="settings-travel-open">
                    <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" />
                    Set a temporary base
                  </Button>
                </Actions>
              </div>
            </Section>
          )}
        </>
      )}
    </>
  );
}

/** What the summary's *Drive-time zones* row says: the bands, or where they've got to. */
function zonesLine(zones: DriveTimeZones, bands: readonly number[]): string {
  if (zones === 'working') return DRIVE_TIME_ZONES_COPY.working;
  if (zones === 'missing') return DRIVE_TIME_ZONES_COPY.missing;
  return bandsLabel(bands);
}

function HomeSummary({ bands, zones, onEdit, onClear, saving }: HomeSectionProps) {
  return (
    <Block>
      <Rows label="Home">
        <Row
          label="Home"
          sub="Private — only you see it"
          action={
            <>
              <Button size="sm" onClick={onEdit} data-attr="settings-home-change">
                <FontAwesomeIcon icon={faPen} aria-hidden="true" />
                Change home
              </Button>
              <Button size="sm" onClick={onClear} disabled={saving} data-attr="settings-home-clear">
                Clear
              </Button>
            </>
          }
        >
          Set
        </Row>
        <Row label="Drive-time zones" mono={zones === 'ready'} muted={zones !== 'ready'}>
          {zonesLine(zones, bands)}
        </Row>
        <Row label="Used by">
          The drive-time filter on Latest, Wanted near you, and two notifications
        </Row>
      </Rows>
      {zones === 'missing' && (
        <div data-slot="zones-missing" className="mt-(--space-4) flex flex-col gap-(--space-2)">
          <BlockText>{DRIVE_TIME_ZONES_COPY.missingWhy}</BlockText>
          <BlockText muted>{DRIVE_TIME_ZONES_COPY.missingAlerts}</BlockText>
        </div>
      )}
    </Block>
  );
}

/** Whether a typed address can be offered at all this session. */
function addressAvailable(lookup: AddressLookup): boolean {
  return lookup.state !== 'off' && lookup.state !== 'quota' && lookup.state !== 'unknown';
}

function HomeForm(props: HomeSectionProps) {
  const typed = addressAvailable(props.lookup);
  return (
    <div className="flex flex-col gap-(--space-3_5)">
      {props.lookup.state === 'quota' && (
        <BlockText muted>
          Address suggestions are paused for now. Use your current location instead — from home, not
          from the lake.
        </BlockText>
      )}
      <OrSplit
        above={
          typed && (
            <AddressField
              label="Home address"
              hint="We work out your drive-time zones from it. Only you ever see it."
              value={props.address}
              onValueChange={props.onAddressChange}
              lookup={props.lookup}
              onPick={props.onPick}
              autoFocus={props.view === 'edit'}
            />
          )
        }
        below={
          <Actions>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    onClick={props.onUseLocation}
                    loading={props.locate === 'locating'}
                    disabled={props.saving}
                    data-attr="settings-home-locate"
                  />
                }
              >
                <FontAwesomeIcon icon={faLocationCrosshairs} aria-hidden="true" />
                Use my current location
              </TooltipTrigger>
              <TooltipContent>
                Your browser asks to share your location once. Use it from home, not from the lake.
              </TooltipContent>
            </Tooltip>
          </Actions>
        }
      />
      {props.locate === 'failed' && (
        <FormLine>We couldn’t get your location. Check that the browser may share it.</FormLine>
      )}
      {(typed || props.view === 'edit') && (
        <Actions className="mt-(--space-3_5)">
          {typed && (
            <Button
              variant="primary"
              className={INK_PRIMARY}
              disabled={props.chosen === null}
              loading={props.saving}
              onClick={props.onSave}
              data-attr="settings-home-save"
            >
              Save home
            </Button>
          )}
          {props.view === 'edit' && <Button onClick={props.onCancel}>Cancel</Button>}
        </Actions>
      )}
    </div>
  );
}

function TravelForm(props: HomeSectionProps & { travel: NonNullable<HomeSectionProps['travel']> }) {
  const { travel } = props;
  const day = travel.days.find((d) => d.value === travel.until)?.label ?? '';
  return (
    <div className="flex flex-col gap-(--space-4) border border-line2 border-l-2 border-l-fg1 border-solid px-(--space-5) pt-(--space-4_5) pb-(--space-5)">
      <div className="flex items-center gap-(--space-2_5) font-medium text-body text-fg">
        <FontAwesomeIcon icon={faCar} aria-hidden="true" className="h-[0.9375rem] text-fg2" />
        Temporary base
      </div>
      <div className="flex items-end gap-(--space-5) max-md:flex-col max-md:items-stretch max-md:gap-(--space-4)">
        <div className="min-w-0 flex-1">
          <AddressField
            label="Address"
            hint="Like your home, it stays private."
            value={props.address}
            onValueChange={props.onAddressChange}
            lookup={props.lookup}
            onPick={props.onPick}
            autoFocus
          />
        </div>
        <Field className="w-[13.75rem] flex-none max-md:w-full">
          <FieldLabel>Until</FieldLabel>
          <Select value={travel.until} onValueChange={(v) => travel.onUntilChange(String(v))}>
            <SelectTrigger aria-label="Until">
              <SelectValue>{day}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {travel.days.map((d) => (
                <SelectItem key={d.value} value={d.value}>
                  {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <BlockText muted>
        Drive time on Latest and the nearby notifications measure from here through {day}, then your
        home takes over again.
      </BlockText>
      <Actions>
        <Button
          variant="primary"
          className={INK_PRIMARY}
          disabled={props.chosen === null}
          loading={props.saving}
          onClick={travel.onStart}
          data-attr="settings-travel-start"
        >
          Start traveling
        </Button>
        <Button onClick={props.onCancel}>Cancel</Button>
      </Actions>
    </div>
  );
}
