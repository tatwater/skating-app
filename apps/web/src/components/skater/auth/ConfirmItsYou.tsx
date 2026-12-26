import type { SessionVerificationLevel } from '@clerk/shared/types';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-regular-svg-icons';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '../../kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../kit/dialog';
import { toast } from '../../kit/toast';
import { OrSplit } from '../settings/SettingsParts';
import { type AuthFailure, FAILURE_COPY } from './authFlow';
import { CODE_LENGTH } from './CodeInput';
import {
  CodeField,
  CodeStepActions,
  CodeSubmit,
  focusCodeField,
  MAIN_BUTTON,
  ResendButton,
  useResendClock,
} from './CodeStep';
import {
  CODE_FIELD_FAILURES,
  CONFIRM_COPY,
  type CodeWay,
  type ConfirmNext,
  type ConfirmStage,
  type ConfirmWay,
  confirmFailureWords,
  type Verifier,
} from './confirmWays';

/** One of Clerk's requests to confirm, as the provider holds it. */
export interface ConfirmRequest {
  id: number;
  level: SessionVerificationLevel;
}

const isCode = (way: ConfirmWay | null | undefined): way is CodeWay =>
  way?.kind === 'email' || way?.kind === 'phone';

const sameWay = (a: ConfirmWay, b: ConfirmWay | null) =>
  b !== null && a.kind === b.kind && (a.kind === 'passkey' || a.id === (b as CodeWay).id);

/** The sign-in card's column inside the dialog's own gutter; its foot leaves room for a focus ring. */
const BODY = 'gap-[1.375rem] pt-[1.375rem] pb-[0.375rem]';

/**
 * **Confirm it's you** (D490): our dialog for Clerk's reverification, in place of Clerk's own. It
 * opens over the page when Clerk refuses a change for want of a fresh check. With a passkey on the
 * account and a browser that can use one, it leads with the passkey, as Clerk's own does; otherwise
 * it sends the emailed code at once (the way every account has). The other ways Clerk reports for
 * this account sit underneath: the emailed code, a texted code to a number on it, a passkey. A right
 * code, or a passkey, and the dialog closes and the change goes ahead by itself; a passkey confirms
 * even the change that removes it.
 *
 * - **Drawn as the sign-in card** (the founder, 2026-12-22): a real heading, the submit solid and full
 *   width right under the code, then a new code by the same way, naming it, and only then the other
 *   ways, each worded as a change (*Text me a code instead*). With a code in hand nothing below the
 *   submit looks like what to press. *Cancel* is last and quietest.
 * - **Refusals.** A code that doesn't match, has expired, or has had too many tries is said under
 *   the field in sign-in's own words (`FAILURE_COPY`), and a new code can be sent at once. Anything
 *   else that fails (a send, a check that didn't reach Clerk, a passkey) is a toast (D268).
 * - **Cancel, Esc or a press outside** closes it and the change doesn't happen, with nothing said:
 *   the caller hears Clerk's own cancel error, which every Settings flow already takes quietly.
 * - **Keyboard and readers** as the sign-in card: focus goes to the code's first slot as the code
 *   goes out, the slots are named *Code*, paste and the phone's one-time-code autofill fill all six,
 *   and the sixth digit checks the code by itself, as at sign-in.
 */
