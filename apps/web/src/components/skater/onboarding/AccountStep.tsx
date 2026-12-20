import {
  CONSENT_REFUSAL_MESSAGES,
  composeDateOfBirth,
  dateOfBirthProblem,
  isValidUsername,
  NAME_REFUSAL_MESSAGES,
  namePartProblem,
  normalizeNamePart,
  normalizeUsername,
  ONBOARDING_COPY,
  storedName,
} from '@skating/core';
import { useEffect, useRef, useState } from 'react';

import type { AccountDraft, AccountFields } from '@/lib/entryHold';

import { Button } from '../../kit/button';
import { Input, InputGroup, InputGroupIcon } from '../../kit/input';
import { AuthField, NEED_GROUP, NEED_INPUT } from '../auth/AuthField';
import { suggestUsernames, usernameNeedsFixing } from '../auth/onboarding';
import { DobField, type DobNeed } from './DobField';
import { ENTRY_PRIMARY, EntryHead, EntryScreen, WIDE } from './EntryScreen';
import { joinNameParts, type NameParts, NO_NAME } from './nameParts';

/** What the live check knows about a handle: free, taken, or not answered yet. */
export type UsernameAvailability = 'free' | 'taken' | 'unknown';

/**
 * The live check, as a hook the page passes in (`profiles.usernameAvailable`, debounced): handed
 * the normalized handle, or `null` while it isn't a valid one and nothing should be asked.
 */
export type UseUsernameAvailability = (username: string | null) => UsernameAvailability;

const EMPTY: AccountFields = {
  givenName: '',
  familyName: '',
  username: '',
  month: null,
  day: '',
  year: '',
};

/**
 * What the two name fields say (D476), each under its own field: a part missing or without a letter
 * once its field has been left, and the two together too long under the family name once either has
 * been. Nothing while a field is first being typed in: an empty field isn't wrong until it's passed.
 * (*Continue* is off until the name passes, so it can't be pressed early to ask.)
 */
export function nameNeeds(
  fields: Pick<AccountFields, 'givenName' | 'familyName'>,
  left: { given: boolean; family: boolean },
): { given: string | null; family: string | null } {
  const givenProblem = namePartProblem(normalizeNamePart(fields.givenName));
  const familyProblem = namePartProblem(normalizeNamePart(fields.familyName));
  const made = storedName(fields);
  const tooLong = !made.ok && made.reason === 'too_long';
  return {
    given:
      left.given && givenProblem !== null ? NAME_REFUSAL_MESSAGES[`given_${givenProblem}`] : null,
    family:
      left.family && familyProblem !== null
        ? NAME_REFUSAL_MESSAGES[`family_${familyProblem}`]
        : tooLong && (left.given || left.family)
          ? NAME_REFUSAL_MESSAGES.too_long
          : null,
  };
}

/**
 * **Create your account** (boards 10.1, 10.2, 11.1; D298): the given and family name (D476), the
 * `@`username with the live availability check, and the date of birth. **Nothing is written here** (the governor's R1):
 * *Continue* hands the checked values on (`onContinue`), and they ride in memory to the Terms step,
 * where *Record acceptance* is the moment a profile is born.
 *
 * Every problem here is the person's to fix, so it is the amber inline line as drawn — under 18,
 * a date that isn't one, a handle that breaks the rule or is taken (with three to try), a name part
 * missing once its field is left (`nameNeeds`). *Continue* waits until the name, the handle and the
 * date all pass; an unanswered live check doesn't hold it
 * (the acceptance checks again, and a toast sends them back if the handle went meanwhile).
 */
