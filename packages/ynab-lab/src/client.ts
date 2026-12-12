import {
  AccountsApi,
  CategoriesApi,
  Configuration,
  MonthsApi,
  PlansApi,
  TransactionsApi,
  type Middleware,
} from "ynab";

/** The lab is the only code that writes to YNAB, and only to the Lab plan (research R13). */
export class LabGuardError extends Error {
  override readonly name = "LabGuardError";
}

export class RateLimited extends Error {
  override readonly name = "RateLimited";
  readonly retryAfterSeconds: number | null;
  constructor(retryAfterSeconds: number | null) {
    super(
      `YNAB rate limit reached (200 requests per hour)${retryAfterSeconds === null ? "" : `; retry after ${String(retryAfterSeconds)} s`}`,
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A YNAB API error, carrying only what YNAB said: never the request, so never the token. */
export class YnabApiError extends Error {
  override readonly name = "YnabApiError";
  /** YNAB's error id, e.g. "404.2". */
  readonly id: string;
  constructor(id: string, message: string) {
    super(message);
    this.id = id;
  }
}

export interface LabConfig {
  readonly token: string;
  readonly labPlanId: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly basePath?: string;
}

/** Reads the lab's configuration from `local-data/.env` (loaded with `node --env-file`). */
export function readLabConfig(env: Readonly<Record<string, string | undefined>>): LabConfig {
  const token = env["YNAB_ACCESS_TOKEN"];
  const labPlanId = env["YNAB_LAB_PLAN_ID"];
  if (token === undefined || token === "")
    throw new Error("YNAB_ACCESS_TOKEN is not set in local-data/.env");
  if (labPlanId === undefined || labPlanId === "")
    throw new Error("YNAB_LAB_PLAN_ID is not set in local-data/.env");
  return { token, labPlanId };
}

export interface NewTransaction {
  readonly accountId: string;
  readonly date: string;
  /** Milliunits. */
  readonly amount: number;
  readonly categoryId?: string | null;
  readonly transferAccountId?: string;
  readonly payeeName?: string;
  readonly memo?: string;
  readonly approved?: boolean;
  readonly subtransactions?: readonly {
    readonly amount: number;
    readonly categoryId?: string | null;
    readonly memo?: string;
  }[];
}

export interface MonthReading {
  readonly toBeBudgeted: number;
  readonly categories: Readonly<
    Record<
      string,
      { readonly budgeted: number; readonly activity: number; readonly balance: number }
    >
  >;
}

export interface LabClient {
  accounts(planId: string): Promise<{ id: string; name: string; type: string; balance: number }[]>;
  categories(planId: string): Promise<{ id: string; name: string; groupName: string }[]>;
  month(planId: string, month: string): Promise<MonthReading>;
  listTransactionIds(planId: string): Promise<string[]>;
  listTransactions(planId: string): Promise<{ id: string; memo: string | null }[]>;
  /** The id of the category `name` in group `groupName`, creating either when missing. */
  ensureCategory(planId: string, groupName: string, name: string): Promise<string>;
  /** Ids of the categories with a non-zero assigned amount in `month`. */
  assignedCategories(planId: string, month: string): Promise<string[]>;
  createTransaction(planId: string, transaction: NewTransaction): Promise<string>;
  deleteTransaction(planId: string, transactionId: string): Promise<void>;
  setAssigned(planId: string, month: string, categoryId: string, milliunits: number): Promise<void>;
  /** Requests sent so far; YNAB allows 200 per rolling hour and does not report what is left. */
  requestCount(): number;
  /** The plan's first month, `YYYY-MM-01`: YNAB answers 404 for any month before it. */
  firstMonth(planId: string): Promise<string>;
}

const rateLimit: Middleware = {
  post: (context) => {
    if (context.response.status === 429) {
      const header = context.response.headers.get("retry-after");
      const seconds = header === null ? Number.NaN : Number(header);
      throw new RateLimited(Number.isFinite(seconds) ? seconds : null);
    }
    return Promise.resolve(context.response);
  },
};

async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    // The SDK throws YNAB's error body on a non-2xx response; keep only its id, name and
    // detail. Anything else (a network failure, a bug) propagates unchanged.
    const body =
      typeof error === "object" && error !== null && "error" in error
        ? (error as { error: { id?: string; name?: string; detail?: string } }).error
        : undefined;
    if (body === undefined) throw error;
    throw new YnabApiError(
      body.id ?? "?",
      `YNAB ${body.id ?? "?"} ${body.name ?? ""}: ${body.detail ?? ""}`.trim(),
    );
  }
}

export function createLabClient(config: LabConfig): LabClient {
  let requests = 0;
  const counter: Middleware = {
    pre: (context) => {
      requests += 1;
      return Promise.resolve(context);
    },
  };
  const configuration = new Configuration({
    accessToken: config.token,
    ...(config.basePath === undefined ? {} : { basePath: config.basePath }),
    ...(config.fetch === undefined ? {} : { fetchApi: config.fetch }),
    middleware: [counter, rateLimit],
  });
  const transactions = new TransactionsApi(configuration);
  const categories = new CategoriesApi(configuration);
  const months = new MonthsApi(configuration);
  const accounts = new AccountsApi(configuration);
  const plans = new PlansApi(configuration);

  const guard = (planId: string): void => {
    if (planId !== config.labPlanId) {
      throw new LabGuardError(`refusing to touch plan ${planId}: only the Lab plan is allowed`);
    }
  };

  return {
    requestCount: () => requests,
    async firstMonth(planId) {
      guard(planId);
      const response = await call(() => plans.getPlans());
      const first = response.data.plans.find((p) => p.id === planId)?.first_month;
      if (first === undefined) throw new Error(`YNAB lists no first month for plan ${planId}`);
      return first;
    },
    async accounts(planId) {
      guard(planId);
      const response = await call(() => accounts.getAccounts(planId));
      return response.data.accounts
        .filter((a) => !a.deleted)
        .map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance }));
    },
    async categories(planId) {
      guard(planId);
      const response = await call(() => categories.getCategories(planId));
      return response.data.category_groups.flatMap((group) =>
        group.categories
          .filter((c) => !c.deleted)
          .map((c) => ({ id: c.id, name: c.name, groupName: group.name })),
      );
    },
    async month(planId, month) {
      guard(planId);
      const response = await call(() => months.getPlanMonth(planId, month));
      const detail = response.data.month;
      return {
        toBeBudgeted: detail.to_be_budgeted,
        categories: Object.fromEntries(
          detail.categories.map((c) => [
            c.id,
            { budgeted: c.budgeted, activity: c.activity, balance: c.balance },
          ]),
        ),
      };
    },
    async listTransactionIds(planId) {
      guard(planId);
      const response = await call(() => transactions.getTransactions(planId));
      return response.data.transactions.filter((t) => !t.deleted).map((t) => t.id);
    },
    async listTransactions(planId) {
      guard(planId);
      const response = await call(() => transactions.getTransactions(planId));
      return response.data.transactions
        .filter((t) => !t.deleted)
        .map((t) => ({ id: t.id, memo: t.memo ?? null }));
    },
    async ensureCategory(planId, groupName, name) {
      guard(planId);
      const listed = await call(() => categories.getCategories(planId));
      const groups = listed.data.category_groups.filter((g) => !g.deleted);
      const existing = groups
        .find((g) => g.name === groupName)
        ?.categories.find((c) => !c.deleted && c.name === name);
      if (existing !== undefined) return existing.id;
      const groupId =
        groups.find((g) => g.name === groupName)?.id ??
        (
          await call(() =>
            categories.createCategoryGroup(planId, { category_group: { name: groupName } }),
          )
        ).data.category_group.id;
      const created = await call(() =>
        categories.createCategory(planId, { category: { name, category_group_id: groupId } }),
      );
      return created.data.category.id;
    },
    async assignedCategories(planId, month) {
      guard(planId);
      const response = await call(() => months.getPlanMonth(planId, month));
      return response.data.month.categories.filter((c) => c.budgeted !== 0).map((c) => c.id);
    },
    async createTransaction(planId, t) {
      guard(planId);
      // A transfer is a transaction whose payee is the destination account's transfer payee.
      let transferPayeeId: string | undefined;
      if (t.transferAccountId !== undefined) {
        const listed = await call(() => accounts.getAccounts(planId));
        transferPayeeId =
          listed.data.accounts.find((a) => a.id === t.transferAccountId)?.transfer_payee_id ??
          undefined;
        if (transferPayeeId === undefined) {
          throw new YnabApiError("local", `no transfer payee for account ${t.transferAccountId}`);
        }
      }
      const response = await call(() =>
        transactions.createTransaction(planId, {
          transaction: {
            account_id: t.accountId,
            date: t.date,
            amount: t.amount,
            category_id: t.categoryId ?? null,
            ...(transferPayeeId === undefined ? {} : { payee_id: transferPayeeId }),
            ...(t.payeeName === undefined ? {} : { payee_name: t.payeeName }),
            ...(t.memo === undefined ? {} : { memo: t.memo }),
            approved: t.approved ?? true,
            ...(t.subtransactions === undefined
              ? {}
              : {
                  subtransactions: t.subtransactions.map((s) => ({
                    amount: s.amount,
                    category_id: s.categoryId ?? null,
                    ...(s.memo === undefined ? {} : { memo: s.memo }),
                  })),
                }),
          },
        }),
      );
      const id = response.data.transaction?.id;
      if (id === undefined) throw new YnabApiError("local", "YNAB created no transaction");
      return id;
    },
    async deleteTransaction(planId, transactionId) {
      guard(planId);
      try {
        await call(() => transactions.deleteTransaction(planId, transactionId));
      } catch (error) {
        // Already gone counts as deleted: deleting one side of a transfer removes its pair.
        if (error instanceof YnabApiError && error.id.startsWith("404")) return;
        throw error;
      }
    },
    async setAssigned(planId, month, categoryId, milliunits) {
      guard(planId);
      await call(() =>
        categories.updateMonthCategory(planId, month, categoryId, {
          category: { budgeted: milliunits },
        }),
      );
    },
  };
}
