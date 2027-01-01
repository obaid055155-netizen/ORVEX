import fs from 'node:fs';
import path from 'node:path';
import { SCREENS } from '../../src/shared/catalog.js';
import {
  attachTelemetry,
  checkLayoutHealth,
  chromium,
  ensureReportDirs,
  loginViaApiInPage,
  REPORT_DIR,
  saveShot,
  startIsolatedServer,
} from './harness.js';

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '360x740', width: 360, height: 740 },
  { name: '430x932', width: 430, height: 932 },
] as const;

const FULLSCREEN_ENTRY = new Set(['ORV-013', 'ORV-014', 'ORV-015', 'ORV-037', 'ORV-089']);
const AUTH_SCREENS = new Set(['ORV-001', 'ORV-002', 'ORV-003', 'ORV-004', 'ORV-005', 'ORV-006']);
const DEV_SCREENS = new Set(['ORV-138', 'ORV-139', 'ORV-140']);
const REDIRECTED_POS = new Set(['ORV-130', 'ORV-131', 'ORV-132']);
const PERMANENT_CHROME = new Set(['ORV-008', 'ORV-009']);

interface ScreenCheckRecord {
  code: string;
  group: string;
  nameAr: string;
  viewport: string;
  theme: 'light' | 'dark';
  rendered: boolean;
  textLen: number;
  dir: string;
  hasHorizontalOverflow: boolean;
  scrollWidth: number;
  clientWidth: number;
  bottomNavOk: boolean;
  mainBlockedByBottomNav: boolean;
  clippedButtonsCount: number;
  unauthorizedMsg: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  http5xx: string[];
  notes: string[];
}

