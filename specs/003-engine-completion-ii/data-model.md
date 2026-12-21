# Data Model: Engine Completion II

This file adds to [feature 001's data model](../001-budget-foundation/data-model.md) and
[feature 002's](../002-engine-complete/data-model.md). Every type below is declared once in
`packages/domain/src/ontology/objects.ts`. Its table, validation and migration writes derive from that
declaration (constitution III).

## Stored facts

### Transaction (new fields)

| Field                     | Type                | Rule                                                                               |
| ------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `importId`                | text ≤ 36, optional | Unique per account among live transactions. Never changed once set (api.ynab.com). |
| `importPayeeName`         | text, optional      | The payee text as imported, before renaming rules: a file row's title-cased (R15). |
| `importPayeeNameOriginal` | text, optional      | The statement's original text.                                                     |
| `matchedTransactionId`    | id, optional        | The MatchedPartner folded into this transaction (R4).                              |

Approval rules:

- `approved` is false on a file import until it is approved or matched; an API row keeps the value it
  brings, false when it brings none (FR-003, L-117).
- Once true, it returns to false only when an API row matches the transaction (FR-004, L-106);
  unmatching gives the live row back the approval it had before the match and re-creates the import
  with the approval it had when matched (R4, L-107).

### PayeeRenameRule (new)

| Field        | Type               | Rule                                                                                                                |
| ------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `id`         | id                 |                                                                                                                     |
| `planId`     | ref Plan           |                                                                                                                     |
| `payeeId`    | ref Payee          | A standard payee only. Transfer and system payees take none.                                                        |
| `operator`   | `is` \| `contains` |                                                                                                                     |
| `operand`    | text, non-empty    | Compared case-insensitively.                                                                                        |
| `operandKey` | text               | The operand lower-cased by the Action (`foldText`), so the database compares what the engine compares (R15, YR-64). |

- **Unique**: (`payeeId`, `operator`, `operandKey`).

### Category (kind changed)

`kind` gains `creditCardInterest`, YNAB's undeletable system category (R15): at most one per plan, in the internal
group, created the first time a card transaction uses it (L-110).

### Payee (new fields)

| Field               | Type                                              | Rule                                                                                                   |
| ------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `renameOnImport`    | bool, default true                                | False marks "don't rename as". Its name is then the imported text, and no rule is created for it (R5). |
| `categorization`    | `history` \| `chosen` \| `off`, default `history` | How a new transaction's category is filled in (R6, L-109).                                             |
| `defaultCategoryId` | ref Category, optional                            | The category last entered or edited in `history`, or the member's choice in `chosen` (R6).             |

`payeeKinds` gains `manualBalanceAdjustment`, which is unique per plan (R8).

### BlockedImportId (new)

| Field       | Type        | Rule                             |
| ----------- | ----------- | -------------------------------- |
| `planId`    | ref Plan    | So a plan's facts load together. |
| `accountId` | ref Account |                                  |
| `importId`  | text        |                                  |
| `blockedAt` | timestamp   |                                  |

- **Key**: (`accountId`, `importId`).
- Written when an imported transaction is deleted or rejected. An import of a blocked id is skipped
  (R3).

### MatchedPartner (new)

| Field           | Type            | Rule                                                                                                                                                             |
| --------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | id              | The imported row's own id.                                                                                                                                       |
| `planId`        | ref Plan        | So a plan's facts load together.                                                                                                                                 |
| `transactionId` | ref Transaction | The live transaction it is folded into. Unique.                                                                                                                  |
| `fields`        | json            | The imported row as it was when matched: date, amount, payee, category, memo, cleared, approved, flag, import id, imported payee name and original text.         |
| `enteredBefore` | json, nullable  | The live transaction's prior amount, cleared state and approval, restored on unmatch even where edited since (FR-005, L-107); null for a migrated match (YR-86). |

- An API row's match leaves its import id here alone, not on the live row; duplicates are found
  among both (L-122).
- Unmatching:
  1. restores `enteredBefore` on the live transaction, its other fields as they are now;
  2. removes its import fields;
  3. re-creates `fields` as the imported transaction it was;
  4. deletes this row.
- A migrated match whose partner YNAB's API did not return has no MatchedPartner; unmatching it is
  refused (R13).
- Deleting the live transaction deletes its MatchedPartner and blocks its import id.

### Operation (new field)

| Field      | Type              | Rule                                                                                                                                                                                    |
| ---------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `groupId`  | id, optional      | Shared by the Operations of one bulk step, plan reset or account replacement, so they undo as one (R9, R10). A Fresh Start shares one too, for the audit, but is not undoable (FR-018). |
| `undoes`   | id, optional      | The operation or group this Operation reversed.                                                                                                                                         |
| `sequence` | integer, optional | Its place among the plan's Operations, 1 up, set under the plan's lock: the order undo takes a group back in (R10). Unique per plan.                                                    |

### Account (new field, rules changed)

| Field            | Type           | Rule                                                                                                                                                                                                          |
| ---------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `importSettings` | json, optional | The last file mapping and options used for this account, one set per format: CSV columns, header, swap and date format; OFX/QFX and QIF options, QIF's date order (R15). Written by `rememberImportSettings`. |

- `type` is immutable.
- `deleteAccount` deletes an account whose only transaction is its starting balance, with it; any other
  history refuses it.
- `closeAccount` zeroes the balance first (R8).

## Derived (never stored)

| Figure                                                           | Function                           | From                                                       |
| ---------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| Statement rows                                                   | `parseOfx`, `parseQif`, `parseCsv` | file text and options                                      |
| Import ids                                                       | `assignImportIds`                  | statement rows                                             |
| Match candidates                                                 | `matchCandidates`                  | an import row and the account's transactions and schedules |
| Resolved payee                                                   | `resolvePayee`                     | imported text, rules, payees                               |
| Payee suggestions                                                | `payeeSuggestions`                 | transactions                                               |
| Income v Expense, Spending Breakdown, Spending Trends, Net Worth | `reports.ts`                       | facts, range, filters, today                               |

## State transitions

```text
Imported transaction:
  arrives (file: unapproved, cleared [L-117]; API: its own values, else unapproved and uncleared)
          │                               ──approve──▶ approved
          │                               └─match──▶ merged into entered (cleared unless reconciled;
          │                                  approved from a file, awaiting approval from the API)
          └─reject──▶ deleted + import id blocked ◀──delete── (any time)
merged ──unmatch──▶ entered restored + import re-created as it was when matched

Account: open ──close (adjust to 0)──▶ closed ──reopen──▶ open
         open, only starting balance ──delete──▶ gone
```
