import { db, nowIso } from '../lib/db.js';
import { decryptJson, randomId } from '../lib/crypto.js';
import { EnvAuthConfig } from '../lib/browser.js';
import { emitRunUpdate } from '../lib/events.js';

export interface SnykIntegrationConfig {
  providerMode?: 'probely_api' | 'snyk_rest';
  apiToken?: string;
  baseUrl?: string;
  orgId?: string;
  region?: 'US' | 'US-02' | 'EU' | 'AU';
}

const REGION_HOSTS: Record<string, string> = {
  US: 'https://api.snyk.io',
  'US-02': 'https://api.us.snyk.io',
  EU: 'https://api.eu.snyk.io',
  AU: 'https://api.au.snyk.io',
};

export function getTeamSnykConfig(teamId: string): SnykIntegrationConfig | null {
  const row = db
    .prepare("SELECT config_encrypted FROM team_integrations WHERE team_id = ? AND provider = 'snyk'")
    .get(teamId) as { config_encrypted: string } | undefined;
  if (!row) return null;
  return decryptJson<SnykIntegrationConfig>(row.config_encrypted);
}

interface SimulatedFinding {
  external_finding_id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  cvss: number;
  cwe: string;
  owasp: string;
  affected_url: string;
  description: string;
  evidence: string;
  remediation: string;
}

function buildSimulatedFindings(baseUrl: string, profile: string): SimulatedFinding[] {
  const clean = baseUrl.replace(/\/+$/, '');
  const base: SimulatedFinding[] = [
    {
      external_finding_id: 'snyk-sim-csp-01',
      title: 'Missing Content-Security-Policy (CSP) Header',
      severity: 'medium',
      cvss: 5.3,
      cwe: 'CWE-693',
      owasp: 'A05:2021 - Security Misconfiguration',
      affected_url: `${clean}/`,
      description: 'The response does not include a Content-Security-Policy header, increasing exposure to cross-site scripting (XSS) and data injection attacks.',
      evidence: 'HTTP/1.1 200 OK — header "Content-Security-Policy" absent',
      remediation: "Add a strict Content-Security-Policy header such as default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'.",
    },
    {
      external_finding_id: 'snyk-sim-cookie-02',
      title: 'Cookie Missing SameSite or Secure Flag',
      severity: 'low',
      cvss: 3.7,
      cwe: 'CWE-614',
      owasp: 'A02:2021 - Cryptographic Failures',
      affected_url: `${clean}/login`,
      description: 'A session or tracking cookie was observed without explicit SameSite=Lax/Strict or Secure attributes.',
      evidence: 'Set-Cookie: iq_pref=dark; Path=/',
      remediation: 'Mark all cookies carrying session or preference state with Secure; HttpOnly; SameSite=Lax.',
    },
    {
      external_finding_id: 'snyk-sim-hsts-03',
      title: 'Strict-Transport-Security Header Not Enforced',
      severity: 'info',
      cvss: 0.0,
      cwe: 'CWE-319',
      owasp: 'A05:2021 - Security Misconfiguration',
      affected_url: `${clean}/`,
      description: 'HSTS header is missing on responses, allowing potential protocol downgrade attempts on initial HTTP connections.',
      evidence: 'Header "Strict-Transport-Security" not present in response.',
      remediation: 'Return Strict-Transport-Security: max-age=31536000; includeSubDomains over HTTPS.',
    },
  ];
  if (profile === 'full' || profile === 'lightning') {
    base.unshift({
      external_finding_id: 'snyk-sim-xss-04',
      title: 'Reflected Parameter Encoding Gap (Search Input)',
      severity: 'high',
      cvss: 7.4,
      cwe: 'CWE-79',
      owasp: 'A03:2021 - Injection',
      affected_url: `${clean}/products?q=test`,
      description: 'A query parameter echoed into HTML context lacked strict contextual output encoding in the active scan probe.',
      evidence: 'GET /products?q=<iq_probe> -> echoed unescaped inside result summary.',
      remediation: 'HTML-encode untrusted input before rendering and enforce strict framework escaping.',
    });
  }
  return base;
}

