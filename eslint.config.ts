import js from "@eslint/js";
import comments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  { ignores: ["node_modules/", "coverage/", "local-data/", ".specify/", ".claude/"] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  comments.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Constitution IX: every escape hatch says why it is needed.
      "@eslint-community/eslint-comments/require-description": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": "allow-with-description", minimumDescriptionLength: 10 },
      ],
    },
  },
  {
    // Constitution IV: the budgeting engine and the ontology do no I/O and read no clock or
    // randomness; the current date and every id are passed in.
    files: ["packages/domain/**/*.ts"],
    ignores: ["packages/domain/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^node:", message: "The domain package does no I/O (constitution IV)." },
            {
              regex: "^(fs|path|crypto|os|child_process|http|https|net)$",
              message: "The domain package does no I/O (constitution IV).",
            },
            {
              regex: "^(drizzle-orm|@electric-sql/|ynab$|postgres$)",
              message: "The domain package knows nothing of storage or YNAB (constitution IV).",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "Date", message: "Pass today in; the engine reads no clock (constitution IV)." },
        { name: "fetch", message: "The domain package does no I/O (constitution IV)." },
        {
          name: "crypto",
          message: "Pass ids in; the engine draws no randomness (constitution IV).",
        },
        { name: "process", message: "The domain package reads no environment (constitution IV)." },
        { name: "Temporal", message: "Dates are IsoDate strings in the engine (research R3)." },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message: "The engine draws no randomness (constitution IV).",
        },
      ],
    },
  },
);
