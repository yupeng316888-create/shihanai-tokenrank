CREATE TABLE IF NOT EXISTS rank_member (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  display_name_normalized TEXT NOT NULL UNIQUE,
  manifesto TEXT NOT NULL DEFAULT '正在认真消耗 Token',
  secret_hash TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  goal_tokens INTEGER,
  goal_started_on TEXT,
  goal_ends_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collector_device (
  device_key TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES rank_member(id),
  client_version TEXT NOT NULL DEFAULT 'unknown',
  last_snapshot_seq INTEGER NOT NULL DEFAULT 0,
  last_snapshot_id TEXT,
  last_seen_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  synced_here INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS collector_device_member_idx ON collector_device(member_id, active);

CREATE TABLE IF NOT EXISTS token_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id TEXT NOT NULL REFERENCES rank_member(id),
  device_id TEXT NOT NULL,
  snapshot_seq INTEGER NOT NULL,
  snapshot_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  tool TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  client_version TEXT NOT NULL DEFAULT 'unknown',
  source TEXT NOT NULL DEFAULT 'collector',
  synced_at TEXT NOT NULL,
  UNIQUE(member_id, device_id, snapshot_seq, snapshot_id, report_date, tool, model)
);
CREATE INDEX IF NOT EXISTS token_report_snapshot_idx ON token_report(member_id, device_id, snapshot_seq, snapshot_id);
CREATE INDEX IF NOT EXISTS token_report_date_idx ON token_report(report_date);

CREATE TABLE IF NOT EXISTS member_usage_day (
  member_id TEXT NOT NULL REFERENCES rank_member(id),
  device_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  direct_tokens INTEGER NOT NULL DEFAULT 0,
  snapshot_seq INTEGER NOT NULL,
  last_synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(member_id, device_id, report_date)
);
CREATE INDEX IF NOT EXISTS member_usage_day_member_idx ON member_usage_day(member_id, report_date);

CREATE TABLE IF NOT EXISTS tr_profiles (
  member_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tr_posts (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  request_id TEXT NOT NULL,
  UNIQUE(member_id, request_id)
);
CREATE INDEX IF NOT EXISTS tr_posts_created ON tr_posts(hidden, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS tr_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES tr_posts(id),
  member_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  request_id TEXT NOT NULL,
  UNIQUE(member_id, request_id)
);
CREATE INDEX IF NOT EXISTS tr_comments_post ON tr_comments(post_id, hidden, created_at, id);

CREATE TABLE IF NOT EXISTS tr_follows (
  member_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  PRIMARY KEY(member_id, target_id)
);

CREATE TABLE IF NOT EXISTS tr_devices (
  member_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(member_id, device_id)
);

CREATE TABLE IF NOT EXISTS tr_reports (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  post_id TEXT NOT NULL REFERENCES tr_posts(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(member_id, post_id)
);