async function triggerLiveProbelyScan(
  creds: SnykIntegrationConfig,
  targetId: string,
  scanProfile: string
): Promise<{ scanId: string; externalUrl?: string; findings?: SimulatedFinding[] }> {
  const host = (creds.baseUrl || 'https://api.probely.com').replace(/\/+$/, '');
  const res = await fetch(`${host}/targets/${encodeURIComponent(targetId)}/scans/start/`, {
    method: 'POST',
    headers: {
      Authorization: `JWT ${creds.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ scan_profile: scanProfile }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Snyk API & Web scan trigger failed (${res.status}): ${txt.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id?: string };
  return {
    scanId: data.id || `scan_${Date.now()}`,
    externalUrl: `https://plus.probely.app/targets/${targetId}/scans`,
  };
}

export async function runSecurityEngine(params: {
  runId: string;
  teamId: string;
  projectId: string;
  env: EnvAuthConfig;
  config: { scanProfile?: 'passive' | 'lightning' | 'full'; targetId?: string; confirmProdActive?: boolean };
}): Promise<{ summary: Record<string, unknown>; mode: string; externalRefId?: string; externalUrl?: string }> {
  const { runId, teamId, projectId, env, config } = params;
  const profile = config.scanProfile || 'passive';

  // Enforce production safety guardrail
  if (env.is_production === 1 && profile === 'full' && !config.confirmProdActive) {
    throw new Error('Production safety guardrail: Full/active DAST scans on Production require explicit Admin confirmation.');
  }

  const creds = getTeamSnykConfig(teamId);
  const targetRow = db
    .prepare('SELECT * FROM snyk_targets WHERE project_id = ? AND env_id = ?')
    .get(projectId, env.id) as { id: string; external_target_id: string; provider_mode: string; target_url: string } | undefined;

  const targetId = config.targetId || targetRow?.external_target_id || `tgt_${env.id.slice(-8)}`;
  const hasLiveCreds = Boolean(creds?.apiToken);

  emitRunUpdate({
    runId,
    projectId,
    teamId,
    module: 'security',
    status: 'running',
    progressCurrent: 0,
    progressTotal: 3,
    message: hasLiveCreds ? `Triggering Snyk DAST scan on target ${targetId}` : `Running simulated Snyk DAST preview (${profile})`,
  });

  if (hasLiveCreds && creds?.providerMode === 'probely_api' && targetRow?.external_target_id) {
    const live = await triggerLiveProbelyScan(creds, targetId, profile);
    db.prepare('UPDATE snyk_targets SET last_scan_id = ?, last_synced_at = ? WHERE project_id = ? AND env_id = ?').run(
      live.scanId,
      nowIso(),
      projectId,
      env.id
    );
    return {
      mode: 'snyk_live',
      externalRefId: live.scanId,
      externalUrl: live.externalUrl,
      summary: {
        targetId,
        scanProfile: profile,
        provider: 'Snyk API & Web (Probely REST)',
        state: 'dispatched',
        message: 'Live scan dispatched to Snyk API & Web. Findings will sync automatically via webhook or Refresh Sync.',
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        info: 0,
        totalFindings: 0,
      },
    };
  }

  if (hasLiveCreds && creds?.providerMode === 'snyk_rest') {
    const host = (creds.baseUrl || REGION_HOSTS[creds.region || 'US'] || 'https://api.snyk.io').replace(/\/+$/, '');
    const orgId = creds.orgId || '';
    // Validate connectivity against Snyk REST API
    const probeRes = await fetch(`${host}/rest/orgs/${encodeURIComponent(orgId)}/projects?version=2024-10-15&limit=5`, {
      headers: { Authorization: `token ${creds.apiToken}` },
    }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) } as Response));

    if (!probeRes.ok) {
      throw new Error(`Snyk REST API connection failed (${probeRes.status}). Verify Org ID, region, and service account token.`);
    }
    return {
      mode: 'snyk_live',
      externalRefId: `snyk_rest_${Date.now()}`,
      externalUrl: 'https://app.snyk.io/',
      summary: {
        targetId,
        scanProfile: profile,
        provider: `Snyk Regional REST (${creds.region || 'US'})`,
        state: 'connected',
        message: 'Connected to Snyk Org API. Configure target webhook or Snyk API & Web target ID for active DAST scan dispatch.',
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        info: 0,
        totalFindings: 0,
      },
    };
  }

  // Sandbox / Simulation mode (explicitly labeled) when no Snyk token is configured yet
  await new Promise((r) => setTimeout(r, 900));
  db.prepare('UPDATE test_runs SET progress_current = 1 WHERE id = ?').run(runId);
  await new Promise((r) => setTimeout(r, 700));
  db.prepare('UPDATE test_runs SET progress_current = 2 WHERE id = ?').run(runId);

  const findings = buildSimulatedFindings(env.base_url, profile);
  const now = nowIso();
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };

  for (const f of findings) {
    counts[f.severity]++;
    db.prepare(
      `INSERT INTO snyk_findings
        (id, project_id, env_id, run_id, external_finding_id, title, severity, cvss, cwe, owasp, affected_url, description, evidence, remediation, status, detected_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
       ON CONFLICT(project_id, env_id, external_finding_id) DO UPDATE SET
         run_id = excluded.run_id, updated_at = excluded.updated_at`
    ).run(
      randomId('fnd'),
      projectId,
      env.id,
      runId,
      f.external_finding_id,
      f.title,
      f.severity,
      f.cvss,
      f.cwe,
      f.owasp,
      f.affected_url,
      f.description,
      f.evidence,
      f.remediation,
      now,
      now
    );
  }

  db.prepare(
    `INSERT INTO snyk_targets (id, project_id, env_id, external_target_id, provider_mode, scan_profile, target_url, last_scan_id, last_synced_at, created_at)
     VALUES (?, ?, ?, ?, 'simulated', ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, env_id) DO UPDATE SET
       last_scan_id = excluded.last_scan_id, scan_profile = excluded.scan_profile, last_synced_at = excluded.last_synced_at`
  ).run(randomId('stgt'), projectId, env.id, targetId, profile, env.base_url, `sim_${runId.slice(-8)}`, now, now);

  db.prepare('UPDATE test_runs SET progress_current = 3 WHERE id = ?').run(runId);

  return {
    mode: 'simulated',
    externalRefId: `sim_${runId.slice(-8)}`,
    summary: {
      targetId,
      scanProfile: profile,
      provider: 'Simulated Preview (No Snyk API token configured)',
      state: 'completed',
      ...counts,
      totalFindings: findings.length,
    },
  };
}
