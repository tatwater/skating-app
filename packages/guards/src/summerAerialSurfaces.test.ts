/**
 * **The summer aerial comes from our own archive, and only console staff see it** (B05-2, G-28).
 *
 * Two rules over the tracked files:
 *
 * 1. **The USGS live aerial stays deleted.** B05-2 replaced the console's on-demand render from
 *    USGS's NAIP image service with one PMTiles archive of our own, and deleted the old path whole.
 *    No file under `apps/` or `packages/` names that service's host or its service name again. The
 *    rule names the aerial, not the agency: USGS's hydrography and elevation services
 *    (`hydro.`, `epqs.`, `elevation.`) are live integrations and stay.
 * 2. **No skater surface reaches the summer aerial (D316).** Nothing under the skater web's
 *    components, its `_skater` routes or the phone imports the aerial's modules, reads its words, or
 *    reads the archive's URL.
 *
 * The host and service name are built from parts, so this file is not among the files that spell
 * them. Read off disk across packages, so it lives here (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');

/** USGS's NAIP image service: its host and its service name, spelled so this file never matches. */
const USGS_AERIAL = [
  ['imagery', 'nationalmap', 'gov'].join('.'),
  ['USGS', 'NAIP', 'Plus'].join(''),
];

/** Binary and generated-data files nobody reads for a host name. */
const SKIPPED =
  /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|pmtiles|mbtiles|zip|gz|br|lock|snap)$/i;

const FILES = execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter((f) => f !== '' && !SKIPPED.test(f));

const readText = (file: string): string | null => {
  try {
    const body = readFileSync(resolve(REPO, file), 'utf8');
    // A binary file the extension list missed reads with NULs: not text, not a host.
    return body.includes('\u0000') ? null : body;
  } catch {
    // Listed but gone from the working tree (a deletion not yet committed): nothing to read.
    return null;
  }
};

/** Rule 1's files: everything tracked under the two code roots. */
const inCodeRoots = (f: string) => f.startsWith('apps/') || f.startsWith('packages/');

/** The files (of `files`, under `apps/` or `packages/`) whose text names the USGS aerial. */
function namingUsgsAerial(files: readonly string[], read: (f: string) => string | null): string[] {
  return files.filter((f) => {
    if (!inCodeRoots(f)) return false;
    const body = read(f);
    return body !== null && USGS_AERIAL.some((name) => body.includes(name));
  });
}

/** Rule 2's files: the skater web's components and routes, and the whole phone app. */
const isSkaterSurface = (f: string) =>
  f.startsWith('apps/web/src/components/skater/') ||
  f.startsWith('apps/web/src/routes/_skater') ||
  f.startsWith('apps/mobile/');

/**
 * The summer aerial's modules (by a specifier's last segment, any extension), and the names that
 * reach it without importing a module by name: its words, the web's env field, the variable.
 */
