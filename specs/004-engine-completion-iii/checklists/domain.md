# Domain Rules Checklist: Engine Completion III

**Purpose**: Formal gate, before tasks, on the quality of the money and domain requirements
**Created**: 2026-12-22
**Feature**: [spec.md](../spec.md)

**Note**: `[x]` means the reviewer found the requirement well written, not that it is built. Reviewer-owned;
`/speckit-implement` reads these marks and never changes them.

## Loan pairing and payments

- [x] CHK001 Is every way of recording a payment that the pairing rule covers named? [Completeness, Spec §FR-003]
- [x] CHK002 Is it clear which transfers count as a payment to a loan: direction, tracking accounts, split parts? [Clarity, Spec §FR-003, US1-AS4]
- [x] CHK003 Is "unrelated edits" to an old payment defined precisely enough to decide any edit? [Ambiguity, Spec §FR-004]
- [x] CHK004 Are the effects of pairing on the target, its snoozes and past payments stated for both starting points? [Completeness, Spec §FR-002]
- [x] CHK005 Is what a schedule made before the pairing records specified? [Edge Case, Spec §Edge Cases]
- [x] CHK006 Are closing, deleting, reopening and replacing a loan consistent about its pairing? [Consistency, Spec §FR-005]
- [x] CHK007 Is a type change between loan types specified for terms only some types have, such as escrow? [Gap, Spec §FR-006]

## Expected income and balance adjustment

- [x] CHK008 Is "latest month" defined for a plan holding figures for future months? [Clarity, Spec §FR-008]
- [x] CHK009 Is the balance being compared defined, future-dated entries included? [Clarity, Spec §FR-009]
- [x] CHK010 Are category, date, cleared state, payee and memo given for each kind of account? [Completeness, Spec §US3]
- [x] CHK011 Is the difference from a reconciliation adjustment stated, so the two cannot be confused? [Consistency, Research R5]

## Split distribution and card interest

- [x] CHK012 Are rounding, the remainder's place and ties defined so that one answer exists for any input? [Clarity, Spec §FR-021]
- [x] CHK013 Are parts of mixed sign, parts that sum to zero, zero parts and one part addressed? [Coverage, Spec §Edge Cases]
- [x] CHK014 Is the sign and the scope (month, split parts, refunds) of a card's interest charges defined? [Clarity, Spec §FR-022]

## Plan deletion and ownership

- [x] CHK015 Is what a deleted plan refuses, and to whom, complete for reading and for writing? [Completeness, Spec §FR-011]
- [x] CHK016 Are offline changes that reach a deleted plan, and replays of earlier ones, specified? [Coverage, Spec §Edge Cases]
- [x] CHK017 Is each person's role before and after a transfer stated, with who may do what? [Clarity, Spec §FR-010, §FR-012]
- [x] CHK018 Is permanent erasure explicitly out of scope, with a place where it is decided? [Scope, Spec §Clarifications]

## Order, stars and views

- [x] CHK019 Are the sections, ties, new accounts and closed accounts defined for the order? [Completeness, Spec §FR-014, Data model]
- [x] CHK020 Can each preset's membership be decided from written rules alone, cards and Uncategorized included? [Measurability, Spec §FR-017, Research R7]
- [x] CHK021 Are the name rules complete: trimming, case, reserved names, languages? [Clarity, Spec §FR-018]
- [x] CHK022 Are concurrent edits of order and views given a rule that leaves a record? [Coverage, Spec §Edge Cases, Constitution V]

## Stored data, undo and evidence

- [x] CHK023 Does every stored change say what happens to existing rows and to the operation log? [Completeness, Data model]
- [x] CHK024 Is it stated which steps undo reverses, and is SC-004 consistent with it? [Consistency, Spec §FR-013, §FR-023, §SC-004]
- [x] CHK025 Is every rule labelled settled, hypothesis or kept ours, with what would settle each hypothesis? [Traceability, Research R15]
- [x] CHK026 Are the success criteria measurable without knowing the code? [Measurability, Spec §SC-001 to §SC-008]
- [x] CHK027 Do spec, data model and contracts agree on every refusal and its reason? [Consistency, Contracts]
