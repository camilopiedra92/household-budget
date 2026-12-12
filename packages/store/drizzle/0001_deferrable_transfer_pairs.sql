-- Transfer pairs reference each other (FR-015, FR-016): both rows of a pair are written in
-- one transaction, so these two foreign keys are checked at commit, not per statement.
-- drizzle-kit cannot declare DEFERRABLE, hence this hand-written migration; it does not
-- track deferrability, so later generated diffs leave it alone.
ALTER TABLE "transactions" ALTER CONSTRAINT "transactions_transfer_transaction_id_fkey" DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "subtransactions" ALTER CONSTRAINT "subtransactions_transfer_transaction_id_fkey" DEFERRABLE INITIALLY DEFERRED;
