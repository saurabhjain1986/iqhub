import { db, nowIso } from '../lib/db.js';
import { randomId } from '../lib/crypto.js';
import { createAuthenticatedContext, EnvAuthConfig, joinEnvUrl, launchBrowser } from '../lib/browser.js';
import { emitRunUpdate } from '../lib/events.js';

export interface TagRuleRow {
  id: string;
  name: string;
  vendor: 'gtm' | 'ga4' | 'adobe' | 'any';
  event_name: string;
  url_pattern: string;
  required_params_json: string;
  trigger_type: string;
  enabled: number;
}

interface CapturedBeacon {
  vendor: 'gtm' | 'ga4' | 'adobe';
  url: string;
  method: string;
  status: number;
  eventName: string;
  params: Record<string, string>;
  phase: 'page_load' | 'interaction';
  triggerElement?: string;
}

interface DiscoveredElement {
  id: string;
  tag: string;
  type: string;
  text: string;
  href?: string;
  selector: string;
  hasTrackAttr: boolean;
  isDestructive: boolean;
  status: 'fired' | 'missing' | 'warning' | 'skipped_safe';
  firedEvents: string[];
  suggestion?: string;
  suggestedSnippet?: string;
}

interface TagSuggestion {
  severity: 'high' | 'medium' | 'low';
  category: string;
  message: string;
  element?: string;
  snippet?: string;
}

function classifyBeaconVendor(url: string): 'gtm' | 'ga4' | 'adobe' | null {
  const u = url.toLowerCase();
  if (u.includes('googletagmanager.com/gtm.js') || u.includes('googletagmanager.com/gtag/js')) return 'gtm';
  if (u.includes('google-analytics.com/g/collect') || u.includes('/g/collect?') || u.includes('google-analytics.com/collect')) return 'ga4';
  if (u.includes('/b/ss/') || u.includes('omtrdc.net') || u.includes('adobedc.net/ee') || u.includes('assets.adobedtm.com')) return 'adobe';
  return null;
}

function parseQueryParams(rawUrl: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.forEach((v, k) => {
      out[k] = v;
    });
  } catch {
    // ignore malformed URL
  }
  return out;
}

const PII_EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const DESTRUCTIVE_WORDS = /\b(delete|remove|logout|sign\s*out|pay\s*now|purchase|complete\s*order|place\s*order|unsubscribe|cancel\s*subscription|destroy)\b/i;

