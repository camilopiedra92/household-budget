CREATE TABLE "expected_incomes" (
	"plan_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "expected_incomes_pkey" PRIMARY KEY("plan_id","month"),
	CONSTRAINT "expected_incomes_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "target_snoozes" (
	"plan_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"month" text NOT NULL,
	"snoozed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "target_snoozes_pkey" PRIMARY KEY("category_id","month"),
	CONSTRAINT "target_snoozes_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "targets" (
	"category_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"cadence" integer,
	"cadence_frequency" integer,
	"day" integer,
	"due_date" date,
	"whole_amount" boolean NOT NULL,
	"created_month" text NOT NULL,
	CONSTRAINT "targets_pkey" PRIMARY KEY("category_id"),
	CONSTRAINT "targets_kind_check" CHECK ("kind" in ('neededForSpending', 'targetBalance', 'targetBalanceByDate', 'monthlySavings', 'debtPayment')),
	CONSTRAINT "targets_created_month_check" CHECK ("created_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "expected_incomes" ADD CONSTRAINT "expected_incomes_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_snoozes" ADD CONSTRAINT "target_snoozes_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_snoozes" ADD CONSTRAINT "target_snoozes_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "targets" ADD CONSTRAINT "targets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "targets" ADD CONSTRAINT "targets_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;