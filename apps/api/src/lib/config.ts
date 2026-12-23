import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../../../..');
export const DATA_DIR = path.resolve(process.env.IQHUB_DATA_DIR || path.join(ROOT_DIR, 'data'));
export const ARTIFACTS_DIR = path.join(DATA_DIR, 'artifacts');
export const BS_RUNS_DIR = path.join(DATA_DIR, 'bs-runs');
export const DB_PATH = path.join(DATA_DIR, 'iqhub.sqlite');
export const KEY_FILE = path.join(DATA_DIR, '.master.key');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(BS_RUNS_DIR, { recursive: true });

export const PORT = Number(process.env.PORT || 4100);
export const WEB_ORIGIN = process.env.WEB_ORIGIN || `http://localhost:${PORT}`;
export const PUBLIC_URL = process.env.IQHUB_PUBLIC_URL || `http://localhost:${PORT}`;
export const ALLOW_LOCAL_TARGETS = process.env.IQHUB_ALLOW_LOCAL_TARGETS !== '0';
export const WEB_DIST_DIR = path.resolve(process.env.IQHUB_WEB_DIST || path.join(ROOT_DIR, 'apps/web/dist'));

export function detectChromePath(): string | undefined {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean) as string[];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/**
 * Basic SSRF protection: always blocks cloud metadata IPs and non-http(s) schemes.
 * Localhost/private ranges are controlled by IQHUB_ALLOW_LOCAL_TARGETS (enabled for local QA dev).
 */
export function validateTargetUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid URL format' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, error: 'Only http:// and https:// URLs are permitted' };
  }
  const host = parsed.hostname.toLowerCase();
  const blockedHosts = ['169.254.169.254', 'metadata.google.internal', 'metadata.internal'];
  if (blockedHosts.includes(host)) {
    return { ok: false, error: 'Target host is blocked by SSRF policy' };
  }
  if (!ALLOW_LOCAL_TARGETS) {
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return { ok: false, error: 'Private/loopback hosts are disabled in this deployment' };
    }
  }
  return { ok: true, normalized: parsed.toString() };
}

export function resolveArtifactPath(relativePath: string): string {
  const clean = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.resolve(ARTIFACTS_DIR, clean);
  if (!full.startsWith(ARTIFACTS_DIR + path.sep) && full !== ARTIFACTS_DIR) {
    throw new Error('Invalid artifact path');
  }
  return full;
}
