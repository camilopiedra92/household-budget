import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Lints sources placed inside each package with the repository's real config, so these tests
// break if the config stops enforcing a rule. The file is written to disk because typed
// linting only sees files that exist, and it is removed afterwards.
const eslint = new ESLint({ cwd: import.meta.dirname });

async function ruleIds(packageSrc: string, code: string): Promise<string[]> {
  const file = path.join(import.meta.dirname, packageSrc, `lint-fixture-${randomUUID()}.ts`);
  await writeFile(file, code);
  try {
    const [result] = await eslint.lintFiles([file]);
    return (result?.messages ?? []).map((m) => m.ruleId ?? m.message);
  } finally {
    await rm(file);
  }
}

// The first lint builds the type-aware program for the whole repository: ~1 s alone, past 5 s
// while the rest of the suite and other apps load the machine (observed 2026-12-12).
describe("engine purity (constitution IV)", { timeout: 30_000 }, () => {
  it("refuses a node: import in the domain package", async () => {
    const ids = await ruleIds(
      "packages/domain/src",
      'import { readFileSync } from "node:fs";\nexport const f = readFileSync;\n',
    );
    expect(ids).toContain("no-restricted-imports");
  });

  it("refuses the clock in the domain package", async () => {
    const ids = await ruleIds(
      "packages/domain/src",
      "export const now = (): number => Date.now();\n",
    );
    expect(ids).toContain("no-restricted-globals");
  });

  it("refuses randomness in the domain package", async () => {
    const ids = await ruleIds(
      "packages/domain/src",
      "export const r = (): number => Math.random();\n",
    );
    expect(ids).toContain("no-restricted-properties");
  });

  it("allows the same code outside the domain package", async () => {
    const ids = await ruleIds(
      "packages/store/src",
      'import { readFileSync } from "node:fs";\nexport const f = readFileSync;\nexport const now = (): number => Date.now();\n',
    );
    expect(ids).not.toContain("no-restricted-imports");
    expect(ids).not.toContain("no-restricted-globals");
  });
});

describe("escape hatches need a reason (constitution IX)", () => {
  it("refuses an eslint-disable without a description", async () => {
    const ids = await ruleIds(
      "packages/store/src",
      "// eslint-disable-next-line no-console\nconsole.log(1);\n",
    );
    expect(ids).toContain("@eslint-community/eslint-comments/require-description");
  });

  it("refuses a ts-expect-error without a description", async () => {
    const ids = await ruleIds(
      "packages/store/src",
      "// @ts-expect-error\nexport const n: number = 'x';\n",
    );
    expect(ids).toContain("@typescript-eslint/ban-ts-comment");
  });

  it("accepts an escape hatch that says why", async () => {
    const ids = await ruleIds(
      "packages/store/src",
      "// eslint-disable-next-line no-console -- lint fixture: proves a described disable passes\nconsole.log(1);\n",
    );
    expect(ids).not.toContain("@eslint-community/eslint-comments/require-description");
  });
});