async function run() {
  ensureReportDirs();
  const records: ScreenCheckRecord[] = [];
  const interactiveResults: Array<{ test: string; ok: boolean; detail: string }> = [];

  const browser = await chromium.launch({ headless: true });
  const authServer = await startIsolatedServer({ demoMode: false });

  try {
    // 1. Auth Screens ORV-001..006 across all 3 viewports (demoMode: false shows welcome/login/signup cleanly)
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: 'ar-SA' });
      const page = await context.newPage();
      const tel = attachTelemetry(page);

      await page.goto(authServer.baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('button', { timeout: 15_000 });
      await page.waitForTimeout(200);
      const l001 = await checkLayoutHealth(page);
      if (vp.name === '390x844') await saveShot(page, 'group_g1_ORV-001');
      records.push({
        code: 'ORV-001',
        group: 'g1',
        nameAr: 'التعريف والترحيب',
        viewport: vp.name,
        theme: 'light',
        rendered: l001.textLen > 20,
        textLen: l001.textLen,
        dir: l001.dir,
        hasHorizontalOverflow: l001.hasHorizontalOverflow,
        scrollWidth: l001.scrollWidth,
        clientWidth: l001.clientWidth,
        bottomNavOk: true,
        mainBlockedByBottomNav: false,
        clippedButtonsCount: l001.clippedButtonsCount,
        unauthorizedMsg: false,
        consoleErrors: [...tel.consoleErrors],
        pageErrors: [...tel.pageErrors],
        http5xx: [...tel.http5xx],
        notes: [],
      });

      // Navigate to ORV-002 (login)
      tel.reset();
      await page.getByRole('button', { name: /تسجيل الدخول لمنشأة/ }).first().click();
      await page.waitForSelector('input[placeholder="name@company.com"]', { timeout: 8000 });
      const l002 = await checkLayoutHealth(page);
      if (vp.name === '390x844') await saveShot(page, 'group_g1_ORV-002');
      records.push({
        code: 'ORV-002',
        group: 'g1',
        nameAr: 'تسجيل الدخول',
        viewport: vp.name,
        theme: 'light',
        rendered: l002.textLen > 20,
        textLen: l002.textLen,
        dir: l002.dir,
        hasHorizontalOverflow: l002.hasHorizontalOverflow,
        scrollWidth: l002.scrollWidth,
        clientWidth: l002.clientWidth,
        bottomNavOk: true,
        mainBlockedByBottomNav: false,
        clippedButtonsCount: l002.clippedButtonsCount,
        unauthorizedMsg: false,
        consoleErrors: [...tel.consoleErrors],
        pageErrors: [...tel.pageErrors],
        http5xx: [...tel.http5xx],
        notes: [],
      });

      // Navigate to ORV-006 (forgot password notice)
      tel.reset();
      const forgotBtn = page.getByRole('button', { name: /نسيت كلمة المرور/ });
      await forgotBtn.click();
      await page.waitForTimeout(150);
      const body006 = await page.locator('body').innerText();
      const l006 = await checkLayoutHealth(page);
      records.push({
        code: 'ORV-006',
        group: 'g1',
        nameAr: 'استعادة كلمة المرور',
        viewport: vp.name,
        theme: 'light',
        rendered: body006.includes('استعادة كلمة المرور'),
        textLen: l006.textLen,
        dir: l006.dir,
        hasHorizontalOverflow: l006.hasHorizontalOverflow,
        scrollWidth: l006.scrollWidth,
        clientWidth: l006.clientWidth,
        bottomNavOk: true,
        mainBlockedByBottomNav: false,
        clippedButtonsCount: l006.clippedButtonsCount,
        unauthorizedMsg: false,
        consoleErrors: [...tel.consoleErrors],
        pageErrors: [...tel.pageErrors],
        http5xx: [...tel.http5xx],
        notes: ['يعرض رسالة تواصل مع مسؤول المنشأة فقط بدون نموذج استعادة'],
      });
      await page.getByTestId('auth-back-btn').click();
      await page.waitForTimeout(100);

      // Navigate from ORV-002 to ORV-003
      tel.reset();
      await page.getByRole('button', { name: /إنشاء حساب جديد/ }).first().click();
      await page.waitForTimeout(150);
      const l003 = await checkLayoutHealth(page);
      records.push({
        code: 'ORV-003',
        group: 'g1',
        nameAr: 'إنشاء حساب',
        viewport: vp.name,
        theme: 'light',
        rendered: l003.textLen > 20,
        textLen: l003.textLen,
        dir: l003.dir,
        hasHorizontalOverflow: l003.hasHorizontalOverflow,
        scrollWidth: l003.scrollWidth,
        clientWidth: l003.clientWidth,
        bottomNavOk: true,
        mainBlockedByBottomNav: false,
        clippedButtonsCount: l003.clippedButtonsCount,
        unauthorizedMsg: false,
        consoleErrors: [...tel.consoleErrors],
        pageErrors: [...tel.pageErrors],
        http5xx: [...tel.http5xx],
        notes: [],
      });

      // Fill ORV-003 minimally and click next to ORV-005
      tel.reset();
      await page.locator('input[placeholder*="متجر النور"]').fill('شركة اختبار الواجهة');
      await page.locator('input[type="email"]').fill(`ui-${vp.name}@test.local`);
      await page.locator('input[placeholder="05xxxxxxxx"]').fill('0500000001');
      await page.locator('input[type="password"]').fill('Pass@1234');
      const nextBtn = page.getByRole('button', { name: /التالي/ });
      let l005Rendered = false;
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(150);
        const body005 = await page.locator('body').innerText();
        l005Rendered = body005.includes('العملة') || body005.includes('الضريبة');
      }
      const l005 = await checkLayoutHealth(page);
      records.push({
        code: 'ORV-005',
        group: 'g1',
        nameAr: 'معالج التأسيس',
        viewport: vp.name,
        theme: 'light',
        rendered: l005Rendered,
        textLen: l005.textLen,
        dir: l005.dir,
        hasHorizontalOverflow: l005.hasHorizontalOverflow,
        scrollWidth: l005.scrollWidth,
        clientWidth: l005.clientWidth,
        bottomNavOk: true,
        mainBlockedByBottomNav: false,
        clippedButtonsCount: l005.clippedButtonsCount,
        unauthorizedMsg: false,
        consoleErrors: [...tel.consoleErrors],
        pageErrors: [...tel.pageErrors],
        http5xx: [...tel.http5xx],
        notes: [],
      });

      await context.close();
    }
  } finally {
    await authServer.stop();
  }

  const server = await startIsolatedServer({ demoMode: true });
  try {
    // 2. Authenticated Screens (Owner + Platform) across 3 viewports + Dark Mode on 390x844
    const ownerScreens = SCREENS.filter(
      (s) => !AUTH_SCREENS.has(s.code) && !DEV_SCREENS.has(s.code),
    );
    const devScreens = SCREENS.filter((s) => DEV_SCREENS.has(s.code));

    const seenGroupsShot = new Set<string>();

    for (const vp of VIEWPORTS) {
      const themesToRun: Array<'light' | 'dark'> = vp.name === '390x844' ? ['light', 'dark'] : ['light'];
      for (const theme of themesToRun) {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: 'ar-SA' });
        const page = await context.newPage();
        const tel = attachTelemetry(page);

        await loginViaApiInPage(page, server.baseUrl, 'owner@orvex.app', 'Owner@1234');
        await page.evaluate((m: 'light' | 'dark') => {
          localStorage.setItem('orvex_theme_mode', m);
        }, theme);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid="bottom-nav-assistant"]', { timeout: 15_000 });

        for (const s of ownerScreens) {
          tel.reset();
          await page.evaluate((code: string) => {
            window.location.hash = '#' + code;
          }, s.code);
          await page.waitForTimeout(160);

          const layout = await checkLayoutHealth(page);
          const bodyText = await page.evaluate(() => (document.body.innerText || '').trim());
          const unauthorizedMsg = bodyText.includes('غير مصرح بعرض هذه الشاشة');
          const bottomNavOk = FULLSCREEN_ENTRY.has(s.code) ? true : layout.bottomNavVisible;

          const notes: string[] = [];
          if (REDIRECTED_POS.has(s.code)) {
            notes.push('محولة إلى ORV-012 (فواتير المبيعات) وفق قرار إلغاء POS');
          }
          if (PERMANENT_CHROME.has(s.code)) {
            notes.push('عنصر هيكل دائم داخل ShellLayout');
          }
          if (layout.hasHorizontalOverflow) {
            notes.push(`تجاوز أفقي: scrollWidth=${layout.scrollWidth} > clientWidth=${layout.clientWidth}`);
          }
          if (layout.clippedButtonsCount > 0) {
            notes.push(`أزرار مقصوصة خارج الإطار: ${layout.clippedButtonsCount}`);
          }
          if (!bottomNavOk) {
            notes.push('القائمة السفلية غير ظاهرة');
          }

          const hasError =
            layout.textLen < 15 ||
            layout.dir !== 'rtl' ||
            layout.hasHorizontalOverflow ||
            !bottomNavOk ||
            unauthorizedMsg ||
            tel.pageErrors.length > 0 ||
            tel.http5xx.length > 0;

          if (vp.name === '390x844' && theme === 'light') {
            if (!seenGroupsShot.has(s.group)) {
              seenGroupsShot.add(s.group);
              await saveShot(page, `group_${s.group}_${s.code}`);
            }
            if (hasError) {
              await saveShot(page, `fail_${s.code}_${vp.name}_${theme}`);
            }
          }

          records.push({
            code: s.code,
            group: s.group,
            nameAr: s.nameAr,
            viewport: vp.name,
            theme,
            rendered: layout.textLen >= 15,
            textLen: layout.textLen,
            dir: layout.dir,
            hasHorizontalOverflow: layout.hasHorizontalOverflow,
            scrollWidth: layout.scrollWidth,
            clientWidth: layout.clientWidth,
            bottomNavOk,
            mainBlockedByBottomNav: layout.mainBlockedByBottomNav,
            clippedButtonsCount: layout.clippedButtonsCount,
            unauthorizedMsg,
            consoleErrors: [...tel.consoleErrors],
            pageErrors: [...tel.pageErrors],
            http5xx: [...tel.http5xx],
            notes,
          });
        }

        // Interactive checks on 390x844 light mode
        if (vp.name === '390x844' && theme === 'light') {
          // Test Sidebar open/close
          await page.evaluate(() => { window.location.hash = '#ORV-007'; });
          await page.waitForTimeout(150);
          await page.locator('button[aria-label*="القائمة"]').first().click();
          await page.waitForTimeout(200);
          const sidebarVisible = await page.locator('nav[aria-label="القائمة الجانبية المنظمة"]').isVisible().catch(() => false);
          interactiveResults.push({ test: 'sidebar_open', ok: sidebarVisible, detail: sidebarVisible ? 'القائمة الجانبية تفتح بنجاح' : 'فشل فتح القائمة الجانبية' });
          await page.keyboard.press('Escape');
          await page.waitForTimeout(150);

          // Test Global Search Sheet
          const searchBtn = page.locator('button[aria-label*="بحث"]').first();
          if (await searchBtn.isVisible().catch(() => false)) {
            await searchBtn.click();
            await page.waitForTimeout(200);
            const searchInputVisible = await page.locator('input[placeholder*="اسم عميل"]').first().isVisible().catch(() => false);
            interactiveResults.push({ test: 'global_search_open', ok: searchInputVisible, detail: searchInputVisible ? 'نافذة البحث الشامل تعمل' : 'لم يظهر حقل البحث' });
            await page.keyboard.press('Escape');
          }

          // Test Smart Assistant Sheet open
          await page.getByTestId('bottom-nav-assistant').click();
          await page.waitForTimeout(200);
          const assistantVisible = await page.locator('textarea, input[placeholder*="اسأل"]').first().isVisible().catch(() => false);
          interactiveResults.push({ test: 'smart_assistant_sheet_open', ok: assistantVisible, detail: assistantVisible ? 'نافذة المساعد الذكي تفتح' : 'لم تفتح نافذة المساعد' });
          await page.keyboard.press('Escape');

          // Test Sales list filter (ORV-012)
          await page.evaluate(() => { window.location.hash = '#ORV-012'; });
          await page.waitForTimeout(200);
          const saleSearch = page.locator('input[placeholder*="بحث"]').first();
          const hasFilter = await saleSearch.isVisible().catch(() => false);
          if (hasFilter) {
            await saleSearch.fill('INV');
            await page.waitForTimeout(150);
          }
          interactiveResults.push({ test: 'sales_list_filter_ORV012', ok: hasFilter, detail: hasFilter ? 'تصفية فواتير المبيعات متاحة وتعمل' : 'حقل التصفية غير ظاهر' });

          // Test Settings tabs (ORV-110)
          await page.evaluate(() => { window.location.hash = '#ORV-110'; });
          await page.waitForTimeout(200);
          const settingsText = await page.locator('body').innerText();
          const hasSalesTab = settingsText.includes('قواعد المبيعات') || settingsText.includes('المبيعات');
          interactiveResults.push({ test: 'settings_tabs_ORV110', ok: hasSalesTab, detail: hasSalesTab ? 'تبويبات الإعدادات ظاهرة' : 'تبويبات الإعدادات مفقودة' });
        }

        await context.close();
      }
    }

    // 3. Developer/Platform Admin Screens ORV-138..141 on 390x844
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' });
      const page = await context.newPage();
      const tel = attachTelemetry(page);
      await loginViaApiInPage(page, server.baseUrl, 'platform@orvex.app', 'Platform@1234');
      await page.waitForTimeout(400);

      for (const s of devScreens) {
        tel.reset();
        await page.evaluate((code: string) => {
          window.location.hash = '#' + code;
        }, s.code);
        await page.waitForTimeout(200);
        const layout = await checkLayoutHealth(page);
        const bodyText = await page.evaluate(() => (document.body.innerText || '').trim());
        const unauthorizedMsg = bodyText.includes('غير مصرح بعرض هذه الشاشة');
        const mainText = await page.evaluate(() => (document.querySelector('main')?.innerText || '').trim());

        await saveShot(page, `dev_${s.code}`);
        records.push({
          code: s.code,
          group: s.group,
          nameAr: s.nameAr,
          viewport: '390x844',
          theme: 'light',
          rendered: mainText.length >= 15,
          textLen: mainText.length,
          dir: layout.dir,
          hasHorizontalOverflow: layout.hasHorizontalOverflow,
          scrollWidth: layout.scrollWidth,
          clientWidth: layout.clientWidth,
          bottomNavOk: layout.bottomNavVisible,
          mainBlockedByBottomNav: layout.mainBlockedByBottomNav,
          clippedButtonsCount: layout.clippedButtonsCount,
          unauthorizedMsg,
          consoleErrors: [...tel.consoleErrors],
          pageErrors: [...tel.pageErrors],
          http5xx: [...tel.http5xx],
          notes: mainText.length < 15 ? ['الشاشة ترجع null ولا تعرض محتوى داخل <main>'] : [],
        });
      }
      await context.close();
    }

    const outJson = path.join(REPORT_DIR, 'phase4-5-screens.json');
    fs.writeFileSync(outJson, JSON.stringify({ records, interactiveResults }, null, 2), 'utf8');

    // Compute concise summary
    const v390Light = records.filter((r) => r.viewport === '390x844' && r.theme === 'light');
    const overflows = records.filter((r) => r.hasHorizontalOverflow);
    const notRendered = v390Light.filter((r) => !r.rendered);
    const blockedNav = records.filter((r) => r.mainBlockedByBottomNav);
    const clipped = records.filter((r) => r.clippedButtonsCount > 0);
    const badRtl = records.filter((r) => r.dir !== 'rtl');
    const errors5xx = records.filter((r) => r.http5xx.length > 0 || r.pageErrors.length > 0);

    console.log(JSON.stringify({
      totalChecks: records.length,
      uniqueScreensCheckedOn390Light: v390Light.length,
      notRenderedOn390Light: notRendered.map((r) => `${r.code}:${r.nameAr}`),
      overflowScreens: Array.from(new Set(overflows.map((r) => `${r.code}@${r.viewport}(${r.scrollWidth}>${r.clientWidth})`))),
      clippedButtonsScreens: Array.from(new Set(clipped.map((r) => `${r.code}@${r.viewport}`))),
      blockedNavCount: blockedNav.length,
      badRtlCount: badRtl.length,
      errors5xxOrPageErrs: errors5xx.map((r) => ({ code: r.code, pageErrors: r.pageErrors, http5xx: r.http5xx })),
      interactiveResults,
    }, null, 2));
  } finally {
    await browser.close();
    await server.stop();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
