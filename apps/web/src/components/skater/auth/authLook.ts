import type { Input as InputPrimitive } from '@base-ui/react/input';
import { type ComponentType, createContext, type ReactNode, useContext } from 'react';
import type { ButtonProps } from '../../kit/button';

/** What `SystemCard` takes. */
export interface SystemCardProps {
  /** The profile form's width, for its three fields and the acknowledgment. */
  wide?: boolean;
  /** The card's last row, under a hairline. */
  foot?: ReactNode;
  children: ReactNode;
}

/** What `SystemCardHead` takes. */
export interface SystemCardHeadProps {
  kicker: string;
  /** "1 / 2", in mono, at the kicker row's right. */
  step?: string;
  title: string;
  /** The lede. */
  children: ReactNode;
}

/** What `AuthField` takes. */
export interface AuthFieldProps {
  label: string;
  /** What's wrong, in the person's terms. Absent while the field is fine. */
  need?: string | null | undefined;
  after?: ReactNode;
  children: ReactNode;
}

/** What `AuthButton` takes: a kit button's props, whose `variant` a look may draw its own way. */
export type AuthButtonProps = ButtonProps;
export type AuthInputProps = InputPrimitive.Props;

/**
 * **Another look for the way in** (D518): the parts `/sign-in` and `/sign-up` draw with on the
 * signed-out stage, where the form stands on the picture with no card.
 *
 * The flow (`CodeFlow`) and the parts it shares with signed-in screens ask for a look here and draw
 * the app's own without one. Nothing in this folder imports the stage: its parts and its stylesheet
 * arrive only through the provider those two routes render (`public/stage/auth/StageAuth`), so a
 * signed-in screen can't draw them. It may still load them: the stage's few KB travel with the app's
 * shared code, since fetching them late risks a flash on the first paint. `authLook.test.tsx` holds
 * the markup with no provider to what it was before.
 */
export interface AuthLook {
  Card: ComponentType<SystemCardProps>;
  Head: ComponentType<SystemCardHeadProps>;
  Line: ComponentType<{ children: ReactNode }>;
  Field: ComponentType<AuthFieldProps>;
  Input: ComponentType<AuthInputProps>;
  Button: ComponentType<AuthButtonProps>;
  Split: ComponentType<{ above: ReactNode; below: ReactNode }>;
  /** *Last used*, on a button's corner. */
  Badge: ComponentType<{ children: ReactNode }>;
  /** Class names for the markup the parts keep as it is. */
  classes: {
    /** The email form's column. */
    form: string;
    /** The other ways in, stacked: the box they measure themselves by, and the stack. */
    methods: string;
    methodStack: string;
    /** The code step's quiet buttons. */
    actions: string;
    /** The six slots, and one of them. */
    slots: string;
    slot: string;
    /** The address or number a code went to, in the lede. */
    strong: string;
    /** What a shared link was opening, said before the lede. */
    notice: string;
  };
  /** Words this look says differently. */
  words: {
    sendEmail: string;
    sendText: string;
    signUpLede: string;
  };
}

const AuthLookContext = createContext<AuthLook | null>(null);

export const AuthLookProvider = AuthLookContext.Provider;

/** The look in force, or `null` for the app's own. */
export function useAuthLook(): AuthLook | null {
  return useContext(AuthLookContext);
}
