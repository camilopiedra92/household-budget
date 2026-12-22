import type { PlanFacts } from "../ontology/objects.ts";
import { planFacts } from "./facts-builder.ts";

/** The timing tests' plan: 6,000 transactions over 48 months, 13 accounts, 100 categories. */
export function benchPlan(): PlanFacts {
  const b = planFacts("2023-01");
  for (let a = 0; a < 13; a += 1) b.account(`acc${String(a)}`, a < 10 ? "checking" : "creditCard");
  for (let c = 0; c < 100; c += 1) b.categoryNamed(`cat${String(c)}`);
  for (let i = 0; i < 6000; i += 1) {
    const month = 1 + (i % 48);
    const year = 2023 + Math.floor((month - 1) / 12);
    const mm = String(((month - 1) % 12) + 1).padStart(2, "0");
    const category = i % 10 === 0 ? "rta" : `cat${String(i % 100)}`;
    b.transaction(
      // Income lands on a cash account: on a card it would share dates with spending (YR-8).
      category === "rta" ? "acc0" : `acc${String(i % 13)}`,
      `${String(year)}-${mm}-${String(1 + (i % 28)).padStart(2, "0")}`,
      i % 10 === 0 ? 2_000_000 : -10_000,
      category,
    );
  }
  return b.build();
}

/** The median time of 20 runs after one warm-up, in milliseconds. */
export function medianMs(run: () => void): number {
  run();
  const times: number[] = [];
  for (let n = 0; n < 20; n += 1) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  times.sort((x, y) => x - y);
  return ((times[9] ?? 0) + (times[10] ?? 0)) / 2;
}
