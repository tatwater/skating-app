import { fileURLToPath } from 'node:url';
import { sentryTanstackStart } from '@sentry/tanstackstart-react/vite';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { defineConfig } from 'vite';
// With its extension, and from a module that imports nothing: Vite's native config loader is Node
// itself, which resolves no extensionless import (`src/test/configImports.test.ts`).
import { SECURITY_HEADERS } from './src/lib/fixedSecurityHeaders.ts';

/**
 * TanStack Start (Vite) config (D1/D27). Plugin order matters: Tailwind first, then the
 * Start plugin (which owns file-based routing + the server entry and generates
 * `src/routeTree.gen.ts`), then Nitro, then the React plugin. Deployed to Vercel (D27):
 * TanStack Start ships its deployable server through Nitro, and Vercel zero-config-detects
 * Nitro's build output (compiling the SSR server into a Vercel Function). Without the Nitro
 * plugin the build emits a bare `dist/server` that Vercel can't serve, so routes 404.
 *
 * The Sentry plugin (D29) is added only when a build auth token is present — it uploads
 * source maps so production stack traces are readable, and auto-instruments the server
 * middlewares. Gating on the token keeps local dev + CI builds (which have no token) quiet
 * and network-free; the runtime SDK still works without it. Set SENTRY_AUTH_TOKEN / _ORG /
 * _PROJECT on Vercel (see `.env.example`).
 */
const sentryPlugins = process.env.SENTRY_AUTH_TOKEN
  ? [
      sentryTanstackStart({
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        authToken: process.env.SENTRY_AUTH_TOKEN,
      }),
    ]
  : [];

/**
 * Which deployment this bundle is for, stamped onto every analytics event (D235).
 *
 * `VERCEL_ENV` is Vercel's own build-time variable — `production`, `preview` or `development` —
 * and it is copied to a `VITE_` name here because only prefixed names are inlined into the client.
 * `import.meta.env.MODE` cannot stand in: a preview build is a *production-mode* build, so MODE
 * reads `production` for both and the two would be indistinguishable in PostHog.
 *
 * **Assigned into `process.env` rather than passed through `define`.** Vite resolves the
 * prefixed entries on `import.meta.env` with its own env loader, and that loader reads those names
 * out of `process.env` — so writing it here, at config module scope, goes through the path Vite
 * already owns instead of racing it with a `define` for the same expression.
 *
 * (Written without the `env.`-dot-NAME spelling on purpose: `credentialsRegister.test.ts` scans
 * this file for env reads, and prose matching that shape registers as a variable named `VITE_`.) Confirmed in the built client
 * bundle: `deployEnvironment:\`preview\`` with `VERCEL_ENV=preview`.
 *
 * If you go to re-verify this, note that setting `VERCEL_ENV` flips Nitro to its Vercel preset,
 * which writes `.vercel/output` instead of `.output` — so the old `.output` sits there stale and
 * looks like proof that nothing changed.
 *
 * Guarded on `VERCEL_ENV` being present rather than assigned unconditionally, because Vite's env
 * loader applies `process.env` *over* the `.env` files — so an unconditional write here would beat
 * a developer's own `VITE_DEPLOY_ENV=preview` in `.env` and make the override `.env.example`
 * documents impossible. Vercel's value stays authoritative where there is one; everywhere else the
 * local value survives, and with neither, `lib/env.ts` falls back to `development` — the honest
 * answer for every build that is not Vercel's.
 */
if (process.env.VERCEL_ENV) process.env.VITE_DEPLOY_ENV = process.env.VERCEL_ENV;

export default defineConfig({
  server: { port: 3000 },
  // One chunk for everything the first page needs, instead of the ~130 small ones Rolldown cut by
  // default (B07 §5): the group takes only the modules the entry loads at startup (`$initial`), and
  // `includeDependenciesRecursively: false` stops it pulling in what those modules merely
  // re-export — core's barrel alone dragged ~100 unused modules into startup without it. Lazy
  // routes, the console and the map library keep their own chunks, loaded when they're used.
  // Measured on a production build: signed-out home 135 → 6 scripts, map 172 → 43, console
  // 195 → 66, bytes flat. A wider grouping (shared or per-area) was tried and rejected: each one
  // either merged console code into startup or made the console page heavier. Rolldown suggests
  // `strictExecutionOrder` alongside the non-recursive option in case it leaves chunks importing
  // each other in a cycle; this build's chunk graph has none (checked on the built assets), and
  // the three pages above load without an error, so it isn't set — re-check if the groups change.
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [{ name: 'boot', tags: ['$initial'], includeDependenciesRecursively: false }],
            },
          },
        },
      },
    },
  },
  // `@` → `src` mirrors the tsconfig path so shadcn/ui's generated `@/…` imports resolve at
  // runtime too (Vite doesn't read tsconfig `paths` on its own). Existing relative imports are
  // unaffected — both styles resolve.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    // The fixed security headers on every response, pages and files alike (B07 §7.1,
    // `lib/securityHeaders.ts`). A route rule, not `vercel.json`: Nitro writes Vercel's routing
    // config itself and carries a rule's headers into it, so they arrive whether or not Vercel
    // also reads `vercel.json` for a prebuilt output.
    nitro({ routeRules: { '/**': { headers: { ...SECURITY_HEADERS } } } }),
    viteReact(),
    ...sentryPlugins,
  ],
});
