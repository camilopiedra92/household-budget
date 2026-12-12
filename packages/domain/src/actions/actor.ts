import type { ActionError } from "./errors.ts";

const migrationPrefix = "migration:ynab:";

/** The actor a migration runs as: `migration:ynab:<personId>` (data-model Operation.actor). */
export const migrationActor = (personId: string): string => `${migrationPrefix}${personId}`;

export const isMigration = (actor: string): boolean => actor.startsWith(migrationPrefix);

/** For facts only YNAB's past can supply, so nothing is stored that did not happen. */
export const migrationOnly = (what: string): ActionError => ({
  code: "actor.migrationOnly",
  message: `only a migration ${what}`,
});
