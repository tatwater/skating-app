import * as Sentry from '@sentry/tanstackstart-react';
import { Component, type ReactNode } from 'react';

import { isConfigured } from '@/lib/env';

type ReadBoundaryProps = {
  /** The place the reads below are for: a new one (another lane, body or tab) starts clean. */
  resetKey: string;
  /**
   * What stands in for what failed — its own failure note, not the console's crash screen. Handed
   * `retry`, for the note's *Try again*: it runs `onRetry` and draws the children again. And what was
   * thrown, for a note that can say what to do about it.
   */
  fallback: (retry: () => void, error: unknown) => ReactNode;
  /** Runs before the children are drawn again on *Try again* (re-runs their reads). */
  onRetry?: () => void;
  /** Whether what was thrown is reported where it's thrown, so it isn't sent from here as well. */
  reportedAlready?: (error: unknown) => boolean;
  children: ReactNode;
};

/**
 * **Catches a crash below it and draws its fallback in its place** — a failed paginated read
 * (Convex's paginated hook throws a failed page into React), or anything else a page block throws.
 * The block says so in its own place, with *Try again* (the fallback's, through `retry`), instead
 * of taking the page down.
 *
 * Whatever it catches still goes to Sentry (only with a DSN), as every crash boundary's does: it
 * catches anything thrown below it, not only a read, so a bug drawn as *couldn't be shown* is
 * never a bug nobody hears about. Only what `reportedAlready` names is left out. A new `resetKey`
 * draws the children again.
 */
class ReadBoundary extends Component<
  ReadBoundaryProps,
  { failed: boolean; error: unknown; resetKey: string }
> {
  constructor(props: ReadBoundaryProps) {
    super(props);
    this.state = { failed: false, error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error: unknown): { failed: true; error: unknown } {
    return { failed: true, error };
  }

  static getDerivedStateFromProps(
    props: ReadBoundaryProps,
    state: { failed: boolean; resetKey: string },
  ): { failed: false; resetKey: string } | null {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null;
  }

  override componentDidCatch(error: unknown): void {
    if (isConfigured.sentry && !this.props.reportedAlready?.(error)) Sentry.captureException(error);
  }

  private readonly retry = () => {
    this.props.onRetry?.();
    this.setState({ failed: false });
  };

  override render(): ReactNode {
    const { failed, error } = this.state;
    return failed ? this.props.fallback(this.retry, error) : this.props.children;
  }
}

export { ReadBoundary, type ReadBoundaryProps };
