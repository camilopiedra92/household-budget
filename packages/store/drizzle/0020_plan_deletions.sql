CREATE TABLE "plan_deletions" (
	"plan_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plan_deletions_pkey" PRIMARY KEY("plan_id")
);
--> statement-breakpoint
ALTER TABLE "plan_deletions" ADD CONSTRAINT "plan_deletions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;