import fs from 'node:fs';
import path from 'node:path';
import { diffLines, diffWords } from 'diff';
import { db, nowIso } from '../lib/db.js';
import { ARTIFACTS_DIR } from '../lib/config.js';
import { randomId } from '../lib/crypto.js';
import { createAuthenticatedContext, EnvAuthConfig, joinEnvUrl, launchBrowser } from '../lib/browser.js';
import { emitRunUpdate } from '../lib/events.js';

export interface ContentSnapshot {
  url: string;
  path: string;
  envName: string;
  capturedAt: string;
  title: string;
  metaDescription: string;
  canonical: string;
  lang: string;
  textBlocks: Array<{ tag: string; selector: string; text: string }>;
  fullText: string;
  links: Array<{ text: string; href: string; normalizedHref: string; rel: string; target: string; isInternal: boolean }>;
  images: Array<{ src: string; alt: string }>;
}

export interface ContentRunConfig {
  excludeSelectors?: string[];
  maskRegexes?: string[];
  settleMs?: number;
  autoSetBaselineIfMissing?: boolean;
  normalizeHosts?: boolean;
}

function normalizeText(text: string, maskRegexes: string[]): string {
  let out = text.replace(/\s+/g, ' ').trim();
  for (const pattern of maskRegexes) {
    try {
      const re = new RegExp(pattern, 'g');
      out = out.replace(re, '[MASKED]');
    } catch {
      // ignore invalid user regex
    }
  }
  return out;
}

