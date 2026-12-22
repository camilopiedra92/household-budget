# YNAB_V2

A household zero-based budgeting app that follows YNAB's method: several plans per
person, each in one currency and shared with chosen people. It works offline on web and
phone and syncs without losing data. Features are built with Spec Kit, one at a time,
under `specs/`.

## Commands

- `pnpm check`: everything CI runs (format, lint, type check, all tests).
- `pnpm check:fast`: the same without the timing tests (tag `bench`).
- `mise install` then `pnpm install` set up node, pnpm and gitleaks from `mise.toml`.

## Where things live

- `local-data/` (gitignored, never committed): the YNAB token, real exports and snapshots,
  and local databases.
- `packages/domain`: the pure engine and ontology (lint forbids I/O there);
  `packages/store`: Postgres persistence; `packages/ynab-lab`: the only code that writes to
  YNAB, and only to the Lab plan; `packages/ynab-migration`: reads YNAB.

## References

- How real YNAB behaves: [docs/ynab-reference.md](docs/ynab-reference.md) is the register of
  every rule we mirror, its sources and its status (agree, adopted, open conflict, kept ours).
  Read it before writing a YNAB rule, and add to it after. Constitution VI sets the order of
  evidence.
- `~/Development/ynab_info` is the owner's independent reverse engineering of YNAB, one of the
  sources constitution VI requires before every spec and plan: consult it for everything that
  mirrors YNAB, never as absolute truth. Its `docs/` map to the work: `03-motor-de-reglas.md`
  and `08-registro-de-reglas.md` (budgeting rules), `02-modelo-de-datos.md` (data model),
  `04-protocolo-sync.md` (sync and offline), `05-flujos-y-ux.md` (screens, flows and states),
  `01-arquitectura.md` and `09-motor-del-servidor.md` (client and server), and
  `07-lecciones-para-tu-producto.md` (what to copy and what not). Its `evidence/data` and
  `evidence/har` hold real personal data; read them locally and never copy anything from them
  into this repo.

## Decisions

Decisions later features must not reopen live in [docs/decisions/](docs/decisions/): money as
safe-integer milliunits (0001), facts stored and balances derived (0002), one ontology that
storage derives from (0003), what v1 holds and the order of its features (0004), transaction ids that carry entry order (0005), every engine rule before the app,
which supersedes 0004's feature order (0006), where YNAB's client code stands in the order of
evidence (0007), exact rational loan maths with no float (0008), every rule outside the budgeting maths before
the app, which supersedes 0006's feature table (0009), undo and redo from the stored operation
log (0010), and what a last review found missing, before the app, which supersedes 0009's feature table and
gives new plan data types of its own (0011).

@.specify/memory/constitution.md
