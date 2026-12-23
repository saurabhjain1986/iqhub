export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Team {
  id: string;
  name: string;
  slug: string;
  description: string;
  role: 'owner' | 'admin' | 'qa_lead' | 'member' | 'viewer';
  member_count: number;
  project_count: number;
  pending_requests: number;
}

export interface ProjectSummary {
  id: string;
  team_id: string;
  name: string;
  description: string;
  tags: string[];
  env_count: number;
  url_count: number;
  run_count: number;
  last_run_at: string | null;
}

export interface ProjectEnv {
  id: string;
  projectId: string;
  name: string;
  baseUrl: string;
  isProduction: boolean;
  browserstackLocal: boolean;
  hasBasicAuth: boolean;
  hasExtraHeaders: boolean;
}

export interface ProjectUrl {
  id: string;
  project_id: string;
  path: string;
  label: string;
  enabled: number;
}

export interface TestRun {
  id: string;
  project_id: string;
  module: 'content' | 'visual' | 'tag_audit' | 'accessibility' | 'security';
  env_id: string;
  env_name: string;
  baseline_env_id: string | null;
  baseline_env_name?: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  mode: string;
  summary: Record<string, any>;
  config?: Record<string, any>;
  external_ref_id?: string | null;
  external_url?: string | null;
  error_message?: string | null;
  progress_current: number;
  progress_total: number;
  triggered_by_name?: string;
  created_at: string;
  completed_at?: string | null;
}

export interface TestResult {
  id: string;
  run_id: string;
  url_id: string | null;
  page_path: string;
  viewport_key: string;
  status: string;
  review_status: string;
  reviewer_note: string;
  metrics: Record<string, any>;
  data: Record<string, any>;
  artifact_path: string | null;
  baseline_artifact_path: string | null;
  diff_artifact_path: string | null;
}

export interface SnykFinding {
  id: string;
  env_id: string;
  env_name: string;
  external_finding_id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  cvss: number | null;
  cwe: string | null;
  owasp: string | null;
  affected_url: string;
  description: string;
  evidence: string;
  remediation: string;
  status: 'open' | 'fixed' | 'accepted_risk' | 'false_positive';
  detected_at: string;
}