const AERIAL_MODULE =
  /\bfrom\s+['"][^'"]*\/(summerAerial|consoleAerial|useSummerAerial|AerialCredit|aerialSwitch|SummerAerial\w*)(\.[jt]sx?)?['"]|\bimport\s*\(\s*['"][^'"]*\/(summerAerial|consoleAerial|useSummerAerial|AerialCredit|aerialSwitch|SummerAerial\w*)(\.[jt]sx?)?['"]/;
const AERIAL_NAMES = /\b(AERIAL_LOAD_WORDS|naipPmtilesUrl|\w*NAIP_PMTILES_URL)\b/;

/** The skater-surface files (of `files`) that import or read the summer aerial. */
function reachingSummerAerial(
  files: readonly string[],
  read: (f: string) => string | null,
): string[] {
  return files.filter((f) => {
    if (!isSkaterSurface(f)) return false;
    const body = read(f);
    return body !== null && (AERIAL_MODULE.test(body) || AERIAL_NAMES.test(body));
  });
}

describe('the summer aerial’s surfaces', () => {
  it('reads the files it means to', () => {
    // Floors, so a guard that read nothing can't pass.
    expect(FILES.filter(inCodeRoots).length).toBeGreaterThan(2_000);
    expect(FILES.filter(isSkaterSurface).length).toBeGreaterThan(200);
    expect(FILES.filter((f) => f.startsWith('apps/mobile/')).length).toBeGreaterThan(50);
    expect(FILES.filter((f) => f.startsWith('apps/web/src/routes/_skater')).length).toBeGreaterThan(
      5,
    );
    // The modules rule 2 keeps out are real, so the rule is about something that exists.
    for (const f of [
      'apps/web/src/components/admin/body/map/summerAerial.ts',
      'apps/web/src/components/admin/body/map/consoleAerial.ts',
      'apps/web/src/components/admin/body/map/AerialCredit.tsx',
    ]) {
      expect(FILES, f).toContain(f);
    }
  });

  it('no file under apps/ or packages/ names the USGS aerial', () => {
    expect(namingUsgsAerial(FILES, readText)).toEqual([]);
  });

  it('no skater surface imports the summer aerial or reads its URL', () => {
    expect(reachingSummerAerial(FILES, readText)).toEqual([]);
  });

  it('catches a planted host or service name, and leaves USGS’s other services alone', () => {
    const [host, service] = USGS_AERIAL;
    const bodies: Record<string, string> = {
      'apps/web/src/lib/a.ts': `const url = 'https://${host}/arcgis/rest/services';`,
      'packages/core/src/b.ts': `// the ${service} ImageServer`,
      'apps/mobile/src/c.tsx': `fetch('https://${host}/x')`,
      'packages/core/src/d.ts': "const url = 'https://hydro.nationalmap.gov/arcgis';",
      'packages/core/src/e.ts': "const url = 'https://epqs.nationalmap.gov/v1/json';",
      'scripts/etl/src/f.ts': `const url = 'https://${host}/';`,
      'plans/g.md': `The ${service} service, retired.`,
    };
    expect(namingUsgsAerial(Object.keys(bodies), (f) => bodies[f] ?? null)).toEqual([
      'apps/web/src/lib/a.ts',
      'packages/core/src/b.ts',
      'apps/mobile/src/c.tsx',
    ]);
  });

  it('catches a planted import or read on a skater surface, and nowhere else', () => {
    const bodies: Record<string, string> = {
      'apps/web/src/components/skater/map/a.ts':
        "import { useSummerAerial } from '@/components/admin/body/map/consoleAerial';",
      'apps/web/src/components/skater/map/b.ts':
        "import { SUMMER_AERIAL_SOURCE } from '../../admin/body/map/summerAerial.ts';",
      'apps/web/src/routes/_skater.index.tsx':
        "const m = await import('@/components/admin/body/map/AerialCredit');",
      'apps/web/src/components/skater/c.tsx': 'const url = env.naipPmtilesUrl;',
      'apps/mobile/src/d.ts': 'const url = process.env.EXPO_PUBLIC_NAIP_PMTILES_URL;',
      'apps/web/src/components/skater/e.tsx':
        "import { AERIAL_LOAD_WORDS } from '@/components/admin/body/consoleWords';",
      // Not a skater surface: the console may read all of it.
      'apps/web/src/components/admin/body/map/useBodyMapCanvas.tsx':
        "import { useSummerAerial } from './consoleAerial';",
      // A skater file that only shares a word with the aerial's modules.
      'apps/web/src/components/skater/actions/f.tsx':
        "import { aerialLike } from './summerAerialish';\n// the summer aerial is console staff's",
      'apps/mobile/src/g.tsx': "import { FreezeUpFrames } from './FreezeUpFrames';",
    };
    expect(reachingSummerAerial(Object.keys(bodies), (f) => bodies[f] ?? null)).toEqual([
      'apps/web/src/components/skater/map/a.ts',
      'apps/web/src/components/skater/map/b.ts',
      'apps/web/src/routes/_skater.index.tsx',
      'apps/web/src/components/skater/c.tsx',
      'apps/mobile/src/d.ts',
      'apps/web/src/components/skater/e.tsx',
    ]);
  });
});
