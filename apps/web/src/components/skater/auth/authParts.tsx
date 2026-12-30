import type { ReactNode } from 'react';
import { Button } from '../../kit/button';
import { Input } from '../../kit/input';
import { OrSplit } from '../settings/SettingsParts';
import { type AuthButtonProps, type AuthInputProps, useAuthLook } from './authLook';

/**
 * The kit's button, field and "or" rule as the way in draws them: the kit's own, untouched, unless a
 * look is provided (`authLook`). `className` and `size` are the kit's terms, so a look ignores them.
 */
export function AuthButton(props: AuthButtonProps) {
  const look = useAuthLook();
  return look ? <look.Button {...props} /> : <Button {...props} />;
}

export function AuthInput(props: AuthInputProps) {
  const look = useAuthLook();
  return look ? <look.Input {...props} /> : <Input {...props} />;
}

export function AuthSplit(props: { above: ReactNode; below: ReactNode }) {
  const look = useAuthLook();
  return look ? <look.Split {...props} /> : <OrSplit {...props} />;
}
