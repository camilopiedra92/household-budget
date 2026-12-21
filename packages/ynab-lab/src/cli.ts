import { createLabClient, readLabConfig } from "./client.ts";
import { runScenario } from "./runner.ts";
import { selectScenarios } from "./scenarios.ts";

/**
 * `pnpm ynab-lab [L-n ...]`: replays the lab scenarios in the household's Lab plan and
 * compares YNAB's figures with the recorded verdicts. Local only: it needs the token in
 * local-data/.env, and its output (synthetic lab numbers) never goes to CI.
 */
const selection = selectScenarios(process.argv.slice(2));
if (!selection.ok) {
  for (const reason of selection.refused) console.error(reason);
  process.exit(2);
}
const config = readLabConfig(process.env);
const client = createLabClient(config);
const timeZone = process.env["YNAB_LAB_TIME_ZONE"] ?? "America/Bogota";
// The en-CA locale formats a date as YYYY-MM-DD.
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
let failures = 0;

for (const scenario of selection.scenarios) {
  const result = await runScenario(client, scenario, {
    planId: config.labPlanId,
    today,
    pauseMs: 3000,
  });
  console.log(`\n${scenario.id} ${result.status.toUpperCase()}: ${scenario.question}`);
  if (result.status === "blocked") {
    failures += 1;
    console.log(`  ${result.reason}`);
    continue;
  }
  if (result.status === "unstable") {
    failures += 1;
    console.log("  first ", result.first);
    console.log("  second", result.second);
    continue;
  }
  for (const [label, value] of Object.entries(result.readings)) {
    console.log(`  ${label}: ${String(value / 1000)}`);
  }
  if (result.status === "failed") {
    failures += 1;
    for (const m of result.mismatches) {
      console.log(
        `  MISMATCH ${m.label}: recorded ${String(m.expected / 1000)}, YNAB now ${String(m.actual / 1000)}`,
      );
    }
  }
}
console.log(
  `\nYNAB requests this run: ${String(client.requestCount())} (limit 200 per rolling hour)`,
);
process.exitCode = failures === 0 ? 0 : 1;
