CREATE TABLE "scheduled_subtransactions" (
	"id" uuid NOT NULL,
	"scheduled_transaction_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"category_id" uuid,
	"transfer_account_id" uuid,
	"payee_id" uuid,
	"memo" text,
	CONSTRAINT "scheduled_subtransactions_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "scheduled_transactions" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"frequency" text NOT NULL,
	"date_first" date NOT NULL,
	"date_next" date NOT NULL,
	"amount" bigint NOT NULL,
	"payee_id" uuid,
	"category_id" uuid,
	"transfer_account_id" uuid,
	"memo" text,
	"flag_color" text,
	CONSTRAINT "scheduled_transactions_pkey" PRIMARY KEY("id"),
	CONSTRAINT "scheduled_transactions_frequency_check" CHECK ("frequency" in ('never', 'daily', 'weekly', 'everyOtherWeek', 'twiceAMonth', 'every4Weeks', 'monthly', 'everyOtherMonth', 'every3Months', 'every4Months', 'twiceAYear', 'yearly', 'everyOtherYear')),
	CONSTRAINT "scheduled_transactions_flag_color_check" CHECK ("flag_color" in ('red', 'orange', 'yellow', 'green', 'blue', 'purple'))
);
--> statement-breakpoint
ALTER TABLE "scheduled_subtransactions" ADD CONSTRAINT "scheduled_subtransactions_scheduled_transaction_id_fkey" FOREIGN KEY ("scheduled_transaction_id") REFERENCES "public"."scheduled_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_subtransactions" ADD CONSTRAINT "scheduled_subtransactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_subtransactions" ADD CONSTRAINT "scheduled_subtransactions_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_subtransactions" ADD CONSTRAINT "scheduled_subtransactions_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_transactions" ADD CONSTRAINT "scheduled_transactions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_transactions" ADD CONSTRAINT "scheduled_transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_transactions" ADD CONSTRAINT "scheduled_transactions_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_transactions" ADD CONSTRAINT "scheduled_transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_transactions" ADD CONSTRAINT "scheduled_transactions_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;