-- Gives each Payee prior recorded before 0012 and 0013 the values those migrations gave the
-- payees table's existing rows (renameOnImport true, categorization history), so undo reads an
-- old operation's prior as a whole Payee (branch review F7). A key already recorded is kept.
UPDATE "operations" AS o
SET "changes" = (
  SELECT jsonb_agg(
    CASE
      WHEN c->>'type' = 'Payee' AND c ? 'prior'
        THEN jsonb_set(
          c,
          '{prior}',
          '{"renameOnImport": true, "categorization": "history"}'::jsonb || (c->'prior')
        )
      ELSE c
    END
    ORDER BY i
  )
  FROM jsonb_array_elements(o."changes") WITH ORDINALITY AS e(c, i)
)
WHERE EXISTS (
  SELECT 1 FROM jsonb_array_elements(o."changes") AS e(c)
  WHERE c->>'type' = 'Payee'
    AND c ? 'prior'
    AND NOT (c->'prior' ? 'renameOnImport' AND c->'prior' ? 'categorization')
);
