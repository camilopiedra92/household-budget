/**
 * Local-only parity check of the engine against the independent analysis's dataset (T026b):
 * `pnpm --filter @ynab-v2/ynab-migration parity:ynab-info [dataset directory]`.
 * The dataset is real personal data (constitution VII): this script reads it in place and
 * writes only to the terminal. It is not a test and never runs in CI.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isoDate } from "@ynab-v2/domain";
import { z } from "zod";
import { compareParity } from "../src/parity/compare.ts";
import { expectedFromSync, factsFromSync, mergeSync } from "../src/parity/map.ts";

const dir = process.argv[2] ?? join(homedir(), "Development/ynab_info/evidence/data");
const read = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), "utf8"));

// The capture's date is the engine's today, so its month range matches YNAB's.
const asOf = z.object({ as_of: z.iso.date() }).parse(read("analysis.json")).as_of;
const entities = mergeSync([
  read("sync0-budget-bootstrap.json"),
  read("sync0-budget-backfill.json"),
]);
// The payload carries no plan row; its currency is the one the analysis records for the plan
// (docs/02 §1, `currency_format`). The engine reads only the first month from it.
const plan = {
  id: "ynab-info-dataset",
  name: "ynab_info dataset",
  ownerId: "owner",
  currency: "COP",
  currencyDecimals: 2,
  currencyFormat: {
    isoCode: "COP",
    decimalSeparator: ".",
    groupSeparator: ",",
    currencySymbol: "$",
    symbolFirst: true,
    displaySymbol: true,
  },
  dateFormat: "YYYY-MM-DD",
  flagNames: {},
  timeZone: "UTC",
};

const result = compareParity(
  expectedFromSync(entities),
  factsFromSync(entities, plan),
  isoDate(asOf),
);
const { cells, months, accounts } = result.checked;
console.log(
  `as of ${asOf}: compared ${String(cells)} category-months, ${String(months)} months, ${String(accounts)} account-months`,
);
if (result.mismatches.length === 0) {
  console.log("no differences");
} else {
  console.table(result.mismatches);
  process.exitCode = 1;
}
