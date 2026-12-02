import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react-swc";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig, loadEnv } from "vite";
import packageJson from "./package.json";
import { buildReportPlugin } from "./scripts/build-report-plugin";
import { dropUnlistedClientEnv } from "./scripts/client-env";
import { resolveDemoMode } from "./scripts/demo-guard";
import { demoPublicPlugin } from "./scripts/demo-public-plugin";
import { type ChunkGroup, chunkFileName, createManualChunks } from "./scripts/manual-chunks";
import tailwindConfig, { GALLERY_CODE } from "./tailwind.config";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

// Before Vite reads the environment: only the variables in scripts/client-env.ts reach the browser.
dropUnlistedClientEnv(process.env);

const BACKEND_DEV_ORIGIN = "http://localhost:8000";

/**
 * Vendor chunks: the three named in map 5.9, and zod. Zod checks every API response, so the shell and
 * every page that fetches share it; on its own it is cached across deploys and is not counted against
 * whichever page happens to load it first (16 kB of the shell's 60 kB budget otherwise). The first
 * group wins when two groups could claim a module.
 */
const CHUNK_GROUPS: readonly ChunkGroup[] = [
  { name: "react", packages: ["react", "react-dom", "react-router", "react-router-dom"] },
  { name: "auth", packages: [/^@clerk\//] },
  { name: "markdown", packages: ["react-markdown", "remark-gfm"] },
  { name: "zod", packages: ["zod"] },
];

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, rootDir, "VITE_");
  const isDemo = resolveDemoMode({
    mode,
    demoFlag: env.VITE_DEMO_MODE,
    vercelEnv: process.env.VERCEL_ENV,
  });

  return {
    plugins: [
      react(),
      ...(isDemo ? [demoPublicPlugin(path.join(rootDir, "demo-public"))] : []),
      // Read by scripts/check-bundle.mjs and scripts/check-no-demo.mjs.
      buildReportPlugin({ vendorChunks: CHUNK_GROUPS.map((group) => group.name) }),
    ],
    resolve: {
      alias: { "@": path.join(rootDir, "src") },
    },
    css: {
      postcss: {
        plugins: [
          // A production bundle has no component gallery, so its classes stay out of the stylesheet
          // every page loads (the CSS budget per first paint, decision 7).
          tailwindcss(command === "build" && !isDemo ? { ...tailwindConfig, content: [...tailwindConfig.content, GALLERY_CODE] } : tailwindConfig),
          autoprefixer(),
        ],
      },
    },
    define: {
      // Always a literal, so `IS_DEMO` folds to a constant and non-demo bundles drop the
      // `import("./demo/start")` branch. Left undefined, the import would survive in production.
      "import.meta.env.VITE_DEMO_MODE": JSON.stringify(isDemo ? "1" : ""),
      __APP_VERSION__: JSON.stringify(packageJson.version),
    },
    server: {
      port: 8080,
      strictPort: true,
      // Demo mode answers every backend path with its mock service worker, so it gets no route to a
      // real backend at all. `vite preview` inherits this setting.
      proxy: isDemo
        ? undefined
        : {
            "/api": { target: BACKEND_DEV_ORIGIN, changeOrigin: true },
            "/health": { target: BACKEND_DEV_ORIGIN, changeOrigin: true },
          },
    },
    build: {
      outDir: isDemo ? "dist-demo" : "dist",
      // The demo-only start chunk carries the fixtures (about 170 kB gzip). Production builds keep
      // Vite's default warning; their budgets are enforced by scripts/check-bundle.mjs.
      ...(isDemo ? { chunkSizeWarningLimit: 1000 } : {}),
      rollupOptions: {
        output: {
          manualChunks: createManualChunks(CHUNK_GROUPS),
          chunkFileNames: chunkFileName,
          // Without this, Rollup also moves every dependency of a manual chunk into it, including
          // ones the rest of the app shares (Clerk and the app both use @tanstack/query-core).
          onlyExplicitManualChunks: true,
          // Folds side-effect-free chunks under 500 bytes (an icon, a two-line helper) into a chunk
          // loaded at the same time: 19 fewer files and 2.7 kB less script, the first load of "/"
          // included (lead ruling A). Larger values move shared code into the first load; check:bundle
          // catches that.
          experimentalMinChunkSize: 500,
        },
      },
    },
  };
});
