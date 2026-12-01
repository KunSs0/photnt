PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS project (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  title TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS preset (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  spec_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS batch (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  name TEXT NOT NULL DEFAULT '未命名批次',
  prompt_template TEXT NOT NULL,
  specs_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  est_cost_usd REAL NOT NULL DEFAULT 0.0,
  spent_cost_usd REAL NOT NULL DEFAULT 0.0,
  cost_cap_usd REAL NOT NULL DEFAULT 5.0,
  pause_reason TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS asset (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES project(id),
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  thumb_path TEXT NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  imported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS edit (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES session(id) ON DELETE CASCADE,
  seq INTEGER,
  parent_edit_id TEXT REFERENCES edit(id) ON DELETE SET NULL,
  asset_id TEXT REFERENCES asset(id) ON DELETE SET NULL,
  input_asset_ids_json TEXT,
  batch_id TEXT REFERENCES batch(id) ON DELETE CASCADE,
  spec_id TEXT,
  prompt TEXT NOT NULL,
  mask_path TEXT,
  params_json TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS version (
  id TEXT PRIMARY KEY,
  edit_id TEXT NOT NULL UNIQUE REFERENCES edit(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  latency_ms INTEGER,
  cost_usd REAL,
  accepted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_kv (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_version_edit ON version(edit_id);
CREATE INDEX IF NOT EXISTS idx_edit_session ON edit(session_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_edit_parent ON edit(parent_edit_id);
CREATE INDEX IF NOT EXISTS idx_edit_asset ON edit(asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edit_batch ON edit(batch_id, status);
