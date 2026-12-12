import { call, ynabConfiguration } from "@ynab-v2/ynab-api";
import {
  MoneyMovementsApi,
  PlansApi,
  UserApi,
  MonthsApi,
  type CurrencyFormat,
  type MonthSummary,
  type MoneyMovement,
  type MoneyMovementGroup,
  type PlanDetail,
} from "ynab";

export interface MigrationConfig {
  readonly token: string;
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * The migration's only door to YNAB: reads, nothing else (FR-027). Every method is a GET;
 * the Lab, not this package, is the only code that writes to YNAB (research R13).
 */
export interface YnabReader {
  /** The whole plan, or with `knowledge` only what changed since that server knowledge. */
  plan(planId: string, knowledge?: number): Promise<{ plan: PlanDetail; serverKnowledge: number }>;
  moneyMovements(planId: string): Promise<MoneyMovement[]>;
  moneyMovementGroups(planId: string): Promise<MoneyMovementGroup[]>;
  /** The YNAB user behind the token: the migrated plan's owner (research.md R14). */
  userId(): Promise<string>;
  /** YNAB's month figures, Ready to Assign included: the reconciliation's oracle. */
  months(planId: string): Promise<{ months: MonthSummary[]; serverKnowledge: number }>;
  currencyFormat(planId: string): Promise<CurrencyFormat | null>;
}

/** Reads the token from `local-data/.env` (loaded with `node --env-file`). */
export function readMigrationConfig(
  env: Readonly<Record<string, string | undefined>>,
): MigrationConfig {
  const token = env["YNAB_ACCESS_TOKEN"];
  if (token === undefined || token === "")
    throw new Error("YNAB_ACCESS_TOKEN is not set in local-data/.env");
  return { token };
}

export function createYnabReader(config: MigrationConfig): YnabReader {
  const configuration = ynabConfiguration(config);
  const plans = new PlansApi(configuration);
  const movements = new MoneyMovementsApi(configuration);
  const user = new UserApi(configuration);
  const months = new MonthsApi(configuration);
  return {
    async plan(planId, knowledge) {
      const response = await call(() => plans.getPlanById(planId, knowledge));
      return { plan: response.data.plan, serverKnowledge: response.data.server_knowledge };
    },
    async moneyMovements(planId) {
      return (await call(() => movements.getMoneyMovements(planId))).data.money_movements;
    },
    async moneyMovementGroups(planId) {
      return (await call(() => movements.getMoneyMovementGroups(planId))).data
        .money_movement_groups;
    },
    async userId() {
      return (await call(() => user.getUser())).data.user.id;
    },
    async months(planId) {
      const response = await call(() => months.getPlanMonths(planId));
      return { months: response.data.months, serverKnowledge: response.data.server_knowledge };
    },
    async currencyFormat(planId) {
      return (
        (await call(() => plans.getPlanSettingsById(planId))).data.settings.currency_format ?? null
      );
    },
  };
}
