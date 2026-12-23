import fs from 'node:fs';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { db, nowIso } from '../lib/db.js';
import { ARTIFACTS_DIR } from '../lib/config.js';
import { randomId } from '../lib/crypto.js';
import {
  createAuthenticatedContext,
  EnvAuthConfig,
  joinEnvUrl,
  launchBrowser,
  VIEWPORT_PRESETS,
} from '../lib/browser.js';
import { emitRunUpdate } from '../lib/events.js';

export interface VisualRunConfig {
  viewports?: string[];
  fullPage?: boolean;
  maskSelectors?: string[];
  threshold?: number; // 0..1 pixelmatch color sensitivity
  maxDiffPercent?: number; // % mismatch allowed before flagging changed
  settleMs?: number;
  autoSetBaselineIfMissing?: boolean;
}

function padPngToSize(src: PNG, width: number, height: number): PNG {
  if (src.width === width && src.height === height) return src;
  const out = new PNG({ width, height, fill: true });
  // Fill with subtle neutral grey so overflow differences stand out cleanly
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 240;
    out.data[i + 1] = 240;
    out.data[i + 2] = 244;
    out.data[i + 3] = 255;
  }
  PNG.bitblt(src, out, 0, 0, Math.min(src.width, width), Math.min(src.height, height), 0, 0);
  return out;
}

