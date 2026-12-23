import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { db, nowIso } from '../lib/db.js';
import { BS_RUNS_DIR } from '../lib/config.js';
import { decryptJson, randomId } from '../lib/crypto.js';
import { createAuthenticatedContext, EnvAuthConfig, joinEnvUrl, launchBrowser } from '../lib/browser.js';
import { emitRunUpdate } from '../lib/events.js';

const require = createRequire(import.meta.url);
const axeSourcePath = require.resolve('axe-core/axe.min.js');
const axeSource = fs.readFileSync(axeSourcePath, 'utf8');

export interface AccessibilityConfig {
  wcagLevel?: 'wcag2a' | 'wcag2aa' | 'wcag21aa' | 'wcag22aa' | 'all';
  useBrowserStack?: boolean;
  includeSupplementalAxe?: boolean;
}

function getTeamBrowserStackCreds(teamId: string): { username?: string; accessKey?: string } | null {
  const row = db
    .prepare("SELECT config_encrypted FROM team_integrations WHERE team_id = ? AND provider = 'browserstack'")
    .get(teamId) as { config_encrypted: string } | undefined;
  if (!row) return null;
  return decryptJson<{ username?: string; accessKey?: string }>(row.config_encrypted);
}

/**
 * Generates a ready-to-run BrowserStack Accessibility SDK project (browserstack.yml + Playwright spec).
 * When valid credentials & browserstack-node-sdk are installed, invokes it directly.
 */
function prepareBrowserStackWorkspace(params: {
  runId: string;
  projectName: string;
  env: EnvAuthConfig;
  urls: Array<{ id: string; path: string; label: string }>;
  creds: { username: string; accessKey: string };
}): { workDir: string; ymlPath: string; specPath: string } {
  const workDir = path.join(BS_RUNS_DIR, params.runId);
  fs.mkdirSync(workDir, { recursive: true });

  const yml = [
    `userName: "${params.creds.username}"`,
    `accessKey: "${params.creds.accessKey}"`,
    `framework: playwright`,
    `projectName: "iQHub - ${params.projectName.replace(/"/g, "'")}"`,
    `buildName: "a11y-${params.env.name}-${params.runId.slice(-8)}"`,
    `accessibility: true`,
    `accessibilityOptions:`,
    `  wcagVersion: wcag21aa`,
    `  includeIssueType:`,
    `    bestPractice: true`,
    `    needsReview: true`,
    `browserstackLocal: ${params.env.browserstack_local ? 'true' : 'false'}`,
    `platforms:`,
    `  - os: OS X`,
    `    osVersion: Sonoma`,
    `    browserName: chrome`,
    `    browserVersion: latest`,
    '',
  ].join('\n');

  const ymlPath = path.join(workDir, 'browserstack.yml');
  fs.writeFileSync(ymlPath, yml, 'utf8');

  const fullUrls = params.urls.map((u) => ({ label: u.label || u.path, url: joinEnvUrl(params.env.base_url, u.path) }));
  const spec = `import { test } from '@playwright/test';
const targets = ${JSON.stringify(fullUrls, null, 2)};

for (const target of targets) {
  test(\`Accessibility scan: \${target.label}\`, async ({ page }) => {
    await page.goto(target.url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
  });
}
`;
  const specPath = path.join(workDir, 'accessibility.spec.ts');
  fs.writeFileSync(specPath, spec, 'utf8');

  return { workDir, ymlPath, specPath };
}

async function tryRunBrowserStackCli(workDir: string): Promise<{ ok: boolean; log: string; buildUrl?: string }> {
  return new Promise((resolve) => {
    const child = spawn('npx', ['--no-install', 'browserstack-node-sdk', 'playwright', 'test', 'accessibility.spec.ts'], {
      cwd: workDir,
      env: process.env,
      timeout: 120000,
    });
    let log = '';
    child.stdout.on('data', (d) => (log += d.toString()));
    child.stderr.on('data', (d) => (log += d.toString()));
    child.on('error', (err) => resolve({ ok: false, log: err.message }));
    child.on('close', (code) => {
      const urlMatch = log.match(/https:\/\/accessibility\.browserstack\.com\/[^\s]+/);
      resolve({ ok: code === 0, log: log.slice(-4000), buildUrl: urlMatch?.[0] });
    });
  });
}

