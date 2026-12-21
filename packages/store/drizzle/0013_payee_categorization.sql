ALTER TABLE "payees" ADD COLUMN "categorization" text DEFAULT 'history' NOT NULL;--> statement-breakpoint
ALTER TABLE "payees" ALTER COLUMN "categorization" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "payees" ADD COLUMN "default_category_id" uuid;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_default_category_id_fkey" FOREIGN KEY ("default_category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_categorization_check" CHECK ("categorization" in ('history', 'chosen', 'off'));