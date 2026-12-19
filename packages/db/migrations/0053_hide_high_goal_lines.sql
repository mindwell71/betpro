-- Goal over/under lines are now offered up to 4.5 only, and "Goal Line" markets are no longer offered.
-- Close those markets on matches that have not finished (the odds sync no longer creates them).
UPDATE "markets" m SET "open" = false
FROM "events" e
WHERE e."id" = m."event_id"
  AND e."status" IN ('scheduled', 'live', 'postponed')
  AND m."open" = true
  AND (
    m."key" ~ '^(over_under|over_under_1h|over_under_2h|home_total|away_total)_([5-9]|[0-9]{2})_5$'
    OR m."name" ILIKE '%goal line%'
    OR (m."key" ~ '^af_l?[0-9]+$' AND m."name" ~* '(over ?/ ?under|total).*\(more lines\)$' AND m."name" !~* '^result')
  );
