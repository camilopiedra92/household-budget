-- Only an undo could have stored two: name the loan and stop, rather than choose one (research R3).
DO $$
DECLARE loan uuid;
BEGIN
  SELECT "linked_account_id" INTO loan FROM "categories"
    WHERE "kind" = 'standard' AND NOT "deleted" AND "linked_account_id" IS NOT NULL
    GROUP BY "linked_account_id" HAVING count(*) > 1 LIMIT 1;
  IF loan IS NOT NULL THEN
    RAISE EXCEPTION 'Loan % has more than one paired category: delete all but one, then upgrade', loan;
  END IF;
END $$;--> statement-breakpoint
DROP INDEX "categories_linked_account_id_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "categories_linked_account_id_unique" ON "categories" USING btree ("linked_account_id") WHERE "kind" in ('creditCardPayment', 'standard') and "deleted" in (false);