CREATE TABLE "accounts" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"closed" boolean NOT NULL,
	"note" text,
	"last_reconciled_at" timestamp with time zone,
	"loan_details" jsonb,
	CONSTRAINT "accounts_pkey" PRIMARY KEY("id"),
	CONSTRAINT "accounts_type_check" CHECK ("type" in ('checking', 'savings', 'cash', 'creditCard', 'lineOfCredit', 'otherAsset', 'otherLiability', 'mortgage', 'autoLoan', 'studentLoan', 'personalLoan', 'medicalDebt', 'otherDebt'))
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"plan_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "assignments_pkey" PRIMARY KEY("plan_id","category_id","month"),
	CONSTRAINT "assignments_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hidden" boolean NOT NULL,
	"sort_order" integer NOT NULL,
	"kind" text NOT NULL,
	"linked_account_id" uuid,
	"note" text,
	CONSTRAINT "categories_pkey" PRIMARY KEY("id"),
	CONSTRAINT "categories_kind_check" CHECK ("kind" in ('standard', 'readyToAssignInflow', 'uncategorized', 'creditCardPayment'))
);
--> statement-breakpoint
CREATE TABLE "category_groups" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hidden" boolean NOT NULL,
	"sort_order" integer NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "category_groups_pkey" PRIMARY KEY("id"),
	CONSTRAINT "category_groups_kind_check" CHECK ("kind" in ('standard', 'internal', 'creditCardPayments'))
);
--> statement-breakpoint
CREATE TABLE "migration_sources" (
	"plan_id" uuid NOT NULL,
	"ynab_plan_id" uuid NOT NULL,
	"server_knowledge" integer NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL,
	CONSTRAINT "migration_sources_pkey" PRIMARY KEY("plan_id")
);
--> statement-breakpoint
CREATE TABLE "money_movement_groups" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"month" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone NOT NULL,
	"performed_by" text,
	CONSTRAINT "money_movement_groups_pkey" PRIMARY KEY("id"),
	CONSTRAINT "money_movement_groups_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "money_movements" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"month" text NOT NULL,
	"from_category_id" uuid,
	"to_category_id" uuid,
	"amount" bigint NOT NULL,
	"moved_at" timestamp with time zone NOT NULL,
	"note" text,
	"group_id" uuid,
	"performed_by" text,
	"source" text NOT NULL,
	CONSTRAINT "money_movements_pkey" PRIMARY KEY("id"),
	CONSTRAINT "money_movements_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "money_movements_source_check" CHECK ("source" in ('manual_assign', 'manual_movement', 'category_deletion', 'migration', 'auto_assign_underfunded', 'auto_assign_goal_target', 'auto_assign_due_date', 'auto_assign_upcoming', 'auto_assign_assigned_last_month', 'auto_assign_spent_last_month', 'auto_assign_paid_last_month', 'auto_assign_average_assigned', 'auto_assign_average_spent', 'auto_assign_average_paid', 'auto_assign_set_to_zero', 'auto_assign_remove_surplus', 'auto_assign_reset'))
);
--> statement-breakpoint
CREATE TABLE "month_notes" (
	"plan_id" uuid NOT NULL,
	"month" text NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "month_notes_pkey" PRIMARY KEY("plan_id","month"),
	CONSTRAINT "month_notes_month_check" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "operations" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"input" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	CONSTRAINT "operations_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "payees" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"transfer_account_id" uuid,
	"hidden" boolean NOT NULL,
	CONSTRAINT "payees_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "persons" (
	"id" uuid NOT NULL,
	"display_name" text NOT NULL,
	CONSTRAINT "persons_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "plan_members" (
	"plan_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	CONSTRAINT "plan_members_pkey" PRIMARY KEY("plan_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"currency_decimals" integer NOT NULL,
	"currency_format" jsonb NOT NULL,
	"date_format" text NOT NULL,
	"flag_names" jsonb NOT NULL,
	"time_zone" text NOT NULL,
	"first_month" text NOT NULL,
	CONSTRAINT "plans_pkey" PRIMARY KEY("id"),
	CONSTRAINT "plans_first_month_check" CHECK ("first_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "subtransactions" (
	"id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"category_id" uuid,
	"transfer_account_id" uuid,
	"transfer_transaction_id" uuid,
	"payee_id" uuid,
	"memo" text,
	CONSTRAINT "subtransactions_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount" bigint NOT NULL,
	"payee_id" uuid,
	"category_id" uuid,
	"transfer_account_id" uuid,
	"transfer_transaction_id" uuid,
	"memo" text,
	"cleared" text NOT NULL,
	"approved" boolean NOT NULL,
	"debt_transaction_type" text,
	"flag_color" text,
	CONSTRAINT "transactions_pkey" PRIMARY KEY("id"),
	CONSTRAINT "transactions_cleared_check" CHECK ("cleared" in ('uncleared', 'cleared', 'reconciled')),
	CONSTRAINT "transactions_debt_transaction_type_check" CHECK ("debt_transaction_type" in ('payment', 'refund', 'fee', 'interest', 'escrow', 'balanceAdjustment', 'credit', 'charge')),
	CONSTRAINT "transactions_flag_color_check" CHECK ("flag_color" in ('red', 'orange', 'yellow', 'green', 'blue', 'purple'))
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."category_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_linked_account_id_fkey" FOREIGN KEY ("linked_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_groups" ADD CONSTRAINT "category_groups_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_sources" ADD CONSTRAINT "migration_sources_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movement_groups" ADD CONSTRAINT "money_movement_groups_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_from_category_id_fkey" FOREIGN KEY ("from_category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_to_category_id_fkey" FOREIGN KEY ("to_category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_movements" ADD CONSTRAINT "money_movements_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."money_movement_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_notes" ADD CONSTRAINT "month_notes_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operations" ADD CONSTRAINT "operations_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_members" ADD CONSTRAINT "plan_members_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_members" ADD CONSTRAINT "plan_members_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."persons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtransactions" ADD CONSTRAINT "subtransactions_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtransactions" ADD CONSTRAINT "subtransactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtransactions" ADD CONSTRAINT "subtransactions_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtransactions" ADD CONSTRAINT "subtransactions_transfer_transaction_id_fkey" FOREIGN KEY ("transfer_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtransactions" ADD CONSTRAINT "subtransactions_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_transaction_id_fkey" FOREIGN KEY ("transfer_transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_plan_id_name_unique" ON "accounts" USING btree ("plan_id","name") WHERE "closed" in (false);--> statement-breakpoint
CREATE UNIQUE INDEX "categories_plan_id_kind_unique" ON "categories" USING btree ("plan_id","kind") WHERE "kind" in ('readyToAssignInflow', 'uncategorized');--> statement-breakpoint
CREATE UNIQUE INDEX "categories_linked_account_id_unique" ON "categories" USING btree ("linked_account_id") WHERE "kind" in ('creditCardPayment');