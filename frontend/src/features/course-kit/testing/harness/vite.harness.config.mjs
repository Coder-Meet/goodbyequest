// Builds the kit's test page as a demo build (the app's own Vite config in demo mode, so the mock
// service worker is copied in) into node_modules/.course-kit-harness, for its Playwright spec:
//   npx vite build --config src/features/course-kit/testing/harness/vite.harness.config.mjs
// The build report is left out: it describes the app's builds, which check:bundle and
// check:no-demo read, and this is not one of them.
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import tailwindConfig, { TEST_CODE } from "../../../../../tailwind.config";
import appConfig from "../../../../../vite.config";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));

export default defineConfig((env) => {
  const app = appConfig({ ...env, mode: "demo" });
  return {
    ...app,
    mode: "demo",
    plugins: (app.plugins ?? []).flat().filter((plugin) => !(plugin && "name" in plugin && plugin.name === "gq:build-report")),
    // The app's stylesheet leaves test code out; this page is test code, so its classes go back in.
    css: {
      postcss: { plugins: [tailwindcss({ ...tailwindConfig, content: tailwindConfig.content.filter((glob) => !TEST_CODE.includes(glob)) }), autoprefixer()] },
    },
    build: {
      ...app.build,
      outDir: path.join(root, "node_modules/.course-kit-harness"),
      emptyOutDir: true,
      rollupOptions: {
        ...app.build?.rollupOptions,
        input: path.join(root, "src/features/course-kit/testing/harness/index.html"),
      },
    },
  };
});
