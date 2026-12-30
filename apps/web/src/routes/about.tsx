import { useAuth } from '@clerk/tanstack-react-start';
import { api } from '@skating/convex/api';
import { corpusCountLines } from '@skating/core';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useQuery } from 'convex/react';
import { AboutBody } from '../components/public/PublicPages';
import { SkaterShell } from '../components/skater/SkaterShell';
import { AboutView } from '../components/skater/settings/AboutView';

/**
 * About + the license disclosure (D43; board 7.16, D537). Public, so it sits **outside** the skater
 * layout: signed in, it mounts the skater shell itself (under the top bar); signed out it's the words
 * alone, on the stage the gate draws around them. Final legal wording remains Q10.
 */
export const Route = createFileRoute('/about')({ component: AboutPage });

function AboutPage() {
  const { isSignedIn } = useAuth();
  const router = useRouter();
  const stats = useQuery(api.regionStats.list, {});
  const counts = stats === undefined ? undefined : corpusCountLines(stats);
  const onNavigate = (href: string) => router.history.push(href);
  if (!isSignedIn) return <AboutBody counts={counts} onNavigate={onNavigate} />;
  return (
    <SkaterShell sheetHost={false}>
      <AboutView counts={counts} onNavigate={onNavigate} />
    </SkaterShell>
  );
}
