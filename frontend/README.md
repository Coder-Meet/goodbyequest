# GoodbyeQuest

AI-powered course planning for University of Waterloo students: an AI advisor, a schedule builder, a course explorer with live seat counts, and a watchlist with email alerts. This folder is the web frontend, served at [goodbyequest.com](https://www.goodbyequest.com). The FastAPI backend is in [`../backend`](../backend).

## Quick start

Requires Node 20.19 or newer and npm.

```sh
npm install

# Without a backend or a Clerk key: fake sign-in
npm run dev:demo

# Against a local backend on http://localhost:8000
cp .env.example .env.local   # then set VITE_CLERK_PUBLISHABLE_KEY
npm run dev
```

Both open on <http://localhost:8080>.

## Commands

| Command | What it does |
|---|---|
| `npm run dev`, `npm run dev:demo` | Dev server (port 8080), live or demo mode |
| `npm run typecheck` | TypeScript, strict |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm test` | Unit and component tests |
| `npm run build` | Production build into `dist/` |
| `npm run check:bundle`, `npm run check:no-demo` | Bundle budgets, and a check that no demo or test code was bundled into `dist/`. Run both after `build` |
| `npm run build:demo` | Demo build into `dist-demo/` |
| `npm run e2e` | Playwright end-to-end tests against the demo build (run `npm run build:demo` first) |
| `npm run knip` | Unused files, exports and dependencies |

## Demo mode

`npm run dev:demo` runs the app with a fake signed-in student and a mock backend (`?scenario=` picks its data, for example `?scenario=empty` or `?scenario=errors`). A fake sign-in flow is published too (any `@uwaterloo.ca` address, code `424242`), for the sign-in page to use. Demo code is compiled only into builds made with `--mode demo`. Every production build writes down which modules went into it, and `check:no-demo` fails the build if any of them is demo or test code.

## Where things are

```
src/app/         providers, router, route builders, error screens
src/shell/       the frame around /app pages: navigation, term gate
src/features/    one folder per page
src/api/         data layer (TanStack Query hooks, schemas, errors)
src/auth/        session interface; Clerk lives only in src/auth/clerk/
src/stores/      safe browser storage and per-user UI stores
src/components/  shadcn/ui primitives and shared components
src/demo/        fake auth and fixtures (demo builds and tests only)
scripts/         build plugins, build checks and the production smoke test
```

[AGENTS.md](AGENTS.md) has the full layout, the import rules the linter enforces and how demo mode is kept out of production.

## Stack

React 18, TypeScript, Vite, React Router, Tailwind with shadcn/ui, Clerk, TanStack Query, Zustand, Zod, Vitest, Playwright. Hosted on Vercel.
