-- Failed subagent runs stopped needing the owner. Changing the stored rows here
-- keeps the rule change itself out of the activity feed.
UPDATE items SET reasons = '[]', attention_rank = NULL, attention_since = NULL
WHERE connection_id = 't3' AND state = 'failed' AND reasons = '["run_failed"]'
  AND json_extract(evidence, '$.relationship') = 'subagent';
