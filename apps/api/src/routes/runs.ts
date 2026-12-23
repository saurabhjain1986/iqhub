import fs from 'node:fs';
import path from 'node:path';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db, nowIso } from '../lib/db.js';
import { ARTIFACTS_DIR, resolveArtifactPath } from '../lib/config.js';
import { randomId } from '../lib/crypto.js';
import { getMembership, hasRole, logAudit, requireAuth } from '../lib/auth.js';
import { dispatchRunAsync } from '../lib/runner.js';
import { runEvents } from '../lib/events.js';

const triggerRunSchema = z.object({
  module: z.enum(['content', 'visual', 'tag_audit', 'accessibility', 'security']),
  envId: z.string().min(1),
  baselineEnvId: z.string().optional().nullable(),
  config: z.record(z.string(), z.unknown()).optional().default({}),
});

const reviewResultSchema = z.object({
  reviewStatus: z.enum(['approved', 'changes_requested', 'ignored', 'unreviewed']),
  note: z.string().max(500).optional().default(''),
  promoteToBaseline: z.boolean().optional().default(false),
});

export async function runRoutes(app: FastifyInstance): Promise<void> {
  // List runs for a project (optionally filtered by module)
  app.get('/api/projects/:projectId/runs', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const { module } = req.query as { module?: string };
    const project = db.prepare('SELECT id, team_id FROM projects WHERE id = ?').get(projectId) as
      | { id: string; team_id: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    if (!getMembership(project.team_id, req.authUser!.id)) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    const sql = module
      ? `SELECT r.*, e.name AS env_name, be.name AS baseline_env_name, u.name AS triggered_by_name
         FROM test_runs r
         LEFT JOIN project_environments e ON e.id = r.env_id
         LEFT JOIN project_environments be ON be.id = r.baseline_env_id
         LEFT JOIN users u ON u.id = r.triggered_by
         WHERE r.project_id = ? AND r.module = ?
         ORDER BY r.created_at DESC LIMIT 40`
      : `SELECT r.*, e.name AS env_name, be.name AS baseline_env_name, u.name AS triggered_by_name
         FROM test_runs r
         LEFT JOIN project_environments e ON e.id = r.env_id
         LEFT JOIN project_environments be ON be.id = r.baseline_env_id
         LEFT JOIN users u ON u.id = r.triggered_by
         WHERE r.project_id = ?
         ORDER BY r.created_at DESC LIMIT 40`;

    const rows = (module ? db.prepare(sql).all(projectId, module) : db.prepare(sql).all(projectId)) as Array<Record<string, unknown>>;
    return {
      runs: rows.map((r) => ({
        ...r,
        config: JSON.parse(String(r.config_json || '{}')),
        summary: JSON.parse(String(r.summary_json || '{}')),
      })),
    };
  });

  // Trigger a new test run
  app.post('/api/projects/:projectId/runs', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const project = db.prepare('SELECT id, team_id FROM projects WHERE id = ?').get(projectId) as
      | { id: string; team_id: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const membership = getMembership(project.team_id, req.authUser!.id);
    if (!hasRole(membership, 'member')) {
      return reply.code(403).send({ error: 'Member role required to trigger test runs' });
    }

    const parsed = triggerRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid run payload' });
    }

    const env = db
      .prepare('SELECT id, is_production FROM project_environments WHERE id = ? AND project_id = ?')
      .get(parsed.data.envId, projectId) as { id: string; is_production: number } | undefined;
    if (!env) return reply.code(404).send({ error: 'Environment not found' });

    // Safety check: active security scans on Production require admin confirmation
    if (
      parsed.data.module === 'security' &&
      env.is_production === 1 &&
      parsed.data.config.scanProfile === 'full' &&
      !hasRole(membership, 'admin')
    ) {
      return reply.code(403).send({ error: 'Only Team Admins/Owners can launch full active DAST scans on Production.' });
    }

    const runId = randomId('run');
    const now = nowIso();
    db.prepare(
      `INSERT INTO test_runs
        (id, team_id, project_id, module, env_id, baseline_env_id, status, mode, config_json, summary_json, triggered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', 'live', ?, '{}', ?, ?)`
    ).run(
      runId,
      project.team_id,
      projectId,
      parsed.data.module,
      parsed.data.envId,
      parsed.data.baselineEnvId || null,
      JSON.stringify(parsed.data.config),
      req.authUser!.id,
      now
    );

    logAudit(project.team_id, req.authUser!.id, 'run.triggered', 'test_run', runId, {
      module: parsed.data.module,
      envId: parsed.data.envId,
      isProduction: Boolean(env.is_production),
    });

    dispatchRunAsync(runId);
    return reply.code(202).send({ id: runId, status: 'queued' });
  });

  // Get run detail with all per-URL results
  app.get('/api/runs/:runId', { preHandler: requireAuth }, async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = db
      .prepare(
        `SELECT r.*, e.name AS env_name, be.name AS baseline_env_name, u.name AS triggered_by_name
         FROM test_runs r
         LEFT JOIN project_environments e ON e.id = r.env_id
         LEFT JOIN project_environments be ON be.id = r.baseline_env_id
         LEFT JOIN users u ON u.id = r.triggered_by
         WHERE r.id = ?`
      )
      .get(runId) as Record<string, unknown> | undefined;
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    if (!getMembership(String(run.team_id), req.authUser!.id)) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    const results = db
      .prepare('SELECT * FROM test_results WHERE run_id = ? ORDER BY created_at ASC')
      .all(runId) as Array<Record<string, unknown>>;

    return {
      run: {
        ...run,
        config: JSON.parse(String(run.config_json || '{}')),
        summary: JSON.parse(String(run.summary_json || '{}')),
      },
      results: results.map((r) => ({
        ...r,
        metrics: JSON.parse(String(r.metrics_json || '{}')),
        data: JSON.parse(String(r.data_json || '{}')),
      })),
    };
  });

  // Review a result and optionally promote it as the active baseline (Visual & Content)
  app.post('/api/results/:resultId/review', { preHandler: requireAuth }, async (req, reply) => {
    const { resultId } = req.params as { resultId: string };
    const row = db
      .prepare(
        `SELECT res.*, r.team_id, r.module, r.env_id, r.baseline_env_id
         FROM test_results res
         JOIN test_runs r ON r.id = res.run_id
         WHERE res.id = ?`
      )
      .get(resultId) as Record<string, unknown> | undefined;
    if (!row) return reply.code(404).send({ error: 'Result not found' });

    const membership = getMembership(String(row.team_id), req.authUser!.id);
    if (!hasRole(membership, 'member')) {
      return reply.code(403).send({ error: 'Member role required to review snapshots' });
    }

    const parsed = reviewResultSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid review data' });

    const now = nowIso();
    db.prepare(
      'UPDATE test_results SET review_status = ?, reviewer_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
    ).run(parsed.data.reviewStatus, parsed.data.note, req.authUser!.id, now, resultId);

    const targetEnvId = String(row.baseline_env_id || row.env_id);
    if (parsed.data.promoteToBaseline && row.artifact_path && row.url_id) {
      const srcAbs = resolveArtifactPath(String(row.artifact_path));
      if (row.module === 'visual' && fs.existsSync(srcAbs)) {
        const bRel = path.join('baselines', 'visual', String(row.project_id), targetEnvId, `${row.url_id}_${row.viewport_key}.png`);
        const bAbs = path.join(ARTIFACTS_DIR, bRel);
        fs.mkdirSync(path.dirname(bAbs), { recursive: true });
        fs.copyFileSync(srcAbs, bAbs);
        const metrics = JSON.parse(String(row.metrics_json || '{}')) as { width?: number; height?: number };
        db.prepare(
          `INSERT INTO visual_baselines (id, project_id, url_id, env_id, viewport_key, image_path, width, height, promoted_by, promoted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, url_id, env_id, viewport_key) DO UPDATE SET
             image_path = excluded.image_path, width = excluded.width, height = excluded.height, promoted_by = excluded.promoted_by, promoted_at = excluded.promoted_at`
        ).run(
          randomId('vbl'),
          String(row.project_id),
          String(row.url_id),
          targetEnvId,
          String(row.viewport_key),
          bRel,
          metrics.width || 1440,
          metrics.height || 900,
          req.authUser!.id,
          now
        );
      } else if (row.module === 'content' && fs.existsSync(srcAbs)) {
        const bRel = path.join('baselines', 'content', String(row.project_id), targetEnvId, `${row.url_id}.json`);
        const bAbs = path.join(ARTIFACTS_DIR, bRel);
        fs.mkdirSync(path.dirname(bAbs), { recursive: true });
        fs.copyFileSync(srcAbs, bAbs);
        db.prepare(
          `INSERT INTO content_baselines (id, project_id, url_id, env_id, snapshot_path, summary_json, promoted_by, promoted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, url_id, env_id) DO UPDATE SET
             snapshot_path = excluded.snapshot_path, promoted_by = excluded.promoted_by, promoted_at = excluded.promoted_at`
        ).run(randomId('cbl'), String(row.project_id), String(row.url_id), targetEnvId, bRel, String(row.metrics_json || '{}'), req.authUser!.id, now);
      }
      logAudit(String(row.team_id), req.authUser!.id, 'baseline.promoted', String(row.module), resultId);
    }

    return { ok: true, reviewStatus: parsed.data.reviewStatus, promoted: parsed.data.promoteToBaseline };
  });

  // Live SSE stream for run progress
  app.get('/api/projects/:projectId/events', { preHandler: requireAuth }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    const project = db.prepare('SELECT id, team_id FROM projects WHERE id = ?').get(projectId) as
      | { id: string; team_id: string }
      | undefined;
    if (!project || !getMembership(project.team_id, req.authUser!.id)) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.flushHeaders();

    const handler = (evt: unknown) => {
      reply.raw.write(`data: ${JSON.stringify(evt)}\n\n`);
    };
    const key = `project:${projectId}`;
    runEvents.on(key, handler);

    const keepAlive = setInterval(() => {
      reply.raw.write(': keep-alive\n\n');
    }, 20000);

    req.raw.on('close', () => {
      clearInterval(keepAlive);
      runEvents.off(key, handler);
    });
  });

  // Authenticated artifact download/image streaming (team-scoped!)
  app.get('/api/artifacts/*', { preHandler: requireAuth }, async (req, reply) => {
    const rel = (req.params as { '*': string })['*'];
    if (!rel) return reply.code(400).send({ error: 'Artifact path missing' });

    // Verify ownership via test_results or baselines lookup
    const matchingRun = db
      .prepare(
        `SELECT r.team_id FROM test_results res
         JOIN test_runs r ON r.id = res.run_id
         WHERE res.artifact_path = ? OR res.baseline_artifact_path = ? OR res.diff_artifact_path = ?
         LIMIT 1`
      )
      .get(rel, rel, rel) as { team_id: string } | undefined;

    if (matchingRun) {
      if (!getMembership(matchingRun.team_id, req.authUser!.id)) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
    } else if (rel.startsWith('baselines/')) {
      const parts = rel.split('/');
      const projectId = parts[2];
      const project = db.prepare('SELECT team_id FROM projects WHERE id = ?').get(projectId) as { team_id: string } | undefined;
      if (!project || !getMembership(project.team_id, req.authUser!.id)) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
    } else {
      return reply.code(404).send({ error: 'Artifact not found' });
    }

    const fullPath = resolveArtifactPath(rel);
    if (!fs.existsSync(fullPath)) return reply.code(404).send({ error: 'File not found' });
    const ext = path.extname(fullPath).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.json' ? 'application/json' : ext === '.csv' ? 'text/csv' : 'application/octet-stream';
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'private, max-age=300');
    return reply.send(fs.createReadStream(fullPath));
  });

  // Snyk DAST webhook receiver endpoint
  app.post('/api/webhooks/snyk', async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const secret = process.env.SNYK_WEBHOOK_SECRET;
    if (secret && req.headers['x-snyk-secret'] !== secret) {
      return reply.code(401).send({ error: 'Invalid webhook secret' });
    }
    console.log('[iQHub Snyk Webhook] Event received:', JSON.stringify(body).slice(0, 400));
    logAudit(null, null, 'webhook.snyk_received', 'webhook', String(body.scan_id || body.target_id || 'unknown'), {
      event: body.event || body.status || 'update',
    });
    return { ok: true, receivedAt: nowIso() };
  });
}
