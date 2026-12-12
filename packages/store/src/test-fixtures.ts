import type { PGliteInterface } from "@electric-sql/pglite";

/** Synthetic ids and a minimal plan for store tests (constitution VII: never real data). */
export const ids = {
  person: "0195c5a0-0000-7000-8000-000000000001",
  plan: "0195c5a0-0000-7000-8000-000000000002",
  otherPlan: "0195c5a0-0000-7000-8000-000000000003",
};

export const copFormat = {
  isoCode: "COP",
  decimalSeparator: ".",
  groupSeparator: ",",
  currencySymbol: "$",
  symbolFirst: true,
  displaySymbol: true,
};

export async function seedPlan(client: PGliteInterface, planId = ids.plan): Promise<void> {
  await client.query(
    "insert into persons (id, display_name) values ($1, 'Ana') on conflict do nothing",
    [ids.person],
  );
  await client.query(
    `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
     values ($1, 'Home', $2, 'COP', 2, $3, 'DD/MM/YYYY', '{}', 'America/Bogota', '2026-01', '2026-01')`,
    [planId, ids.person, JSON.stringify(copFormat)],
  );
}
