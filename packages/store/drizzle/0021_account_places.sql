CREATE TABLE "account_places" (
	"account_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"star_order" integer,
	CONSTRAINT "account_places_pkey" PRIMARY KEY("account_id")
);
--> statement-breakpoint
ALTER TABLE "account_places" ADD CONSTRAINT "account_places_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_places" ADD CONSTRAINT "account_places_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Every account's first place: by name, then id, within its section, no better order being stored
-- (feature 004, FR-016). None is starred.
INSERT INTO "account_places" ("account_id", "plan_id", "sort_order")
SELECT "id", "plan_id", row_number() OVER (
  PARTITION BY "plan_id", CASE
    WHEN "type" IN ('checking', 'savings', 'cash') THEN 'cash'
    WHEN "type" IN ('creditCard', 'lineOfCredit') THEN 'credit'
    WHEN "type" IN ('otherAsset', 'otherLiability') THEN 'tracking'
    ELSE 'loans'
  END
  ORDER BY lower("name"), "id"
) - 1
FROM "accounts";--> statement-breakpoint
-- An account created or deleted before places existed is undone and redone with one (research R12):
-- after each recorded insert of an Account, its place; before each recorded deletion, that place's
-- deletion. The place is the live one, or 0 when the account is gone, the same in every step of one
-- account, as undo compares it. Every other change stays as it was.
UPDATE "operations" AS o
SET "changes" = (
  SELECT jsonb_agg(x."change" ORDER BY e.i, x."n")
  FROM jsonb_array_elements(o."changes") WITH ORDINALITY AS e(c, i)
  CROSS JOIN LATERAL (
    SELECT 1 AS "n", c AS "change"
    UNION ALL
    SELECT 2, jsonb_build_object('op', 'insert', 'type', 'AccountPlace', 'row', jsonb_build_object(
      'accountId', c->'row'->'id',
      'planId', c->'row'->'planId',
      'sortOrder', COALESCE((
        SELECT p."sort_order" FROM "account_places" AS p
        WHERE p."account_id"::text = c->'row'->>'id'
      ), 0),
      'starOrder', NULL
    ))
    WHERE c->>'type' = 'Account' AND c->>'op' = 'insert'
    UNION ALL
    SELECT 0, jsonb_build_object(
      'op', 'delete',
      'type', 'AccountPlace',
      'key', jsonb_build_object('accountId', c->'prior'->'id'),
      'prior', jsonb_build_object(
        'accountId', c->'prior'->'id',
        'planId', c->'prior'->'planId',
        'sortOrder', COALESCE((
          SELECT p."sort_order" FROM "account_places" AS p
          WHERE p."account_id"::text = c->'prior'->>'id'
        ), 0),
        'starOrder', NULL
      )
    )
    WHERE c->>'type' = 'Account' AND c->>'op' = 'delete'
  ) AS x
)
WHERE o."changes" @> '[{"type": "Account", "op": "insert"}]'
  OR o."changes" @> '[{"type": "Account", "op": "delete"}]';
