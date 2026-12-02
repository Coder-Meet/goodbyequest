import { readdirSync } from "node:fs";
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// ---------------------------------------------------------------------------------------------
// Import boundaries (FRONTEND-MAP 5.3).
//
// Flat config replaces a rule's options when a later block sets the same rule, so every block
// below spells out the full list it wants instead of adding to an earlier one. The blocks are
// ordered from general to specific; for any file, the last block that matches it wins.
// ---------------------------------------------------------------------------------------------

// Test helpers that live next to the code they fake (a `testing/` folder or a `testing.tsx` file)
// import vitest, so they count as test code too.
const TEST_FILES = ["src/**/*.test.{ts,tsx}", "src/test/**", "src/**/testing/**", "src/**/testing.{ts,tsx}"];

/** Features that any other feature may import (through the @/features alias). */
const SHARED_FEATURES = ["course-kit", "ai-kit"];
const FEATURE_NAMES = readdirSync(new URL("./src/features", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

/** A folder directly under src/, by alias (`@/demo/...`) or by a relative path that climbs to it (`../../demo/...`). */
const sourceFolder = (name) => `^@/${name}(/|$)|^(\\.\\.?/)+${name}(/|$)`;

// Each boundary is a regular expression over the import specifier. It applies to static imports,
// re-exports and `import("...")` alike (see importBoundaries below).
const CLERK_IMPORT = {
  regex: "^@clerk/",
  message: "Only src/auth/clerk/ may import Clerk. Everything else uses useSession() from @/auth/AuthContext.",
};
const DEMO_IMPORT = {
  regex: sourceFolder("demo"),
  message: "Demo code is reachable only from src/main.tsx (dynamic import), tests and e2e, so it never ships.",
};
const TEST_IMPORT = {
  regex: sourceFolder("test"),
  message: "Test helpers import demo code, so only tests and demo code may import them. App code that did would ship the demo.",
};
const TESTING_IMPORT = {
  regex: "(^|/)testing(/|$)",
  message: "A testing/ folder or testing.tsx file holds test helpers, which import vitest. Only tests may import them.",
};
const MSW_IMPORT = {
  regex: "^(msw|@mswjs)(/|$)",
  message: "MSW is the mock backend. Only demo code and tests may import it.",
};
const SONNER_IMPORT = {
  regex: "^sonner(/|$)",
  message: "Show toasts through notify from @/lib/notify.",
};

const APP_IMPORTS = [CLERK_IMPORT, DEMO_IMPORT, TEST_IMPORT, TESTING_IMPORT, MSW_IMPORT, SONNER_IMPORT];
/** What demo code and tests may import although app code may not. */
const NEVER_SHIPPED = [DEMO_IMPORT, TEST_IMPORT, TESTING_IMPORT, MSW_IMPORT];
const appImportsExcept = (...allowed) => APP_IMPORTS.filter((boundary) => !allowed.includes(boundary));

/** What a file inside src/features/<feature>/ may not import from the other features. */
function otherFeatureImports(feature) {
  const others = FEATURE_NAMES.filter((name) => name !== feature);
  const allowed = [feature, ...SHARED_FEATURES].map((name) => `(?!${name}(/|$))`).join("");
  return [
    {
      regex: `^@/features/${allowed}(?!tour(/index)?$)`,
      message:
        "A feature may not import another feature's internals. Shared code lives in course-kit, ai-kit, @/features/tour, components/, lib/, api/ or domain/.",
    },
    {
      // `../schedule/...` from a feature's own folder, or any relative path that goes through features/.
      regex: `^(\\.\\./)+((${others.join("|")})|(.+/)?features)(/|$)`,
      message: "Import another feature through the @/features/ alias (only course-kit, ai-kit and tour are allowed).",
    },
  ];
}

/** Names that almost always hold a thrown value: err, error, loadError, query.error and so on. */
const ERROR_NAME = "/^(e|err|error|ex|exception|cause|reason)$|(Err|Error|Exception)$/";
const RAW_ERROR_MESSAGE = [
  `MemberExpression[property.name="message"][object.type="Identifier"][object.name=${ERROR_NAME}]`,
  `MemberExpression[property.name="message"][object.type="MemberExpression"][object.property.name=${ERROR_NAME}]`,
];
const RAW_ERROR_TEXT = ["JSXExpressionContainer", 'CallExpression[callee.object.name="notify"]'].flatMap((where) =>
  RAW_ERROR_MESSAGE.map((selector) => ({
    selector: `${where} ${selector}`,
    message: "Never show a raw error message. Pass the error to userMessage() or notify.error().",
  })),
);

const dynamicImportOf = ({ regex, message }) => ({
  selector: `ImportExpression[source.value=/${regex.replaceAll("/", "\\/")}/]`,
  message,
});
const COMPUTED_DYNAMIC_IMPORT = {
  selector: 'ImportExpression[source.type!="Literal"]',
  message: "Give import() a plain string. The import boundaries cannot be checked on a computed path.",
};

/**
 * The import rules for one set of files. `boundaries` is refused in static imports and
 * re-exports; `dynamic` (the same list unless given) is refused in `import("...")`, which
 * no-restricted-imports does not look at.
 */
const importBoundaries = (boundaries, { dynamic = boundaries } = {}) => ({
  "no-restricted-imports": ["error", { patterns: boundaries }],
  "no-restricted-syntax": ["error", ...RAW_ERROR_TEXT, COMPUTED_DYNAMIC_IMPORT, ...dynamic.map(dynamicImportOf)],
});

const HOST_OBJECTS = ["window", "globalThis", "self"];
const FETCH_MESSAGE = "Only src/api/client.ts calls fetch. Go through the API client so errors, auth and timeouts are handled.";
const STORAGE_MESSAGE = "Only src/stores/storage.ts touches browser storage. Use safeStorage or createUserStore().";
const restrictedBrowserApis = ({ fetch, storage }) => {
  const names = [
    ...(fetch ? [{ name: "fetch", message: FETCH_MESSAGE }] : []),
    ...(storage ? ["localStorage", "sessionStorage"].map((name) => ({ name, message: STORAGE_MESSAGE })) : []),
  ];
  return {
    "no-restricted-globals": ["error", ...names],
    "no-restricted-properties": [
      "error",
      ...HOST_OBJECTS.flatMap((object) => names.map(({ name, message }) => ({ object, property: name, message }))),
    ],
  };
};

// ---------------------------------------------------------------------------------------------
// Copy (lead ruling 13a of 2026-11-26): every apostrophe a student reads is curly (’). A straight
// one between letters ("don't", "UW's") in JSX text or a JSX string is refused everywhere in src/,
// and in any string of the copy modules below, so the mix cannot come back. Strings the backend
// sends are its own and are not checked.
// ---------------------------------------------------------------------------------------------

const STRAIGHT_APOSTROPHE = /[A-Za-z]'[A-Za-z]/;
const COPY_MODULES = [
  "src/content/**/*.ts",
  "src/**/copy.ts",
  "src/**/*Copy.ts",
  "src/**/words.ts",
  "src/**/messages.ts",
  "src/features/landing/content.ts",
  "src/features/landing/chapterContent.ts",
  "src/features/tour/steps.ts",
];

const curlyApostrophes = {
  meta: {
    type: "problem",
    messages: { straight: "Write a curly apostrophe (’) in copy a student reads (lead ruling 13a)." },
    schema: [{ type: "object", properties: { everyString: { type: "boolean" } }, additionalProperties: false }],
  },
  create(context) {
    const everyString = context.options[0]?.everyString === true;
    const check = (node, text) => {
      if (typeof text === "string" && STRAIGHT_APOSTROPHE.test(text)) context.report({ node, messageId: "straight" });
    };
    const inJsx = {
      JSXText: (node) => check(node, node.value),
      "JSXAttribute > Literal": (node) => check(node, node.value),
      "JSXExpressionContainer > Literal": (node) => check(node, node.value),
      "JSXExpressionContainer > TemplateLiteral > TemplateElement": (node) => check(node, node.value.cooked),
    };
    if (!everyString) return inJsx;
    return { JSXText: inJsx.JSXText, Literal: (node) => check(node, node.value), TemplateElement: (node) => check(node, node.value.cooked) };
  },
};

export default tseslint.config(
  {
    ignores: [
      "dist",
      "dist-demo",
      ".build-report",
      "coverage",
      "playwright-report",
      "test-results",
      "blob-report",
      "demo-public",
      // A third-party checkout that older clones still have on disk (BUG-52). ESLint's flat config
      // does not read .gitignore, so being ignored by git is not enough to keep ESLint out of it.
      "antigravity-awesome-skills",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["*.config.{js,ts}", "scripts/**/*.{ts,mjs}", "e2e/**/*.ts"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["**/*.{js,mjs}"],
    extends: [js.configs.recommended],
  },
  {
    // Command-line tools report through stdout.
    files: ["scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },

  // --- Boundaries: application code ---
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      ...importBoundaries(APP_IMPORTS),
      ...restrictedBrowserApis({ fetch: true, storage: true }),
    },
  },
  ...FEATURE_NAMES.map((feature) => ({
    files: [`src/features/${feature}/**/*.{ts,tsx}`],
    rules: importBoundaries([...APP_IMPORTS, ...otherFeatureImports(feature)]),
  })),

  // --- Boundaries: the one place each restricted thing is allowed ---
  {
    files: ["src/auth/clerk/**/*.{ts,tsx}"],
    rules: importBoundaries(appImportsExcept(CLERK_IMPORT)),
  },
  {
    files: ["src/lib/notify.ts", "src/components/ui/sonner.tsx"],
    rules: importBoundaries(appImportsExcept(SONNER_IMPORT)),
  },
  {
    files: ["src/api/client.ts"],
    rules: restrictedBrowserApis({ fetch: false, storage: true }),
  },
  {
    files: ["src/stores/storage.ts"],
    rules: restrictedBrowserApis({ fetch: true, storage: false }),
  },
  {
    // The demo entry is loaded with import() behind IS_DEMO; a static import would ship it.
    files: ["src/main.tsx"],
    rules: importBoundaries(APP_IMPORTS, { dynamic: appImportsExcept(DEMO_IMPORT) }),
  },

  // --- Boundaries: demo code and tests never ship, so they may import each other and MSW ---
  {
    files: ["src/demo/**/*.{ts,tsx}", ...TEST_FILES],
    rules: importBoundaries(appImportsExcept(...NEVER_SHIPPED)),
  },
  ...FEATURE_NAMES.map((feature) => ({
    files: [`src/features/${feature}/**/*.test.{ts,tsx}`, `src/features/${feature}/**/testing/**`],
    rules: importBoundaries([...appImportsExcept(...NEVER_SHIPPED), ...otherFeatureImports(feature)]),
  })),
  {
    files: ["src/auth/clerk/**/*.test.{ts,tsx}", "src/auth/clerk/testing/**"],
    rules: importBoundaries(appImportsExcept(CLERK_IMPORT, ...NEVER_SHIPPED)),
  },
  {
    files: ["src/lib/notify.test.ts"],
    rules: importBoundaries(appImportsExcept(SONNER_IMPORT, ...NEVER_SHIPPED)),
  },
  {
    // Tests set up and inspect storage, and call fetch to exercise mock handlers.
    files: TEST_FILES,
    rules: { "no-restricted-globals": "off", "no-restricted-properties": "off" },
  },

  // --- Copy ---
  {
    files: ["src/**/*.tsx"],
    plugins: { gq: { rules: { "curly-apostrophes": curlyApostrophes } } },
    rules: { "gq/curly-apostrophes": "error" },
  },
  {
    files: COPY_MODULES,
    plugins: { gq: { rules: { "curly-apostrophes": curlyApostrophes } } },
    rules: { "gq/curly-apostrophes": ["error", { everyString: true }] },
  },
);
