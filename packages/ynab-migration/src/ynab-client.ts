import { call, YnabApiError, ynabConfiguration } from "@ynab-v2/ynab-api";
import {
  MoneyMovementsApi,
  PlansApi,
  UserApi,
  MonthsApi,
  TransactionsApi,
  PlanDetailResponseFromJSON,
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
  /**
   * Every transaction the plan ever held: the list since server knowledge 0 and from 1900-01-01,
   * which alone returns the imports folded into a match and the deleted transactions (observed
   * 2026-12-21, R13).
   */
  everyTransaction(
    planId: string,
  ): Promise<{ transactions: TransactionDetail[]; serverKnowledge: number }>;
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
      const response = await call(async () => {
        const raw = await plans.getPlanByIdRaw(
          knowledge === undefined ? { planId } : { planId, lastKnowledgeOfServer: knowledge },
        );
        return PlanDetailResponseFromJSON(withMonthCategories(await raw.raw.json()));
      });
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
    async everyTransaction(planId) {
      // Without a start date YNAB lists about the last year only (324 of an archived plan's 5,594
      // rows, observed 2026-12-21); from 1900-01-01 it listed every one.
      const response = await call(() =>
        transactions.getTransactions(planId, "1900-01-01", undefined, undefined, 0),
      );
      return {
        transactions: response.data.transactions,
        serverKnowledge: response.data.server_knowledge,
      };
    },
    async currencyFormat(planId) {
      return (
        (await call(() => plans.getPlanSettingsById(planId))).data.settings.currency_format ?? null
      );
    },
  };
}

/**
 * A delta read sends a month none of whose categories changed with `categories: null`
 * (a real plan's read after YNAB recalculated Age of Money, 2026-12-20: 6 of 8 months), which
 * the SDK types as a list and cannot parse; it is read as the empty list it means.
 */
function withMonthCategories(body: unknown): unknown {
  const months = (body as { data?: { plan?: { months?: unknown } } }).data?.plan?.months;
  if (Array.isArray(months))
    for (const month of months as { categories?: unknown }[])
      if (month.categories === null) month.categories = [];
  return body;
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
