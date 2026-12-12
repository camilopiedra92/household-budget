# YNAB_V2

A household zero-based budgeting app that follows YNAB's method: several plans per
person, each in one currency and shared with chosen people. It works offline on web and
phone and syncs without losing data. Features are built with Spec Kit, one at a time,
under `specs/`.

## References

- YNAB's behaviour: support.ynab.com first for what a rule is; YNAB's own figures for our
  plans (exports, snapshots) decide.
- `~/Development/ynab_info`: the owner's independent reverse engineering of YNAB (client
  code formulas, a Python engine at 12,152/12,152 parity on one plan, a rules register graded
  A–D). Consult it for every budgeting rule, but never treat it as absolute truth. Its place
  in the order of evidence and every known disagreement are in
  `specs/001-budget-foundation/research.md` (R8, R12). Its `evidence/data` and `evidence/har`
  hold real personal data: read locally, never copy into this repo.

@.specify/memory/constitution.md
