import { useState } from 'react';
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
import { Section } from '../../kit/section-slug';
import { SOCIAL_PROVIDERS, type SocialProviderId } from '../auth/socialProviders';
import { Block, BlockText, Row, Rows } from './SettingsParts';
import type { SignInLink } from './signInLinks';

/** What the block is doing: nothing, or leaving for a provider, or removing a link. */
export type SignInWithBusy =
  | { kind: 'connecting'; provider: SocialProviderId }
  | { kind: 'disconnecting'; provider: SocialProviderId }
  | null;

export interface SignInWithSectionProps {
  links: readonly SignInLink[];
  busy: SignInWithBusy;
  onConnect: (provider: SocialProviderId) => void;
  /** Resolves `true` once the link is gone, which closes the confirm. */
  onDisconnect: (provider: SocialProviderId) => Promise<boolean>;
  /** Where the confirm portals to (a story's themed quad); the page's body otherwise. */
  container?: HTMLElement | null;
}

const markOf = (provider: SocialProviderId) =>
  SOCIAL_PROVIDERS.find((p) => p.id === provider)?.mark ?? null;

/**
 * **Sign in with** (Settings › Account, B07-9), props only: one row per provider on the cards,
 * connected (with the address that account uses, or "a hidden Apple address") or not. *Connect*
 * leaves for the provider; *Disconnect* asks first. A link whose address is the account's own email
 * stays: the row says so instead of offering *Disconnect*. A refusal is the page's toast, never a
 * line here. The provider accounts' addresses sit inside the block's `ph-no-capture`, and the
 * buttons' labels are fixed words naming only the provider: Sentry copies a label into its
 * breadcrumbs, and an address must never be one.
 */
export function SignInWithSection({
  links,
  busy,
  onConnect,
  onDisconnect,
  container,
}: SignInWithSectionProps) {
  const [confirming, setConfirming] = useState<SocialProviderId | null>(null);
  const inert = busy !== null;

  return (
    <Section title="Sign in with" className="ph-no-capture">
      <Block>
        <BlockText muted>
          Connect Google or Apple to sign in with its button. It can use a different address from
          your Gli email. You can always sign in with a code sent to your email too.
        </BlockText>
        <Rows label="Sign in with">
          {links.map((link) => {
            const { connected } = link;
            return (
              <Row
                key={link.provider}
                label={link.name}
                muted={!connected}
                sub={
                  connected && !link.canDisconnect
                    ? `Your Gli email is this ${link.name} account’s, so it stays connected. Change your email to disconnect it.`
                    : undefined
                }
                action={
                  !connected ? (
                    <Button
                      size="sm"
                      loading={busy?.kind === 'connecting' && busy.provider === link.provider}
                      disabled={inert}
                      aria-label={`Connect ${link.name}`}
                      onClick={() => onConnect(link.provider)}
                      data-attr={`settings-connect-${link.provider}`}
                    >
                      {markOf(link.provider)}
                      Connect
                    </Button>
                  ) : link.canDisconnect ? (
                    <AlertDialog
                      open={confirming === link.provider}
                      onOpenChange={(open) => setConfirming(open ? link.provider : null)}
                    >
                      <AlertDialogTrigger
                        disabled={inert}
                        aria-label={`Disconnect ${link.name}`}
                        render={<Button size="sm" variant="bare" />}
                      >
                        Disconnect
                      </AlertDialogTrigger>
                      <AlertDialogContent container={container}>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Disconnect {link.name}?</AlertDialogTitle>
                          <AlertDialogDescription>
                            You won’t be able to use Continue with {link.name} to sign in anymore.
                            You can still sign in with a code sent to your email.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel />
                          <AlertDialogAction
                            loading={
                              busy?.kind === 'disconnecting' && busy.provider === link.provider
                            }
                            onClick={async () => {
                              if (await onDisconnect(link.provider)) setConfirming(null);
                            }}
                          >
                            Disconnect {link.name}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : undefined
                }
              >
                {connected ? (link.address ?? 'Connected') : 'Not connected'}
              </Row>
            );
          })}
        </Rows>
      </Block>
    </Section>
  );
}
