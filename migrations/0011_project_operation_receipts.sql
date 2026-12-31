-- Durable immutable retry identity for project creation and bulk state edits.
CREATE TABLE project_operation_receipts (
  operation_id TEXT PRIMARY KEY NOT NULL,
  fingerprint TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  created_at INTEGER NOT NULL
);