export function ConfirmItsYouDialog({
  request,
  verifier,
  passkeys,
  onConfirmed,
  onCancel,
  container,
}: {
  /** The request being answered; `null` closes the dialog. */
  request: ConfirmRequest | null;
  verifier: Verifier;
  /** Whether this browser can use a passkey (`usePasskeySupport`). */
  passkeys: boolean;
  onConfirmed: (id: number) => void;
  onCancel: (id: number) => void;
  container?: HTMLElement | null;
}) {
  // What was asked stays drawn while the dialog fades out, so it doesn't empty as it goes.
  const [shown, setShown] = useState<ConfirmRequest | null>(request);
  if (request !== null && request !== shown) setShown(request);
  const current = request ?? shown;
  // Set while a passed check finishes: a close then would drop a change already confirmed.
  const finishing = useRef(false);
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open && request !== null && !finishing.current) onCancel(request.id);
      }}
    >
      <DialogContent
        container={container}
        data-attr="confirm-its-you"
        // The sign-in card's ground, so the submit's face stands out from it exactly as it does there.
        className="ph-no-capture bg-bg"
      >
        {current !== null && (
          <ConfirmFlow
            key={current.id}
            open={request !== null}
            finishing={finishing}
            level={current.level}
            verifier={verifier}
            passkeys={passkeys}
            onConfirmed={() => onConfirmed(current.id)}
            onCancel={() => onCancel(current.id)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Busy = 'verify' | 'passkey' | 'finish' | null;

/** The steps inside the dialog: starting, a passkey, a code, or no way here. */
export function ConfirmFlow({
  open,
  finishing,
  level,
  verifier,
  passkeys,
  onConfirmed,
  onCancel,
}: {
  /** False once the dialog is closing: an answer that lands while it fades out does nothing. */
  open: boolean;
  /** Raised while a passed check finishes, so the dialog won't close under it. */
  finishing: RefObject<boolean>;
  level: SessionVerificationLevel;
  verifier: Verifier;
  passkeys: boolean;
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const [stage, setStage] = useState<ConfirmStage>('first');
  // `null` while the check starts.
  const [offered, setOffered] = useState<ConfirmWay[] | null>(null);
  const [way, setWay] = useState<ConfirmWay | null>(null);
  // A second step reached from a first one in this dialog says so.
  const [stepped, setStepped] = useState(false);
  const [sent, setSent] = useState<'sending' | 'sent' | 'unsent'>('sending');
  const [code, setCode] = useState('');
  // A code Clerk refused can't be tried again until it changes, as at sign-in.
  const [refused, setRefused] = useState<string | null>(null);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  // The browser's passkey sheet closed before it finished, on the passkey's own screen.
  const [stopped, setStopped] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  // A code on its way, apart from `busy`: a code in hand can be checked meanwhile, and its refusal
  // mustn't free the buttons while the send is still out.
  const [sending, setSending] = useState(false);
  // Each send's ticket: only the latest one's answer is heard.
  const sendTicket = useRef(0);
  const clock = useResendClock();

  const codeRef = useRef<HTMLDivElement>(null);
  const passkeyRef = useRef<HTMLButtonElement>(null);
  // An answer that lands after the dialog closed, or while it fades out, does nothing.
  const mounted = useRef(true);
  const opened = useRef(open);
  useLayoutEffect(() => {
    opened.current = open;
  }, [open]);
  const live = () => mounted.current && opened.current;
  const started = useRef(false);
  // Focus moves after the render that follows, as on the sign-in card: the slots are still disabled
  // from the check when its answer arrives.
  const [focusTick, setFocusTick] = useState(0);
  const refocus = () => setFocusTick((t) => t + 1);

  const ways = (offered ?? []).filter((w) => w.kind !== 'passkey' || passkeys);
  const others = ways.filter((w) => !sameWay(w, way));
  const hasCode = ways.some(isCode);
  const phones = ways.filter((w) => w.kind === 'phone').length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: on each way, and each request to refocus
  useEffect(() => {
    if (isCode(way)) focusCodeField(codeRef.current, code !== '' && code === refused);
    else if (way?.kind === 'passkey') passkeyRef.current?.focus();
  }, [way, focusTick]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the check starts once, as the dialog opens
  useEffect(() => {
    mounted.current = true;
    finishing.current = false;
    if (!started.current) {
      started.current = true;
      void (async () => {
        const result = await verifier.start(level);
        if (!live()) return;
        if (!result.ok) {
          toast({ title: confirmFailureWords(result.failure, 'start'), tone: 'bad' });
          onCancel();
          return;
        }
        begin(result.next, false);
      })();
    }
    return () => {
      mounted.current = false;
    };
  }, []);

  function begin(next: ConfirmNext, fromStep: boolean) {
    if (next === 'done') {
      void finish();
      return;
    }
    const usable = next.ways.filter((w) => w.kind !== 'passkey' || passkeys);
    const first =
      usable.find((w) => w.kind === 'passkey') ?? usable.find(isCode) ?? usable[0] ?? null;
    setStage(next.stage);
    setOffered(next.ways);
    setStepped(fromStep && next.stage === 'second');
    setWay(first);
    setCode('');
    setRefused(null);
    setFailure(null);
    setStopped(false);
    setBusy(null);
    // A send still out for the step before is no longer this step's.
    sendTicket.current += 1;
    setSending(false);
    clock.clear();
    if (isCode(first)) void send(next.stage, first);
  }

  async function finish() {
    setBusy('finish');
    finishing.current = true;
    await verifier.finish();
    if (live()) onConfirmed();
    finishing.current = false;
  }

  async function send(at: ConfirmStage, to: CodeWay) {
    sendTicket.current += 1;
    const ticket = sendTicket.current;
    setSending(true);
    setSent('sending');
    setFailure(null);
    setCode('');
    setRefused(null);
    const outcome = await verifier.send(at, to);
    // Closed, or overtaken by a newer send (another way, another step): not this screen's answer.
    if (!live() || ticket !== sendTicket.current) return;
    setSending(false);
    if (outcome.ok) {
      setSent('sent');
      clock.start();
    } else {
      setSent('unsent');
      toast({ title: confirmFailureWords(outcome.failure, 'send'), tone: 'bad' });
    }
    refocus();
  }

  // A code can be checked while a new one is on its way: the person may hold an earlier one.
  const canVerify = busy === null && isCode(way) && code.length === CODE_LENGTH && code !== refused;

  async function onVerify() {
    if (!canVerify || !isCode(way)) return;
    setBusy('verify');
    setFailure(null);
    const result = await verifier.attempt(stage, way, code);
    if (!live()) return;
    if (result.ok) {
      begin(result.next, true);
      return;
    }
    setBusy(null);
    if (CODE_FIELD_FAILURES.has(result.failure)) {
      setFailure(result.failure);
      setRefused(code);
      // A refused code is the moment someone needs another, as at sign-in.
      clock.clear();
    } else {
      toast({ title: confirmFailureWords(result.failure, 'attempt'), tone: 'bad' });
    }
    refocus();
  }

  async function onPasskey() {
    if (busy !== null) return;
    setBusy('passkey');
    setStopped(false);
    const result = await verifier.passkey(stage);
    if (!live()) return;
    if (result?.ok) {
      begin(result.next, true);
      return;
    }
    setBusy(null);
    if (result) {
      toast({
        title: confirmFailureWords(result.failure, hasCode ? 'passkey' : 'passkey-only'),
        tone: 'bad',
      });
    } else if (way?.kind === 'passkey') {
      // A closed sheet on the passkey's own screen is said under its line, with the codes below; from
      // a code's screen it is the person changing their mind, and the code is still there.
      setStopped(true);
    }
    refocus();
  }

  function onSwitch(to: ConfirmWay) {
    // Another way waits for the code on its way: Clerk's verification is one, and two prepares in
    // flight could land in either order, leaving the code sent not the one the line names.
    if (busy !== null || sending) return;
    if (to.kind === 'passkey') {
      void onPasskey();
      return;
    }
    setWay(to);
    setStopped(false);
    clock.clear();
    void send(stage, to);
  }

  // One column, as the sign-in card draws it: the heading and its lines, the main button right under
  // what it acts on, the other ways under a rule, and Cancel last and quietest.
  const head = (
    <DialogHeader className={'gap-heading border-b-0 pt-[2rem] pb-0'}>
      <DialogTitle className="text-disp leading-[1.1] tracking-disp">
        {CONFIRM_COPY.title}
      </DialogTitle>
      <DialogDescription className="text-pretty text-row">{CONFIRM_COPY.why}</DialogDescription>
    </DialogHeader>
  );
  // One place for *Cancel* in every state: it holds focus as the dialog opens, and moving it as the
  // check starts would drop that focus and have the dialog take it back from what we focus next.
  // With no way to confirm it is the only button, so it takes the main one's look in the same place.
  const screen = (body: ReactNode, onlyWayOut = false) => (
    <>
      {head}
      {body}
      <div className="flex shrink-0 flex-col px-gutter pt-[1rem] pb-[1.5rem]">
        <DialogClose
          render={
            onlyWayOut ? (
              <Button className={MAIN_BUTTON} />
            ) : (
              <Button variant="bare" size="sm" className="self-center" />
            )
          }
          disabled={busy === 'finish'}
          data-attr="confirm-its-you-cancel"
        >
          {onlyWayOut ? CONFIRM_COPY.close : CONFIRM_COPY.cancel}
        </DialogClose>
      </div>
    </>
  );

  // Starting: the body keeps a code screen's shape under the spinner, so nothing jumps.
  if (offered === null) {
    return screen(
      <DialogBody loading className={BODY}>
        <div className="h-[3em]" />
        <div className="h-[4.75rem]" />
        <div className={MAIN_BUTTON} />
      </DialogBody>,
    );
  }

  if (way === null) {
    return screen(
      <DialogBody className={BODY}>
        <p className="m-0">{CONFIRM_COPY.none}</p>
      </DialogBody>,
      true,
    );
  }

  const otherWays = others.length > 0 && (
    <div data-slot="other-ways">
      <CodeStepActions>
        {others.map((other) => (
          <Button
            key={other.kind === 'passkey' ? 'passkey' : other.id}
            size="sm"
            // A step quieter than the resend, so with a code in hand none reads as what sends it.
            className="w-full min-w-0 text-fg2"
            disabled={busy !== null || sending}
            loading={other.kind === 'passkey' && busy === 'passkey'}
            onClick={() => onSwitch(other)}
            data-attr={`confirm-its-you-${other.kind}`}
          >
            {other.kind === 'passkey' && <FontAwesomeIcon icon={faKey} aria-hidden="true" />}
            {other.kind === 'passkey'
              ? CONFIRM_COPY.usePasskey
              : other.kind === 'email'
                ? CONFIRM_COPY.emailInstead
                : phones > 1
                  ? CONFIRM_COPY.textTo(other.tail)
                  : CONFIRM_COPY.textInstead}
          </Button>
        ))}
      </CodeStepActions>
    </div>
  );

  const step = stepped ? `${CONFIRM_COPY.secondStep} ` : '';

  if (way.kind === 'passkey') {
    return screen(
      <DialogBody className={BODY}>
        {/* A closed sheet takes the line's place, read out as it changes. */}
        <p className="m-0" aria-live="polite">
          {step}
          {stopped ? CONFIRM_COPY.passkeyStopped(hasCode) : CONFIRM_COPY.passkey}
        </p>
        <OrSplit
          above={
            <Button
              ref={passkeyRef}
              variant="primary"
              className={MAIN_BUTTON}
              loading={busy === 'passkey' || busy === 'finish'}
              onClick={() => void onPasskey()}
              data-attr="confirm-its-you-passkey-lead"
            >
              <FontAwesomeIcon icon={faKey} aria-hidden="true" />
              {CONFIRM_COPY.usePasskeyLead}
            </Button>
          }
          below={otherWays}
        />
      </DialogBody>,
    );
  }

  const [before, to, after] =
    way.kind === 'email' ? CONFIRM_COPY.email[sent](way.to) : CONFIRM_COPY.phone[sent](way.tail);

  return screen(
    <DialogBody className={BODY}>
      <p className="m-0" aria-live="polite">
        {step}
        {before} <b className="font-medium text-fg">{to}</b>
        {after}
      </p>
      <OrSplit
        above={
          <div className="flex flex-col gap-[1.375rem]">
            <form
              noValidate
              className="flex flex-col gap-[1.375rem]"
              onSubmit={(e) => {
                e.preventDefault();
                void onVerify();
              }}
            >
              <CodeField
                rootRef={codeRef}
                value={code}
                disabled={busy === 'verify' || busy === 'finish'}
                need={failure !== null ? FAILURE_COPY[failure] : null}
                refused={refused}
                onValueChange={(next) => {
                  setCode(next);
                  if (next !== refused) setFailure(null);
                }}
              />
              <CodeSubmit
                code={code}
                refused={refused}
                loading={busy === 'verify' || busy === 'finish'}
                data-attr="confirm-its-you-confirm"
              >
                {CONFIRM_COPY.confirm}
              </CodeSubmit>
            </form>
            <CodeStepActions>
              <ResendButton
                words={way.kind === 'email' ? CONFIRM_COPY.emailAgain : CONFIRM_COPY.textAgain}
                cooldown={clock.cooldown}
                disabled={busy !== null}
                loading={sending}
                onClick={() => void send(stage, way)}
              />
            </CodeStepActions>
          </div>
        }
        below={otherWays}
      />
    </DialogBody>,
  );
}
