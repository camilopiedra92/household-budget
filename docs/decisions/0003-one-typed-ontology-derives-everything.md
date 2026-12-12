# 0003. One typed ontology declares every object; storage derives from it

- Status: accepted, 2026-12-12 (feature 001, [research R5](../../specs/001-budget-foundation/research.md#r5-ontology-and-its-derivations))

## Context

The same objects are validated by Actions, stored in Postgres, and will be synced to devices
and exposed by a public API (features 002 and 003). Declarations written twice drift
(constitution III).

## Options

1. Declare each Object Type once in TypeScript (`packages/domain/src/ontology`) with field
   builders carrying both the runtime validator (Zod) and the column spec; derive the
   Drizzle tables at module load, and the SQL migrations with drizzle-kit.
2. Drizzle schema as the source, with Zod derived from it: the storage layer becomes the
   ontology, and the device schema would derive from Postgres types.
3. A code generator emitting files: a step that can be forgotten, and generated code to
   review.
4. Kysely: no schema-to-migration diffing, so the schema is written twice.

## Outcome

Option 1. Actions (`defineAction`: Zod input, pure preconditions, pure `apply` returning
fact changes) are the only write path, used by the migration as by every later client.

## Consequences

- A new field is one line in the ontology plus `pnpm db:generate`; the schema test fails if
  storage and ontology disagree. A migration that adds a required column backfills it in
  SQL before `SET NOT NULL` (as 0005 and 0007 do).
- Features 002 and 003 add the sync-rule and OpenAPI derivations from the same declaration,
  not hand-written copies.
- Revisit Drizzle 1.0 once it is stable (only beta tags on 2026-12-12).
