import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve(process.cwd(), 'package.json'));
const PLAYWRIGHT_PATH = '/usr/local/share/bun-global/node_modules/playwright';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PwPage = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const { chromium } = require(PLAYWRIGHT_PATH) as { chromium: { launch: (opts?: Record<string, unknown>) => Promise<any> } };

export const REPORT_DIR = '/tmp/orvex-pw-report';
export const SCREENSHOT_DIR = path.join(REPORT_DIR, 'screenshots');

export interface IsolatedServer {
  baseUrl: string;
  dbPath: string;
  port: number;
  proc: ChildProcess;
  stop: () => Promise<void>;
}

export async function startIsolatedServer(options?: {
  port?: number;
  demoMode?: boolean;
  dbPath?: string;
}): Promise<IsolatedServer> {
  const port = options?.port ?? 3110 + Math.floor(Math.random() * 500);
  const dbPath = options?.dbPath ?? `/tmp/orvex-pw-${process.pid}-${Date.now()}.db`;
  const demoMode = options?.demoMode ?? true;

  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
  }

  let logs = '';
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const proc = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(port),
      ORVEX_DB_PATH: dbPath,
      ORVEX_DEMO_MODE: demoMode ? 'true' : 'false',
      DISABLE_HMR: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout?.on('data', (d) => {
    logs += d.toString();
  });
  proc.stderr?.on('data', (d) => {
    logs += d.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Isolated server exited prematurely (${proc.exitCode}): ${logs}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!ready) {
    try {
      if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
    } catch {}
    throw new Error(`Timed out waiting for isolated server on ${baseUrl}: ${logs}`);
  }

  return {
    baseUrl,
    dbPath,
    port,
    proc,
    stop: async () => {
      try {
        if (proc.pid) process.kill(-proc.pid, 'SIGTERM');
      } catch {}
      await new Promise<void>((resolve) => {
        if (proc.exitCode !== null) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          try {
            if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
          } catch {}
          resolve();
        }, 1000);
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
      proc.stdout?.destroy();
      proc.stderr?.destroy();
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix);
      }
    },
  };
}

export interface PageTelemetry {
  consoleErrors: string[];
  pageErrors: string[];
  http5xx: string[];
  requestFailed: string[];
  reset: () => void;
}

