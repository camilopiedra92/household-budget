import { add, neg, sub, sum, ZERO, type Money } from "../money/money.ts";
import { creditAccountTypes, isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import { monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { categoryFlows, type CategoryFlow } from "./activity.ts";
import { byId } from "./entryOrder.ts";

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
   * What the month's card amounts filed under Ready to Assign change in it beyond that
   * category's activity: debt filed there is not income (L-8, L-31), and income onto a card pays
   * its debt first (L-36). Transfers are fromDebt's.
   */
  readonly readyToAssign: Money;
  /**
   * What the month's transfers on cards add to Ready to Assign: new debt moved into a budget
   * account, a payment beyond what a card owes. YNAB shows it on its own line, inflow from debt
   * accounts (`additional_to_be_budgeted`; Lab L-118, register YR-73, C-16).
   */
  readonly fromDebt: Money;
}

interface Outflow {
  readonly categoryId: string;
  readonly amount: Money;
  readonly transactionId: string;
  readonly pieceId: string;
}

/** Money leaving a card for a budget account or another card. */
interface Sent {
  readonly amount: Money;
  /** The card it pays, or null when it reaches cash. */
  readonly to: string | null;
  /** The receiving side's transaction. */
  readonly id: string;
}

/** Money reaching a card by transfer. */
interface Payment {
  readonly amount: Money;
  /** The part that is new debt of the card that sent it; the rest pays like cash. */
  readonly debt: Money;
  readonly offBudget: boolean;
  readonly id: string;
}

interface CardDay {
  readonly outflows: Outflow[];
  readonly inflows: { readonly categoryId: string; readonly amount: Money }[];
  readonly readyToAssign: Money[];
  readonly sent: Sent[];
  /** Payments from accounts that are not cards; another card's are what it sent. */
  readonly payments: Payment[];
}

const positive = (m: Money): Money => (m > 0 ? m : ZERO);
const min = (a: Money, b: Money): Money => (a < b ? a : b);

/** A date's outflows largest first, equal ones by transaction then part id (YR-35, YR-4). */
const byLargest = (a: Outflow, b: Outflow): number =>
  (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1) ||
  byId(a.transactionId, b.transactionId) ||
  byId(a.pieceId, b.pieceId);

/**
 * A date's transfers go by signed amount: what a card sends largest first (L-199, L-200), then
 * what pays it smallest first (L-195 to L-198), whatever the order of entry. Equal ones follow
 * YNAB's ids, which we do not hold (L-189 to L-192), so ours do (register C-7, YR-35).
 */
const byAmount = (
  a: { readonly amount: Money; readonly id: string },
  b: { readonly amount: Money; readonly id: string },
): number => a.amount - b.amount || byId(a.id, b.id);

export class CardLedger {
  /** Each date's cards, the dates in order. */
  private readonly dates: readonly (readonly [IsoDate, ReadonlyMap<string, CardDay>])[];
  private readonly balance = new Map<string, Money>();
  private readonly paymentOf = new Map<string, string>();

  constructor(facts: PlanFacts, flows: readonly CategoryFlow[]) {
    const cards = new Set(
      facts.accounts.filter((a) => creditAccountTypes.includes(a.type)).map((a) => a.id),
    );
    const onBudget = new Set(facts.accounts.filter((a) => isOnBudget(a.type)).map((a) => a.id));
    const readyToAssignId = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
    const payments = new Set<string>();
    for (const c of facts.categories) {
      if (c.kind === "creditCardPayment" && c.linkedAccountId !== null) {
        this.paymentOf.set(c.linkedAccountId, c.id);
        payments.add(c.id);
      }
    }
    const dates = new Map<IsoDate, Map<string, CardDay>>();
    const dayOf = (card: string, date: IsoDate): CardDay => {
      const days = dates.get(date) ?? new Map<string, CardDay>();
      dates.set(date, days);
      const day = days.get(card) ?? {
        outflows: [],
        inflows: [],
        readyToAssign: [],
        sent: [],
        payments: [],
      };
      days.set(card, day);
      return day;
    };
    for (const flow of flows) {
      if (!cards.has(flow.accountId) || flow.offBudgetTransfer) continue;
      const day = dayOf(flow.accountId, flow.date);
      if (flow.categoryId === readyToAssignId) {
        day.readyToAssign.push(flow.amount);
      } else if (payments.has(flow.categoryId)) {
        // The Action refuses it, as YNAB never stores it (YR-35, L-72).
        throw new Error(`card ${flow.accountId} amount filed to a payment category`);
      } else if (flow.amount < 0) {
        day.outflows.push({
          categoryId: flow.categoryId,
          amount: neg(flow.amount),
          transactionId: flow.transactionId,
          pieceId: flow.pieceId,
        });
      } else if (flow.amount > 0)
        day.inflows.push({ categoryId: flow.categoryId, amount: flow.amount });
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
      const other = leg.transferAccountId;
      if (!cards.has(leg.accountId) || other === null || leg.categoryId !== null) continue;
      if (leg.amount > 0) {
        if (cards.has(other)) continue; // counted from the sending card
        dayOf(leg.accountId, leg.date).payments.push({
          amount: leg.amount,
          debt: ZERO,
          offBudget: !onBudget.has(other),
          id: leg.transactionId,
        });
      } else if (onBudget.has(other)) {
        // Out of a card to off budget it is a flow under Uncategorized (YR-10, L-34, L-62).
        dayOf(leg.accountId, leg.date).sent.push({
          amount: neg(leg.amount),
          to: cards.has(other) ? other : null,
          id: leg.transferTransactionId ?? leg.transactionId,
        });
      }
    }
    this.dates = [...dates].sort(([a], [b]) => (a < b ? -1 : 1));
  }

  /**
   * One month, given each category's available for it (carry + assigned + activity). Months
   * must be asked in order: the cards' balances carry from one to the next.
   */
  month(month: YearMonth, available: (categoryId: string) => Money): CardMonth {
    const unfunded = this.unfundedParts(month, available);
    const payment = new Map<string, Money>();
    const credit = new Map<string, Money>();
    let readyToAssign = ZERO;
    let fromDebt = ZERO;
    const move = (card: string, amount: Money) => {
      const id = this.paymentOf.get(card);
      if (id === undefined) throw new Error(`card ${card} has no payment category`);
      payment.set(id, add(payment.get(id) ?? ZERO, amount, `payment ${id}`));
    };
    for (const [date, days] of this.dates) {
      if (monthOf(date) !== month) continue;
      for (const [card, day] of days) {
        let balance = this.balance.get(card) ?? ZERO;
        const debtBefore = positive(neg(balance));
        const out = sum(
          day.outflows.map((o) => o.amount),
          `card ${card}`,
        );
        const parts = day.outflows.map((o) => unfunded.get(o) ?? ZERO);
        const unfundedOut = sum(parts, `card ${card}`);
        const inflow = sum(
          day.inflows.map((i) => i.amount),
          `card ${card}`,
        );
        // The date's outflows first make debt beyond the card's opening balance; unfunded
        // spending takes it first and the funded rest moves (L-24 to L-27). Then the date's
        // inflows pay the debt down, and the payment category gives back what they paid
        // (L-4, L-13 against L-28).
        const newDebt = positive(sub(out, positive(balance), `card ${card}`));
        const paid = min(inflow, add(debtBefore, newDebt, `card ${card}`));
        move(card, sub(positive(sub(newDebt, unfundedOut, `card ${card}`)), paid, `card ${card}`));
        balance = add(sub(balance, out, `card ${card}`), inflow, `card ${card}`);
        // Unfunded spending is credit overspending up to the debt the date's outflows add before
        // its inflows: credit a same-date refund gives is not cash (L-24 and L-76, read in the
        // inspector, L-78). The rest spent the credit the card began the date with, and is cash.
        // That cash goes to the date's outflows largest first, whatever their order of entry
        // (YR-35, L-57 to L-59): each transaction ranked on its own (L-67) by its whole amount,
        // funded part included (L-66). Equal ones go in order of entry (L-68, L-69). No fact
        // records entry time, so transaction then part ids stand in for it: entry order for one
        // device's monotonic UUIDv7 ids, a stable order the same everywhere otherwise (YR-35, kept
        // ours; docs/decisions/0005).
        const creditDay = min(unfundedOut, newDebt);
        let cashLeft = sub(unfundedOut, creditDay, `card ${card}`);
        const largestFirst = [...day.outflows.entries()].sort(([, a], [, b]) => byLargest(a, b));
        for (const [index, o] of largestFirst) {
          const part = parts[index] ?? ZERO;
          const cash = min(part, cashLeft);
          cashLeft = sub(cashLeft, cash, `card ${card}`);
          const share = sub(part, cash, `card ${card}`);
          if (share > 0)
            credit.set(o.categoryId, add(credit.get(o.categoryId) ?? ZERO, share, "credit"));
        }
        // Amounts filed under Ready to Assign, taken after the date's categorised amounts
        // (L-36). Income onto a card pays its debt first, which is not income (L-36), and the
        // rest is income (YR-8, L-44, L-65). An outflow counts like cash within the card's
        // credit (L-37); beyond it, as YNAB files a card's starting debt, it is not income and
        // funds nothing (L-8, L-31, L-64).
        for (const amount of day.readyToAssign) {
          if (amount > 0)
            readyToAssign = sub(
              readyToAssign,
              min(amount, positive(neg(balance))),
              "Ready to Assign",
            );
          else
            readyToAssign = add(
              readyToAssign,
              positive(sub(neg(amount), positive(balance), `card ${card}`)),
              "Ready to Assign",
            );
          balance = add(balance, amount, `card ${card}`);
        }
        this.balance.set(card, balance);
      }
      // Transfers come last on their date, after every card's spending: a payment pays the debt
      // that date creates (L-52), another card's payment too (L-187, L-188). What a card sends
      // leaves before what pays it, in either order of entry (L-193, L-194).
      const payments = new Map<string, Payment[]>();
      const pay = (card: string, payment: Payment) => {
        payments.set(card, [...(payments.get(card) ?? []), payment]);
      };
      for (const [card, day] of days) {
        for (const payment of day.payments) pay(card, payment);
        for (const { amount, to, id } of day.sent.toSorted((a, b) => byAmount(b, a))) {
          const debt = this.send(card, amount);
          if (to === null) fromDebt = add(fromDebt, debt, "Ready to Assign");
          else pay(to, { amount, debt, offBudget: false, id });
        }
      }
      for (const [card, received] of payments)
        for (const payment of received.sort(byAmount))
          fromDebt = add(fromDebt, this.receive(card, payment, move), "Ready to Assign");
    }
    return { payment, creditOverspending: credit, readyToAssign, fromDebt };
  }

  /**
   * Money out of a card: its credit first, then new debt, which it returns (L-42). Into a budget
   * account, credit changes nothing (L-32) and new debt arrives as income to Ready to Assign
   * (L-7). Out of a card to off budget is not one of these: it is spending under its category,
   * Uncategorized when YNAB lists none (YR-10, L-34, L-62; see activity.ts).
   */
  private send(card: string, amount: Money): Money {
    const balance = this.balance.get(card) ?? ZERO;
    this.balance.set(card, sub(balance, amount, `card ${card}`));
    return sub(amount, min(amount, positive(balance)), `card ${card}`);
  }

  /**
   * A payment into a card. Returns what it adds to Ready to Assign.
   * - From a budget account: it lowers the payment category by all of it, even past zero (YR-5,
   *   L-2); what it adds beyond the card's debt also reaches Ready to Assign this month, all of
   *   it on a card that owes nothing (L-38, L-45).
   * - From another card: its credit pays like cash (L-43); its new debt then moves untouched
   *   into what this card still owes (L-33) and arrives as income beyond it (L-7, L-61), credit
   *   and debt in one transfer each by its own rule (L-60).
   * - From off budget: a payment from cash up to the debt (L-35), nothing beyond it (L-63).
   */
  private receive(
    card: string,
    { amount, debt, offBudget }: Payment,
    move: (card: string, amount: Money) => void,
  ): Money {
    const context = `card ${card}`;
    const balance = this.balance.get(card) ?? ZERO;
    this.balance.set(card, add(balance, amount, context));
    const owed = positive(neg(balance));
    if (offBudget) {
      move(card, neg(min(amount, owed)));
      return ZERO;
    }
    const cash = sub(amount, debt, context);
    move(card, neg(cash));
    const owedAfter = positive(sub(owed, cash, context));
    return add(
      positive(sub(cash, owed, context)),
      positive(sub(debt, owedAfter, context)),
      context,
    );
  }

  /**
   * Each card outflow's unfunded part in the month, whatever its card (YR-4, Lab L-154 to L-173).
   * A refund on a card first funds that card's own purchases in the category up to its date, the
   * earliest first, even when cash spending took all the money (L-172). The category's money for
   * the month, what its refunds left included, then funds its cash spending (L-162), and with the
   * rest what is unfunded by date, a date's largest first: `max(0, −available)` stays unfunded,
   * or all of it when cash spending is short too.
   */
  private unfundedParts(month: YearMonth, available: (id: string) => Money): Map<Outflow, Money> {
    interface Dated extends Outflow {
      readonly card: string;
      readonly date: IsoDate;
      readonly outflow: Outflow;
    }
    const purchases = new Map<string, Dated[]>();
    const refunds: { card: string; date: IsoDate; categoryId: string; amount: Money }[] = [];
    for (const [date, days] of this.dates) {
      if (monthOf(date) !== month) continue;
      for (const [card, { outflows, inflows }] of days) {
        for (const outflow of outflows) {
          const group = purchases.get(outflow.categoryId) ?? [];
          group.push({ ...outflow, card, date, outflow });
          purchases.set(outflow.categoryId, group);
        }
        for (const inflow of inflows) refunds.push({ ...inflow, card, date });
      }
    }
    const parts = new Map<Outflow, Money>();
    for (const [categoryId, group] of purchases) {
      const context = `category ${categoryId}`;
      group.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byLargest(a, b)));
      for (const p of group) parts.set(p.outflow, p.amount);
      /** Funds a purchase's unfunded part from `money`, and returns what is left of it. */
      const fund = (p: Dated, money: Money): Money => {
        const unfunded = parts.get(p.outflow) ?? ZERO;
        const taken = min(unfunded, money);
        parts.set(p.outflow, sub(unfunded, taken, context));
        return sub(money, taken, context);
      };
      // The dates are in order, and so are the refunds.
      for (const refund of refunds) {
        if (refund.categoryId !== categoryId) continue;
        let left = refund.amount;
        for (const p of group)
          if (p.card === refund.card && p.date <= refund.date) left = fund(p, left);
      }
      const unrefunded = sum(
        group.map((p) => parts.get(p.outflow) ?? ZERO),
        context,
      );
      const short = min(unrefunded, positive(neg(available(categoryId))));
      let money = sub(unrefunded, short, context);
      for (const p of group) money = fund(p, money);
    }
    return parts;
  }
}

/**
 * What a card charged in interest in a month, as a positive amount: its outflows in the Credit Card
 * Interest category, split parts included and inflows ignored (feature 004, FR-022, research R11;
 * register YR-97). The exact amounts, as YNAB's client sums them, not the month's at the step
 * (YR-79; https://support.ynab.com/en_us/credit-card-activity-an-overview-Sk2mLluA9).
 */
export function cardInterestCharges(facts: PlanFacts, accountId: string, month: YearMonth): Money {
  const interest = facts.categories.find((c) => c.kind === "creditCardInterest")?.id;
  const charges = categoryFlows(facts).filter(
    (flow) =>
      flow.categoryId === interest &&
      flow.accountId === accountId &&
      monthOf(flow.date) === month &&
      flow.amount < 0,
  );
  return neg(
    sum(
      charges.map((flow) => flow.amount),
      "interest charges",
    ),
  );
}
