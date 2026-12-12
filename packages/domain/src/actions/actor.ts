import type { ActionError } from "./errors.ts";

/** The actor a migration runs as: `migration:ynab:<personId>` (data-model Operation.actor). */
export const isMigration = (actor: string): boolean => actor.startsWith("migration:ynab:");

/** For facts only YNAB's past can supply, so nothing is stored that did not happen. */
export const migrationOnly = (what: string): ActionError => ({
  code: "actor.migrationOnly",
  message: `only a migration ${what}`,
});
