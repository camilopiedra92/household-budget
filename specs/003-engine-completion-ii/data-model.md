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
| `importPayeeName`         | text, optional      | The payee text as imported, before renaming rules.                                 |
| `importPayeeNameOriginal` | text, optional      | The statement's original text.                                                     |
| `matchedTransactionId`    | id, optional        | The MatchedPartner folded into this transaction (R4).                              |

Approval rules:

- `approved` is false on a file import until it is approved or matched; an API row keeps the value it
  brings, false when it brings none (FR-003, L-117).
- Once true, it returns to false only when an API row matches the transaction (FR-004, L-106);
  unmatching leaves the live row's approval as it is and re-creates the import with the approval it
  had when matched (R4, hypothesis L-107).

### PayeeRenameRule (new)

| Field        | Type               | Rule                                                                                                               |
| ------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `id`         | id                 |                                                                                                                    |
| `planId`     | ref Plan           |                                                                                                                    |
| `payeeId`    | ref Payee          | A standard payee only. Transfer and system payees take none.                                                       |
| `operator`   | `is` \| `contains` |                                                                                                                    |
| `operand`    | text, non-empty    | Compared case-insensitively.                                                                                       |
| `createdSeq` | int                | The creating operation's position, so the most recent wins (R5).                                                   |
| `operandKey` | text               | The operand NFC-normalised and lower-cased by the Action, so the database compares what the engine compares (R15). |

- **Unique**: (`payeeId`, `operator`, `operandKey`).

### Category (kind changed)

`kind` gains `creditCardInterest`, YNAB's undeletable system category (R15). Whether a plan has one or one per card is
hypothesis L-110, so no per-plan limit is declared.

### Payee (new field)

| Field            | Type               | Rule                                                                                                   |
| ---------------- | ------------------ | ------------------------------------------------------------------------------------------------------ |
| `renameOnImport` | bool, default true | False marks "don't rename as". Its name is then the imported text, and no rule is created for it (R5). |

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

| Field           | Type            | Rule                                                                                                                                                                                                                          |
| --------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | id              | The imported row's own id.                                                                                                                                                                                                    |
| `planId`        | ref Plan        | So a plan's facts load together.                                                                                                                                                                                              |
| `transactionId` | ref Transaction | The live transaction it is folded into. Unique.                                                                                                                                                                               |
| `fields`        | json            | The imported row as it was when matched: date, amount, payee, category, memo, cleared, approved, flag, import id, imported payee name and original text.                                                                      |
| `enteredBefore` | json            | What the merge changed on the live transaction: its prior amount and cleared state, each restored on unmatch only while unchanged since (FR-005), and its prior approval, for L-107 to settle whether unmatching restores it. |

- Unmatching:
  1. restores `enteredBefore` on the live transaction, keeping any field edited since the merge;
  2. removes its import fields;
  3. re-creates `fields` as the imported transaction it was;
  4. deletes this row.
- A migrated match whose partner YNAB's API did not return has no MatchedPartner; unmatching it is
  refused (R13).
- Deleting the live transaction deletes its MatchedPartner and blocks its import id.

### Operation (new field)

| Field     | Type         | Rule                                                                                                                                                                                    |
| --------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `groupId` | id, optional | Shared by the Operations of one bulk step, plan reset or account replacement, so they undo as one (R9, R10). A Fresh Start shares one too, for the audit, but is not undoable (FR-018). |
| `undoes`  | id, optional | The operation or group this Operation reversed.                                                                                                                                         |

### Account (new field, rules changed)

| Field            | Type           | Rule                                                           |
| ---------------- | -------------- | -------------------------------------------------------------- |
| `importSettings` | json, optional | The last file mapping and options used for this account (R15). |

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
