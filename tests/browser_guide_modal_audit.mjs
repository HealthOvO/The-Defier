import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:4173';
const outDir = process.argv[3] || 'output/web-guide-modal-audit';
fs.mkdirSync(outDir, { recursive: true });

const progressText = (() => {
  try {
    return fs.readFileSync(path.resolve(process.cwd(), 'progress.md'), 'utf8');
  } catch {
    return '';
  }
})();

const introPageText = (() => {
  try {
    return fs.readFileSync(path.resolve(process.cwd(), 'game-intro.html'), 'utf8');
  } catch {
    return '';
  }
})();

const introProgressSyncAnchors = [
  'V11 命途长卷 · 三证归卷',
  '命途长卷',
  '三证归卷',
  '非强制 PVP',
  '纯外观里程碑',
  '三周一章',
  '章末评语',
  '章目标',
  '章内压强',
  '分享脱敏战报',
  '低压力再战',
  '举报异常',
  '避开此对手',
].filter(
  (anchor) => progressText.includes(anchor) && introPageText.includes(anchor)
);

const findings = [];
const consoleErrors = [];

function add(name, pass, detail = '') {
  findings.push({ name, pass, detail });
}

function rectObj(rect) {
  return {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    right: Math.round(rect.right),
    bottom: Math.round(rect.bottom),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

async function safeScreenshot(page, outPath) {
  try {
    await page.screenshot({ path: outPath, fullPage: true, timeout: 5000 });
  } catch (err) {
    console.warn(`[browser_guide_modal_audit] screenshot skipped: ${err?.message || err}`);
  }
}

(async () => {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(String(err));
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-runtime-ready') === 'true',
    null,
    { timeout: 30000 },
  );
  await page.click('button[data-boot-action="open-guide"]');
  await page.waitForFunction(
    () => {
      const modal = document.getElementById('settings-modal');
      return modal?.classList.contains('active') && modal.contains(document.activeElement);
    },
    null,
    { timeout: 5000 },
  );

  const desktopProbe = await page.evaluate(() => {
    const modal = document.getElementById('settings-modal');
    const view = document.querySelector('.settings-view');
    const content = document.querySelector('.intro-content-area');
    const activePanel = document.querySelector('.intro-tab-panel.active');
    const activeTab = document.querySelector('.intro-tab-btn.active');
    if (!modal || !view || !content || !activePanel || !activeTab) {
      return { ok: false, reason: 'missing_desktop_nodes' };
    }
    const toRect = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const panelText = (activePanel.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      ok:
        modal.classList.contains('active') &&
        panelText.length > 180 &&
        content.scrollHeight >= content.clientHeight &&
        activeTab.textContent.trim() === '综述',
      viewRect: toRect(view),
      contentRect: toRect(content),
      panelTextLength: panelText.length,
      contentScrollHeight: content.scrollHeight,
      contentClientHeight: content.clientHeight,
    };
  });
  add('guide modal renders overview content promptly on desktop', !!desktopProbe?.ok, JSON.stringify(desktopProbe || null));
  const focusEntryProbe = await page.evaluate(() => {
    const modal = document.getElementById('settings-modal');
    const active = document.activeElement;
    return {
      modalActive: !!modal?.classList.contains('active'),
      focusInside: !!modal?.contains(active),
      activeLabel: active?.getAttribute?.('aria-label') || active?.textContent?.trim() || '',
    };
  });
  add(
    'guide modal moves keyboard focus into the active dialog',
    focusEntryProbe.modalActive && focusEntryProbe.focusInside,
    JSON.stringify(focusEntryProbe),
  );
  await page.keyboard.press('Shift+Tab');
  const focusTrapProbe = await page.evaluate(() => {
    const modal = document.getElementById('settings-modal');
    return {
      modalActive: !!modal?.classList.contains('active'),
      focusInside: !!modal?.contains(document.activeElement),
      activeText: document.activeElement?.textContent?.trim() || '',
    };
  });
  add(
    'guide modal keeps reverse keyboard navigation inside the active dialog',
    focusTrapProbe.modalActive && focusTrapProbe.focusInside,
    JSON.stringify(focusTrapProbe),
  );
  await safeScreenshot(page, path.join(outDir, 'guide-desktop.png'));

  await page.click("button[data-tab='controls']", { force: true });
  await page.waitForTimeout(250);
  const tabSwitchProbe = await page.evaluate(() => {
    const activePanel = document.querySelector('.intro-tab-panel.active');
    const activeTab = document.querySelector('.intro-tab-btn.active');
    const text = (activePanel?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      ok:
        !!activePanel &&
        !!activeTab &&
        activeTab.textContent.trim() === '操作' &&
        /结束回合/.test(text) &&
        /战斗记录/.test(text) &&
        /界面反馈/.test(text) &&
        !/常用快捷键|按\s*L|按\s*F|\bEsc\b|快捷预设/.test(text),
      activeTab: activeTab?.textContent?.trim() || '',
      textSample: text.slice(0, 180),
    };
  });
  add('guide modal tab switching updates the visible panel', !!tabSwitchProbe?.ok, JSON.stringify(tabSwitchProbe || null));

  await page.click("button[data-tab='updates']", { force: true });
  await page.waitForTimeout(250);
  const updateProbe = await page.evaluate((expectedAnchors) => {
    const activePanel = document.querySelector('.intro-tab-panel.active');
    const activeTab = document.querySelector('.intro-tab-btn.active');
    const text = (activePanel?.textContent || '').replace(/\s+/g, ' ').trim();
    const missingAnchors = expectedAnchors.filter((anchor) => !text.includes(anchor));
    return {
      ok:
        !!activePanel &&
        !!activeTab &&
        activeTab.textContent.trim() === '更新' &&
        text.includes('V11 命途长卷 · 三证归卷') &&
        text.includes('当前版本重点') &&
        !/v9\.2/i.test(text) &&
        !/feedbackLine|pressureWindow/.test(text) &&
        !/\bobjective\b/.test(text) &&
        missingAnchors.length === 0,
      activeTab: activeTab?.textContent?.trim() || '',
      textSample: text.slice(0, 240),
      expectedAnchors,
      missingAnchors,
    };
  }, introProgressSyncAnchors);
  add(
    'guide modal updates stay aligned with intro/progress version anchors',
    !!updateProbe?.ok,
    JSON.stringify(updateProbe || null)
  );

  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const focusReturnProbe = await page.evaluate(() => ({
    modalActive: !!document.getElementById('settings-modal')?.classList.contains('active'),
    activeBootAction: document.activeElement?.getAttribute?.('data-boot-action') || '',
  }));
  add(
    'guide modal closes with Escape and restores focus to its launcher',
    !focusReturnProbe.modalActive && focusReturnProbe.activeBootAction === 'open-guide',
    JSON.stringify(focusReturnProbe),
  );
  await page.click('button[data-boot-action="open-guide"]');
  await page.waitForFunction(
    () => {
      const modal = document.getElementById('settings-modal');
      return modal?.classList.contains('active') && modal.contains(document.activeElement);
    },
    null,
    { timeout: 5000 },
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const mobileProbe = await page.evaluate(() => {
    const view = document.querySelector('.settings-view');
    const content = document.querySelector('.intro-content-area');
    const tabs = Array.from(document.querySelectorAll('.intro-tab-btn'));
    if (!view || !content || tabs.length < 4) return { ok: false, reason: 'missing_mobile_nodes' };
    const toRect = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const viewRect = toRect(view);
    const tabsFit = tabs.every((tab) => {
      const rect = tab.getBoundingClientRect();
      return rect.left >= viewRect.left - 2 && rect.right <= viewRect.right + 2;
    });
    return {
      ok:
        viewRect.width <= window.innerWidth - 8 &&
        viewRect.height <= window.innerHeight - 8 &&
        tabsFit &&
        content.clientHeight > 260,
      viewRect,
      contentRect: toRect(content),
      tabWidths: tabs.map((tab) => Math.round(tab.getBoundingClientRect().width)),
      contentClientHeight: content.clientHeight,
    };
  });
  add('guide modal stays readable on mobile without tabs overflowing', !!mobileProbe?.ok, JSON.stringify(mobileProbe || null));
  await safeScreenshot(page, path.join(outDir, 'guide-mobile.png'));

  add('no console errors were emitted during guide modal audit', consoleErrors.length === 0, JSON.stringify(consoleErrors));

  const report = {
    url,
    findings,
    consoleErrors,
    timestamp: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  await browser.close();

  if (findings.some((finding) => !finding.pass)) {
    process.exit(1);
  }
})();
