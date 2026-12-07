-- Private developer request diagnostics. Logs are pruned to 30 days by the Worker.
CREATE TABLE IF NOT EXISTS request_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip_address TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  device_type TEXT NOT NULL DEFAULT 'Other',
  browser TEXT NOT NULL DEFAULT 'Other',
  operating_system TEXT NOT NULL DEFAULT 'Other',
  user_agent TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  request_id TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS dev_login_attempts (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  first_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_request_logs_time ON request_logs(requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_logs_status ON request_logs(status_code, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_request_logs_ip ON request_logs(ip_address, requested_at DESC);
