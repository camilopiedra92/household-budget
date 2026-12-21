-- Existing payees are standard, except YNAB's own Starting Balance and Reconciliation Balance
-- Adjustment payees a migration carried by name (no transfer account; the first by id where a
-- plan has two of a name, as the unique index allows one). Then drop the default so the column
-- matches the derived schema (no default; every insert names it).
ALTER TABLE "payees" ADD COLUMN "kind" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
UPDATE "payees" SET "kind" = 'startingBalance' WHERE "id" IN (SELECT DISTINCT ON ("plan_id") "id" FROM "payees" WHERE "name" = 'Starting Balance' AND "transfer_account_id" IS NULL ORDER BY "plan_id", "id");--> statement-breakpoint
UPDATE "payees" SET "kind" = 'reconciliationAdjustment' WHERE "id" IN (SELECT DISTINCT ON ("plan_id") "id" FROM "payees" WHERE "name" = 'Reconciliation Balance Adjustment' AND "transfer_account_id" IS NULL ORDER BY "plan_id", "id");--> statement-breakpoint
ALTER TABLE "payees" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
CREATE UNIQUE INDEX "payees_plan_id_kind_unique" ON "payees" USING btree ("plan_id","kind") WHERE "kind" in ('startingBalance', 'reconciliationAdjustment');--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_kind_check" CHECK ("kind" in ('standard', 'startingBalance', 'reconciliationAdjustment'));