export async function runTagAuditEngine(params: {
  runId: string;
  teamId: string;
  projectId: string;
  env: EnvAuthConfig;
  urls: Array<{ id: string; path: string; label: string }>;
  config: { simulateInteractions?: boolean; maxInteractionsPerPage?: number };
}): Promise<Record<string, unknown>> {
  const { runId, teamId, projectId, env, urls, config } = params;
  const simulateInteractions = config.simulateInteractions !== false;
  const maxInteractions = Math.min(config.maxInteractionsPerPage ?? 8, 20);

  const rules = db
    .prepare('SELECT * FROM tag_rules WHERE project_id = ? AND enabled = 1')
    .all(projectId) as unknown as TagRuleRow[];

  const browser = await launchBrowser();
  let totalBeacons = 0;
  let failedBeacons = 0;
  let passedRules = 0;
  let failedRules = 0;
  let totalSuggestions = 0;
  let scoreSum = 0;

  try {
    const context = await createAuthenticatedContext(browser, env);

    for (let i = 0; i < urls.length; i++) {
      const urlRow = urls[i];
      const fullUrl = joinEnvUrl(env.base_url, urlRow.path);
      emitRunUpdate({
        runId,
        projectId,
        teamId,
        module: 'tag_audit',
        status: 'running',
        progressCurrent: i,
        progressTotal: urls.length,
        message: `Auditing analytics tags on ${urlRow.path}`,
      });

      try {
        const page = await context.newPage();
        const beacons: CapturedBeacon[] = [];
        let currentPhase: 'page_load' | 'interaction' = 'page_load';
        let currentTrigger: string | undefined;

        // Intercept dataLayer pushes & Adobe calls from the very start
        await page.addInitScript(() => {
          const w = window as unknown as Record<string, unknown>;
          w.__iqhubDataLayerLog = [];
          w.__iqhubAdobeLog = [];
          w.__iqhubAlloyLog = [];

          const wrapPush = (arr: unknown[]) => {
            const orig = arr.push.bind(arr);
            arr.push = (...args: unknown[]) => {
              try {
                (w.__iqhubDataLayerLog as unknown[]).push(...JSON.parse(JSON.stringify(args)));
              } catch {
                (w.__iqhubDataLayerLog as unknown[]).push({ _unserializable: true });
              }
              return orig(...args);
            };
          };

          if (Array.isArray(w.dataLayer)) {
            wrapPush(w.dataLayer);
          } else {
            const arr: unknown[] = [];
            wrapPush(arr);
            Object.defineProperty(w, 'dataLayer', {
              configurable: true,
              get: () => arr,
              set: (val) => {
                if (Array.isArray(val)) {
                  val.forEach((v) => (w.__iqhubDataLayerLog as unknown[]).push(v));
                  wrapPush(val);
                }
              },
            });
          }
        });

        page.on('response', (res) => {
          const rUrl = res.url();
          const vendor = classifyBeaconVendor(rUrl);
          if (!vendor) return;
          const req = res.request();
          const qp = parseQueryParams(rUrl);
          const postData = req.postData() || '';
          if (postData && postData.includes('=')) {
            postData.split('&').forEach((pair) => {
              const [k, v] = pair.split('=');
              if (k && v && !qp[k]) {
                try {
                  qp[decodeURIComponent(k)] = decodeURIComponent(v);
                } catch {
                  qp[k] = v;
                }
              }
            });
          }
          const eventName =
            qp.en ||
            qp.pev2 ||
            qp.event ||
            qp.t ||
            (vendor === 'gtm' ? 'gtm_container_load' : vendor === 'adobe' ? 'adobe_beacon' : 'ga4_event');
          beacons.push({
            vendor,
            url: rUrl,
            method: req.method(),
            status: res.status(),
            eventName,
            params: qp,
            phase: currentPhase,
            triggerElement: currentTrigger,
          });
        });

        // Fulfill external analytics endpoints cleanly in local/offline QA tests while recording? No — let real calls finish, only abort navigation away during safe clicks
        await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForLoadState('networkidle', { timeout: 7000 }).catch(() => {});
        await page.waitForTimeout(700);

        // Snapshot containers and page-load logs
        const runtimeInfo = await page.evaluate(() => {
          const w = window as unknown as Record<string, unknown>;
          const gtm = w.google_tag_manager as Record<string, unknown> | undefined;
          const gtmIds = gtm ? Object.keys(gtm).filter((k) => /^(GTM|G|AW|DC)-/.test(k)) : [];
          const hasSatellite = Boolean(w._satellite);
          const hasAdobeS = Boolean(w.s);
          const hasAlloy = typeof w.alloy === 'function';
          const dlEvents = Array.isArray(w.dataLayer) ? JSON.parse(JSON.stringify(w.dataLayer)) : [];
          const dlLog = Array.isArray(w.__iqhubDataLayerLog) ? w.__iqhubDataLayerLog : [];
          return { gtmIds, hasSatellite, hasAdobeS, hasAlloy, dlEvents, dlLog };
        });

        // Discover interactive elements
        const rawElements = await page.evaluate(() => {
          const els = Array.from(document.querySelectorAll('a, button, [role="button"], input[type="submit"], form'));
          return els.slice(0, 60).map((el, idx) => {
            const h = el as HTMLElement;
            const rect = h.getBoundingClientRect();
            const text = (h.innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
            const selector = el.id
              ? `#${CSS.escape(el.id)}`
              : el.getAttribute('data-track')
              ? `[data-track="${el.getAttribute('data-track')}"]`
              : el.getAttribute('data-testid')
              ? `[data-testid="${el.getAttribute('data-testid')}"]`
              : `${el.tagName.toLowerCase()}:nth-of-type(${idx + 1})`;
            return {
              id: `el_${idx}`,
              tag: el.tagName.toLowerCase(),
              type: el.getAttribute('type') || (el.tagName.toLowerCase() === 'a' ? 'link' : 'button'),
              text: text || `[${el.tagName.toLowerCase()}]`,
              href: el.getAttribute('href') || undefined,
              selector,
              visible: rect.width > 0 && rect.height > 0,
              hasTrackAttr: Boolean(
                el.getAttribute('data-track') ||
                  el.getAttribute('data-analytics') ||
                  el.getAttribute('data-gtm') ||
                  el.getAttribute('data-event')
              ),
            };
          }).filter((e) => e.visible);
        });

        const discovered: DiscoveredElement[] = [];
        currentPhase = 'interaction';

        // Safely trigger click events on non-destructive elements
        let interacted = 0;
        for (const el of rawElements) {
          const isDestructive = DESTRUCTIVE_WORDS.test(el.text) || el.type === 'submit' || el.tag === 'form';
          if (isDestructive || env.is_production === 1 && !el.hasTrackAttr) {
            discovered.push({
              ...el,
              isDestructive,
              status: 'skipped_safe',
              firedEvents: [],
              suggestion: isDestructive
                ? 'Skipped automatically to prevent destructive side effect; validate with a safe test journey.'
                : 'Skipped untagged element click on Production environment.',
            });
            continue;
          }

          const firedEvents: string[] = [];
          if (simulateInteractions && interacted < maxInteractions && (el.tag === 'button' || el.tag === 'a')) {
            interacted++;
            currentTrigger = el.text;
            try {
              const beforeLen = await page.evaluate(() => {
                const w = window as unknown as Record<string, unknown>;
                return Array.isArray(w.dataLayer) ? w.dataLayer.length : 0;
              });
              const beforeBeaconLen = beacons.length;

              await page.evaluate((sel) => {
                const target = document.querySelector(sel) as HTMLElement | null;
                if (!target) return;
                // Prevent leaving the page while testing click tracking handlers
                const preventNav = (e: Event) => {
                  if (target.tagName === 'A') e.preventDefault();
                };
                target.addEventListener('click', preventNav, { once: true });
                target.click();
              }, el.selector);

              await page.waitForTimeout(250);

              const newDlEntries = await page.evaluate((prev) => {
                const w = window as unknown as Record<string, unknown>;
                const dl = Array.isArray(w.dataLayer) ? w.dataLayer : [];
                return dl.slice(prev).map((e: Record<string, unknown>) => (e && typeof e === 'object' ? String(e.event || 'dataLayer_push') : 'push'));
              }, beforeLen);

              const newBeacons = beacons.slice(beforeBeaconLen).map((b) => b.eventName);
              firedEvents.push(...new Set([...newDlEntries, ...newBeacons]));
            } catch {
              // ignore individual click errors
            }
          }

          const hasAnyEvent = firedEvents.length > 0;
          const isImportantCta = el.tag === 'button' || el.hasTrackAttr || /sign\s*up|get\s*started|book|buy|add\s*to\s*cart|contact|download|subscribe|demo/i.test(el.text);
          const safeSlug = el.text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'cta';

          discovered.push({
            ...el,
            isDestructive: false,
            status: hasAnyEvent ? 'fired' : isImportantCta ? 'missing' : 'warning',
            firedEvents,
            suggestion: hasAnyEvent
              ? undefined
              : isImportantCta
              ? `No analytics event fired when interacting with "${el.text}". Add a click event with event_name, cta_text, and page_path.`
              : `Consider tagging "${el.text}" if it represents a meaningful conversion or navigation step.`,
            suggestedSnippet: hasAnyEvent
              ? undefined
              : `window.dataLayer = window.dataLayer || [];\nwindow.dataLayer.push({\n  event: 'cta_click',\n  element_text: '${el.text.replace(/'/g, "\\'")}',\n  event_label: '${safeSlug}',\n  page_path: '${urlRow.path}'\n});`,
          });
        }

        await page.close();

        // Evaluate suggestions (deterministic rules)
        const suggestions: TagSuggestion[] = [];
        const hasAnyContainer = runtimeInfo.gtmIds.length > 0 || runtimeInfo.hasSatellite || runtimeInfo.hasAdobeS || runtimeInfo.hasAlloy;

        if (!hasAnyContainer) {
          suggestions.push({
            severity: 'high',
            category: 'Tag Container Missing',
            message: 'Neither Google Tag Manager / GA4 nor Adobe Analytics (_satellite / AppMeasurement / Alloy) was detected on this page.',
            snippet: `<!-- Add GTM container or Adobe Launch script in <head> -->\nwindow.dataLayer = window.dataLayer || [];\nwindow.dataLayer.push({ event: 'page_view', page_path: '${urlRow.path}' });`,
          });
        }

        // Check failed beacons
        const badBeacons = beacons.filter((b) => b.status >= 400 || b.status === 0);
        failedBeacons += badBeacons.length;
        for (const b of badBeacons) {
          suggestions.push({
            severity: 'high',
            category: 'Beacon Failed',
            message: `${b.vendor.toUpperCase()} request "${b.eventName}" returned HTTP ${b.status}. Verify CSP headers, endpoint URL, and ad-blockers.`,
          });
        }

        // Check duplicate page_view events
        const dlList = (runtimeInfo.dlEvents as Array<Record<string, unknown>>).filter((x) => x && typeof x === 'object');
        const pageViewCount = dlList.filter((e) => e.event === 'page_view' || e.event === 'pageView').length;
        if (pageViewCount > 1) {
          suggestions.push({
            severity: 'medium',
            category: 'Duplicate Firing',
            message: `Detected ${pageViewCount} page_view events in dataLayer on a single page load. Deduplicate to avoid inflated session metrics.`,
          });
        }

        // Check undefined/null/PII in dataLayer & beacons
        for (const entry of dlList) {
          for (const [k, v] of Object.entries(entry)) {
            const valStr = typeof v === 'string' ? v : JSON.stringify(v ?? '');
            if (v === undefined || v === null || valStr === 'undefined' || valStr === 'NaN' || valStr === '[object Object]') {
              suggestions.push({
                severity: 'medium',
                category: 'Data Quality',
                message: `dataLayer key "${k}" contains an invalid/placeholder value (${JSON.stringify(v)}). Populate with a valid value or omit when unavailable.`,
              });
            }
            if (PII_EMAIL_RE.test(valStr)) {
              suggestions.push({
                severity: 'high',
                category: 'PII Risk',
                message: `Possible email address detected in dataLayer key "${k}". Hash or strip PII before sending to analytics vendors.`,
              });
            }
          }
        }
        for (const b of beacons) {
          if (PII_EMAIL_RE.test(b.url)) {
            suggestions.push({
              severity: 'high',
              category: 'PII Risk',
              message: `Possible email address detected inside ${b.vendor.toUpperCase()} beacon URL parameters.`,
            });
          }
        }

        // Add top missing CTA suggestions
        discovered
          .filter((e) => e.status === 'missing')
          .slice(0, 5)
          .forEach((e) => {
            suggestions.push({
              severity: 'medium',
              category: 'Missing Event',
              message: e.suggestion || `Missing click tag on "${e.text}"`,
              element: e.text,
              snippet: e.suggestedSnippet,
            });
          });

        // Evaluate custom project tag rules
        const applicableRules = rules.filter((r) => r.url_pattern === '*' || urlRow.path.includes(r.url_pattern));
        const ruleResults = applicableRules.map((rule) => {
          const reqParams = JSON.parse(rule.required_params_json || '[]') as string[];
          const matchingDl = dlList.find((e) => e.event === rule.event_name);
          const matchingBeacon = beacons.find(
            (b) =>
              b.eventName === rule.event_name &&
              (rule.vendor === 'any' || b.vendor === rule.vendor)
          );
          const found = Boolean(matchingDl || matchingBeacon);
          const missingParams = found
            ? reqParams.filter((p) => {
                const inDl = matchingDl && matchingDl[p] !== undefined && matchingDl[p] !== '' && matchingDl[p] !== 'undefined';
                const inBeacon = matchingBeacon && matchingBeacon.params[p] !== undefined && matchingBeacon.params[p] !== '';
                return !inDl && !inBeacon;
              })
            : reqParams;
          const passed = found && missingParams.length === 0;
          if (passed) passedRules++;
          else failedRules++;
          return {
            ruleId: rule.id,
            name: rule.name,
            vendor: rule.vendor,
            eventName: rule.event_name,
            found,
            passed,
            missingParams,
          };
        });

        totalBeacons += beacons.length;
        totalSuggestions += suggestions.length;

        const missingCtas = discovered.filter((d) => d.status === 'missing').length;
        const firedCount = discovered.filter((d) => d.status === 'fired').length;
        const pageScore = Math.max(
          0,
          Math.min(
            100,
            Math.round(
              100 -
                (hasAnyContainer ? 0 : 35) -
                badBeacons.length * 15 -
                ruleResults.filter((r) => !r.passed).length * 12 -
                missingCtas * 6 -
                (pageViewCount > 1 ? 10 : 0)
            )
          )
        );
        scoreSum += pageScore;

        const pageStatus = pageScore >= 85 ? 'passed' : pageScore >= 60 ? 'warning' : 'failed';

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
          'tags',
          pageStatus,
          pageStatus === 'passed' ? 'auto_passed' : 'unreviewed',
          JSON.stringify({
            score: pageScore,
            beacons: beacons.length,
            failedBeacons: badBeacons.length,
            elementsChecked: discovered.length,
            firedElements: firedCount,
            missingElements: missingCtas,
            suggestions: suggestions.length,
            rulesPassed: ruleResults.filter((r) => r.passed).length,
            rulesTotal: ruleResults.length,
          }),
          JSON.stringify({
            containers: {
              gtmIds: runtimeInfo.gtmIds,
              adobeLaunch: runtimeInfo.hasSatellite,
              adobeAppMeasurement: runtimeInfo.hasAdobeS,
              adobeWebSdk: runtimeInfo.hasAlloy,
            },
            dataLayer: dlList.slice(0, 40),
            beacons: beacons.slice(0, 60),
            elements: discovered,
            ruleResults,
            suggestions,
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
          'tags',
          'error',
          'unreviewed',
          JSON.stringify({ score: 0, beacons: 0, suggestions: 0 }),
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

  return {
    totalPages: urls.length,
    avgScore: urls.length > 0 ? Math.round(scoreSum / urls.length) : 0,
    totalBeacons,
    failedBeacons,
    passedRules,
    failedRules,
    totalSuggestions,
  };
}