export function AccountStep({
  initial,
  prefillName = NO_NAME,
  taken: takenByServer = null,
  now,
  email,
  useAvailability,
  onContinue,
  onSignOut,
  className,
}: {
  /** The fields as left (coming back from the Terms step), or a board's. */
  initial?: AccountFields | null;
  /**
   * The name the sign-in already knows (Google's or Apple's, through Clerk), in its two parts, to
   * start the two name fields with, each part in its own. Only a start: editable, written nowhere
   * until *Record acceptance*, and `initial` wins.
   */
  prefillName?: NameParts;
  /** A handle the acceptance refused as taken: marked until it changes. */
  taken?: string | null;
  /** The clock the 18+ gate reads (`Date.now()` in the app; pinned in a story). */
  now: number;
  email: string | null;
  useAvailability: UseUsernameAvailability;
  onContinue: (fields: AccountFields, account: AccountDraft) => void;
  onSignOut: () => void;
  className?: string;
}) {
  const copy = ONBOARDING_COPY.account;
  const [fields, setFields] = useState<AccountFields>(
    () => initial ?? { ...EMPTY, givenName: prefillName.given, familyName: prefillName.family },
  );
  const [leftUsername, setLeftUsername] = useState(false);
  const [left, setLeft] = useState({ given: false, family: false });
  const givenRef = useRef<HTMLInputElement>(null);
  const familyRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the step opens on its first empty field, once
  useEffect(() => {
    if (takenByServer !== null) usernameRef.current?.focus();
    else if (!initial) {
      const first = !prefillName.given ? givenRef : !prefillName.family ? familyRef : usernameRef;
      first.current?.focus();
    }
  }, []);

  const set = (patch: Partial<AccountFields>) => setFields((f) => ({ ...f, ...patch }));

  const name = storedName(fields);
  const needs = nameNeeds(fields, left);
  const username = normalizeUsername(fields.username);
  const validHandle = isValidUsername(username);
  const availability = useAvailability(validHandle ? username : null);
  const taken = (takenByServer !== null && takenByServer === username) || availability === 'taken';
  const problem = dateOfBirthProblem(fields, now);
  const dobNeed: DobNeed = problem === 'invalid' || problem === 'underage' ? problem : null;
  const dateOfBirth = composeDateOfBirth(fields);

  const usernameNeed = taken
    ? ONBOARDING_COPY.account.usernameTaken(username)
    : usernameNeedsFixing(fields.username, leftUsername)
      ? CONSENT_REFUSAL_MESSAGES.username_invalid
      : null;

  const ready = name.ok && validHandle && !taken && problem === null && dateOfBirth !== null;

  const submit = () => {
    if (!ready || !name.ok || dateOfBirth === null) return;
    const { givenName, familyName } = name.name;
    onContinue(fields, { givenName, familyName, username, dateOfBirth });
  };

  return (
    <form
      noValidate
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <EntryScreen
        width="account"
        className={className}
        email={email}
        onSignOut={onSignOut}
        head={
          <EntryHead kicker={copy.kicker} step={copy.step} title={copy.heading}>
            {copy.lede}
          </EntryHead>
        }
        actions={
          <Button
            type="submit"
            variant="primary"
            disabled={!ready}
            className={`${ENTRY_PRIMARY} ${WIDE}`}
            data-attr="onboarding-account-continue"
          >
            {copy.continue}
          </Button>
        }
      >
        <div className="flex flex-col gap-[1.125rem]">
          <div className="ph-no-capture" data-slot="given-name-field">
            <AuthField label={copy.givenName} need={needs.given}>
              <Input
                ref={givenRef}
                name="given-name"
                autoComplete="given-name"
                value={fields.givenName}
                onValueChange={(givenName) => set({ givenName })}
                onBlur={() => setLeft((l) => ({ ...l, given: true }))}
                className={NEED_INPUT}
              />
            </AuthField>
          </div>
          <div className="ph-no-capture" data-slot="family-name-field">
            <AuthField label={copy.familyName} need={needs.family}>
              <Input
                ref={familyRef}
                name="family-name"
                autoComplete="family-name"
                value={fields.familyName}
                onValueChange={(familyName) => set({ familyName })}
                onBlur={() => setLeft((l) => ({ ...l, family: true }))}
                className={NEED_INPUT}
              />
            </AuthField>
          </div>
          <div className="ph-no-capture" data-slot="username-field">
            <AuthField
              label={copy.username}
              need={usernameNeed}
              after={
                taken && (
                  <div className="flex flex-wrap gap-[0.375rem]">
                    {suggestUsernames(
                      username,
                      joinNameParts({ given: fields.givenName, family: fields.familyName }),
                    ).map((handle) => (
                      <Button
                        key={handle}
                        size="sm"
                        className="font-(family-name:--family-mono) font-medium normal-case tracking-micro"
                        onClick={() => {
                          set({ username: handle });
                          usernameRef.current?.focus();
                        }}
                      >
                        {copy.usernamePrefix}
                        {handle}
                      </Button>
                    ))}
                  </div>
                )
              }
            >
              <InputGroup className={NEED_GROUP}>
                <InputGroupIcon className="font-(family-name:--family-mono) font-medium text-fg3">
                  {copy.usernamePrefix}
                </InputGroupIcon>
                <Input
                  ref={usernameRef}
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={fields.username}
                  onValueChange={(next) => set({ username: next })}
                  onBlur={() => setLeftUsername(true)}
                />
              </InputGroup>
            </AuthField>
          </div>
          <DobField
            value={fields}
            onChange={(dob) => set({ month: dob.month, day: dob.day, year: dob.year })}
            need={dobNeed}
          />
        </div>
      </EntryScreen>
    </form>
  );
}