export async function runVisualEngine(params: {
  runId: string;
  teamId: string;
  projectId: string;
  env: EnvAuthConfig;
  baselineEnv: EnvAuthConfig | null;
  urls: Array<{ id: string; path: string; label: string }>;
  config: VisualRunConfig;
}): Promise<Record<string, unknown>> {
  const { runId, teamId, projectId, env, baselineEnv, urls, config } = params;
  const viewportKeys = (config.viewports && config.viewports.length > 0
    ? config.viewports
    : ['desktop-1440', 'mobile-390']
  ).filter((k) => Boolean(VIEWPORT_PRESETS[k]));
  const fullPage = config.fullPage !== false;
  const maskSelectors = config.maskSelectors ?? [];
  const threshold = typeof config.threshold === 'number' ? config.threshold : 0.1;
  const maxDiffPercent = typeof config.maxDiffPercent === 'number' ? config.maxDiffPercent : 0.05;
  const settleMs = Math.min(Math.max(config.settleMs ?? 600, 0), 8000);
  const autoBaseline = config.autoSetBaselineIfMissing !== false;

  const totalSteps = urls.length * viewportKeys.length;
  db.prepare('UPDATE test_runs SET progress_total = ? WHERE id = ?').run(totalSteps, runId);

  const runDirRel = path.join('runs', runId);
  fs.mkdirSync(path.join(ARTIFACTS_DIR, runDirRel), { recursive: true });

  const browser = await launchBrowser();
  let step = 0;
  let passedCount = 0;
  let changedCount = 0;
  let newBaselines = 0;
  let errorCount = 0;

  try {
    for (const vpKey of viewportKeys) {
      const vp = VIEWPORT_PRESETS[vpKey];
      const context = await createAuthenticatedContext(browser, env, vp);

      for (const urlRow of urls) {
        const fullUrl = joinEnvUrl(env.base_url, urlRow.path);
        emitRunUpdate({
          runId,
          projectId,
          teamId,
          module: 'visual',
          status: 'running',
          progressCurrent: step,
          progressTotal: totalSteps,
          message: `Capturing ${urlRow.path} (${vp.label})`,
        });

        try {
          const page = await context.newPage();
          await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

          // Stabilize: freeze CSS animations/transitions & wait for webfonts/images
          await page.addStyleTag({
            content: `
              *, *::before, *::after {
                animation-duration: 0s !important;
                animation-delay: 0s !important;
                transition-duration: 0s !important;
                transition-delay: 0s !important;
                caret-color: transparent !important;
              }
            `,
          });

          if (maskSelectors.length > 0) {
            await page.evaluate((selectors) => {
              for (const sel of selectors) {
                try {
                  document.querySelectorAll(sel).forEach((el) => {
                    const h = el as HTMLElement;
                    h.style.setProperty('visibility', 'hidden', 'important');
                    h.style.setProperty('background', '#e2e8f0', 'important');
                  });
                } catch {
                  // skip invalid selector
                }
              }
            }, maskSelectors);
          }

          await page.evaluate(async () => {
            if (document.fonts && document.fonts.ready) {
              await document.fonts.ready;
            }
            const imgs = Array.from(document.querySelectorAll('img'));
            await Promise.all(
              imgs.slice(0, 40).map((img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise((r) => {
                      img.addEventListener('load', r, { once: true });
                      img.addEventListener('error', r, { once: true });
                      setTimeout(r, 2500);
                    })
              )
            );
          });

          if (settleMs > 0) await page.waitForTimeout(settleMs);

          const currRel = path.join(runDirRel, `${urlRow.id}_${vpKey}_current.png`);
          const currAbs = path.join(ARTIFACTS_DIR, currRel);
          await page.screenshot({ path: currAbs, fullPage, animations: 'disabled' });
          await page.close();

          const currPng = PNG.sync.read(fs.readFileSync(currAbs));
          const targetBaselineEnvId = baselineEnv?.id ?? env.id;

          const baselineRow = db
            .prepare(
              `SELECT * FROM visual_baselines
               WHERE project_id = ? AND url_id = ? AND env_id = ? AND viewport_key = ?`
            )
            .get(projectId, urlRow.id, targetBaselineEnvId, vpKey) as
            | { id: string; image_path: string; width: number; height: number }
            | undefined;

          if (!baselineRow && autoBaseline && targetBaselineEnvId === env.id) {
            const bRel = path.join('baselines', 'visual', projectId, env.id, `${urlRow.id}_${vpKey}.png`);
            const bAbs = path.join(ARTIFACTS_DIR, bRel);
            fs.mkdirSync(path.dirname(bAbs), { recursive: true });
            fs.copyFileSync(currAbs, bAbs);
            db.prepare(
              `INSERT INTO visual_baselines (id, project_id, url_id, env_id, viewport_key, image_path, width, height, promoted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(project_id, url_id, env_id, viewport_key) DO UPDATE SET
                 image_path = excluded.image_path, width = excluded.width, height = excluded.height, promoted_at = excluded.promoted_at`
            ).run(randomId('vbl'), projectId, urlRow.id, env.id, vpKey, bRel, currPng.width, currPng.height, nowIso());

            newBaselines++;
            db.prepare(
              `INSERT INTO test_results
                (id, run_id, project_id, url_id, page_path, viewport_key, status, review_status, metrics_json, data_json, artifact_path, baseline_artifact_path, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              randomId('res'),
              runId,
              projectId,
              urlRow.id,
              urlRow.path,
              vpKey,
              'new_baseline',
              'baseline_created',
              JSON.stringify({ diffPercent: 0, diffPixels: 0, width: currPng.width, height: currPng.height }),
              JSON.stringify({ viewportLabel: vp.label, width: currPng.width, height: currPng.height }),
              currRel,
              bRel,
              nowIso()
            );
          } else if (!baselineRow) {
            db.prepare(
              `INSERT INTO test_results
                (id, run_id, project_id, url_id, page_path, viewport_key, status, review_status, metrics_json, data_json, artifact_path, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              randomId('res'),
              runId,
              projectId,
              urlRow.id,
              urlRow.path,
              vpKey,
              'no_baseline',
              'unreviewed',
              JSON.stringify({ diffPercent: null, diffPixels: null, width: currPng.width, height: currPng.height }),
              JSON.stringify({ viewportLabel: vp.label, baselineMissing: true }),
              currRel,
              nowIso()
            );
          } else {
            const basePngRaw = PNG.sync.read(fs.readFileSync(path.join(ARTIFACTS_DIR, baselineRow.image_path)));
            const targetW = Math.max(basePngRaw.width, currPng.width);
            const targetH = Math.max(basePngRaw.height, currPng.height);
            const basePng = padPngToSize(basePngRaw, targetW, targetH);
            const cmpPng = padPngToSize(currPng, targetW, targetH);
            const diffPng = new PNG({ width: targetW, height: targetH });

            const diffPixels = pixelmatch(basePng.data, cmpPng.data, diffPng.data, targetW, targetH, {
              threshold,
              includeAA: false,
              diffColor: [220, 38, 38],
              alpha: 0.25,
            });
            const totalPixels = targetW * targetH;
            const diffPercent = Math.round((diffPixels / totalPixels) * 10000) / 100;

            const diffRel = path.join(runDirRel, `${urlRow.id}_${vpKey}_diff.png`);
            fs.writeFileSync(path.join(ARTIFACTS_DIR, diffRel), PNG.sync.write(diffPng));

            const isChanged = diffPercent > maxDiffPercent || basePngRaw.height !== currPng.height || basePngRaw.width !== currPng.width;
            if (isChanged) changedCount++;
            else passedCount++;

            db.prepare(
              `INSERT INTO test_results
                (id, run_id, project_id, url_id, page_path, viewport_key, status, review_status, metrics_json, data_json, artifact_path, baseline_artifact_path, diff_artifact_path, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              randomId('res'),
              runId,
              projectId,
              urlRow.id,
              urlRow.path,
              vpKey,
              isChanged ? 'changed' : 'passed',
              isChanged ? 'unreviewed' : 'auto_passed',
              JSON.stringify({
                diffPercent,
                diffPixels,
                totalPixels,
                width: targetW,
                height: targetH,
                heightChanged: basePngRaw.height !== currPng.height,
              }),
              JSON.stringify({
                viewportLabel: vp.label,
                baselineEnvName: baselineEnv?.name ?? env.name,
                currentEnvName: env.name,
                baselineDimensions: `${basePngRaw.width}×${basePngRaw.height}`,
                currentDimensions: `${currPng.width}×${currPng.height}`,
                maxDiffPercent,
                threshold,
              }),
              currRel,
              baselineRow.image_path,
              diffRel,
              nowIso()
            );
          }
        } catch (err) {
          errorCount++;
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
            vpKey,
            'error',
            'unreviewed',
            JSON.stringify({ diffPercent: 0 }),
            JSON.stringify({ viewportLabel: vp.label, error: err instanceof Error ? err.message : String(err) }),
            nowIso()
          );
        }

        step++;
        db.prepare('UPDATE test_runs SET progress_current = ? WHERE id = ?').run(step, runId);
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  return {
    totalSnapshots: totalSteps,
    passedCount,
    changedCount,
    newBaselines,
    errorCount,
    viewports: viewportKeys,
  };
}
