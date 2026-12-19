import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMobile } from '@fortawesome/sharp-light-svg-icons';
import { useEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../kit/alert-dialog';
import { Button } from '../../kit/button';
import { Field, FieldDescription, FieldLabel, Input } from '../../kit/input';
import { Section } from '../../kit/section-slug';
import { NEED_INPUT } from '../auth/AuthField';
import { FAILURE_COPY, formatCooldown } from '../auth/authFlow';
import { CODE_LENGTH, CodeInput } from '../auth/CodeInput';
import { maskedPhone, parsePhoneNumber, phoneTail } from '../auth/phoneNumber';
import { INK_PRIMARY } from '../styles';
import { Actions, Block, BlockText, Row, Rows } from './SettingsParts';

/** The consent line beside the number field: what adding it sets off. */
export const PHONE_CONSENT =
  'We’ll text you a code to confirm it. Message and data rates may apply.';

/** Where adding a number is: not started, the number being typed, its code being typed. */
export type PhoneStep = 'idle' | 'enter' | 'code';

export type PhoneBusy = 'sending' | 'resending' | 'verifying' | 'removing' | null;

export interface PhoneSectionProps {
  /** The account's confirmed number (E.164), or `null`. One per account. */
  number: string | null;
  /**
   * A number added and never confirmed (the code never typed: the page closed mid-way), or `null`.
   * It can't sign anyone in; it's shown so it's never left on the account unseen.
   */
  unconfirmed: string | null;
  step: PhoneStep;
  /** Where the code went while confirming (E.164). */
  pending: string | null;
  busy: PhoneBusy;
  /** Seconds before another code can be asked for. */
  cooldown: number;
  onStart: () => void;
  /** Sends a new code to the unconfirmed number, and asks for it. */
  onConfirm: () => void;
  onCancel: () => void;
  /** The number as typed has already parsed; it arrives as E.164. */
  onSend: (phoneNumber: string) => void;
  onResend: () => void;
  onVerify: (code: string) => void;
  /** Removes the number shown, confirmed or not; resolves `true` once it's gone. */
  onRemove: () => Promise<boolean>;
  /** Where the confirm portals to (a story's themed quad); the page's body otherwise. */
  container?: HTMLElement | null;
}

/**
 * **Phone number** (Settings › Account), props only: a US or Canadian mobile number as one more
 * way to sign in, by a texted code. One per account, confirmed by a code before it counts, shown
 * masked to its last four digits, removable behind a confirm. The emailed code always stays, and
 * the words say so. A refusal is the page's toast, never a line here. The number lives in
 * component state and Clerk only, inside `ph-no-capture`.
 */
export function PhoneSection({
  number,
  unconfirmed,
  step,
  pending,
  busy,
  cooldown,
  onStart,
  onConfirm,
  onCancel,
  onSend,
  onResend,
  onVerify,
  onRemove,
  container,
}: PhoneSectionProps) {
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState('');
  const [confirming, setConfirming] = useState(false);
  // The person left the field, or tried to send: from then on a number that isn't one says so.
  const [tried, setTried] = useState(false);
  const numberRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const parsed = parsePhoneNumber(typed);
  const notANumber = tried && typed.trim() !== '' && parsed === null;
  const inert = busy !== null;

  // Each step opens on its own field: the number when the form appears, the code's first slot once
  // it's sent. A fresh start forgets what was typed.
  useEffect(() => {
    if (step === 'enter') numberRef.current?.focus();
    if (step === 'code') {
      setCode('');
      codeRef.current?.querySelector<HTMLInputElement>('input[tabindex="0"]')?.focus();
    }
    if (step === 'idle') {
      setTyped('');
      setTried(false);
    }
  }, [step]);

  const shown = number ?? (step === 'idle' ? unconfirmed : null);

  return (
    <Section title="Phone number" className="ph-no-capture">
      <Block>
        <BlockText muted>
          Sign in with a code sent by text instead of email. US and Canadian mobile numbers only.
          You can still sign in with a code sent to your email.
        </BlockText>
        {shown !== null ? (
          <Rows label="Phone number">
            <Row
              label="Mobile"
              mono
              sub={
                number !== null
                  ? 'You can sign in with a code sent here'
                  : 'Not confirmed yet, so it can’t be used to sign in'
              }
              action={
                <>
                  {number === null && (
                    <Button
                      size="sm"
                      loading={busy === 'sending'}
                      disabled={inert}
                      onClick={onConfirm}
                      data-attr="settings-phone-confirm"
                    >
                      Confirm
                    </Button>
                  )}
                  <AlertDialog open={confirming} onOpenChange={setConfirming}>
                    <AlertDialogTrigger
                      disabled={inert}
                      aria-label="Remove phone number"
                      render={<Button size="sm" variant="bare" />}
                    >
                      Remove
                    </AlertDialogTrigger>
                    <AlertDialogContent container={container}>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove this number?</AlertDialogTitle>
                        <AlertDialogDescription>
                          {number !== null
                            ? `You won’t be able to sign in with a code sent to the number ending in ${phoneTail(number)} anymore. You can still sign in with a code sent to your email.`
                            : `The number ending in ${phoneTail(shown)} comes off your account. You can add it again any time.`}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel />
                        <AlertDialogAction
                          loading={busy === 'removing'}
                          onClick={async () => {
                            if (await onRemove()) setConfirming(false);
                          }}
                        >
                          Remove number
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </>
              }
            >
              {maskedPhone(shown)}
            </Row>
          </Rows>
        ) : step === 'idle' ? (
          <Actions>
            <Button onClick={onStart} data-attr="settings-phone-add">
              <FontAwesomeIcon icon={faMobile} aria-hidden="true" />
              Add a phone number
            </Button>
          </Actions>
        ) : (
          <form
            className="flex flex-col gap-(--space-5)"
            onSubmit={(event) => {
              event.preventDefault();
              if (step === 'code') {
                if (code.length === CODE_LENGTH) onVerify(code);
              } else {
                setTried(true);
                if (parsed !== null) onSend(parsed);
              }
            }}
          >
            {step === 'enter' ? (
              <Field>
                <FieldLabel>Your mobile number</FieldLabel>
                <Input
                  ref={numberRef}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="(612) 555-0123"
                  value={typed}
                  disabled={inert}
                  onChange={(e) => setTyped(e.target.value)}
                  onBlur={() => {
                    if (typed.trim() !== '') setTried(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setTried(true);
                  }}
                  className={NEED_INPUT}
                  aria-invalid={notANumber ? true : undefined}
                />
                {notANumber && (
                  <FieldDescription role="alert" className="text-warn">
                    {FAILURE_COPY.invalid_phone}
                  </FieldDescription>
                )}
                <FieldDescription>{PHONE_CONSENT}</FieldDescription>
              </Field>
            ) : (
              <Field>
                <FieldLabel>Code</FieldLabel>
                <CodeInput
                  rootRef={codeRef}
                  value={code}
                  onValueChange={setCode}
                  disabled={inert}
                />
                <FieldDescription>
                  {/* True whether or not a code went out: with Strict protection on (D475), a
                  number already on another account reaches this step and nothing is texted. */}
                  A code is on its way to the number ending in {pending ? phoneTail(pending) : ''},
                  unless it’s already on another Gli account. It can take a minute.
                </FieldDescription>
              </Field>
            )}
            <Actions>
              {step === 'code' ? (
                <>
                  <Button
                    type="submit"
                    variant="primary"
                    className={INK_PRIMARY}
                    loading={busy === 'verifying'}
                    disabled={inert || code.length < CODE_LENGTH}
                    data-attr="settings-phone-verify"
                  >
                    Confirm number
                  </Button>
                  <Button
                    type="button"
                    loading={busy === 'resending'}
                    disabled={inert || cooldown > 0}
                    onClick={onResend}
                  >
                    {cooldown > 0
                      ? `Send a new code · ${formatCooldown(cooldown)}`
                      : 'Send a new code'}
                  </Button>
                </>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  className={INK_PRIMARY}
                  loading={busy === 'sending'}
                  disabled={inert || parsed === null}
                  data-attr="settings-phone-send"
                >
                  Text me a code
                </Button>
              )}
              <Button type="button" className="ml-auto" onClick={onCancel} disabled={inert}>
                Cancel
              </Button>
            </Actions>
          </form>
        )}
      </Block>
    </Section>
  );
}
