# YNAB_V2

A household zero-based budgeting app that follows YNAB's method: several plans per
person, each in one currency and shared with chosen people. It works offline on web and
phone and syncs without losing data. Features are built with Spec Kit, one at a time,
under `specs/`.

## References

- How real YNAB behaves: [docs/ynab-reference.md](docs/ynab-reference.md) is the register of
  every rule we mirror, its sources and its status (agree, adopted, open conflict, kept ours).
  Read it before writing a YNAB rule, and add to it after. Constitution VI sets the order of
  evidence.
- `~/Development/ynab_info` is the owner's independent reverse engineering of YNAB: consult it
  for every budgeting rule, never as absolute truth. Its `evidence/data` and `evidence/har`
  hold real personal data; read them locally and never copy anything from them into this repo.

@.specify/memory/constitution.md
