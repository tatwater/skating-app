import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { Field as FieldPrimitive } from '@base-ui/react/field';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinnerThird } from '@fortawesome/sharp-regular-svg-icons';
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import {
  type AuthButtonProps,
  type AuthFieldProps,
  type AuthInputProps,
  type AuthLook,
  AuthLookProvider,
  type SystemCardHeadProps,
  type SystemCardProps,
} from '../../../skater/auth/authLook';
import styles from './stageAuth.module.css';

/**
 * **The way in, standing on the signed-out picture** (D527): what `/sign-in` and `/sign-up` draw
 * inside the stage. It is the form's column and nothing else, as wide as whatever holds it; the
 * picture, the header, the footer and the page's `<main>` are the stage's.
 *
 * It gives the sign-in flow another look (`skater/auth/authLook`) and changes nothing it does. The
 * parts keep the `data-slot`s the flow and its early-press script find them by.
 */
export function StageAuth({ children }: { children: ReactNode }) {
  return (
    <div data-slot="stage-auth" className={styles.column}>
      <AuthLookProvider value={STAGE_LOOK}>{children}</AuthLookProvider>
    </div>
  );
}

/** The way to the other page, as the element that navigates (`<Link to="/sign-in" />`). */
export function StageLink({
  link,
  children,
}: {
  link: ReactElement<{ className?: string; children?: ReactNode }>;
  children: ReactNode;
}) {
  return cloneElement(link, { className: styles.link, children });
}

/** No box: the form stands on the picture. `ph-no-capture` as on the app's card (D240). */
function Card({ foot, children }: SystemCardProps) {
  return (
    <section data-slot="system-card" className={cn('ph-no-capture', styles.card)}>
      <div className={styles.stack}>{children}</div>
      {foot != null && <div className={styles.foot}>{foot}</div>}
    </section>
  );
}

/** Past this many letters a title takes the smaller size, so it holds one line. */
const LONG_TITLE = 14;

/** The title and its line. The board has no kicker and no step count: the title says both. */
function Head({ title, children }: SystemCardHeadProps) {
  return (
    <div className={styles.head}>
      <h1 className={cn(styles.title, title.length > LONG_TITLE && styles.titleLong)}>{title}</h1>
      <p className={styles.lede}>{children}</p>
    </div>
  );
}

function Line({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className={styles.line}>
      <i aria-hidden="true" className={styles.mark} />
      <span>{children}</span>
    </p>
  );
}

function Field({ label, need, after, children }: AuthFieldProps) {
  return (
    <FieldPrimitive.Root data-slot="field" invalid={need != null} className={styles.field}>
      <FieldPrimitive.Label data-slot="field-label" className={styles.label}>
        {label}
      </FieldPrimitive.Label>
      {children}
      {need != null && (
        <FieldPrimitive.Error match role="alert" data-slot="field-error" className={styles.need}>
          {need}
        </FieldPrimitive.Error>
      )}
      {after}
    </FieldPrimitive.Root>
  );
}

/** `className` is the kit's, and left behind. */
function Input({ className: _, ...props }: AuthInputProps) {
  return <InputPrimitive data-slot="input" className={styles.input} {...props} />;
}

/**
 * The white button with its arrow, or an outlined one. The kit's `size`, `className` and the rest of
 * its dress are left behind; busy behaves as the kit's does (not pressable, keeps focus, and keeps
 * its words for a reader under the spinner).
 */
function Button({
  variant,
  loading = false,
  disabled,
  children,
  type = 'button',
  size: _size,
  className: _className,
  armed: _armed,
  external: _external,
  ...props
}: AuthButtonProps) {
  const primary = variant === 'primary';
  return (
    <ButtonPrimitive
      type={type}
      data-slot="button"
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      focusableWhenDisabled={loading}
      className={primary ? styles.primary : styles.outline}
      {...props}
    >
      <span data-slot="label" className={styles.words}>
        {children}
      </span>
      {primary && <Arrow />}
      {loading && (
        <span data-slot="spinner" aria-hidden="true" className={styles.spinner}>
          <FontAwesomeIcon icon={faSpinnerThird} className={styles.spin} />
        </span>
      )}
    </ButtonPrimitive>
  );
}

function Arrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      className={styles.arrow}
    >
      <path d="M2 12H22M14 4L22 12L14 20" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Split({ above, below }: { above: ReactNode; below: ReactNode }) {
  return (
    <div data-slot="or-split" className={styles.split}>
      {above}
      {below ? (
        <div data-slot="or-rule" className={styles.or}>
          or
        </div>
      ) : null}
      {below}
    </div>
  );
}

/** Hidden from a reader, who hears it in the button's name (`MarkedWords`). */
function Badge({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" data-slot="last-used" className={styles.badge}>
      {children}
    </span>
  );
}

/** A class the stylesheet has. (`noUncheckedIndexedAccess` types every one as maybe missing.) */
const named = (name: string): string => styles[name] ?? '';

/** One object for good, so the flow never re-renders for it. */
const STAGE_LOOK: AuthLook = {
  Card,
  Head,
  Line,
  Field,
  Input,
  Button,
  Split,
  Badge,
  classes: {
    form: named('form'),
    methods: named('methods'),
    methodStack: named('methodStack'),
    actions: named('actions'),
    slots: named('slots'),
    slot: named('slot'),
    strong: named('strong'),
    notice: named('notice'),
  },
  words: {
    sendEmail: 'Get a code by email',
    sendText: 'Get a code by text',
    signUpLede:
      'Start with your email. We’ll send a six-digit code to confirm it. Gli doesn’t use passwords.',
  },
};
