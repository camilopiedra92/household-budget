CREATE TABLE "blocked_import_ids" (
	"plan_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"import_id" text NOT NULL,
	"blocked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "blocked_import_ids_pkey" PRIMARY KEY("account_id","import_id")
);
--> statement-breakpoint
CREATE TABLE "matched_partners" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"fields" jsonb NOT NULL,
	"entered_before" jsonb NOT NULL,
	CONSTRAINT "matched_partners_pkey" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "payee_rename_rules" (
	"id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"payee_id" uuid NOT NULL,
	"operator" text NOT NULL,
	"operand" text NOT NULL,
	"operand_key" text NOT NULL,
	CONSTRAINT "payee_rename_rules_pkey" PRIMARY KEY("id"),
	CONSTRAINT "payee_rename_rules_operator_check" CHECK ("operator" in ('is', 'contains'))
);
--> statement-breakpoint
ALTER TABLE "categories" DROP CONSTRAINT "categories_kind_check";--> statement-breakpoint
ALTER TABLE "payees" DROP CONSTRAINT "payees_kind_check";--> statement-breakpoint
DROP INDEX "categories_plan_id_kind_unique";--> statement-breakpoint
DROP INDEX "payees_plan_id_kind_unique";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "import_settings" jsonb;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "undoes" uuid;--> statement-breakpoint
-- Every existing payee renames on import (data-model Payee.renameOnImport); then drop the default
-- so the column matches the derived schema, as 0011 did.
ALTER TABLE "payees" ADD COLUMN "rename_on_import" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "payees" ALTER COLUMN "rename_on_import" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "import_id" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "import_payee_name" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "import_payee_name_original" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "matched_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "blocked_import_ids" ADD CONSTRAINT "blocked_import_ids_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocked_import_ids" ADD CONSTRAINT "blocked_import_ids_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matched_partners" ADD CONSTRAINT "matched_partners_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matched_partners" ADD CONSTRAINT "matched_partners_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payee_rename_rules" ADD CONSTRAINT "payee_rename_rules_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payee_rename_rules" ADD CONSTRAINT "payee_rename_rules_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "matched_partners_transaction_id_unique" ON "matched_partners" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payee_rename_rules_payee_id_operator_operand_key_unique" ON "payee_rename_rules" USING btree ("payee_id","operator","operand_key");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_account_id_import_id_unique" ON "transactions" USING btree ("account_id","import_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payees_plan_id_kind_unique" ON "payees" USING btree ("plan_id","kind") WHERE "kind" in ('startingBalance', 'reconciliationAdjustment', 'manualBalanceAdjustment');--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_kind_check" CHECK ("kind" in ('standard', 'readyToAssignInflow', 'uncategorized', 'creditCardPayment', 'creditCardInterest'));--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_kind_check" CHECK ("kind" in ('standard', 'startingBalance', 'reconciliationAdjustment', 'manualBalanceAdjustment'));--> statement-breakpoint
CREATE UNIQUE INDEX "categories_plan_id_kind_unique" ON "categories" USING btree ("plan_id","kind") WHERE "kind" in ('readyToAssignInflow', 'uncategorized', 'creditCardInterest');