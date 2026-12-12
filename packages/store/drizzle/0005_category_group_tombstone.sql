-- Existing groups are live: backfill false, then drop the default so the column matches the
-- derived schema (no default; every insert names it).
ALTER TABLE "category_groups" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "category_groups" ALTER COLUMN "deleted" DROP DEFAULT;
