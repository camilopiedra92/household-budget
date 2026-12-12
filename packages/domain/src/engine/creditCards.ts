import { allocate } from "../money/allocate.ts";
import { add, neg, sub, sum, ZERO, type Money } from "../money/money.ts";
import { creditAccountTypes, isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import { monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import type { CategoryFlow } from "./activity.ts";
import { UnsettledRule } from "./unsettled.ts";

/**
 * Credit cards and lines of credit, per card and per date (docs/ynab-reference.md YR-35,
 * settled by lab L-1 to L-29 on 2026-12-12; research R8 H2/H3 and H4). Support documents the
 * principle (https://support.ynab.com/en_us/handling-credit-cards-overview-ry7cNub1s: funded
 * card spending moves to the payment category; https://support.ynab.com/en_us/credit-card-activity-an-overview-Sk2mLluA9:
 * returns move money back out of it); the order within a date and the treatment of a card in
 * credit come from the lab.
 */
export interface CardMonth {
  /** Movements into (+) or out of (−) each payment category, by payment category id. */
  readonly payment: ReadonlyMap<string, Money>;
  /** Credit overspending by category: the unfunded card spending that became new debt. */
  readonly creditOverspending: ReadonlyMap<string, Money>;
  /**
   * What the month's card amounts change in Ready to Assign beyond the Ready to Assign
   * category's activity: debt filed under Ready to Assign is not income (L-8, L-31), and money
   * moved out of a card that owes it arrives as income (L-7).
   */
  readonly readyToAssign: Money;
  /** Payments into each card from cash this month, by payment category id (C-2). */
  readonly payments: ReadonlyMap<string, Money>;
}

interface Outflow {
  readonly categoryId: string;
  readonly amount: Money;
}

interface CardDay {
  readonly date: IsoDate;
  readonly outflows: Outflow[];
  readonly inflows: Money[];
  readonly readyToAssign: Money[];
  readonly transfers: { readonly amount: Money; readonly other: string }[];
}

const positive = (m: Money): Money => (m > 0 ? m : ZERO);
const min = (a: Money, b: Money): Money => (a < b ? a : b);

export class CardLedger {
  private readonly days = new Map<string, CardDay[]>();
  private readonly balance = new Map<string, Money>();
  private readonly paymentOf = new Map<string, string>();
  private readonly cards: ReadonlySet<string>;
  private readonly onBudget: ReadonlySet<string>;

  constructor(facts: PlanFacts, flows: readonly CategoryFlow[]) {
    this.cards = new Set(
      facts.accounts.filter((a) => creditAccountTypes.includes(a.type)).map((a) => a.id),
    );
    this.onBudget = new Set(facts.accounts.filter((a) => isOnBudget(a.type)).map((a) => a.id));
    const readyToAssignId = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
    const payments = new Set<string>();
    for (const c of facts.categories) {
      if (c.kind === "creditCardPayment" && c.linkedAccountId !== null) {
        this.paymentOf.set(c.linkedAccountId, c.id);
        payments.add(c.id);
      }
    }
    const dayOf = (card: string, date: IsoDate): CardDay => {
      const list = this.days.get(card) ?? [];
      this.days.set(card, list);
      let day = list.find((d) => d.date === date);
      if (day === undefined) {
        day = { date, outflows: [], inflows: [], readyToAssign: [], transfers: [] };
        list.push(day);
      }
      return day;
    };
    for (const flow of flows) {
      if (!this.cards.has(flow.accountId) || flow.offBudgetTransfer) continue;
      const day = dayOf(flow.accountId, flow.date);
      if (flow.categoryId === readyToAssignId) {
        day.readyToAssign.push(flow.amount);
      } else if (payments.has(flow.categoryId)) {
        throw new UnsettledRule(
          "YR-35",
          `card ${flow.accountId} amount filed to a payment category`,
        );
      } else if (flow.amount < 0) {
        day.outflows.push({ categoryId: flow.categoryId, amount: neg(flow.amount) });
      } else if (flow.amount > 0) day.inflows.push(flow.amount);
    }
    // A categorised transfer (to a tracking or loan account) is already a flow. A split part
    // that is a transfer counts as the whole transfer it would be (YR-10, Lab L-50, L-51);
    // the Action never lets a split's parent itself be a transfer.
    const parents = new Map(facts.transactions.map((t) => [t.id, t]));
    const legs = [
      ...facts.transactions.map((t) => ({ ...t, transactionId: t.id })),
      ...facts.subtransactions.flatMap((p) => {
        const parent = parents.get(p.transactionId);
        return parent === undefined
          ? []
          : [{ ...p, accountId: parent.accountId, date: parent.date }];
      }),
    ];
    for (const leg of legs) {
      if (!this.cards.has(leg.accountId) || leg.transferAccountId === null) continue;
      if (leg.categoryId === null)
        dayOf(leg.accountId, leg.date).transfers.push({
          amount: leg.amount,
          other: leg.transferAccountId,
        });
    }
    for (const list of this.days.values()) {
      list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }
  }

  /** The card's balance before `date`, from its own dates (no day of its own counts as 0). */
  private openingBalance(card: string, date: IsoDate): Money {
    const list = this.days.get(card) ?? [];
    let opening = ZERO;
    for (const day of list) {
      if (day.date >= date) break;
      opening = add(opening, dayTotal(day), `card ${card}`);
    }
    return opening;
  }

  /**
   * One month, given each category's available for it (carry + assigned + activity). Months
   * must be asked in order: the cards' balances carry from one to the next.
   */
  month(month: YearMonth, available: (categoryId: string) => Money): CardMonth {
    const unfunded = this.unfundedParts(month, available);
    const payment = new Map<string, Money>();
    const credit = new Map<string, Money>();
    const payments = new Map<string, Money>();
    let readyToAssign = ZERO;
    const move = (card: string, amount: Money) => {
      const id = this.paymentOf.get(card);
      if (id === undefined) throw new Error(`card ${card} has no payment category`);
      payment.set(id, add(payment.get(id) ?? ZERO, amount, `payment ${id}`));
    };
    const cashPaid = (card: string, amount: Money) => {
      const id = this.paymentOf.get(card);
      if (id === undefined) throw new Error(`card ${card} has no payment category`);
      payments.set(id, add(payments.get(id) ?? ZERO, amount, `payment ${id}`));
    };
    for (const [card, list] of this.days) {
      for (const day of list) {
        if (monthOf(day.date) !== month) continue;
        let balance = this.balance.get(card) ?? ZERO;
        const debtBefore = positive(neg(balance));
        const out = sum(
          day.outflows.map((o) => o.amount),
          `card ${card}`,
        );
        const parts = day.outflows.map((o) => unfunded.get(o) ?? ZERO);
        const unfundedOut = sum(parts, `card ${card}`);
        const inflow = sum(day.inflows, `card ${card}`);
        // The date's outflows first make debt beyond the card's opening balance; unfunded
        // spending takes it first and the funded rest moves (L-24 to L-27). Then the date's
        // inflows pay the debt down, and the payment category gives back what they paid
        // (L-4, L-13 against L-28).
        const newDebt = positive(sub(out, positive(balance), `card ${card}`));
        const paid = min(inflow, add(debtBefore, newDebt, `card ${card}`));
        move(card, sub(positive(sub(newDebt, unfundedOut, `card ${card}`)), paid, `card ${card}`));
        balance = add(sub(balance, out, `card ${card}`), inflow, `card ${card}`);
        // Unfunded spending is credit overspending up to the debt the date adds; the rest spent
        // the card's credit and is cash. The date's largest outflows take that cash first,
        // whatever their order of entry (YR-35, L-57 to L-59); equal ones in the order given
        // (ours, unobserved).
        const added = positive(sub(positive(neg(balance)), debtBefore, `card ${card}`));
        const creditDay = min(unfundedOut, added);
        let cashLeft = sub(unfundedOut, creditDay, `card ${card}`);
        const largestFirst = [...day.outflows.entries()].sort(([, a], [, b]) =>
          a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0,
        );
        for (const [index, o] of largestFirst) {
          const part = parts[index] ?? ZERO;
          const cash = min(part, cashLeft);
          cashLeft = sub(cashLeft, cash, `card ${card}`);
          const share = sub(part, cash, `card ${card}`);
          if (share > 0)
            credit.set(o.categoryId, add(credit.get(o.categoryId) ?? ZERO, share, "credit"));
        }
        // Amounts filed under Ready to Assign, taken after the date's categorised amounts
        // (L-36). Income onto a card that owes nothing is income (YR-8, L-44); onto a card in
        // debt it pays the debt and is not income (L-36). An outflow within the card's credit
        // counts like cash (L-37); one on a card at or in debt, as YNAB files a card's starting
        // debt, is not income and funds nothing (L-8, L-31). Crossing between the two is
        // unobserved.
        for (const amount of day.readyToAssign) {
          const debt = positive(neg(balance));
          if (amount > 0 && debt > 0) {
            if (amount > debt)
              throw new UnsettledRule("YR-8", `income beyond the debt of card ${card}`);
            readyToAssign = sub(readyToAssign, amount, "Ready to Assign");
          }
          if (amount < 0 && balance <= 0)
            readyToAssign = sub(readyToAssign, amount, "Ready to Assign");
          if (amount < 0 && balance > 0 && add(balance, amount, `card ${card}`) < 0)
            throw new UnsettledRule("YR-35", `outflow beyond the credit of card ${card}`);
          balance = add(balance, amount, `card ${card}`);
        }
        // Transfers come last on their date: spending and a payment on one date leave Ready
        // to Assign untouched, the payment never beyond a debt that date creates (L-52).
        for (const t of day.transfers) {
          readyToAssign = add(
            readyToAssign,
            this.transfer(card, day.date, balance, t, move, cashPaid),
            "Ready to Assign",
          );
          balance = add(balance, t.amount, `card ${card}`);
        }
        this.balance.set(card, balance);
      }
    }
    return { payment, creditOverspending: credit, readyToAssign, payments };
  }

  /**
   * A transfer on a card, seen from that card. Returns what it adds to Ready to Assign.
   * - Into the card from a budget account: a payment, which lowers the payment category by
   *   all of it, even past zero (YR-5, L-2); what it adds beyond the card's debt also reaches
   *   Ready to Assign this month, all of it on a card that owes nothing (L-38, L-45).
   * - Out of a card: its credit first, then new debt (L-42). Into a budget account, credit
   *   changes nothing (L-32) and new debt arrives as income to Ready to Assign (L-7). Into a
   *   card, credit pays it like cash (L-43); new debt arrives as income into a card that owes
   *   nothing (L-7) and moves untouched into one that owes at least as much (L-33).
   * - From off budget into a card in debt: a payment from cash, up to the debt (L-35). Out of a
   *   card's debt to off budget: nothing (L-34).
   * Anything else is unobserved (C-7, YR-10).
   */
  private transfer(
    card: string,
    date: IsoDate,
    balance: Money,
    t: { readonly amount: Money; readonly other: string },
    move: (card: string, amount: Money) => void,
    cashPaid: (card: string, amount: Money) => void,
  ): Money {
    if (t.amount > 0) {
      if (this.cards.has(t.other)) return ZERO; // counted on the sending card
      const owed = positive(neg(balance));
      if (!this.onBudget.has(t.other)) {
        if (t.amount > owed)
          throw new UnsettledRule("YR-10", `money from off budget beyond the debt of card ${card}`);
        move(card, neg(t.amount));
        cashPaid(card, t.amount);
        return ZERO;
      }
      move(card, neg(t.amount));
      cashPaid(card, t.amount);
      return positive(sub(t.amount, owed, `card ${card}`));
    }
    const out = neg(t.amount);
    const fromCredit = min(out, positive(balance));
    if (!this.onBudget.has(t.other)) {
      if (fromCredit > 0)
        throw new UnsettledRule("YR-10", `credit of card ${card} sent off budget`);
      return ZERO;
    }
    const newDebt = sub(out, fromCredit, `card ${card}`);
    if (!this.cards.has(t.other)) return newDebt;
    const owed = positive(neg(this.openingBalance(t.other, date)));
    if (newDebt === ZERO) {
      move(t.other, neg(out));
      cashPaid(t.other, out);
      return positive(sub(out, owed, `card ${t.other}`));
    }
    if (fromCredit === ZERO && owed === ZERO) return newDebt;
    if (fromCredit === ZERO && owed >= newDebt) return ZERO;
    throw new UnsettledRule("C-7", `transfer from card ${card} into card ${t.other}`);
  }

  /**
   * Each card outflow's unfunded part in the month: a category funds its card spending from
   * its money for the month, and what it cannot fund is `min(spending, max(0, −available))`,
   * shared over its card outflows in proportion (YR-4, H3b).
   */
  private unfundedParts(month: YearMonth, available: (id: string) => Money): Map<Outflow, Money> {
    const byCategory = new Map<string, Outflow[]>();
    for (const list of this.days.values()) {
      for (const day of list) {
        if (monthOf(day.date) !== month) continue;
        for (const o of day.outflows) {
          const group = byCategory.get(o.categoryId) ?? [];
          group.push(o);
          byCategory.set(o.categoryId, group);
        }
      }
    }
    const parts = new Map<Outflow, Money>();
    for (const [categoryId, outflows] of byCategory) {
      const spent = sum(
        outflows.map((o) => o.amount),
        `category ${categoryId}`,
      );
      const short = min(spent, positive(neg(available(categoryId))));
      const shares = allocate(
        short,
        outflows.map((o) => o.amount),
      );
      for (const [index, o] of outflows.entries()) parts.set(o, shares[index] ?? ZERO);
    }
    return parts;
  }
}

function dayTotal(day: CardDay): Money {
  return sum(
    [
      ...day.outflows.map((o) => neg(o.amount)),
      ...day.inflows,
      ...day.readyToAssign,
      ...day.transfers.map((t) => t.amount),
    ],
    "card",
  );
}