function getAxeTags(level: AccessibilityConfig['wcagLevel']): string[] | null {
  switch (level) {
    case 'wcag2a':
      return ['wcag2a'];
    case 'wcag2aa':
      return ['wcag2a', 'wcag2aa'];
    case 'wcag21aa':
      return ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
    case 'wcag22aa':
      return ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
    case 'all':
    default:
      return ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
  }
}

export async function runAccessibilityEngine(params: {
  runId: string;
  teamId: string;
  projectId: string;
  projectName: string;
  env: EnvAuthConfig;
  urls: Array<{ id: string; path: string; label: string }>;
  config: AccessibilityConfig;
}): Promise<{ summary: Record<string, unknown>; mode: string; externalUrl?: string }> {
  const { runId, teamId, projectId, projectName, env, urls, config } = params;
  const creds = getTeamBrowserStackCreds(teamId);
  const hasBsCreds = Boolean(creds?.username && creds?.accessKey);
  const wantsBs = config.useBrowserStack !== false && hasBsCreds;

  let bsStatus: { attempted: boolean; executed: boolean; buildUrl?: string; note: string; configGenerated: boolean } = {
    attempted: false,
    executed: false,
    configGenerated: false,
    note: hasBsCreds
      ? 'BrowserStack SDK configuration generated.'
      : 'No BrowserStack credentials configured in Team Integration Vault; running full local axe-core WCAG engine.',
  };

  if (wantsBs && creds?.username && creds?.accessKey) {
    const { workDir } = prepareBrowserStackWorkspace({
      runId,
      projectName,
      env,
      urls,
      creds: { username: creds.username, accessKey: creds.accessKey },
    });
    bsStatus.configGenerated = true;
    bsStatus.attempted = true;
    const cli = await tryRunBrowserStackCli(workDir);
    if (cli.ok) {
      bsStatus.executed = true;
      bsStatus.buildUrl = cli.buildUrl || 'https://accessibility.browserstack.com/automated-tests';
      bsStatus.note = 'Executed successfully via BrowserStack Node SDK (Spectra™ Rule Engine).';
    } else {
      bsStatus.note = `BrowserStack SDK workspace prepared at data/bs-runs/${runId}. Local CLI execution unavailable (${cli.log.slice(0, 160).trim()}); supplemental axe-core breakdown completed below.`;
    }
  }

  // Run real automated axe-core WCAG pass across all URLs for full consolidated in-app report
  const tags = getAxeTags(config.wcagLevel ?? 'all');
  const browser = await launchBrowser();
  const totals = { critical: 0, serious: 0, moderate: 0, minor: 0, totalIssues: 0, passedChecks: 0, incompleteChecks: 0 };
  const byRule: Record<string, { id: string; impact: string; description: string; count: number; helpUrl: string }> = {};

  try {
    const context = await createAuthenticatedContext(browser, env);
    for (let i = 0; i < urls.length; i++) {
      const urlRow = urls[i];
      const fullUrl = joinEnvUrl(env.base_url, urlRow.path);
      emitRunUpdate({
        runId,
        projectId,
        teamId,
        module: 'accessibility',
        status: 'running',
        progressCurrent: i,
        progressTotal: urls.length,
        message: `Scanning accessibility on ${urlRow.path}`,
      });

      try {
        const page = await context.newPage();
        await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        await page.addScriptTag({ content: axeSource });

        const report = await page.evaluate(async (runTags) => {
          const axe = (window as unknown as { axe: { run: (opts: unknown) => Promise<{
            violations: Array<{
              id: string;
              impact: string;
              description: string;
              help: string;
              helpUrl: string;
              tags: string[];
              nodes: Array<{ target: string[]; html: string; failureSummary?: string }>;
            }>;
            passes: Array<{ id: string }>;
            incomplete: Array<{ id: string; help: string; impact?: string }>;
          }> } }).axe;
          const opts = runTags ? { runOnly: { type: 'tag', values: runTags } } : {};
          return axe.run(opts);
        }, tags);

        await page.close();

        const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
        let nodeTotal = 0;
        for (const v of report.violations) {
          const impact = (v.impact || 'minor') as keyof typeof counts;
          const nodeCount = v.nodes.length || 1;
          nodeTotal += nodeCount;
          if (counts[impact] !== undefined) counts[impact] += nodeCount;
          if (!byRule[v.id]) {
            byRule[v.id] = { id: v.id, impact: v.impact || 'minor', description: v.help, count: 0, helpUrl: v.helpUrl };
          }
          byRule[v.id].count += nodeCount;
        }

        totals.critical += counts.critical;
        totals.serious += counts.serious;
        totals.moderate += counts.moderate;
        totals.minor += counts.minor;
        totals.totalIssues += nodeTotal;
        totals.passedChecks += report.passes.length;
        totals.incompleteChecks += report.incomplete.length;

        const status = counts.critical > 0 || counts.serious > 0 ? 'failed' : nodeTotal > 0 ? 'warning' : 'passed';

        db.prepare(
          `INSERT INTO test_results
            (id, run_id, project_id, url_id, page_path, viewport_key, status, review_status, metrics_json, data_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          randomId('res'),
          runId,
          projectId,
          urlRow.id,
          urlRow.path,
          'wcag',
          status,
          status === 'passed' ? 'auto_passed' : 'unreviewed',
          JSON.stringify({
            totalIssues: nodeTotal,
            ...counts,
            passedRules: report.passes.length,
            incompleteRules: report.incomplete.length,
          }),
          JSON.stringify({
            wcagLevel: config.wcagLevel ?? 'all',
            violations: report.violations.map((v) => ({
              id: v.id,
              impact: v.impact || 'minor',
              help: v.help,
              description: v.description,
              helpUrl: v.helpUrl,
              tags: v.tags,
              nodes: v.nodes.slice(0, 15).map((n) => ({
                target: n.target.join(' '),
                html: n.html.slice(0, 240),
                failureSummary: n.failureSummary || '',
              })),
            })),
            incomplete: report.incomplete.slice(0, 10).map((inc) => ({
              id: inc.id,
              help: inc.help,
              impact: inc.impact || 'moderate',
            })),
          }),
          nowIso()
        );
      } catch (err) {
        db.prepare(
          `INSERT INTO test_results
            (id, run_id, project_id, url_id, page_path, viewport_key, status, review_status, metrics_json, data_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          randomId('res'),
          runId,
          projectId,
          urlRow.id,
          urlRow.path,
          'wcag',
          'error',
          'unreviewed',
          JSON.stringify({ totalIssues: 0, critical: 0, serious: 0, moderate: 0, minor: 0 }),
          JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          nowIso()
        );
      }
      db.prepare('UPDATE test_runs SET progress_current = ? WHERE id = ?').run(i + 1, runId);
    }
    await context.close();
  } finally {
    await browser.close();
  }

  const topRules = Object.values(byRule).sort((a, b) => b.count - a.count).slice(0, 10);

  return {
    mode: bsStatus.executed ? 'browserstack_sdk_hybrid' : 'axe_hybrid_ready',
    externalUrl: bsStatus.buildUrl,
    summary: {
      totalPages: urls.length,
      wcagLevel: config.wcagLevel ?? 'all',
      ...totals,
      browserstack: bsStatus,
      topRules,
    },
  };
}
