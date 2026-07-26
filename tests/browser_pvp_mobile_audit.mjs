import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:4173';
const outDir = process.argv[3] || 'output/web-pvp-mobile-audit';
fs.mkdirSync(outDir, { recursive: true });
const SCREENSHOT_TIMEOUT_MS = 12000;

const findings = [];
const consoleErrors = [];

function add(name, pass, detail = '') {
  findings.push({ name, pass, detail });
}

async function safeScreenshot(page, outPath) {
  try {
    await page.addStyleTag({
      content: '*, *::before, *::after { animation: none !important; transition: none !important; }'
    }).catch(() => {});
    await page.screenshot({ path: outPath, fullPage: true, timeout: SCREENSHOT_TIMEOUT_MS, animations: 'disabled' });
  } catch (err) {
    console.warn(`[browser_pvp_mobile_audit] screenshot skipped: ${err?.message || err}`);
  }
}

async function safeElementScreenshot(page, selector, outPath) {
  try {
    await page.addStyleTag({
      content: '*, *::before, *::after { animation: none !important; transition: none !important; }'
    }).catch(() => {});
    const target = page.locator(selector).first();
    await target.waitFor({ state: 'visible', timeout: 5000 });
    const box = await target.boundingBox();
    if (box && box.width > 0 && box.height > 0) {
      await page.screenshot({ path: outPath, clip: box, timeout: SCREENSHOT_TIMEOUT_MS, animations: 'disabled' });
      return;
    }
    await target.screenshot({ path: outPath, timeout: SCREENSHOT_TIMEOUT_MS, animations: 'disabled' });
  } catch (err) {
    console.warn(`[browser_pvp_mobile_audit] element screenshot skipped (${selector}): ${err?.message || err}`);
    await safeScreenshot(page, outPath);
  }
}

async function clickRuneTab(page, label) {
  const tab = page.locator('.rune-tab', { hasText: label }).first();
  await tab.click({ timeout: 5000, force: true });
}

