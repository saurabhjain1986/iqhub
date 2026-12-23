import { chromium, Browser, BrowserContext } from 'playwright-core';
import { detectChromePath } from './config.js';
import { decryptJson } from './crypto.js';

export interface EnvAuthConfig {
  id: string;
  name: string;
  base_url: string;
  is_production: number;
  browserstack_local: number;
  basic_auth_encrypted: string | null;
  extra_headers_encrypted: string | null;
}

export interface ViewportPreset {
  key: string;
  label: string;
  width: number;
  height: number;
  isMobile?: boolean;
  deviceScaleFactor?: number;
}

export const VIEWPORT_PRESETS: Record<string, ViewportPreset> = {
  'desktop-1440': { key: 'desktop-1440', label: 'Desktop 1440×900', width: 1440, height: 900, isMobile: false, deviceScaleFactor: 1 },
  'desktop-1920': { key: 'desktop-1920', label: 'Desktop 1920×1080', width: 1920, height: 1080, isMobile: false, deviceScaleFactor: 1 },
  'tablet-768': { key: 'tablet-768', label: 'Tablet 768×1024', width: 768, height: 1024, isMobile: true, deviceScaleFactor: 1 },
  'mobile-390': { key: 'mobile-390', label: 'iPhone 14 (390×844)', width: 390, height: 844, isMobile: true, deviceScaleFactor: 1 },
  'mobile-412': { key: 'mobile-412', label: 'Pixel 7 (412×915)', width: 412, height: 915, isMobile: true, deviceScaleFactor: 1 },
};

export async function launchBrowser(): Promise<Browser> {
  const executablePath = detectChromePath();
  return chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu-sandbox',
    ],
  });
}

export async function createAuthenticatedContext(
  browser: Browser,
  env: EnvAuthConfig,
  viewport: ViewportPreset = VIEWPORT_PRESETS['desktop-1440']
): Promise<BrowserContext> {
  const basicAuth = decryptJson<{ username?: string; password?: string }>(env.basic_auth_encrypted);
  const extraHeaders = decryptJson<Record<string, string>>(env.extra_headers_encrypted);

  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile ?? false,
    hasTouch: viewport.isMobile ?? false,
    deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
    ignoreHTTPSErrors: true,
    httpCredentials:
      basicAuth?.username && basicAuth?.password
        ? { username: basicAuth.username, password: basicAuth.password }
        : undefined,
    extraHTTPHeaders: extraHeaders && Object.keys(extraHeaders).length > 0 ? extraHeaders : undefined,
    reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(20000);
  return context;
}

export function joinEnvUrl(baseUrl: string, pagePath: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanPath = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
  return `${cleanBase}${cleanPath}`;
}
