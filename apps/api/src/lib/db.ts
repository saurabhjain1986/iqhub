import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.js';

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_members (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner','admin','qa_lead','member','viewer')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (team_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS team_access_requests (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')) DEFAULT 'pending',
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_integrations (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('browserstack','snyk','llm')),
      config_encrypted TEXT NOT NULL,
      public_meta_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL,
      UNIQUE (team_id, provider)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_environments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      is_production INTEGER NOT NULL DEFAULT 0,
      browserstack_local INTEGER NOT NULL DEFAULT 0,
      basic_auth_encrypted TEXT,
      extra_headers_encrypted TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_urls (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE (project_id, path)
    );

    CREATE TABLE IF NOT EXISTS test_runs (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      module TEXT NOT NULL CHECK (module IN ('content','visual','tag_audit','accessibility','security')),
      env_id TEXT NOT NULL REFERENCES project_environments(id) ON DELETE CASCADE,
      baseline_env_id TEXT REFERENCES project_environments(id) ON DELETE SET NULL,
      status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
      mode TEXT NOT NULL DEFAULT 'live',
      config_json TEXT NOT NULL DEFAULT '{}',
      summary_json TEXT NOT NULL DEFAULT '{}',
      external_ref_id TEXT,
      external_url TEXT,
      error_message TEXT,
      progress_current INTEGER NOT NULL DEFAULT 0,
      progress_total INTEGER NOT NULL DEFAULT 0,
      triggered_by TEXT NOT NULL REFERENCES users(id),
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS test_results (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      url_id TEXT REFERENCES project_urls(id) ON DELETE SET NULL,
      page_path TEXT NOT NULL,
      viewport_key TEXT NOT NULL DEFAULT 'desktop-1440',
      status TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'auto_passed',
      reviewer_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      data_json TEXT NOT NULL DEFAULT '{}',
      artifact_path TEXT,
      baseline_artifact_path TEXT,
      diff_artifact_path TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_baselines (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      url_id TEXT NOT NULL REFERENCES project_urls(id) ON DELETE CASCADE,
      env_id TEXT NOT NULL REFERENCES project_environments(id) ON DELETE CASCADE,
      snapshot_path TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '{}',
      promoted_by TEXT REFERENCES users(id),
      promoted_at TEXT NOT NULL,
      UNIQUE (project_id, url_id, env_id)
    );

    CREATE TABLE IF NOT EXISTS visual_baselines (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      url_id TEXT NOT NULL REFERENCES project_urls(id) ON DELETE CASCADE,
      env_id TEXT NOT NULL REFERENCES project_environments(id) ON DELETE CASCADE,
      viewport_key TEXT NOT NULL,
      image_path TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      promoted_by TEXT REFERENCES users(id),
      promoted_at TEXT NOT NULL,
      UNIQUE (project_id, url_id, env_id, viewport_key)
    );

    CREATE TABLE IF NOT EXISTS tag_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      vendor TEXT NOT NULL CHECK (vendor IN ('gtm','ga4','adobe','any')),
      event_name TEXT NOT NULL,
      url_pattern TEXT NOT NULL DEFAULT '*',
      required_params_json TEXT NOT NULL DEFAULT '[]',
      trigger_type TEXT NOT NULL DEFAULT 'page_load',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS snyk_targets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      env_id TEXT NOT NULL REFERENCES project_environments(id) ON DELETE CASCADE,
      external_target_id TEXT NOT NULL,
      provider_mode TEXT NOT NULL DEFAULT 'probely_api',
      scan_profile TEXT NOT NULL DEFAULT 'normal',
      target_url TEXT NOT NULL,
      last_scan_id TEXT,
      last_synced_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (project_id, env_id)
    );

    CREATE TABLE IF NOT EXISTS snyk_findings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      env_id TEXT NOT NULL REFERENCES project_environments(id) ON DELETE CASCADE,
      run_id TEXT REFERENCES test_runs(id) ON DELETE SET NULL,
      external_finding_id TEXT NOT NULL,
      title TEXT NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
      cvss REAL,
      cwe TEXT,
      owasp TEXT,
      affected_url TEXT NOT NULL,
      description TEXT NOT NULL,
      evidence TEXT NOT NULL DEFAULT '',
      remediation TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('open','fixed','accepted_risk','false_positive')) DEFAULT 'open',
      detected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (project_id, env_id, external_finding_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);
}

export function nowIso(): string {
  return new Date().toISOString();
}