function rectObj(el) {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    left: Math.round(rect.left),
    right: Math.round(rect.right),
    top: Math.round(rect.top),
    bottom: Math.round(rect.bottom),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

(async () => {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(String(err));
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const authActive = await page.evaluate(() => !!document.getElementById('auth-modal')?.classList.contains('active'));
  if (authActive) {
    await page.click('#auth-modal .modal-close', { timeout: 3000, force: true }).catch(() => {});
    await page.waitForTimeout(200);
  }
  await page.click('#pvp-btn', { timeout: 5000, force: true });
  await page.waitForFunction(() => (
    !!window.PVPScene
    && !window.game?.activeDeferredModuleAction
    && !document.querySelector('#pvp-screen[data-deferred-module="pvp"]')
    && !document.querySelector('#pvp-screen [data-pvp-loading-shell]')
    && document.getElementById('pvp-screen')?.classList.contains('active')
  ), null, { timeout: 15000 });
  await page.locator('#pvp-tab-ranking').click({ timeout: 5000 });
  await page.waitForFunction(() => (
    window.PVPScene?.activeTab === 'ranking'
    && document.getElementById('tab-ranking')?.classList.contains('active')
    && document.querySelectorAll('#ranking-list .jade-slip-row').length >= 2
  ), null, { timeout: 10000 });

  const rankingProbe = await page.evaluate(() => {
    const toRect = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const nav = document.querySelector('.pvp-nav-sidebar');
    const tabs = Array.from(document.querySelectorAll('.pvp-nav-sidebar .rune-tab'));
    const content = document.querySelector('.pvp-content-container');
    const layout = document.querySelector('.pvp-layout-split');
    const brief = document.getElementById('pvp-ranking-brief');
    const briefRect = toRect(brief);
    return {
      ok: !!nav && !!content && !!layout && tabs.length >= 3 &&
        toRect(nav).top < toRect(content).top &&
        tabs.every((tab) => toRect(tab).right <= window.innerWidth - 4) &&
        toRect(content).left >= 0 && toRect(content).right <= window.innerWidth &&
        (!!briefRect && briefRect.left >= 0 && briefRect.right <= window.innerWidth + 2),
      nav: toRect(nav),
      content: toRect(content),
      layout: toRect(layout),
      brief: briefRect,
      tabRects: tabs.map((tab) => toRect(tab)),
    };
  });
  add('pvp mobile ranking view stacks nav above content without overflow', !!rankingProbe?.ok, JSON.stringify(rankingProbe || null));

  const rankingCopyProbe = await page.evaluate(() => {
    const payload = JSON.parse(window.render_game_to_text());
    const text = [
      document.querySelector('#pvp-ranking-brief .pvp-risk-kicker')?.textContent || '',
      document.querySelector('#pvp-ranking-brief .pvp-risk-title')?.textContent || '',
      document.getElementById('pvp-challenge-intent')?.textContent || '',
      document.querySelector('#tab-ranking [data-pvp-legacy-practice]')?.textContent || '',
      payload.pvp?.rankingFocus?.duelBrief?.modeLabel || '',
    ].join(' ');
    return {
      text,
      intent: document.getElementById('pvp-challenge-intent')?.textContent || '',
      buttonText: document.querySelector('#tab-ranking [data-pvp-legacy-practice]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      modeLabel: payload.pvp?.rankingFocus?.duelBrief?.modeLabel || '',
    };
  });
  add(
    'pvp mobile ranking runtime copy uses mirror practice wording',
    /镜像练习|锁定练习|榜位直约/.test(rankingCopyProbe.text)
      && !/镜像演武/.test(rankingCopyProbe.text)
      && rankingCopyProbe.intent.length > 0
      && rankingCopyProbe.buttonText.length > 0,
    JSON.stringify(rankingCopyProbe)
  );

  const dangerBriefProbe = await page.evaluate(() => {
    const toRect = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const brief = document.getElementById('pvp-ranking-brief');
    const chips = Array.from(brief?.querySelectorAll('.pvp-risk-chip') || []).map((el) => toRect(el));
    const duelTags = Array.from(brief?.querySelectorAll('.pvp-duel-slip-tag') || []).map((el) => toRect(el));
    const clueCards = Array.from(brief?.querySelectorAll('.pvp-dossier-card:not([data-dossier-card])') || []).map((el) => toRect(el));
    const historyCard = brief?.querySelector('[data-dossier-card="history"]') || null;
    const trendCard = brief?.querySelector('[data-dossier-card="trend"]') || null;
    const ledgerCard = brief?.querySelector('[data-dossier-card="ledger"]') || null;
    const duelChip = toRect(brief?.querySelector('.pvp-duel-slip-chip'));
    const challengeHint = toRect(document.getElementById('pvp-challenge-intent'));
    return {
      ok: !!brief
        && /DRI/.test(brief.textContent || '')
        && chips.every((rect) => !rect || rect.right <= window.innerWidth + 2)
        && clueCards.length >= 6
        && clueCards.every((rect) => !rect || rect.right <= window.innerWidth + 2)
        && /历史交手/.test(historyCard?.textContent || '')
        && /多场趋势/.test(trendCard?.textContent || '')
        && /赛季账本/.test(ledgerCard?.textContent || '')
        && (!historyCard || toRect(historyCard).right <= window.innerWidth + 2)
        && (!trendCard || toRect(trendCard).right <= window.innerWidth + 2)
        && (!ledgerCard || toRect(ledgerCard).right <= window.innerWidth + 2)
        && duelTags.every((rect) => !rect || rect.right <= window.innerWidth + 2)
        && (!duelChip || duelChip.right <= window.innerWidth + 2)
        && (!challengeHint || challengeHint.right <= window.innerWidth + 2),
      brief: toRect(brief),
      chipRects: chips,
      clueCards,
      historyCard: toRect(historyCard),
      trendCard: toRect(trendCard),
      ledgerCard: toRect(ledgerCard),
      duelTagRects: duelTags,
      duelChip,
      challengeHint
    };
  });
  add('pvp mobile danger brief, season dossier, and focus duel slip stay inside viewport and keep chips wrapped', !!dangerBriefProbe?.ok, JSON.stringify(dangerBriefProbe || null));
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.getElementById('pvp-ranking-brief')?.scrollIntoView({ block: 'start', inline: 'nearest' });
  });
  await page.waitForTimeout(180);
  await safeElementScreenshot(page, '#pvp-ranking-brief', path.join(outDir, 'pvp-mobile.png'));

  await page.locator('#tab-ranking [data-pvp-legacy-practice]').click({ timeout: 5000 });
  await page.waitForTimeout(1300);
  const mobileBattleMode = await page.evaluate(() => {
    try {
      return JSON.parse(window.render_game_to_text()).mode;
    } catch {
      return null;
    }
  });
  if (mobileBattleMode === 'battle-screen') {
    await page.evaluate(() => {
      if (!window.game || !game.battle || !Array.isArray(game.battle.enemies)) return;
      game.battle.enemies.forEach((enemy) => { enemy.currentHp = 0; });
      if (typeof game.battle.checkBattleEnd === 'function') game.battle.checkBattleEnd();
    });
    await page.waitForTimeout(1100);
    const resultOverlayProbe = await page.evaluate(() => {
      const toRect = (el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      };
      const overlay = document.getElementById('pvp-result-overlay');
      const container = document.querySelector('#pvp-result-overlay .pvp-result-container');
      const title = document.getElementById('pvp-result-title');
      const score = document.getElementById('pvp-current-score');
      const delta = document.getElementById('pvp-score-delta');
      const opponent = document.getElementById('pvp-result-opponent');
      const review = document.getElementById('pvp-result-review-summary');
      const reviewCard = document.querySelector('#pvp-result-overlay .pvp-result-review');
      const reviewChip = document.querySelector('#pvp-result-overlay .pvp-result-review-chip');
      const reviewRows = Array.from(document.querySelectorAll('#pvp-result-overlay .pvp-result-review-row'));
      const actionBar = document.querySelector('#pvp-result-overlay .result-actions');
      const buttons = Array.from(document.querySelectorAll('#pvp-result-overlay .result-actions button'));
      return {
        ok: !!overlay
          && overlay.style.display !== 'none'
          && !!container
          && !!title?.textContent?.trim()
          && !!score?.textContent?.trim()
          && !!delta?.textContent?.trim()
          && !!opponent?.textContent?.trim()
          && !!review?.textContent?.trim()
          && !!reviewCard
          && !!reviewChip?.textContent?.trim()
          && reviewRows.length >= 2
          && !!actionBar
          && buttons.length >= 1
          && (overlay?.scrollHeight || 0) >= (overlay?.clientHeight || 0)
          && toRect(container)?.left >= 0
          && toRect(container)?.right <= window.innerWidth + 2
          && buttons.every((btn) => {
            const rect = toRect(btn);
            return rect && rect.left >= 0 && rect.right <= window.innerWidth + 2;
          }),
        overlay: toRect(overlay),
        container: toRect(container),
        overlayScrollHeight: overlay?.scrollHeight || 0,
        overlayClientHeight: overlay?.clientHeight || 0,
        title: title?.textContent?.replace(/\s+/g, ' ').trim() || '',
        score: score?.textContent?.replace(/\s+/g, ' ').trim() || '',
        delta: delta?.textContent?.replace(/\s+/g, ' ').trim() || '',
        opponent: opponent?.textContent?.replace(/\s+/g, ' ').trim() || '',
        review: review?.textContent?.replace(/\s+/g, ' ').trim() || '',
        reviewChip: reviewChip?.textContent?.replace(/\s+/g, ' ').trim() || '',
        reviewRows: reviewRows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim() || ''),
        buttonTexts: buttons.map((btn) => btn.textContent?.replace(/\s+/g, ' ').trim() || ''),
      };
    });
    add(
      'pvp mobile result overlay keeps victory content, recap, and actions inside the viewport',
      !!resultOverlayProbe?.ok,
      JSON.stringify(resultOverlayProbe || null)
    );
    await safeElementScreenshot(page, '#pvp-result-overlay', path.join(outDir, 'pvp-mobile-result-overlay.png'));
    await page.click('#pvp-result-overlay .result-actions .ink-btn-large', { timeout: 5000, force: true }).catch(() => {});
    await page.waitForTimeout(450);
  }

  const directHistoryProbe = await page.evaluate(() => {
    const toRect = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const historyCard = document.querySelector('#pvp-ranking-brief [data-dossier-card="history"]');
    const trendCard = document.querySelector('#pvp-ranking-brief [data-dossier-card="trend"]');
    const ledgerCard = document.querySelector('#pvp-ranking-brief [data-dossier-card="ledger"]');
    const historyValue = historyCard?.querySelector('.pvp-dossier-value');
    const trendDetail = trendCard?.querySelector('.pvp-dossier-detail');
    const ledgerValue = ledgerCard?.querySelector('.pvp-dossier-value');
    const ledgerChips = Array.from(ledgerCard?.querySelectorAll('.pvp-dossier-inline-chip') || []);
    return {
      ok: /近1场 1胜0负/.test(historyValue?.textContent || '')
        && /首条样本偏稳|持续走稳|走势回暖/.test(trendCard?.querySelector('.pvp-dossier-value')?.textContent || '')
        && /本季账本 1 场/.test(ledgerValue?.textContent || '')
        && (!historyCard || toRect(historyCard).right <= window.innerWidth + 2)
        && (!trendCard || toRect(trendCard).right <= window.innerWidth + 2)
        && (!ledgerCard || toRect(ledgerCard).right <= window.innerWidth + 2)
        && (!historyValue || historyValue.scrollWidth <= historyValue.clientWidth + 2)
        && (!trendDetail || trendDetail.scrollWidth <= trendDetail.clientWidth + 2)
        && ledgerChips.every((chip) => chip.scrollWidth <= chip.clientWidth + 2),
      historyRect: toRect(historyCard),
      trendRect: toRect(trendCard),
      ledgerRect: toRect(ledgerCard),
      historyValue: historyValue?.textContent || '',
      ledgerValue: ledgerValue?.textContent || '',
      trendValue: trendCard?.querySelector('.pvp-dossier-value')?.textContent || '',
      trendDetail: trendDetail?.textContent || ''
    };
  });
  add(
    'pvp mobile shows real direct history ledger and wrapped trend text after settlement',
    !!directHistoryProbe?.ok,
    JSON.stringify(directHistoryProbe || null)
  );
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.getElementById('pvp-ranking-brief')?.scrollIntoView({ block: 'start', inline: 'nearest' });
  });
  await page.waitForTimeout(180);
  await safeElementScreenshot(page, '#pvp-ranking-brief', path.join(outDir, 'pvp-mobile-history.png'));

  await clickRuneTab(page, '诸天阁');
  await page.waitForTimeout(500);
  const shopProbe = await page.evaluate(() => {
    const toRect = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const layout = document.querySelector('#tab-shop .shop-layout');
    const header = document.querySelector('#tab-shop .shop-header-bar');
    const wallet = document.getElementById('shop-wallet-amount');
    const grid = document.querySelector('#tab-shop .shop-unified-grid');
    const categories = Array.from(document.querySelectorAll('#tab-shop .shop-category'));
    const cards = Array.from(document.querySelectorAll('#tab-shop .talisman-card'));
    const actionStatus = document.getElementById('shop-action-status');
    return {
      ok: !!layout
        && !!header
        && !!wallet
        && !!grid
        && /\d/.test(wallet.textContent || '')
        && categories.length === 4
        && cards.length >= 3
        && toRect(layout).right <= window.innerWidth + 2
        && toRect(header).right <= window.innerWidth + 2
        && toRect(grid).right <= window.innerWidth + 2
        && categories.every(category => toRect(category)?.right <= window.innerWidth + 2)
        && cards.every(card => toRect(card)?.right <= window.innerWidth + 2)
        && !!actionStatus
        && !actionStatus.hidden
        && actionStatus.textContent === ''
        && actionStatus.getAttribute('role') === 'status'
        && actionStatus.getAttribute('aria-live') === 'polite'
        && getComputedStyle(actionStatus).display !== 'none',
      layout: toRect(layout),
      header: toRect(header),
      wallet: wallet?.textContent || '',
      grid: toRect(grid),
      categoryCount: categories.length,
      cardCount: cards.length,
      actionStatus: {
        hidden: !!actionStatus?.hidden,
        text: actionStatus?.textContent || '',
        role: actionStatus?.getAttribute('role') || '',
        live: actionStatus?.getAttribute('aria-live') || '',
        display: actionStatus ? getComputedStyle(actionStatus).display : ''
      }
    };
  });
  add('pvp mobile shop keeps wallet and content inside viewport', !!shopProbe?.ok, JSON.stringify(shopProbe || null));

  const shopAction = page.locator('#tab-shop .buy-overlay:not(:disabled)').last();
  await shopAction.scrollIntoViewIfNeeded();
  const shopScrollBeforePurchase = await page.evaluate(() => document.getElementById('pvp-screen')?.scrollTop || 0);
  await shopAction.click({ timeout: 5000 });
  await page.waitForTimeout(250);
  const shopFeedbackProbe = await page.evaluate((scrollBeforePurchase) => {
    const status = document.getElementById('shop-action-status');
    const screen = document.getElementById('pvp-screen');
    const rect = status?.getBoundingClientRect() || null;
    const centerX = rect ? Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width / 2)) : 0;
    const centerY = rect ? Math.max(0, Math.min(window.innerHeight - 1, rect.top + rect.height / 2)) : 0;
    const hit = rect ? document.elementFromPoint(centerX, centerY) : null;
    return {
      ok: !!status
        && !status.hidden
        && status.getAttribute('role') === 'status'
        && status.getAttribute('aria-live') === 'polite'
        && status.dataset.feedbackTone === 'success'
        && status.textContent.trim().length > 0
        && getComputedStyle(status).position === 'sticky'
        && scrollBeforePurchase > 100
        && (screen?.scrollTop || 0) > 100
        && !!rect
        && rect.width > 0
        && rect.height > 0
        && rect.top >= 0
        && rect.bottom <= window.innerHeight
        && !!hit
        && (hit === status || status.contains(hit)),
      text: status?.textContent?.replace(/\s+/g, ' ').trim() || '',
      tone: status?.dataset.feedbackTone || '',
      role: status?.getAttribute('role') || '',
      live: status?.getAttribute('aria-live') || '',
      position: status ? getComputedStyle(status).position : '',
      scrollBeforePurchase,
      scrollAfterPurchase: screen?.scrollTop || 0,
      rect: rect ? {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      } : null,
      topHit: !!hit && !!status && (hit === status || status.contains(hit))
    };
  }, shopScrollBeforePurchase);
  add(
    'pvp mobile shop keeps first purchase feedback sticky, visible, and top-hit after scrolling to a later item',
    !!shopFeedbackProbe?.ok,
    JSON.stringify(shopFeedbackProbe || null)
  );
  await safeScreenshot(page, path.join(outDir, 'pvp-mobile-shop-feedback.png'));

  await clickRuneTab(page, '护山阵');
  await page.waitForTimeout(500);
  const defenseProbe = await page.evaluate(() => {
    const toRect = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const shell = document.querySelector('#tab-defense .defense-layout, #tab-defense .defense-panel, #tab-defense');
    const action = document.querySelector('#tab-defense .ink-btn-large');
    return {
      ok: !!shell && toRect(shell).right <= window.innerWidth + 2 && (!action || toRect(action).right <= window.innerWidth + 2),
      shell: toRect(shell),
      action: toRect(action),
    };
  });
  add('pvp mobile defense view remains readable in single-column layout', !!defenseProbe?.ok, JSON.stringify(defenseProbe || null));
  await safeElementScreenshot(page, '#tab-defense', path.join(outDir, 'pvp-mobile-defense.png'));

  const report = { url, findings, consoleErrors, timestamp: new Date().toISOString() };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  if (findings.some((finding) => !finding.pass)) process.exit(1);
})();
