/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  readonly VITE_API_URL?: string;
  /** Always a literal: vite.config.ts defines it as "1" in demo builds and "" everywhere else. */
  readonly VITE_DEMO_MODE: "1" | "";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The version in package.json, injected by vite.config.ts. */
declare const __APP_VERSION__: string;
