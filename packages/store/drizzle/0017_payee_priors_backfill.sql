-- Gives each Payee recorded whole before 0012 and 0013 (a prior, or an inserted row) the values
-- those migrations gave the payees table's existing rows (renameOnImport true, categorization
-- history, no default category), so undo reads an old operation's Payee as a whole one (branch
-- review F7, re-check R2, post-close review F1). A key already recorded is kept. Only object rows
-- in a list of changes are touched: the write path records nothing else (re-check R3).
UPDATE "operations" AS o
SET "changes" = (
  SELECT jsonb_agg(
    CASE
      WHEN jsonb_typeof(c) <> 'object' OR c->>'type' IS DISTINCT FROM 'Payee' THEN c
      WHEN c->>'op' = 'insert' AND jsonb_typeof(c->'row') = 'object'
        THEN jsonb_set(c, '{row}', '{"renameOnImport": true, "categorization": "history", "defaultCategoryId": null}'::jsonb || (c->'row'))
      WHEN c->>'op' <> 'insert' AND jsonb_typeof(c->'prior') = 'object'
        THEN jsonb_set(c, '{prior}', '{"renameOnImport": true, "categorization": "history", "defaultCategoryId": null}'::jsonb || (c->'prior'))
      ELSE c
    END
    ORDER BY i
  )
  FROM jsonb_array_elements(o."changes") WITH ORDINALITY AS e(c, i)
)
WHERE jsonb_typeof(o."changes") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(o."changes") AS e(c)
    WHERE jsonb_typeof(c) = 'object' AND c->>'type' = 'Payee'
  );
