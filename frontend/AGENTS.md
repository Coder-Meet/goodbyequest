# GoodbyeQuest Frontend — Agent Instructions

## Overview

GoodbyeQuest is a course-planning web app for University of Waterloo students. This repo is the React and TypeScript frontend, served by Vercel at `https://www.goodbyequest.com`. The FastAPI backend is in `../backend` and runs on Cloud Run.

Nothing is deployed, and nothing that changes production is run, without the owner's explicit word.

## Stack

React 18, TypeScript 5.8 (strict), Vite 5, React Router 6.30 (data router), Tailwind 3.4 with shadcn/ui primitives, Clerk (`@clerk/react` 6), TanStack Query 5, Zustand 5, Zod 3, Sonner, Vitest with Testing Library and MSW 2, Playwright.

Package manager: **npm** with `package-lock.json`. Node 20.19 or newer (CI uses 22).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on port 8080. `/api` and `/health` are proxied to `http://localhost:8000`. |
| `npm run dev:demo` | Dev server in demo mode: fake sign-in, no backend needed. |
| `npm run typecheck` | `tsc -b` over the app and the tooling. |
| `npm run lint` | ESLint with type information, zero warnings allowed. |
| `npm test` | Unit and component tests (Vitest). `npm run test:watch` re-runs on change. |
| `npm run test:coverage` | The same, enforcing the coverage thresholds (a CI gate). |
| `npm run build` | Typecheck, then a production build into `dist/`. |
| `npm run check:bundle` | Gzip budgets for `dist/`. Run after `build`. |
| `npm run check:no-demo` | Fails if `dist/` was built from demo code, test code, the gallery or MSW, or contains the mock worker or fixture data. Run after `build`. |
| `npm run build:demo` | Demo build into `dist-demo/`. |
| `npm run preview`, `npm run preview:demo` | Serve the production or the demo build locally. |
| `npm run e2e` | Playwright, against the demo build. Run `npm run build:demo` first (the run refuses a missing or stale build); `E2E_PORT` picks the port (default 4173). |
| `npm run knip` | Unused files, exports and dependencies (a CI gate; a type or interface used in its own file counts as used). |
| `npm run e2e:kits` | The course and AI kits' own specs, against their test pages. |
| `npm run smoke:prod` | Read-only (GET) checks against the live site. Runs nightly in CI; `SMOKE_BASE_URL` points it elsewhere. |

Before handing work over, these must pass: `typecheck`, `lint`, `test:coverage`, `knip`, `build`, `check:bundle`, `check:no-demo`, `build:demo`, `e2e`, `e2e:kits`.

Copy: every apostrophe a student reads is curly (’). ESLint refuses a straight one in JSX text and attributes everywhere in `src/`, and in any string of the copy modules (`eslint.config.js`, `COPY_MODULES`); a backend sentence shown through `userMessage` is curled there.

## Layout

Every file has exactly one owning work package (WP). The map's section 5.3 is the full list.

```
index.html                 static shell, meta tags, the inline theme script; no        WP-00
                           third-party scripts
vite.config.ts, vitest.config.ts, tsconfig*.json, eslint.config.js, knip.json,
  package.json, vercel.json, .env.example, .env.demo, .github/workflows/                WP-00
scripts/                   build checks, build report, demo guard, chunk grouping,
                           lint boundary tests, smoke test                              WP-00
tailwind.config.ts, public/                                                             WP-01
demo-public/               mockServiceWorker.js; copied only into demo builds           WP-05
e2e/                       support/ and smoke.spec.ts (WP-05); one spec per page (its package);
                           journeys.spec.ts and errors.spec.ts (WP-90)
playwright.config.ts                                                                    WP-05
src/
  main.tsx                 read env, pick the auth provider, start demo, render         WP-04
  config/                  env.ts (IS_DEMO, env validation), flags.ts                   WP-00
  content/                 limits.ts, links.ts, brand.ts                                WP-00
  styles/                  tokens.css, base.css                                         WP-01
  components/ui/           shadcn primitives                                            WP-01
  components/{states,common,gallery}/                                                   WP-01
  lib/                     cn.ts, notify.ts, format helpers, generic hooks              WP-01
  api/                     client, errors, query client, schemas, endpoints, hooks      WP-02
  domain/                  normalisers and pure rules (sections, seats, terms, dates)   WP-02
  auth/                    session interface, RequireAuth, useSignOut, email-code flow  WP-03
  auth/clerk/              the only folder that imports Clerk                           WP-03
  stores/                  storage.ts (safeStorage), createUserStore.ts                 WP-03
  app/                     App.tsx (providers), router.tsx, routes.ts, error screens    WP-04
  shell/                   AppRoute, AppShell, TermGate, navigation                     WP-04
  demo/                    fake auth, mock handlers, fixtures/                          WP-05
  test/                    setup.ts, server.ts, render.tsx                              WP-05
  features/<name>/         one folder per page, plus course-kit, ai-kit and tour        its page package
```

