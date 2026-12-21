-- Numbers every plan's operations recorded before `sequence` existed (research R10, T043 F2).
-- Those come first, by when they were applied; operations of one batch share that instant, so
-- the order they were written breaks the tie: `ctid`, which follows insertion order in this
-- table, whose rows are never updated. Operations numbered already follow, in their order. The
-- numbers go negative first, so no row meets the per-plan unique index halfway.
UPDATE "operations" AS o
SET "sequence" = -r.n
FROM (
  SELECT "id", row_number() OVER (
    PARTITION BY "plan_id" ORDER BY "sequence" NULLS FIRST, "applied_at", ctid
  ) AS n
  FROM "operations"
  WHERE "plan_id" IS NOT NULL
) AS r
WHERE o."id" = r."id";--> statement-breakpoint
UPDATE "operations" SET "sequence" = -"sequence" WHERE "sequence" < 0;
