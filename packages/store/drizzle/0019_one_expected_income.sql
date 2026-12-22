-- Each plan keeps the figure of its latest month, a future one included: the last its household
-- entered (feature 004, US2-AS3). Its recorded steps lose their month, so undo still finds the row
-- they left; those of other months keep it and match no row, so undo refuses them (research R12).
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
FROM (SELECT "plan_id", max("month") AS "month" FROM "expected_incomes" GROUP BY "plan_id") AS kept
WHERE o."plan_id" = kept."plan_id"
  AND o."changes" @> '[{"type": "ExpectedIncome"}]';--> statement-breakpoint
DELETE FROM "expected_incomes" AS e
USING "expected_incomes" AS later
WHERE later."plan_id" = e."plan_id" AND later."month" > e."month";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP CONSTRAINT "expected_incomes_month_check";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP CONSTRAINT "expected_incomes_pkey";--> statement-breakpoint
ALTER TABLE "expected_incomes" DROP COLUMN "month";--> statement-breakpoint
ALTER TABLE "expected_incomes" ADD CONSTRAINT "expected_incomes_pkey" PRIMARY KEY("plan_id");