Routes are declared in `src/app/router.tsx`; every page is a lazy chunk that exports `Component`, loaded through `src/app/pages.ts` (the router and the navigation's prefetch share it). Build URLs with `routes` from `src/app/routes.ts`, never by joining strings.

Rules for every `/app` page:

- It renders inside the shell's `<main id="main-content">`, which scrolls. Do not render another `<main>`, and size the page to its container, not the viewport (no `h-screen`). The landing and sign-in pages render their own `<main>`.
- A more precise tab title comes from `useDocumentTitle(title | null)` (`@/app/useDocumentTitle`), called by the route's page component only. "Back" is `useBackTo(fallback)` (`@/shell/useBackTo`).
- Term-keyed hooks take `useSelectedTerm()`'s code; the term gate holds `/app` pages until it is resolved and saved, so it is never null there.
- Sign-in links are built with `signInPathFor(location)` or `routes.auth(redirect)`, and the sign-in page reads the destination with `useDestinationAfterSignIn()` (`@/auth/returnTo`). The destination travels in `?redirect=`; nothing stores it.

## Rules the linter enforces

- `@clerk/*` is imported only inside `src/auth/clerk/`. Everything else uses `useSession()` from `@/auth/AuthContext`.
- `fetch` is called only in `src/api/client.ts`.
- `localStorage` and `sessionStorage` are touched only in `src/stores/storage.ts`. Use `safeStorage` or `createUserStore()`.
- `sonner` is imported only in `src/lib/notify.ts` (as a type only) and `src/components/ui/sonner.tsx`. Use `notify`. Sonner stays out of the first load: the toaster loads after the first paint (`src/app/AppToaster.tsx`), with its stylesheet (`src/components/ui/toast.css`), and `notify` holds toasts until it connects. A toast's sentence wraps and its action ends in an ellipsis, so a schedule name belongs in the sentence; keep actions to a few fixed words ("Undo", "Open schedule").
- `src/demo/` is imported only by `src/main.tsx` (dynamically, behind `IS_DEMO`), by tests and by `e2e/`.
- `src/test/` and `msw` are imported only by tests and by `src/demo/`. Test helpers import demo code, so app code that imported one would ship the demo.
- A `testing/` folder or a `testing.tsx` file anywhere under `src/` holds test helpers kept beside the code they fake (they import vitest). Only tests import them, and `check:no-demo` fails a build that bundled one.
- A feature may not import another feature, except `course-kit`, `ai-kit` and `@/features/tour`. Use the `@/features/...` alias for those, never a relative path.
- `import()` takes a plain string, not a template literal or a built path, so these rules can be checked on it too.
- Never show a raw error message (`err.message`) in JSX or in a `notify` call. Use `userMessage(err)` or `notify.error(err)`.
- No floating or misused promises, no `any`, exhaustive hook dependencies, no `console.log` (`console.warn` and `console.error` are allowed).

Test files (`*.test.ts`, `*.test.tsx`, `src/test/`, `testing/` folders and `testing.tsx` files) may import demo code and MSW, and may use `fetch` and browser storage directly. `scripts/eslint-boundaries.test.ts` runs the real config over examples of every rule above; add a case there when you change a boundary.

Other conventions: server data lives in TanStack Query, never in component state or browser storage. Zustand holds per-user UI state only, through `createUserStore()` (per-device state through `createDeviceStore()`). Never write a user store from an effect's cleanup: when one account replaces another without a sign-out in between, cleanups run after the next account's stores are attached, so the write would land in the wrong account. Sign-out deletes every `gq:<userId>:` key except those of stores created with `keepOnSignOut`. Logic lives in hooks and pure functions with unit tests; components stay thin. The look comes from the design system only: token classes (no raw colours), icons from `@/components/common/icons` (there is no icon library), the theme from `@/lib/theme` (saved per browser as `gq-theme`; the inline script in `index.html` is a copy of `themeInitScript`, and `scripts/static-shell.test.ts` keeps them equal), and whether the browser is online from `useOnlineStatus` / `useOfflineSince` (`@/lib/hooks/useOnlineStatus`), which read the query client's own signal. Vendor chunks are `react`, `auth`, `markdown` and `zod` (`vite.config.ts`). Terms are shown by label ("Winter 2027"); a term code never appears in the UI and none is hard-coded.

## Demo mode

Demo mode runs the whole app with a fake signed-in user and fixture data, with no Clerk and no backend. It exists for development, tests and reviews.

- Start it with `npm run dev:demo`, or build it with `npm run build:demo` and serve it with `npm run preview:demo`.
- The fake user's token is `demo-token`, which the real backend rejects.
- The fake sign-in flow (`createDemoEmailCodeFlow`) accepts any `@uwaterloo.ca` address. An address starting with `new` is a sign-up. The code `424242` works, `000000` is "invalid" and `999999` is "expired". `DemoAuthProvider` publishes it, as the Clerk provider publishes the real one, so the sign-in page gets it from `useEmailCodeFlow()` in demo builds and in tests. A demo build starts signed in.
- `?scenario=<name>` picks the mock backend's scenario (`default`, `empty`, `sparse`, `posted`, `errors`, `slow`, `offline-ish`, `ai-limit`, `rate-limited`, `schedule-ai-down`, `apply-partial`, `expired-session`, `warming-up`, `ai-error`, `ai-timeout`, `ai-step-limit`); the tab remembers it. Demo mode has no proxy to a real backend: the mock service worker answers every backend path.
- Tests mount the same fake through `renderWithProviders({ route, auth, scenario })` from `src/test/render.tsx`; `auth` is `"signedIn"` (default), `"signedOut"` or `"loading"`. A request no mock handler answers, or a handler that throws, fails the test.
- The product tour is a modal card that opens over every `/app` page for an account that has not seen it. Page tests start with it seen: e2e specs through `openDemo` (it sets the old app's `coursematch-tour-seen`, which the tour imports), Vitest because a new account starts with the tour seen there. To test a page with the tour open, store `gq:demo-user:tour` with `seen: false` before rendering, or call `replayTour()`.
- The default catalogue is production's term 1271 as captured on the evening of 2026-11-19 (`src/demo/fixtures/live/`): UW's section codes, real times and dates, rooms ("UW U") and instructors ("TBA") not posted. That is the normal Winter 2027 case, so design for it first; `posted` shows rooms and instructors, `sparse` the older numeric-code shape.

Production can never serve it. Five independent guards:

1. `IS_DEMO` is a build-time constant. `vite.config.ts` defines `import.meta.env.VITE_DEMO_MODE` as `"1"` only for `--mode demo`, so in every other build the `import("./demo/start")` branch is removed from the bundle.
2. `vite.config.ts` throws if `VITE_DEMO_MODE` is set in any mode other than `demo`, or if a demo build runs with `VERCEL_ENV=production`. No query parameter or stored value can switch demo on.
3. `mockServiceWorker.js` lives in `demo-public/`, which only demo builds copy and serve.
4. `npm run check:no-demo` fails a production build that bundled any module from `src/demo/`, `src/test/`, a test file, the gallery or MSW, whatever that code looks like after minification. It also reads the output files themselves for the worker file, the `__GQ_DEMO__` marker, MSW, copies of fixture files and long fixture strings, and it refuses a script it has no module list for (a web worker, for example). CI runs it on every build.
5. `startDemo()` refuses to run on `goodbyequest.com` and `www.goodbyequest.com`.

`VITE_DEMO_MODE` is set in `.env.demo` and nowhere else. Never add it to `.env.local` or to a Vercel environment.

### The build report

Every build writes `.build-report/<output folder>.json` beside the output folder (`.build-report/dist.json` for `npm run build`). For each output file it records the hash, the modules bundled into it and, for chunks, what they import. `check:bundle` and `check:no-demo` read it, and stop with exit code 2 if the output folder is not exactly the build the report describes, so run them straight after the build. The report is git-ignored and is never part of what Vercel publishes; `dist/` contains only the app.

## Environment variables

| Variable | Where | Notes |
|---|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | `.env.local`, Vercel | `pk_test_...` locally, `pk_live_...` in production. A missing or malformed key shows a configuration screen instead of the app. Not needed in demo mode. |
| `VITE_API_URL` | normally unset | Leave unset to call same-origin `/api` (Vite proxy in dev, Vercel rewrite in production). If set, it must be an absolute `http(s)` URL. |
| `VITE_DEMO_MODE` | `.env.demo` only | See Demo mode. |

Server secrets (for example `CLERK_SECRET_KEY`) do not belong in this folder. Never print or commit key values.

## Hosting

- Vercel deploys from Git. `vercel.json` rewrites `/api/:path*` to the Cloud Run backend first, then serves `index.html` for every other path, so deep links and reloads work. `/health` is not rewritten.
- `vercel.json` sends four security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`). There is no Content-Security-Policy yet: one has to be tested against the real Clerk and analytics services first, and must allow the inline theme script in `index.html` by its hash.
- CI (`.github/workflows/ci.yml`): `verify`, `build` and `e2e` block merging; `e2e` passes only when its four spec shards (`e2e shard n/4`, each building the demo) and `e2e kits` pass; `audit` reports only; `smoke-prod` runs nightly and opens an issue when it fails.

