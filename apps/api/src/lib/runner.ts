import { db, nowIso } from './db.js';
import { EnvAuthConfig } from './browser.js';
import { emitRunUpdate } from './events.js';
import { runContentEngine } from '../engines/content.js';
import { runVisualEngine } from '../engines/visual.js';
import { runTagAuditEngine } from '../engines/tagAudit.js';
import { runAccessibilityEngine } from '../engines/accessibility.js';
import { runSecurityEngine } from '../engines/security.js';

interface RunRow {
  id: string;
  team_id: string;
  project_id: string;
  module: 'content' | 'visual' | 'tag_audit' | 'accessibility' | 'security';
  env_id: string;
  baseline_env_id: string | null;
  config_json: string;
}

export function dispatchRunAsync(runId: string): void {
  setImmediate(async () => {
    const run = db.prepare('SELECT * FROM test_runs WHERE id = ?').get(runId) as RunRow | undefined;
    if (!run) return;

    const project = db
      .prepare('SELECT id, name FROM projects WHERE id = ?')
      .get(run.project_id) as { id: string; name: string } | undefined;
    const env = db
      .prepare('SELECT * FROM project_environments WHERE id = ?')
      .get(run.env_id) as EnvAuthConfig | undefined;
    const baselineEnv = run.baseline_env_id
      ? ((db.prepare('SELECT * FROM project_environments WHERE id = ?').get(run.baseline_env_id) as EnvAuthConfig | undefined) ?? null)
      : null;

    if (!project || !env) {
      db.prepare("UPDATE test_runs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?").run(
        'Project or environment not found',
        nowIso(),
        runId
      );
      return;
    }

    const config = JSON.parse(run.config_json || '{}') as Record<string, unknown>;
    const selectedUrlIds = Array.isArray(config.urlIds) ? (config.urlIds as string[]) : null;
    let urls = db
      .prepare('SELECT id, path, label FROM project_urls WHERE project_id = ? AND enabled = 1 ORDER BY created_at ASC')
      .all(run.project_id) as Array<{ id: string; path: string; label: string }>;

    if (selectedUrlIds && selectedUrlIds.length > 0) {
      const set = new Set(selectedUrlIds);
      urls = urls.filter((u) => set.has(u.id));
    }

    const total = run.module === 'security' ? 3 : urls.length;
    db.prepare(
      "UPDATE test_runs SET status = 'running', started_at = ?, progress_total = ?, progress_current = 0 WHERE id = ?"
    ).run(nowIso(), total, runId);

    emitRunUpdate({
      runId,
      projectId: run.project_id,
      teamId: run.team_id,
      module: run.module,
      status: 'running',
      progressCurrent: 0,
      progressTotal: total,
      message: `Starting ${run.module} run on ${env.name}`,
    });

    try {
      let summary: Record<string, unknown> = {};
      let mode = 'live';
      let externalRefId: string | undefined;
      let externalUrl: string | undefined;

      if (run.module === 'content') {
        summary = await runContentEngine({
          runId,
          teamId: run.team_id,
          projectId: run.project_id,
          env,
          baselineEnv,
          urls,
          config,
        });
      } else if (run.module === 'visual') {
        summary = await runVisualEngine({
          runId,
          teamId: run.team_id,
          projectId: run.project_id,
          env,
          baselineEnv,
          urls,
          config,
        });
      } else if (run.module === 'tag_audit') {
        summary = await runTagAuditEngine({
          runId,
          teamId: run.team_id,
          projectId: run.project_id,
          env,
          urls,
          config,
        });
      } else if (run.module === 'accessibility') {
        const res = await runAccessibilityEngine({
          runId,
          teamId: run.team_id,
          projectId: run.project_id,
          projectName: project.name,
          env,
          urls,
          config,
        });
        summary = res.summary;
        mode = res.mode;
        externalUrl = res.externalUrl;
      } else if (run.module === 'security') {
        const res = await runSecurityEngine({
          runId,
          teamId: run.team_id,
          projectId: run.project_id,
          env,
          config,
        });
        summary = res.summary;
        mode = res.mode;
        externalRefId = res.externalRefId;
        externalUrl = res.externalUrl;
      }

      db.prepare(
        `UPDATE test_runs
         SET status = 'completed', mode = ?, summary_json = ?, external_ref_id = ?, external_url = ?, completed_at = ?, progress_current = progress_total
         WHERE id = ?`
      ).run(mode, JSON.stringify(summary), externalRefId ?? null, externalUrl ?? null, nowIso(), runId);

      emitRunUpdate({
        runId,
        projectId: run.project_id,
        teamId: run.team_id,
        module: run.module,
        status: 'completed',
        progressCurrent: total,
        progressTotal: total,
        message: 'Completed',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      db.prepare(
        "UPDATE test_runs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?"
      ).run(msg, nowIso(), runId);

      emitRunUpdate({
        runId,
        projectId: run.project_id,
        teamId: run.team_id,
        module: run.module,
        status: 'failed',
        progressCurrent: 0,
        progressTotal: total,
        message: msg,
      });
    }
  });
}
