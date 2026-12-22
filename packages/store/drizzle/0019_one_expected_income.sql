-- Each plan keeps the figure of its latest month, a future one included: the last its household
-- entered (feature 004, US2-AS3); of a plan with none, the month of its last recorded step counts as
-- kept. The kept month's recorded steps lose their month, so undo still finds the row they left. The
-- steps of other months keep it: undo refuses to take back a figure set or changed in one, which
-- matches no row, and brings back one cleared only while the plan has none (research R12).
UPDATE "operations" AS o
SET "changes" = (
  SELECT jsonb_agg(
    CASE
      WHEN c->>'type' = 'ExpectedIncome' AND COALESCE(c->'row', c->'key')->>'month' = kept."month"
        THEN c #- '{row,month}' #- '{key,month}' #- '{prior,month}'
      ELSE c
    END
    ORDER BY i
  )
  FROM jsonb_array_elements(o."changes") WITH ORDINALITY AS e(c, i)
)
FROM (
  SELECT "plan_id", max("month") AS "month" FROM "expected_incomes" GROUP BY "plan_id"
  UNION ALL
  (
    SELECT DISTINCT ON (l."plan_id") l."plan_id", COALESCE(c->'row', c->'key')->>'month'
    FROM "operations" AS l,
      jsonb_array_elements(
        CASE jsonb_typeof(l."changes") WHEN 'array' THEN l."changes" ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS e(c, i)
    WHERE c->>'type' = 'ExpectedIncome'
      AND NOT EXISTS (SELECT 1 FROM "expected_incomes" AS live WHERE live."plan_id" = l."plan_id")
    ORDER BY l."plan_id", l."sequence" DESC, i DESC
  )
) AS kept
WHERE o."plan_id" = kept."plan_id"
  AND o."changes" @> '[{"type": "ExpectedIncome"}]';--> statement-breakpoint
DELETE FROM "expected_incomes" AS e
USING "expected_incomes" AS later
WHERE later."plan_id" = e."plan_id" AND later."month" > e."month";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP CONSTRAINT "expected_incomes_month_check";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP CONSTRAINT "expected_incomes_pkey";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP COLUMN "month";--> statement-breakpoint
ALTER TABLE "expected_incomes" ADD CONSTRAINT "expected_incomes_pkey" PRIMARY KEY("plan_id");
