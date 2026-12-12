-- An existing plan's last month is the furthest month it has assigned or moved money in, or its
-- first month (register YR-36); then the column matches the derived schema (NOT NULL, checked).
-- A migrated plan's next run carries YNAB's own last_month over it.
ALTER TABLE "plans" ADD COLUMN "last_month" text;--> statement-breakpoint
UPDATE "plans" SET "last_month" = GREATEST(
  "first_month",
  (SELECT max("month") FROM "assignments" WHERE "assignments"."plan_id" = "plans"."id"),
  (SELECT max("month") FROM "money_movements" WHERE "money_movements"."plan_id" = "plans"."id")
);--> statement-breakpoint
ALTER TABLE "plans" ALTER COLUMN "last_month" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_last_month_check" CHECK ("last_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
