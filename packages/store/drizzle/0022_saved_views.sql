CREATE TABLE "preset_view_places" (
	"plan_id" uuid NOT NULL,
	"preset" text NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "preset_view_places_pkey" PRIMARY KEY("plan_id","preset"),
	CONSTRAINT "preset_view_places_preset_check" CHECK ("preset" in ('underfunded', 'overfunded', 'moneyAvailable', 'snoozed'))
);
--> statement-breakpoint
CREATE TABLE "saved_view_categories" (
	"view_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	CONSTRAINT "saved_view_categories_pkey" PRIMARY KEY("view_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "saved_view_places" (
	"view_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "saved_view_places_pkey" PRIMARY KEY("view_id")
);
--> statement-breakpoint
CREATE TABLE "saved_views" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	CONSTRAINT "saved_views_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
ALTER TABLE "preset_view_places" ADD CONSTRAINT "preset_view_places_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view_categories" ADD CONSTRAINT "saved_view_categories_view_id_fkey" FOREIGN KEY ("view_id") REFERENCES "public"."saved_views"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view_categories" ADD CONSTRAINT "saved_view_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view_categories" ADD CONSTRAINT "saved_view_categories_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view_places" ADD CONSTRAINT "saved_view_places_view_id_fkey" FOREIGN KEY ("view_id") REFERENCES "public"."saved_views"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view_places" ADD CONSTRAINT "saved_view_places_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_views_plan_id_name_key_unique" ON "saved_views" USING btree ("plan_id","name_key");--> statement-breakpoint
-- Every plan lists the four presets that can move as a new plan does (feature 004, research R7).
INSERT INTO "preset_view_places" ("plan_id", "preset", "sort_order")
SELECT "id", v."preset", v."sort_order"
FROM "plans"
CROSS JOIN (
  VALUES ('underfunded', 0), ('overfunded', 1), ('moneyAvailable', 2), ('snoozed', 3)
) AS v("preset", "sort_order");
