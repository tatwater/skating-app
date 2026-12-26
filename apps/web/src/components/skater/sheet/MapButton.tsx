import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMapLocationDot } from '@fortawesome/sharp-light-svg-icons';
import type { ComponentProps } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';

/** Opens the lake over the sheet (`PlacingFrame`), where no map stands beside the question. */
export function MapButton({ children, className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button size="sm" className={cn('self-start', className)} {...props}>
      <FontAwesomeIcon icon={faMapLocationDot} />
      {children}
    </Button>
  );
}