export async function runContentEngine(params: {
  runId: string;
  teamId: string;
  projectId: string;
  env: EnvAuthConfig;
  baselineEnv: EnvAuthConfig | null;
  urls: Array<{ id: string; path: string; label: string }>;
  config: ContentRunConfig;
}): Promise<Record<string, unknown>> {
  const { runId, teamId, projectId, env, baselineEnv, urls, config } = params;
  const excludeSelectors = config.excludeSelectors ?? [];
  const maskRegexes = config.maskRegexes ?? [];
  const settleMs = Math.min(Math.max(config.settleMs ?? 500, 0), 8000);
  const autoBaseline = config.autoSetBaselineIfMissing !== false;
  const normalizeHosts = config.normalizeHosts !== false;

  const runDirRel = path.join('runs', runId);
  const runDirAbs = path.join(ARTIFACTS_DIR, runDirRel);
  fs.mkdirSync(runDirAbs, { recursive: true });

  const browser = await launchBrowser();
  let matchedPages = 0;
  let diffPages = 0;
  let newBaselines = 0;
  let totalLinkDiffs = 0;
  let errorPages = 0;
  let similaritySum = 0;

  try {
    const context = await createAuthenticatedContext(browser, env);
    const baseHost = new URL(env.base_url).host;

    for (let i = 0; i < urls.length; i++) {
      const urlRow = urls[i];
      const fullUrl = joinEnvUrl(env.base_url, urlRow.path);
      emitRunUpdate({
        runId,
        projectId,
        teamId,
        module: 'content',
        status: 'running',
        progressCurrent: i,
        progressTotal: urls.length,
        message: `Capturing ${urlRow.path}`,
      });

      try {
        const page = await context.newPage();
        await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        if (settleMs > 0) await page.waitForTimeout(settleMs);

        const raw = await page.evaluate(
          ({ excludes, host }) => {
            const excludedSet = new Set<Element>();
            for (const sel of excludes) {
              try {
                document.querySelectorAll(sel).forEach((el) => excludedSet.add(el));
              } catch {
                // skip invalid selector
              }
            }
            const isExcluded = (el: Element): boolean => {
              let cur: Element | null = el;
              while (cur) {
                if (excludedSet.has(cur)) return true;
                cur = cur.parentElement;
              }
              return false;
            };

            const title = (document.title || '').trim();
            const metaDescription =
              document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || '';
            const canonical =
              document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() || '';
            const lang = document.documentElement.getAttribute('lang') || '';

            const blockTags = 'h1,h2,h3,h4,h5,h6,p,li,button,a,label,th,td,dt,dd,figcaption,blockquote';
            const textBlocks: Array<{ tag: string; selector: string; text: string }> = [];
            const seen = new Set<string>();
            document.querySelectorAll(blockTags).forEach((el, idx) => {
              if (isExcluded(el)) return;
              const htmlEl = el as HTMLElement;
              const style = window.getComputedStyle(htmlEl);
              if (style.display === 'none' || style.visibility === 'hidden') return;
              // Skip container anchors/list items that duplicate inner heading/paragraph text
              const directText = (htmlEl.innerText || htmlEl.textContent || '').replace(/\s+/g, ' ').trim();
              if (!directText || directText.length < 2) return;
              const key = `${el.tagName.toLowerCase()}::${directText}`;
              if (seen.has(key)) return;
              seen.add(key);
              const selector = el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}:nth(${idx})`;
              textBlocks.push({ tag: el.tagName.toLowerCase(), selector, text: directText });
            });

            const links: Array<{ text: string; href: string; normalizedHref: string; rel: string; target: string; isInternal: boolean }> = [];
            document.querySelectorAll('a[href]').forEach((a) => {
              if (isExcluded(a)) return;
              const rawHref = a.getAttribute('href') || '';
              if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
              let absHref = rawHref;
              let normalizedHref = rawHref;
              let isInternal = false;
              try {
                const u = new URL(rawHref, window.location.href);
                absHref = u.toString();
                isInternal = u.host === host;
                normalizedHref = isInternal ? `${u.pathname}${u.search}` : u.toString();
              } catch {
                // leave as raw
              }
              links.push({
                text: (a.textContent || '').replace(/\s+/g, ' ').trim() || '[No text]',
                href: absHref,
                normalizedHref,
                rel: a.getAttribute('rel') || '',
                target: a.getAttribute('target') || '',
                isInternal,
              });
            });

            const images: Array<{ src: string; alt: string }> = [];
            document.querySelectorAll('img').forEach((img) => {
              if (isExcluded(img)) return;
              images.push({
                src: img.getAttribute('src') || '',
                alt: img.getAttribute('alt') || '',
              });
            });

            return { title, metaDescription, canonical, lang, textBlocks, links, images };
          },
          { excludes: excludeSelectors, host: baseHost }
        );

        await page.close();

        const normalizedBlocks = raw.textBlocks.map((b) => ({
          ...b,
          text: normalizeText(b.text, maskRegexes),
        }));
        const snapshot: ContentSnapshot = {
          url: fullUrl,
          path: urlRow.path,
          envName: env.name,
          capturedAt: nowIso(),
          title: normalizeText(raw.title, maskRegexes),
          metaDescription: normalizeText(raw.metaDescription, maskRegexes),
          canonical: raw.canonical,
          lang: raw.lang,
          textBlocks: normalizedBlocks,
          fullText: normalizedBlocks.map((b) => `[${b.tag}] ${b.text}`).join('\n'),
          links: raw.links,
          images: raw.images,
        };

        const snapRel = path.join(runDirRel, `${urlRow.id}.json`);
        fs.writeFileSync(path.join(ARTIFACTS_DIR, snapRel), JSON.stringify(snapshot, null, 2));

        // Look up baseline for baselineEnv (or same env)
        const targetBaselineEnvId = baselineEnv?.id ?? env.id;
        const baselineRow = db
          .prepare(
            'SELECT * FROM content_baselines WHERE project_id = ? AND url_id = ? AND env_id = ?'
          )
          .get(projectId, urlRow.id, targetBaselineEnvId) as { id: string; snapshot_path: string } | undefined;

        if (!baselineRow && autoBaseline && targetBaselineEnvId === env.id) {
          const bRel = path.join('baselines', 'content', projectId, env.id, `${urlRow.id}.json`);
          const bAbs = path.join(ARTIFACTS_DIR, bRel);
          fs.mkdirSync(path.dirname(bAbs), { recursive: true });
          fs.writeFileSync(bAbs, JSON.stringify(snapshot, null, 2));
          db.prepare(
            `INSERT INTO content_baselines (id, project_id, url_id, env_id, snapshot_path, summary_json, promoted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(project_id, url_id, env_id) DO UPDATE SET snapshot_path = excluded.snapshot_path, promoted_at = excluded.promoted_at`
          ).run(
            randomId('cbl'),
            projectId,
            urlRow.id,
            env.id,
            bRel,
            JSON.stringify({ blocks: snapshot.textBlocks.length, links: snapshot.links.length }),
            nowIso()
          );
          newBaselines++;
          similaritySum += 100;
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
            'content',
            'new_baseline',
            'baseline_created',
            JSON.stringify({ similarity: 100, textChanges: 0, linkChanges: 0, blocks: snapshot.textBlocks.length, links: snapshot.links.length }),
            JSON.stringify({
              title: snapshot.title,
              metaDescription: snapshot.metaDescription,
              baselineMissing: false,
              textDiff: [],
              wordDiff: [],
              linkDiffs: { added: [], removed: [], changed: [] },
              linksCount: snapshot.links.length,
              blocksCount: snapshot.textBlocks.length,
              metaChanges: [],
              sampleLinks: snapshot.links.slice(0, 50),
            }),
            snapRel,
            bRel,
            nowIso()
          );
          continue;
        }

        if (!baselineRow) {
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
            'content',
            'no_baseline',
            'unreviewed',
            JSON.stringify({ similarity: null, textChanges: 0, linkChanges: 0, blocks: snapshot.textBlocks.length, links: snapshot.links.length }),
            JSON.stringify({
              title: snapshot.title,
              metaDescription: snapshot.metaDescription,
              baselineMissing: true,
              textDiff: [],
              wordDiff: [],
              linkDiffs: { added: [], removed: [], changed: [] },
              metaChanges: [],
              sampleLinks: snapshot.links.slice(0, 50),
            }),
            snapRel,
            nowIso()
          );
          continue;
        }

        const baselineSnap = JSON.parse(
          fs.readFileSync(path.join(ARTIFACTS_DIR, baselineRow.snapshot_path), 'utf8')
        ) as ContentSnapshot;

        const lineDiff = diffLines(baselineSnap.fullText, snapshot.fullText);
        const wordDiff = diffWords(baselineSnap.fullText, snapshot.fullText);
        const textChanges = lineDiff.filter((d) => d.added || d.removed).length;

        // Calculate similarity based on unchanged chars vs total chars
        let unchangedChars = 0;
        let totalChars = 0;
        for (const part of wordDiff) {
          totalChars += part.value.length;
          if (!part.added && !part.removed) unchangedChars += part.value.length;
        }
        const similarity = totalChars === 0 ? 100 : Math.round((unchangedChars / totalChars) * 1000) / 10;

        // Compare metadata
        const metaChanges: Array<{ field: string; before: string; after: string }> = [];
        if (baselineSnap.title !== snapshot.title) {
          metaChanges.push({ field: 'title', before: baselineSnap.title, after: snapshot.title });
        }
        if (baselineSnap.metaDescription !== snapshot.metaDescription) {
          metaChanges.push({ field: 'metaDescription', before: baselineSnap.metaDescription, after: snapshot.metaDescription });
        }
        if (baselineSnap.lang !== snapshot.lang) {
          metaChanges.push({ field: 'lang', before: baselineSnap.lang, after: snapshot.lang });
        }

        // Compare links (using normalizedHref when cross-env host normalization is on)
        const keyFn = (l: ContentSnapshot['links'][0]) => (normalizeHosts ? l.normalizedHref : l.href);
        const baseMap = new Map<string, ContentSnapshot['links'][0]>();
        const currMap = new Map<string, ContentSnapshot['links'][0]>();
        baselineSnap.links.forEach((l) => baseMap.set(`${keyFn(l)}::${l.text}`, l));
        snapshot.links.forEach((l) => currMap.set(`${keyFn(l)}::${l.text}`, l));

        const addedLinks: ContentSnapshot['links'] = [];
        const removedLinks: ContentSnapshot['links'] = [];
        const changedLinks: Array<{ text: string; before: string; after: string }> = [];

        for (const [k, l] of currMap.entries()) {
          if (!baseMap.has(k)) addedLinks.push(l);
        }
        for (const [k, l] of baseMap.entries()) {
          if (!currMap.has(k)) removedLinks.push(l);
        }

        // Detect links with same text but different href
        const remByText = new Map<string, ContentSnapshot['links'][0]>();
        removedLinks.forEach((l) => remByText.set(l.text, l));
        const finalAdded: ContentSnapshot['links'] = [];
        for (const l of addedLinks) {
          const match = remByText.get(l.text);
          if (match && keyFn(match) !== keyFn(l)) {
            changedLinks.push({ text: l.text, before: keyFn(match), after: keyFn(l) });
            remByText.delete(l.text);
            const idx = removedLinks.findIndex((r) => r === match);
            if (idx >= 0) removedLinks.splice(idx, 1);
          } else {
            finalAdded.push(l);
          }
        }

        const linkChanges = finalAdded.length + removedLinks.length + changedLinks.length;
        totalLinkDiffs += linkChanges;
        similaritySum += similarity;

        const hasChanges = textChanges > 0 || linkChanges > 0 || metaChanges.length > 0;
        if (hasChanges) diffPages++;
        else matchedPages++;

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
          'content',
          hasChanges ? 'changed' : 'passed',
          hasChanges ? 'unreviewed' : 'auto_passed',
          JSON.stringify({
            similarity,
            textChanges,
            linkChanges,
            metaChanges: metaChanges.length,
            blocks: snapshot.textBlocks.length,
            links: snapshot.links.length,
          }),
          JSON.stringify({
            title: snapshot.title,
            baselineTitle: baselineSnap.title,
            metaDescription: snapshot.metaDescription,
            baselineEnvName: baselineSnap.envName,
            currentEnvName: snapshot.envName,
            baselineMissing: false,
            textDiff: lineDiff.map((d) => ({
              value: d.value,
              added: Boolean(d.added),
              removed: Boolean(d.removed),
            })),
            wordDiff: wordDiff.slice(0, 400).map((d) => ({
              value: d.value,
              added: Boolean(d.added),
              removed: Boolean(d.removed),
            })),
            linkDiffs: { added: finalAdded, removed: removedLinks, changed: changedLinks },
            metaChanges,
            sampleLinks: snapshot.links.slice(0, 60),
          }),
          snapRel,
          baselineRow.snapshot_path,
          nowIso()
        );
      } catch (err) {
        errorPages++;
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
          'content',
          'error',
          'unreviewed',
          JSON.stringify({ similarity: 0, textChanges: 0, linkChanges: 0 }),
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

  const compared = matchedPages + diffPages + newBaselines;
  return {
    totalPages: urls.length,
    matchedPages,
    diffPages,
    newBaselines,
    errorPages,
    totalLinkDiffs,
    avgSimilarity: compared > 0 ? Math.round((similaritySum / compared) * 10) / 10 : 0,
  };
}
