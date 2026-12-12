# Data Model: Budget Foundation

This is the ontology for feature 001. Every Object Type below is declared once in
`packages/domain/src/ontology/`, and the storage tables are derived from it (research R5).

Conventions:

- Amounts are `Money`: int64 milliunits, with outflows negative and inflows positive, as in
  YNAB's API.
- Dates are `IsoDate` (`YYYY-MM-DD`), and months are `YearMonth` (`YYYY-MM`).
- Ids are UUIDs. Migrated entities keep YNAB's ids (research R7).

## Object Types (persisted facts)

### Person

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| displayName | text | non-empty |

### Plan

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| name | text | non-empty |
| ownerId | ref Person | |
| currency | ISO 4217 code | immutable after creation (FR-002) |
| currencyDecimals | 0–3 | from the currency; amounts must be a multiple of 10^(3−decimals) milliunits |
| timeZone | IANA zone | defines the plan's "today" (FR-014) |

### PlanMember

| Field | Type | Rules |
|---|---|---|
| planId | ref Plan | key with personId |
| personId | ref Person | the owner is implicit, not a member row |

### Account

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| name | text | unique among open accounts in the plan |
| type | enum | budget: `checking`, `savings`, `cash`, `creditCard`, `lineOfCredit`; tracking: `otherAsset`, `otherLiability`; loan: `mortgage`, `autoLoan`, `studentLoan`, `personalLoan`, `medicalDebt`, `otherDebt` (FR-005) |
| onBudget | derived from type | true for budget types |
| closed | bool | |
| note | text? | |
| loanDetails | {interestRate, minimumPayment, escrowAmount}? | loan types only; each a dated series as YNAB keeps it |

### CategoryGroup

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| name | text | |
| hidden | bool | |
| sortOrder | int | |
| kind | enum `standard` \| `internal` \| `creditCardPayments` | one `internal` group holds the system categories |

### Category

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| groupId | ref CategoryGroup | same plan |
| name | text | |
| hidden | bool | |
| sortOrder | int | |
| kind | enum `standard` \| `readyToAssignInflow` \| `uncategorized` \| `creditCardPayment` | exactly one `readyToAssignInflow` and one `uncategorized` per plan |
| linkedAccountId | ref Account? | required iff kind = `creditCardPayment` (one per credit card, FR-006), or set when paired to a loan (FR-005) |
| note | text? | |

### Payee

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| name | text | |
| transferAccountId | ref Account? | set for the transfer payee that stands for an account |

### Transaction

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| accountId | ref Account | same plan |
| date | IsoDate | ≤ plan's today (FR-014) |
| amount | Money | fits the currency's precision |
| payeeId | ref Payee? | |
| categoryId | ref Category? | null for splits and for transfers that need none |
| transferAccountId | ref Account? | set for transfers |
| transferTransactionId | ref Transaction? | its pair in the other account (FR-015) |
| memo | text? | |
| cleared | enum `uncleared` \| `cleared` \| `reconciled` | |
| approved | bool | |
| flagColor | enum? `red` \| `orange` \| `yellow` \| `green` \| `blue` \| `purple` | |
| flagName | text? | |

### Subtransaction (a part of a split)

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| transactionId | ref Transaction | the parent has categoryId null |
| amount | Money | the parts sum to the parent's amount exactly (FR-016) |
| categoryId | ref Category? | |
| transferAccountId | ref Account? | |
| payeeId | ref Payee? | |
| memo | text? | |

### Assignment

| Field | Type | Rules |
|---|---|---|
| planId | ref Plan | |
| categoryId | ref Category | key with month |
| month | YearMonth | |
| amount | Money | YNAB's "Assigned"; a row with amount 0 is removed, not kept |

### MoneyMovement (history of moves)

| Field | Type | Rules |
|---|---|---|
| id | uuid | |
| planId | ref Plan | |
| month | YearMonth | |
| fromCategoryId | ref Category? | null = Ready to Assign |
| toCategoryId | ref Category? | null = Ready to Assign |
| amount | Money | > 0 |
| movedAt | timestamp | |

A move changes the two Assignment rows of its month. The MoneyMovement row is its history,
and it is never added into any figure (research R8; this mirrors YNAB, where moving money
changes the Assigned column).

### Operation (audit and idempotency, FR-020 and FR-021)

| Field | Type | Rules |
|---|---|---|
| id | uuid | chosen by the issuer; primary key |
| planId | ref Plan | |
| action | text | Action name |
| actor | text | person id, or `migration:ynab` |
| input | json | the validated Action input |
| appliedAt | timestamp | |

### MigrationSource (one per migrated plan)

| Field | Type | Rules |
|---|---|---|
| planId | ref Plan | |
| ynabPlanId | uuid | |
| serverKnowledge | int | the last `server_knowledge` applied (delta requests) |
| lastRunAt | timestamp | |

## Link Types

Plan → {Account, CategoryGroup, Category, Payee, Transaction, Assignment, MoneyMovement,
PlanMember} (cascade on plan deletion) · CategoryGroup → Category · Account ↔ Category
(credit card payment, paired loan) · Transaction → Account, Payee, Category · Transaction ↔
Transaction (transfer pair) · Transaction → Subtransaction · Payee → Account (transfer payee)

## Functions (derived, never stored — constitution II)

| Function | Inputs | Result |
|---|---|---|
| `monthFigures(plan facts, today)` | all facts of a plan | per month and category: assigned, activity, available, overspending kind and amount; per month: Ready to Assign |
| `accountBalances(plan facts, asOf)` | transactions | per account: cleared, uncleared and total balance (FR-012) |
| `fundedCreditSpending` | category-month and card | the amount moved to a payment category (research R8, H3) |

## Validation rules (Action preconditions)

- A reference resolves within the same plan (FR-004).
- An amount is a multiple of the currency's step; a split's parts sum exactly to the whole.
- The date is ≤ today in the plan's time zone.
- Transfers:
  - between two budget accounts → no category;
  - between budget and tracking or loan → a category on the budget side.
- A loan's paired category is used only by transfers into that loan.
- Only the owner changes membership.

## State transitions

- Transaction.cleared: `uncleared` ↔ `cleared` → `reconciled`. Reconciling (a later feature)
  is the only way into `reconciled`. The migration copies the state YNAB has.
- Account.closed: open ↔ closed. A closed account keeps its history.
