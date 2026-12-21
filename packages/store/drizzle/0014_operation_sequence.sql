ALTER TABLE "operations" ADD COLUMN "sequence" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "operations_plan_id_sequence_unique" ON "operations" USING btree ("plan_id","sequence");