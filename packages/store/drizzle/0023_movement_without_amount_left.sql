ALTER TABLE "money_movements" DROP COLUMN "assigned_after";--> statement-breakpoint
-- Takes the same field from every movement the operation log recorded, manual ones included, so
-- undo finds each as it reads the movement now and does not refuse it as changed (feature 005,
-- research R3). Every other key and change is kept.
UPDATE "operations" AS o
SET "changes" = (
  SELECT jsonb_agg(
    CASE
      WHEN jsonb_typeof(c) = 'object' AND c->>'type' = 'MoneyMovement'
        THEN c #- '{row,assignedAfter}' #- '{prior,assignedAfter}'
      ELSE c
    END
    ORDER BY i
  )
  FROM jsonb_array_elements(o."changes") WITH ORDINALITY AS e(c, i)
)
WHERE jsonb_typeof(o."changes") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(o."changes") AS e(c)
    WHERE jsonb_typeof(c) = 'object' AND c->>'type' = 'MoneyMovement'
  );
