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
 *    components, its routes (every one but the console's `admin…`) or the phone imports the aerial's
 *    modules, reads its words, or reads the archive's URL.
 *
 * The host and service name are built from parts, so this file is not among the files that spell
 * them. Read off disk across packages, so it lives here (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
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

/**
 * Rule 2's files: the skater web's components and routes, and the whole phone app. A route is the
 * skater's unless it is the console's (`admin…`, and its `-admin…` tests): `_skater…`, and the
 * skater-facing pages outside that layout too (onboarding, welcome, notifications, about, …).
 */
const isSkaterRoute = (f: string) =>
  f.startsWith('apps/web/src/routes/') &&
  !/^apps\/web\/src\/routes\/-?admin[.-]/.test(f) &&
  !f.startsWith('apps/web/src/routes/__root');
const isSkaterSurface = (f: string) =>
  f.startsWith('apps/web/src/components/skater/') ||
  isSkaterRoute(f) ||
  f.startsWith('apps/mobile/');

/** The summer aerial's modules' names (a file's or a specifier's last segment, before any extension). */
const AERIAL_MODULE_NAME =
  'summerAerial|consoleAerial|useSummerAerial|AerialCredit|aerialSwitch|SummerAerial\\w*';
/** A specifier naming one of them directly (any extension). */
const AERIAL_SPECIFIER = new RegExp(`/(${AERIAL_MODULE_NAME})(\\.[jt]sx?)?$`);
/** A tracked file that is one of them. */
const AERIAL_FILE = new RegExp(`/(${AERIAL_MODULE_NAME})\\.[jt]sx?$`);
/** The names that reach the aerial without importing a module: its words, the env field, the variable. */
const AERIAL_NAMES = /\b(AERIAL_LOAD_WORDS|naipPmtilesUrl|\w*NAIP_PMTILES_URL)\b/;

/** Every module specifier a file names: `import … from`, `export … from`, `import('…')`, `import '…'`. */
const SPECIFIERS =
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g;
const specifiersOf = (body: string): string[] =>
  [...body.matchAll(SPECIFIERS)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');

const RESOLVED_ENDINGS = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'];

/**
 * A specifier to the tracked file it names, the way the app's bundler would — `@/…` is the app's
 * own `src/` (both apps' `tsconfig` say so), `./` and `../` are relative — or `null` for a package
 * or a file that isn't tracked.
 */
function resolveSpecifier(from: string, spec: string, tracked: ReadonlySet<string>): string | null {
  let base: string;
  if (spec.startsWith('@/')) {
    const app = /^apps\/[^/]+\//.exec(from)?.[0];
    if (app === undefined) return null;
    base = `${app}src/${spec.slice(2)}`;
  } else if (spec.startsWith('./') || spec.startsWith('../')) {
    base = posix.join(posix.dirname(from), spec);
  } else {
    return null;
  }
  for (const end of RESOLVED_ENDINGS) if (tracked.has(base + end)) return base + end;
  return null;
}

/**
 * The skater-surface files (of `files`) that reach the summer aerial: one that names its words, its
 * env field or its variable, one that imports one of its modules by name — or one whose imports,
 * followed module by module (re-exports, a barrel, a shared component that draws it), arrive at
 * one. So a skater file can't get past by importing `BodyMap`, `useBodyMapCanvas` or a file that
 * re-exports the hook under another name.
 */
function reachingSummerAerial(
  files: readonly string[],
  read: (f: string) => string | null,
): string[] {
  const tracked = new Set(files);
  /** Each file's imports, read once: `aerial` when one names an aerial module outright. */
  const edges = new Map<string, { aerial: boolean; next: string[] }>();
  const edgesOf = (file: string) => {
    let known = edges.get(file);
    if (known === undefined) {
      const specs = specifiersOf(read(file) ?? '');
      known = {
        aerial: specs.some((s) => AERIAL_SPECIFIER.test(s)),
        next: specs.flatMap((s) => resolveSpecifier(file, s, tracked) ?? []),
      };
      edges.set(file, known);
    }
    return known;
  };
  const reachesAerial = (start: string): boolean => {
    const seen = new Set<string>([start]);
    const queue = [start];
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      if (file !== start && AERIAL_FILE.test(file)) return true;
      const { aerial, next } = edgesOf(file);
      if (aerial) return true;
      for (const n of next) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    return false;
  };
  return files.filter((f) => {
    if (!isSkaterSurface(f)) return false;
    const body = read(f);
    return body !== null && (AERIAL_NAMES.test(body) || reachesAerial(f));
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
      // A skater-facing page outside the `_skater` layout.
      'apps/web/src/routes/onboarding.tsx':
        "import { AerialCredit } from '../components/admin/body/map/AerialCredit';",
      // Not a skater surface: the console may read all of it — its components and its routes.
      'apps/web/src/components/admin/body/map/useBodyMapCanvas.tsx':
        "import { useSummerAerial } from './consoleAerial';",
      'apps/web/src/routes/admin.water.$id.tsx':
        "import { AerialCredit } from '../components/admin/body/map/AerialCredit';",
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
      'apps/web/src/routes/onboarding.tsx',
    ]);
  });

  it('follows imports: a barrel, a re-export or a shared component that draws it gets caught too', () => {
    const map = 'apps/web/src/components/admin/body/map';
    const bodies: Record<string, string> = {
      // The aerial's own modules, and the console pieces that draw it.
      [`${map}/consoleAerial.ts`]: "import { loadNaipIndex } from './summerAerial';",
      [`${map}/summerAerial.ts`]: "import { env } from '@/lib/env';",
      [`${map}/useBodyMapCanvas.tsx`]: "import { useSummerAerial } from './consoleAerial';",
      [`${map}/BodyMap.tsx`]: "import { useBodyMapCanvas } from './useBodyMapCanvas';",
      'apps/web/src/lib/env.ts': 'export const env = { naipPmtilesUrl: "" };',
      'apps/web/src/lib/aerial.ts':
        "export {\n  useSummerAerial as useLayer,\n} from '../components/admin/body/map/consoleAerial';",
      'apps/web/src/lib/barrel/index.ts': "export * from '../aerial';",
      'apps/web/src/lib/units.ts': "import { env } from './env';\nexport const m = 1;",
      // A re-export under another name, two hops away.
      'apps/web/src/components/skater/map/h.ts': "import { useLayer } from '@/lib/barrel';",
      // A shared component that draws it.
      'apps/web/src/routes/_skater.lake.$id.tsx':
        "import { BodyMap } from '../components/admin/body/map/BodyMap';",
      // Loaded lazily.
      'apps/web/src/components/skater/i.tsx': "const m = () => import('@/lib/aerial');",
      // Reaches env (which every surface reads) but not the aerial: passes.
      'apps/web/src/components/skater/j.tsx': "import { m } from '@/lib/units';",
      // An import cycle that never arrives: passes, and ends.
      'apps/web/src/components/skater/k.ts': "import { l } from './l';",
      'apps/web/src/components/skater/l.ts': "import { k } from './k';",
    };
    expect(reachingSummerAerial(Object.keys(bodies), (f) => bodies[f] ?? null)).toEqual([
      'apps/web/src/components/skater/map/h.ts',
      'apps/web/src/routes/_skater.lake.$id.tsx',
      'apps/web/src/components/skater/i.tsx',
    ]);
  });
});
