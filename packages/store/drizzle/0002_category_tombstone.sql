-- Existing rows get false; the default is then dropped so the column matches the ontology
-- (every insert states `deleted`). Hand-edited from drizzle-kit's output, which would fail on
-- a table that already holds rows.
ALTER TABLE "categories" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "deleted" DROP DEFAULT;
