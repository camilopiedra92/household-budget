import { call, YnabApiError, ynabConfiguration } from "@ynab-v2/ynab-api";
import {
  MoneyMovementsApi,
  PlansApi,
  UserApi,
  MonthsApi,
  TransactionsApi,
  type CurrencyFormat,
  type MonthSummary,
  type MoneyMovement,
  type MoneyMovementGroup,
  type PlanDetail,
  type TransactionDetail,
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
  /**
   * The whole plan, or with `knowledge` only what changed since that server knowledge. Each
   * split part carries the id of its transfer's other side, which only the transactions list
   * gives (observed 2026-12-12), so both are read at one server knowledge.
   */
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
  const transactions = new TransactionsApi(configuration);
  return {
    async plan(planId, knowledge) {
      const response = await call(() => plans.getPlanById(planId, knowledge));
      const list = await call(() =>
        transactions.getTransactions(planId, undefined, undefined, undefined, knowledge),
      );
      const serverKnowledge = response.data.server_knowledge;
      if (list.data.server_knowledge !== serverKnowledge)
        throw new YnabApiError(
          "changed_during_read",
          `YNAB changed while the plan was read (server knowledge ${String(serverKnowledge)}, then ${String(list.data.server_knowledge)}): run again`,
        );
      return { plan: withPartLinks(response.data.plan, list.data.transactions), serverKnowledge };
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

/**
 * GET /plans/{id} leaves `transfer_transaction_id` out of subtransactions; GET
 * /plans/{id}/transactions carries it (both observed 2026-12-12). Without it a split's
 * transfer part cannot be paired with its other side, so a live one the list does not link
 * refuses the read.
 */
function withPartLinks(plan: PlanDetail, listed: readonly TransactionDetail[]): PlanDetail {
  const links = new Map(
    listed.flatMap((t) => t.subtransactions.map((p) => [p.id, p.transfer_transaction_id] as const)),
  );
  if (plan.subtransactions == null) return plan;
  return {
    ...plan,
    subtransactions: plan.subtransactions.map((p) => {
      const link = links.get(p.id) ?? p.transfer_transaction_id ?? null;
      if (p.transfer_account_id != null && !p.deleted && link === null)
        throw new YnabApiError(
          "split_part_unlinked",
          `YNAB's transactions list does not link the split part ${p.id} to its transfer`,
        );
      return { ...p, transfer_transaction_id: link };
    }),
  };
}
