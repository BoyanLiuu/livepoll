import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";
import preferArrowFunctions from "eslint-plugin-prefer-arrow-functions";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,

  // Modern syntax: arrow functions instead of `function`, no `var`, template strings, shorthand.
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,tsx}"],
    plugins: { "prefer-arrow-functions": preferArrowFunctions },
    rules: {
      "prefer-arrow-functions/prefer-arrow-functions": [
        "error",
        // Object method shorthand (`{ load() {} }`) is ES6 too, and what object-shorthand asks for.
        { allowObjectProperties: true, returnStyle: "unchanged" },
      ],
      "prefer-arrow-callback": "error",
      "no-var": "error",
      "prefer-const": "error",
      "object-shorthand": "error",
      "prefer-template": "error",
    },
  },

  // Next.js route files keep the framework's `export default function Page()` convention.
  {
    files: [
      "src/app/**/{page,layout,not-found,error,loading,template,default,route,opengraph-image,twitter-image,icon,apple-icon,sitemap,robots,manifest}.{ts,tsx}",
    ],
    rules: { "prefer-arrow-functions/prefer-arrow-functions": "off" },
  },

  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "test-results/**",
    /*
     * VENDORED, NOT AUTHORED. `src/components/ui/` is whatever
     * `pnpm dlx shadcn@latest add` wrote, and it uses `function` declarations
     * where this project's `prefer-arrow-functions` rule wants arrows.
     * Rewriting it would be fighting the generator — the next `add` undoes the
     * edit — and the rule exists for code we maintain. Anything in here that
     * stops being generated and starts being ours should move out of this
     * directory rather than get an exception.
     */
    "src/components/ui/**",
  ]),
]);

export default eslintConfig;