export function attachTelemetry(page: PwPage): PageTelemetry {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const http5xx: string[] = [];
  const requestFailed: string[] = [];

  page.on('console', (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore expected 401/403 during negative RBAC tests only if test resets, otherwise capture all
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err: unknown) => {
    pageErrors.push(String((err as { message?: string })?.message || err));
  });
  page.on('response', (res: { status: () => number; url: () => string }) => {
    if (res.status() >= 500) {
      http5xx.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on('requestfailed', (req: { failure: () => { errorText?: string } | null; method: () => string; url: () => string }) => {
    // Ignore aborted requests on fast navigation or intentional offline tests
    const errText = req.failure()?.errorText || '';
    if (!errText.includes('ERR_ABORTED') && !errText.includes('ERR_INTERNET_DISCONNECTED')) {
      requestFailed.push(`${req.method()} ${req.url()} (${errText})`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    http5xx,
    requestFailed,
    reset: () => {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      http5xx.length = 0;
      requestFailed.length = 0;
    },
  };
}

export async function loginViaUi(
  page: PwPage,
  baseUrl: string,
  email: string,
  password: string,
): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button', { timeout: 15_000 });
  const enterBtn = page.getByRole('button', { name: /تسجيل الدخول لمنشأة|دخول$/ }).first();
  if (await enterBtn.isVisible().catch(() => false)) {
    await enterBtn.click();
  }
  await page.locator('input[placeholder="name@company.com"], input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /دخول آمن|دخول|تسجيل الدخول/ }).first().click();
  await page.waitForSelector('[data-testid="bottom-nav-assistant"], nav[aria-label]', { timeout: 15_000 });
}

export async function loginViaApiInPage(
  page: PwPage,
  baseUrl: string,
  email: string,
  password: string,
): Promise<{ token: string; user: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json()) as { token?: string; user?: Record<string, unknown>; settings?: Record<string, unknown>; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(`API login failed for ${email}: ${res.status} ${data.error || ''}`);
  }
  await page.goto(`${baseUrl}/api/health`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ t, u, s }: { t: string; u: Record<string, unknown>; s: Record<string, unknown> }) => {
      try {
        window.sessionStorage.removeItem('orvex_logged_out');
      } catch {}
      localStorage.setItem('orvex_auth_token', t);
      localStorage.setItem(
        'orvex_cached_session',
        JSON.stringify({ token: t, user: u, settings: s || {}, cachedAt: new Date().toISOString() }),
      );
    },
    { t: data.token, u: data.user || {}, s: data.settings || {} },
  );
  await page.goto(`${baseUrl}/#ORV-007`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="bottom-nav-assistant"]', { timeout: 15_000 });
  await page.waitForTimeout(300);
  return { token: data.token, user: data.user || {} };
}

export interface LayoutCheckResult {
  dir: string;
  scrollWidth: number;
  clientWidth: number;
  hasHorizontalOverflow: boolean;
  hasBottomNav: boolean;
  bottomNavVisible: boolean;
  mainBlockedByBottomNav: boolean;
  textLen: number;
  isDarkClass: boolean;
  clippedButtonsCount: number;
}

export async function checkLayoutHealth(page: PwPage): Promise<LayoutCheckResult> {
  return page.evaluate(() => {
    const html = document.documentElement;
    const dir = html.getAttribute('dir') || getComputedStyle(html).direction;
    const scrollWidth = html.scrollWidth;
    const clientWidth = html.clientWidth;
    const hasHorizontalOverflow = scrollWidth > clientWidth + 2;

    const bottomNav = document.querySelector('nav.fixed.bottom-0, [data-testid="bottom-nav-assistant"]')?.closest('nav');
    const hasBottomNav = Boolean(bottomNav);
    const navRect = bottomNav ? bottomNav.getBoundingClientRect() : null;
    const bottomNavVisible = Boolean(navRect && navRect.height > 20 && navRect.width > 100);

    // Verify main padding-bottom accommodates fixed bottom nav if present
    const mainEl = document.querySelector('main');
    const mainStyle = mainEl ? getComputedStyle(mainEl) : null;
    const padBottom = mainStyle ? parseFloat(mainStyle.paddingBottom || '0') : 0;
    const mainBlockedByBottomNav = Boolean(bottomNavVisible && navRect && mainEl && mainEl.scrollHeight > window.innerHeight && padBottom < navRect.height - 20);

    const textLen = (document.body.innerText || '').trim().length;
    const isDarkClass = html.classList.contains('dark') || html.getAttribute('data-theme') === 'dark';

    // Check visible buttons extending outside viewport right/left (excluding intentionally scrollable strips)
    let clippedButtonsCount = 0;
    const btns = Array.from(document.querySelectorAll('button:not([disabled])'));
    for (const b of btns) {
      const r = b.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -4 || r.right > window.innerWidth + 4) {
        let p: HTMLElement | null = b.parentElement;
        let inScrollStrip = false;
        while (p && p !== document.body) {
          const ovx = getComputedStyle(p).overflowX;
          if ((ovx === 'auto' || ovx === 'scroll') && p.scrollWidth > p.clientWidth) {
            inScrollStrip = true;
            break;
          }
          p = p.parentElement;
        }
        if (!inScrollStrip) clippedButtonsCount += 1;
      }
    }

    return {
      dir,
      scrollWidth,
      clientWidth,
      hasHorizontalOverflow,
      hasBottomNav,
      bottomNavVisible,
      mainBlockedByBottomNav,
      textLen,
      isDarkClass,
      clippedButtonsCount,
    };
  });
}

export function ensureReportDirs(): void {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

export async function saveShot(page: PwPage, name: string): Promise<string> {
  ensureReportDirs();
  const safe = name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const outPath = path.join(SCREENSHOT_DIR, `${safe}.png`);
  await page.screenshot({ path: outPath, fullPage: false });
  return outPath;
}
