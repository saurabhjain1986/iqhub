import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db, nowIso } from '../lib/db.js';
import { encryptJson, randomId } from '../lib/crypto.js';
import { getMembership, hasRole, logAudit, requireAuth } from '../lib/auth.js';
import { validateTargetUrl } from '../lib/config.js';

const envInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(40),
  baseUrl: z.string().min(4).max(300),
  isProduction: z.boolean().optional().default(false),
  browserstackLocal: z.boolean().optional().default(false),
  basicAuthUsername: z.string().optional(),
  basicAuthPassword: z.string().optional(),
  clearBasicAuth: z.boolean().optional(),
  extraHeadersJson: z.string().optional(),
});

const urlInputSchema = z.object({
  path: z.string().min(1).max(500),
  label: z.string().max(120).optional().default(''),
  enabled: z.boolean().optional().default(true),
});

const createProjectSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional().default(''),
  tags: z.array(z.string()).optional().default([]),
  environments: z.array(envInputSchema).optional().default([]),
  urls: z.array(urlInputSchema).optional().default([]),
});

function formatEnvRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    baseUrl: row.base_url,
    isProduction: Boolean(row.is_production),
    browserstackLocal: Boolean(row.browserstack_local),
    hasBasicAuth: Boolean(row.basic_auth_encrypted),
    hasExtraHeaders: Boolean(row.extra_headers_encrypted),
    sortOrder: row.sort_order,
  };
}

function assertProjectAccess(projectId: string, userId: string, minRole?: 'member' | 'qa_lead' | 'admin') {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
    | { id: string; team_id: string; name: string; description: string; tags_json: string; settings_json: string; created_at: string; updated_at: string }
    | undefined;
  if (!project) return { ok: false as const, error: 'Project not found', code: 404 as const };
  const membership = getMembership(project.team_id, userId);
  if (!membership) return { ok: false as const, error: 'You do not have access to this project', code: 403 as const };
  if (minRole && !hasRole(membership, minRole)) {
    return { ok: false as const, error: `Requires ${minRole} role or higher`, code: 403 as const };
  }
  return { ok: true as const, project, membership };
}

function normalizeUrlPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const u = new URL(trimmed);
      return `${u.pathname}${u.search}` || '/';
    }
  } catch {
    // treat as path
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export async function projectRoutes(app: FastifyInstance): Promise<void> {
  // List projects for a team (STRICT team scoping)
  app.get('/api/teams/:teamId/projects', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!membership) return reply.code(403).send({ error: 'Access denied to this team' });

    const projects = db
      .prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM project_environments e WHERE e.project_id = p.id) AS env_count,
                (SELECT COUNT(*) FROM project_urls u WHERE u.project_id = p.id AND u.enabled = 1) AS url_count,
                (SELECT COUNT(*) FROM test_runs r WHERE r.project_id = p.id) AS run_count,
                (SELECT MAX(created_at) FROM test_runs r WHERE r.project_id = p.id) AS last_run_at
         FROM projects p
         WHERE p.team_id = ?
         ORDER BY p.updated_at DESC`
      )
      .all(teamId) as Array<Record<string, unknown>>;

    return {
      projects: projects.map((p) => ({
        ...p,
        tags: JSON.parse(String(p.tags_json || '[]')),
        settings: JSON.parse(String(p.settings_json || '{}')),
      })),
    };
  });

  // Create project
  app.post('/api/teams/:teamId/projects', { preHandler: requireAuth }, async (req, reply) => {
    const { teamId } = req.params as { teamId: string };
    const membership = getMembership(teamId, req.authUser!.id);
    if (!hasRole(membership, 'member')) {
      return reply.code(403).send({ error: 'Member role required to create projects' });
    }
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid project data' });
    }

    for (const env of parsed.data.environments) {
      const check = validateTargetUrl(env.baseUrl);
      if (!check.ok) return reply.code(400).send({ error: `Environment "${env.name}": ${check.error}` });
    }

    const projectId = randomId('prj');
    const now = nowIso();
    db.prepare(
      `INSERT INTO projects (id, team_id, name, description, tags_json, settings_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?)`
    ).run(
      projectId,
      teamId,
      parsed.data.name.trim(),
      parsed.data.description.trim(),
      JSON.stringify(parsed.data.tags),
      req.authUser!.id,
      now,
      now
    );

    parsed.data.environments.forEach((env, idx) => {
      const basicEnc =
        env.basicAuthUsername && env.basicAuthPassword
          ? encryptJson({ username: env.basicAuthUsername, password: env.basicAuthPassword })
          : null;
      let headersEnc: string | null = null;
      if (env.extraHeadersJson?.trim()) {
        try {
          headersEnc = encryptJson(JSON.parse(env.extraHeadersJson));
        } catch {
          // ignore malformed headers JSON
        }
      }
      db.prepare(
        `INSERT INTO project_environments
          (id, project_id, name, base_url, is_production, browserstack_local, basic_auth_encrypted, extra_headers_encrypted, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        randomId('env'),
        projectId,
        env.name.trim(),
        env.baseUrl.trim().replace(/\/+$/, ''),
        env.isProduction ? 1 : 0,
        env.browserstackLocal ? 1 : 0,
        basicEnc,
        headersEnc,
        idx,
        now
      );
    });

    for (const u of parsed.data.urls) {
      const normPath = normalizeUrlPath(u.path);
      db.prepare(
        `INSERT OR IGNORE INTO project_urls (id, project_id, path, label, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(randomId('url'), projectId, normPath, u.label.trim() || normPath, u.enabled ? 1 : 0, now);
    }

    logAudit(teamId, req.authUser!.id, 'project.created', 'project', projectId, { name: parsed.data.name });
    return reply.code(201).send({ id: projectId });
  });

  // Get full project detail + latest summary per testing module (Screen 4 Testing Hub!)
  app.get('/api/projects/:projectId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const envs = db
      .prepare('SELECT * FROM project_environments WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(projectId) as Array<Record<string, unknown>>;
    const urls = db
      .prepare('SELECT * FROM project_urls WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId);

    const modules = ['content', 'visual', 'tag_audit', 'accessibility', 'security'] as const;
    const moduleSummaries: Record<string, unknown> = {};
    for (const mod of modules) {
      const latest = db
        .prepare(
          `SELECT r.*, e.name AS env_name
           FROM test_runs r
           LEFT JOIN project_environments e ON e.id = r.env_id
           WHERE r.project_id = ? AND r.module = ?
           ORDER BY r.created_at DESC LIMIT 1`
        )
        .get(projectId, mod) as Record<string, unknown> | undefined;
      moduleSummaries[mod] = latest
        ? {
            id: latest.id,
            status: latest.status,
            mode: latest.mode,
            envName: latest.env_name,
            summary: JSON.parse(String(latest.summary_json || '{}')),
            createdAt: latest.created_at,
            completedAt: latest.completed_at,
          }
        : null;
    }

    const recentRuns = db
      .prepare(
        `SELECT r.id, r.module, r.status, r.mode, r.summary_json, r.created_at, r.completed_at, e.name AS env_name, u.name AS triggered_by_name
         FROM test_runs r
         LEFT JOIN project_environments e ON e.id = r.env_id
         LEFT JOIN users u ON u.id = r.triggered_by
         WHERE r.project_id = ?
         ORDER BY r.created_at DESC LIMIT 12`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    return {
      project: {
        ...check.project,
        tags: JSON.parse(check.project.tags_json || '[]'),
        settings: JSON.parse(check.project.settings_json || '{}'),
      },
      myRole: check.membership.role,
      environments: envs.map(formatEnvRow),
      urls,
      moduleSummaries,
      recentRuns: recentRuns.map((r) => ({
        ...r,
        summary: JSON.parse(String(r.summary_json || '{}')),
      })),
    };
  });

  // Update project metadata
  app.patch('/api/projects/:projectId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const parsed = z
      .object({
        name: z.string().min(2).max(100).optional(),
        description: z.string().max(500).optional(),
        tags: z.array(z.string()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid project update' });

    db.prepare(
      'UPDATE projects SET name = ?, description = ?, tags_json = ?, updated_at = ? WHERE id = ?'
    ).run(
      parsed.data.name?.trim() ?? check.project.name,
      parsed.data.description?.trim() ?? check.project.description,
      parsed.data.tags ? JSON.stringify(parsed.data.tags) : check.project.tags_json,
      nowIso(),
      projectId
    );
    return { ok: true };
  });

  // Add or update environment
  app.post('/api/projects/:projectId/environments', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const parsed = envInputSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid environment details' });
    const urlCheck = validateTargetUrl(parsed.data.baseUrl);
    if (!urlCheck.ok) return reply.code(400).send({ error: urlCheck.error });

    const env = parsed.data;
    if (env.id) {
      const existing = db
        .prepare('SELECT * FROM project_environments WHERE id = ? AND project_id = ?')
        .get(env.id, projectId) as { basic_auth_encrypted: string | null; extra_headers_encrypted: string | null } | undefined;
      if (!existing) return reply.code(404).send({ error: 'Environment not found' });

      let basicEnc = existing.basic_auth_encrypted;
      if (env.clearBasicAuth) basicEnc = null;
      else if (env.basicAuthUsername && env.basicAuthPassword) {
        basicEnc = encryptJson({ username: env.basicAuthUsername, password: env.basicAuthPassword });
      }
      let headersEnc = existing.extra_headers_encrypted;
      if (env.extraHeadersJson !== undefined) {
        headersEnc = env.extraHeadersJson.trim() ? encryptJson(JSON.parse(env.extraHeadersJson)) : null;
      }

      db.prepare(
        `UPDATE project_environments
         SET name = ?, base_url = ?, is_production = ?, browserstack_local = ?, basic_auth_encrypted = ?, extra_headers_encrypted = ?
         WHERE id = ? AND project_id = ?`
      ).run(
        env.name.trim(),
        env.baseUrl.trim().replace(/\/+$/, ''),
        env.isProduction ? 1 : 0,
        env.browserstackLocal ? 1 : 0,
        basicEnc,
        headersEnc,
        env.id,
        projectId
      );
      return { ok: true, id: env.id };
    }

    const envId = randomId('env');
    const basicEnc =
      env.basicAuthUsername && env.basicAuthPassword
        ? encryptJson({ username: env.basicAuthUsername, password: env.basicAuthPassword })
        : null;
    const headersEnc = env.extraHeadersJson?.trim() ? encryptJson(JSON.parse(env.extraHeadersJson)) : null;

    db.prepare(
      `INSERT INTO project_environments
        (id, project_id, name, base_url, is_production, browserstack_local, basic_auth_encrypted, extra_headers_encrypted, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 10, ?)`
    ).run(
      envId,
      projectId,
      env.name.trim(),
      env.baseUrl.trim().replace(/\/+$/, ''),
      env.isProduction ? 1 : 0,
      env.browserstackLocal ? 1 : 0,
      basicEnc,
      headersEnc,
      nowIso()
    );
    return reply.code(201).send({ id: envId });
  });

  app.delete('/api/projects/:projectId/environments/:envId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId, envId } = req.params as { projectId: string; envId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'qa_lead');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    db.prepare('DELETE FROM project_environments WHERE id = ? AND project_id = ?').run(envId, projectId);
    return { ok: true };
  });

  // Bulk add URLs
  app.post('/api/projects/:projectId/urls', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const parsed = z.object({ urls: z.array(urlInputSchema).min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Provide at least one URL path' });

    const now = nowIso();
    let added = 0;
    for (const u of parsed.data.urls) {
      const p = normalizeUrlPath(u.path);
      const r = db
        .prepare(
          'INSERT OR IGNORE INTO project_urls (id, project_id, path, label, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(randomId('url'), projectId, p, u.label.trim() || p, u.enabled ? 1 : 0, now);
      if (r.changes > 0) added++;
    }
    return reply.code(201).send({ ok: true, added });
  });

  app.delete('/api/projects/:projectId/urls/:urlId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId, urlId } = req.params as { projectId: string; urlId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    db.prepare('DELETE FROM project_urls WHERE id = ? AND project_id = ?').run(urlId, projectId);
    return { ok: true };
  });

  // Tag Audit custom rules CRUD
  app.get('/api/projects/:projectId/tag-rules', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    const rows = db.prepare('SELECT * FROM tag_rules WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as Array<Record<string, unknown>>;
    return {
      rules: rows.map((r) => ({ ...r, requiredParams: JSON.parse(String(r.required_params_json || '[]')), enabled: Boolean(r.enabled) })),
    };
  });

  app.post('/api/projects/:projectId/tag-rules', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        vendor: z.enum(['gtm', 'ga4', 'adobe', 'any']).default('any'),
        eventName: z.string().min(1).max(80),
        urlPattern: z.string().max(200).optional().default('*'),
        requiredParams: z.array(z.string()).optional().default([]),
        triggerType: z.string().optional().default('page_load'),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid tag rule' });
    const id = randomId('trl');
    db.prepare(
      `INSERT INTO tag_rules (id, project_id, name, vendor, event_name, url_pattern, required_params_json, trigger_type, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      projectId,
      parsed.data.name,
      parsed.data.vendor,
      parsed.data.eventName,
      parsed.data.urlPattern,
      JSON.stringify(parsed.data.requiredParams),
      parsed.data.triggerType,
      nowIso()
    );
    return reply.code(201).send({ id });
  });

  app.delete('/api/projects/:projectId/tag-rules/:ruleId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId, ruleId } = req.params as { projectId: string; ruleId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    db.prepare('DELETE FROM tag_rules WHERE id = ? AND project_id = ?').run(ruleId, projectId);
    return { ok: true };
  });

  // Security / Snyk targets & findings management
  app.get('/api/projects/:projectId/security', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const targets = db.prepare('SELECT * FROM snyk_targets WHERE project_id = ?').all(projectId);
    const findings = db
      .prepare(
        `SELECT f.*, e.name AS env_name
         FROM snyk_findings f
         LEFT JOIN project_environments e ON e.id = f.env_id
         WHERE f.project_id = ?
         ORDER BY CASE f.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END, f.updated_at DESC`
      )
      .all(projectId);

    const hasSnykToken = Boolean(
      db.prepare("SELECT id FROM team_integrations WHERE team_id = ? AND provider = 'snyk'").get(check.project.team_id)
    );

    return { targets, findings, hasSnykToken };
  });

  app.put('/api/projects/:projectId/security/targets', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    const parsed = z
      .object({
        envId: z.string().min(1),
        externalTargetId: z.string().min(1).max(160),
        scanProfile: z.enum(['passive', 'lightning', 'full']).optional().default('passive'),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid target mapping' });
    const env = db
      .prepare('SELECT id, base_url FROM project_environments WHERE id = ? AND project_id = ?')
      .get(parsed.data.envId, projectId) as { id: string; base_url: string } | undefined;
    if (!env) return reply.code(404).send({ error: 'Environment not found' });

    db.prepare(
      `INSERT INTO snyk_targets (id, project_id, env_id, external_target_id, provider_mode, scan_profile, target_url, created_at)
       VALUES (?, ?, ?, ?, 'probely_api', ?, ?, ?)
       ON CONFLICT(project_id, env_id) DO UPDATE SET
         external_target_id = excluded.external_target_id, scan_profile = excluded.scan_profile, provider_mode = 'probely_api'`
    ).run(randomId('stgt'), projectId, env.id, parsed.data.externalTargetId.trim(), parsed.data.scanProfile, env.base_url, nowIso());

    return { ok: true };
  });

  app.patch('/api/projects/:projectId/security/findings/:findingId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId, findingId } = req.params as { projectId: string; findingId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'member');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    const parsed = z.object({ status: z.enum(['open', 'fixed', 'accepted_risk', 'false_positive']) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid finding status' });
    db.prepare('UPDATE snyk_findings SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
      parsed.data.status,
      nowIso(),
      findingId,
      projectId
    );
    return { ok: true };
  });

  // Delete project (Admin/Owner)
  app.delete('/api/projects/:projectId', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const check = assertProjectAccess(projectId, req.authUser!.id, 'admin');
    if (!check.ok) return reply.code(check.code).send({ error: check.error });
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
    logAudit(check.project.team_id, req.authUser!.id, 'project.deleted', 'project', projectId);
    return { ok: true };
  });
}
