-- Undo once closed a month its step had opened, and hid from every figure what another step had
-- assigned there; now it leaves the month open (feature 005, research R6). Each plan takes back
-- the furthest month its operations ever opened: the log holds it, as an update or the row before.
UPDATE "plans" AS p
SET "last_month" = opened."month"
FROM (
  SELECT o."plan_id", max(m #>> '{}') AS "month"
  FROM "operations" AS o
  CROSS JOIN LATERAL jsonb_path_query(o."changes", '$[*] ? (@.type == "Plan" && @.op == "update").*.lastMonth') AS m
  GROUP BY o."plan_id"
) AS opened
WHERE opened."plan_id" = p."id" AND opened."month" > p."last_month";
