import { notImported, type PlanFacts, type RowOf } from "../ontology/objects.ts";
import type { Money } from "../money/money.ts";
import type { IsoDate, YearMonth } from "../time/time.ts";

/**
 * Builds synthetic plan facts for engine tests (constitution VII: never real data). Ids are
 * readable strings; the engine never parses them.
 */
export function planFacts(firstMonth = "2026-01"): FactsBuilder {
  return new FactsBuilder(firstMonth);
}

export class FactsBuilder {
  private readonly facts: {
    plan: RowOf<"Plan">;
    accounts: RowOf<"Account">[];
    accountPlaces: RowOf<"AccountPlace">[];
    categoryGroups: RowOf<"CategoryGroup">[];
    categories: RowOf<"Category">[];
    payees: RowOf<"Payee">[];
    transactions: RowOf<"Transaction">[];
    subtransactions: RowOf<"Subtransaction">[];
    assignments: RowOf<"Assignment">[];
    targets: RowOf<"Target">[];
    targetSnoozes: RowOf<"TargetSnooze">[];
    expectedIncomes: RowOf<"ExpectedIncome">[];
    scheduledTransactions: RowOf<"ScheduledTransaction">[];
    scheduledSubtransactions: RowOf<"ScheduledSubtransaction">[];
  };
  private next = 0;

  constructor(firstMonth: string) {
    this.facts = {
      plan: {
        id: "plan",
        name: "Test",
        ownerId: "owner",
        currency: "USD",
        currencyDecimals: 2,
        currencyFormat: {
          isoCode: "USD",
          decimalSeparator: ".",
          groupSeparator: ",",
          currencySymbol: "$",
          symbolFirst: true,
          displaySymbol: true,
        },
        dateFormat: "YYYY-MM-DD",
        flagNames: {},
        timeZone: "UTC",
        firstMonth: firstMonth as YearMonth,
        lastMonth: firstMonth as YearMonth,
      },
      accounts: [],
      accountPlaces: [],
      categoryGroups: [
        {
          id: "internal",
          planId: "plan",
          name: "Internal",
          hidden: false,
          sortOrder: 0,
          kind: "internal",
          deleted: false,
        },
        {
          id: "group",
          planId: "plan",
          name: "Group",
          hidden: false,
          sortOrder: 1,
          kind: "standard",
          deleted: false,
        },
      ],
      categories: [
        this.category("rta", "Inflow: Ready to Assign", "readyToAssignInflow", "internal"),
        this.category("uncategorized", "Uncategorized", "uncategorized", "internal"),
      ],
      payees: [],
      transactions: [],
      subtransactions: [],
      assignments: [],
      targets: [],
      targetSnoozes: [],
      expectedIncomes: [],
      scheduledTransactions: [],
      scheduledSubtransactions: [],
    };
  }

  private category(
    id: string,
    name: string,
    kind: RowOf<"Category">["kind"],
    groupId = "group",
  ): RowOf<"Category"> {
    return {
      id,
      planId: "plan",
      groupId,
      name,
      hidden: false,
      sortOrder: 0,
      kind,
      linkedAccountId: null,
      note: null,
      deleted: false,
    };
  }

  account(id: string, type: RowOf<"Account">["type"]): this {
    this.facts.accounts.push({
      id,
      planId: "plan",
      name: id,
      type,
      closed: false,
      note: null,
      lastReconciledAt: null,
      loanDetails: null,
      importSettings: null,
    });
    this.facts.accountPlaces.push({
      accountId: id,
      planId: "plan",
      sortOrder: this.facts.accountPlaces.length,
      starOrder: null,
    });
    if (type === "creditCard" || type === "lineOfCredit") {
      this.facts.categories.push({
        ...this.category(`pay-${id}`, id, "creditCardPayment"),
        linkedAccountId: id,
      });
    }
    return this;
  }

  categoryNamed(id: string): this {
    this.facts.categories.push(this.category(id, id, "standard"));
    return this;
  }

  /** A target: a monthly "refill up to" created in the plan's first month unless told otherwise. */
  target(
    category: string,
    fields: Partial<Omit<RowOf<"Target">, "amount">> & { readonly amount: number },
  ): this {
    this.facts.targets.push({
      categoryId: category,
      planId: "plan",
      kind: "neededForSpending",
      cadence: 1,
      cadenceFrequency: 1,
      day: null,
      dueDate: null,
      wholeAmount: false,
      createdOn: `${this.facts.plan.firstMonth}-01` as IsoDate,
      ...fields,
      amount: fields.amount as Money,
    });
    return this;
  }

  /** Sets the plan's last month, as the migration does from YNAB's `last_month`. */
  lastMonth(month: string): this {
    this.facts.plan = { ...this.facts.plan, lastMonth: month as YearMonth };
    return this;
  }

  assign(category: string, month: string, amount: number): this {
    this.facts.assignments.push({
      planId: "plan",
      categoryId: category,
      month: month as YearMonth,
      amount: amount as Money,
    });
    // As the assign action does: an assignment opens its month (YR-36).
    if (month > this.facts.plan.lastMonth) this.lastMonth(month);
    return this;
  }

  transaction(
    account: string,
    date: string,
    amount: number,
    category: string | null,
    extra: Partial<RowOf<"Transaction">> = {},
  ): this {
    this.next += 1;
    this.facts.transactions.push({
      id: extra.id ?? `t${String(this.next)}`,
      planId: "plan",
      accountId: account,
      date: date as IsoDate,
      amount: amount as Money,
      payeeId: null,
      categoryId: category,
      transferAccountId: null,
      transferTransactionId: null,
      memo: null,
      cleared: "cleared",
      approved: true,
      debtTransactionType: null,
      flagColor: null,
      ...notImported,
      ...extra,
    });
    return this;
  }

  split(
    transactionId: string,
    parts: readonly {
      amount: number;
      category: string | null;
      transferAccountId?: string;
      id?: string;
    }[],
  ): this {
    for (const [index, part] of parts.entries()) {
      this.facts.subtransactions.push({
        id: part.id ?? `${transactionId}-${String(index)}`,
        transactionId,
        amount: part.amount as Money,
        categoryId: part.category,
        transferAccountId: part.transferAccountId ?? null,
        transferTransactionId: null,
        payeeId: null,
        memo: null,
      });
    }
    return this;
  }

  build(): PlanFacts {
    return this.facts;
  }
}
