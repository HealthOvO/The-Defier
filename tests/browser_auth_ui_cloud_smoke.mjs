import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { safeAuditScreenshot } from './helpers/safe_audit_screenshot.mjs';

const require = createRequire(import.meta.url);
const bcrypt = require('bcryptjs');
const sqlite3 = require('../server/node_modules/sqlite3').verbose();

const appUrl = process.argv[2] || 'http://127.0.0.1:4173';
const outDir = process.argv[3] || 'output/browser-auth-ui-cloud-smoke';
const requestedPort = Number(process.env.BROWSER_AUTH_UI_SMOKE_PORT || 0);
let port = 0;
let apiUrl = '';
const runId = `${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
const username = `ui_${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
const password = `pwd_${runId}`;
const legacyUsername = `legacy_${Date.now().toString(36)}${Math.random().toString(16).slice(2, 7)}`;
const legacyPassword = '123456';
const marker = `ui-cloud-marker-${runId}`;
const dbPath = process.env.BROWSER_AUTH_UI_SMOKE_DB_PATH || path.join(os.tmpdir(), `the-defier-browser-auth-ui-${process.pid}.sqlite`);
const navigationTimeoutMs = Math.max(30000, Math.floor(Number(process.env.BROWSER_AUTH_UI_SMOKE_NAVIGATION_TIMEOUT_MS) || 60000));
const uiWaitTimeoutMs = Math.max(12000, Math.floor(Number(process.env.BROWSER_AUTH_UI_SMOKE_WAIT_TIMEOUT_MS) || 60000));

fs.mkdirSync(outDir, { recursive: true });

const findings = [];
const consoleErrors = [];
const AUTH_UI_CLOUD_FINDING = 'real auth UI register/login syncs global progress, loads cloud slot, and writes save back to cloud';
const REGISTRATION_VALIDATION_FINDING = 'registration UI validates account and password policy before sending register requests';
const LEGACY_PASSWORD_LOGIN_FINDING = 'existing legacy account with a six-digit password still logs in through the real backend UI';
const DEFERRED_SLOT_FINDING = 'login from live PVP defers save-slot selection until returning to the main menu';
const LOGOUT_UI_FINDING = 'logged-in account control opens security hub and logout-all confirms once before clearing session';
const SAVE_CONFLICT_FINDING = 'real save CAS conflict modal rebases explicit local or cloud choices without silent overwrite';
const CLOUD_HISTORY_FINDING = 'cloud save history restores an immutable revision through the real UI';
const CHALLENGE_CLOUD_RESUME_FINDING = 'real authenticated cloud slot reload preserves the complete pending challenge selection';
const REQUIRED_FINDINGS = [
  REGISTRATION_VALIDATION_FINDING,
  LEGACY_PASSWORD_LOGIN_FINDING,
  AUTH_UI_CLOUD_FINDING,
  DEFERRED_SLOT_FINDING,
  LOGOUT_UI_FINDING,
  SAVE_CONFLICT_FINDING,
  CLOUD_HISTORY_FINDING,
  CHALLENGE_CLOUD_RESUME_FINDING,
];

function usesHttpsAppWithLoopbackApi(targetApiUrl = apiUrl) {
  try {
    const app = new URL(appUrl);
    const api = new URL(targetApiUrl);
    return app.protocol === 'https:'
      && api.protocol === 'http:'
      && ['127.0.0.1', 'localhost', '::1'].includes(api.hostname);
  } catch {
    return false;
  }
}

function chromiumLaunchArgsForLocalApi(extraArgs = []) {
  const args = [...extraArgs];
  if (usesHttpsAppWithLoopbackApi()) {
    args.push(
      '--disable-web-security',
      '--allow-running-insecure-content',
      '--disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults',
    );
  }
  return args;
}

function add(name, pass, detail = '') {
  findings.push({ name, pass, detail });
}

function ensureRequiredFindings() {
  REQUIRED_FINDINGS.forEach(name => {
    if (!findings.some(item => item.name === name)) {
      add(name, false, 'required auth UI cloud finding was not recorded');
    }
  });
}

function recordConsoleError(text) {
  const message = String(text || '');
  if (/ERR_CONNECTION_(CLOSED|RESET)/.test(message)) return;
  if (/ERR_NETWORK_CHANGED/.test(message)) return;
  if (/Failed to load resource: net::ERR_FILE_NOT_FOUND/.test(message)) return;
  if (/Failed to load resource: the server responded with a status of 409 \(Conflict\)/.test(message)) return;
  if (/Failed to load resource: the server responded with a status of 404 \(Not Found\).*\/api\/pvp\/live\/(?:matches|invites)\/current/.test(message)) return;
  consoleErrors.push(message);
}

function recordConsoleMessage(message) {
  const location = message.location?.() || null;
  const sourceUrl = String(location?.url || '').trim();
  recordConsoleError(sourceUrl ? `${message.text()} [${sourceUrl}]` : message.text());
}

function assertCredentialSafeReport(report) {
  const forbiddenKeys = new Set([
    'password',
    'token',
    'sessiontoken',
    'deviceid',
    'devicename',
    'body',
    'postdata',
  ]);
  const embeddedForbiddenKey = /["'](?:password|token|sessiontoken|deviceid|devicename|body|postdata)["']\s*:/i;

  const inspect = (value, location) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => inspect(item, `${location}[${index}]`));
      return;
    }
    if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, item]) => {
        if (forbiddenKeys.has(key.toLowerCase())) {
          throw new Error(`credential-bearing report key is forbidden at ${location}.${key}`);
        }
        inspect(item, `${location}.${key}`);
      });
      return;
    }
    if (typeof value !== 'string') return;
    if (embeddedForbiddenKey.test(value)) {
      throw new Error(`credential-bearing report content is forbidden at ${location}`);
    }
    const trimmed = value.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
    try {
      inspect(JSON.parse(trimmed), `${location}<json>`);
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
  };

  inspect(report, 'report');
}

function verifyCredentialSafeReportGuard() {
  const unsafeReports = [
    { token: 'fixture-secret' },
    { detail: JSON.stringify({ password: 'fixture-secret' }) },
    { detail: `registration failed: ${JSON.stringify({ user: { sessionToken: 'fixture-secret' }, deviceName: 'fixture-device' })}` },
  ];
  const allRejected = unsafeReports.every(candidate => {
    try {
      assertCredentialSafeReport(candidate);
      return false;
    } catch (error) {
      return String(error?.message || error).includes('credential-bearing report');
    }
  });
  if (!allRejected) {
    throw new Error('credential-safe report guard self-test failed');
  }
  assertCredentialSafeReport({
    detail: JSON.stringify({ tokenPresent: true, passwordLength: 6 }),
  });
}

verifyCredentialSafeReportGuard();

async function reserveAvailablePort(preferredPort = 0) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: preferredPort }, resolve);
  });
  const address = server.address();
  const selectedPort = typeof address === 'object' && address ? address.port : preferredPort;
  await new Promise(resolve => server.close(resolve));
  return selectedPort;
}

function startBackend() {
  const child = spawn(process.execPath, ['server/app.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      JWT_SECRET: 'integration-jwt-secret-32-characters',
      DEFIER_HMAC_SECRET: 'integration-hmac-secret-32-characters',
      DEFIER_INTEGRITY_REQUIRED: '1',
      DEFIER_DB_PATH: dbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  return { child, getOutput: () => output };
}

async function stopBackend(server) {
  if (!server || server.child.killed || server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 2000);
    server.child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForHealth(server) {
  const deadline = Date.now() + 10000;
  let lastError = null;
  while (Date.now() < deadline) {
    if (server?.child?.exitCode !== null) {
      throw new Error(`backend child exited before health check passed: code=${server.child.exitCode}\nServer output:\n${server.getOutput()}`);
    }
    try {
      const res = await fetch(`${apiUrl}/api/health`);
      const payload = await res.json();
      if (res.status === 200 && payload?.status === 'ok') return;
      lastError = new Error(`health returned ${res.status}: ${JSON.stringify(payload)}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  const output = server ? `\nServer output:\n${server.getOutput()}` : '';
  throw new Error(`backend health check timed out: ${lastError?.message || 'unknown'}${output}`);
}

async function replacePasswordHash(userId, passwordHash) {
  const changedRows = await new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(dbPath);
    connection.configure('busyTimeout', 5000);
    connection.run(
      'UPDATE users SET password_hash = ? WHERE id = ?',
      [passwordHash, userId],
      function onUpdated(error) {
        const changes = Number(this?.changes || 0);
        connection.close(closeError => {
          if (error) {
            reject(error);
            return;
          }
          if (closeError) {
            reject(closeError);
            return;
          }
          resolve(changes);
        });
      }
    );
  });
  if (changedRows !== 1) {
    throw new Error(`legacy password fixture updated ${changedRows} user rows`);
  }
}

async function seedLegacyPasswordAccount() {
  const seedPassword = `LegacySeed_${runId}`;
  const response = await fetch(`${apiUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: legacyUsername,
      password: seedPassword,
    }),
  });
  const payload = await response.json();
  const userId = String(payload?.user?.objectId || payload?.user?.id || '');
  if (!response.ok || !payload?.success || !userId) {
    throw new Error(`legacy account fixture registration failed: ${response.status} ${JSON.stringify(payload)}`);
  }
  const passwordHash = await bcrypt.hash(legacyPassword, 10);
  await replacePasswordHash(userId, passwordHash);
  return userId;
}

async function fetchCloudSlots(token) {
  const res = await fetch(`${apiUrl}/api/saves`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await res.json();
  if (!res.ok || !payload?.success) {
    throw new Error(`cloud slots fetch failed: ${res.status} ${JSON.stringify(payload)}`);
  }
  return payload.data || [];
}

async function fetchCloudHistory(token, slotIndex) {
  const res = await fetch(`${apiUrl}/api/saves/slots/${slotIndex}/history?limit=20`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await res.json();
  const revisions = payload && (payload.revisions || payload.history || payload.entries);
  if (!res.ok || !payload?.success || !Array.isArray(revisions)) {
    throw new Error(`cloud history fetch failed: ${res.status} ${JSON.stringify(payload)}`);
  }
  return { ...payload, revisions };
}

function sessionSignature(dataStr, salt, token) {
  return crypto.createHmac('sha256', token)
    .update('session-v1', 'utf8')
    .update('\n', 'utf8')
    .update(String(salt), 'utf8')
    .update('\n', 'utf8')
    .update(String(dataStr), 'utf8')
    .digest('hex');
}

function signedFields(data, token, saltPrefix) {
  const salt = `${saltPrefix}-${runId}`;
  const dataStr = JSON.stringify(data);
  return {
    salt,
    signature: sessionSignature(dataStr, salt, token),
    signatureMode: 'session',
  };
}

function createConflictSave({
  marker: saveMarker,
  timestamp,
  slotIndex,
  realm,
  currentHp,
  maxHp = 120,
  gold,
}) {
  const deck = [
    'strike',
    'strike',
    'strike',
    'defend',
    'defend',
    'spiritBoost',
  ].map((id, index) => ({ id, instanceId: `${saveMarker}_card_${index}` }));
  return {
    version: '5.1.0',
    marker: saveMarker,
    timestamp,
    currentScreen: 'map-screen',
    saveSlot: slotIndex,
    map: {
      nodes: [],
      currentNodeIndex: 0,
      completedNodes: [],
    },
    player: {
      characterId: 'linFeng',
      registerTime: timestamp - 86400000,
      realm,
      currentHp,
      maxHp,
      block: 0,
      gold,
      heavenlyInsight: 1,
      karma: 0,
      currentEnergy: 3,
      baseEnergy: 3,
      hand: [],
      drawPile: [],
      discardPile: [],
      deck,
      buffs: {},
      stance: 'neutral',
      fateRing: { type: 'normal', level: 0, exp: 0 },
      collectedLaws: [],
      collectedTreasures: [],
      equippedTreasures: [],
    },
    unlockedRealms: [1, 2, 3, 4],
  };
}

async function uploadCloudSave(token, slotIndex, saveData, saveTime = saveData?.timestamp) {
  const res = await fetch(`${apiUrl}/api/saves`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      slotIndex,
      saveData,
      saveTime,
      ...signedFields(saveData, token, `cloud-save-${slotIndex}-${saveData?.marker || 'seed'}`),
    }),
  });
  const payload = await res.json();
  if (!res.ok || !payload?.success || payload.skipped) {
    throw new Error(`cloud save seed failed: ${res.status} ${JSON.stringify(payload)}`);
  }
  return payload;
}

async function uploadGlobalProgress(token, globalData) {
  const res = await fetch(`${apiUrl}/api/user/global`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      globalData,
      globalUpdatedAt: globalData.updatedAt,
      ...signedFields(globalData, token, 'global-progress'),
    }),
  });
  const payload = await res.json();
  if (!res.ok || !payload?.success) {
    throw new Error(`global progress upload failed: ${res.status} ${JSON.stringify(payload)}`);
  }
  return payload;
}

async function waitForCloudMarker(token) {
  const deadline = Date.now() + 10000;
  let lastSlots = null;
  while (Date.now() < deadline) {
    const rows = await fetchCloudSlots(token);
    lastSlots = rows;
    const row = rows.find(item => item.slotIndex === 0 && item.saveData?.marker === marker);
    if (row) return row;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`cloud marker was not uploaded: ${JSON.stringify(lastSlots)}`);
}

async function waitForCloudGold(token, expectedGold) {
  const deadline = Date.now() + 10000;
  let lastSlots = null;
  while (Date.now() < deadline) {
    const rows = await fetchCloudSlots(token);
    lastSlots = rows;
    const row = rows.find(item => item.slotIndex === 0);
    if (row && Number(row.saveData?.player?.gold) === expectedGold) return row;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`cloud save gold did not update to ${expectedGold}: ${JSON.stringify(lastSlots)}`);
}

function getSaveDeck(saveData) {
  return Array.isArray(saveData?.player?.deck) ? saveData.player.deck : [];
}

async function waitForCloudDeckLength(token, slotIndex, expectedDeckLength) {
  const deadline = Date.now() + 10000;
  let lastSlots = null;
  while (Date.now() < deadline) {
    const rows = await fetchCloudSlots(token);
    lastSlots = rows;
    const row = rows.find(item => item.slotIndex === slotIndex);
    const deck = getSaveDeck(row?.saveData);
    if (row && deck.length === expectedDeckLength) return row;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`cloud slot ${slotIndex} deck did not become exactly ${expectedDeckLength}: ${JSON.stringify(lastSlots)}`);
}

async function waitForCloudSlotMarker(token, slotIndex, expectedMarker) {
  const deadline = Date.now() + 10000;
  let lastSlots = null;
  while (Date.now() < deadline) {
    const rows = await fetchCloudSlots(token);
    lastSlots = rows;
    const row = rows.find(item => item.slotIndex === slotIndex && item.saveData?.marker === expectedMarker);
    if (row) return row;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`cloud slot ${slotIndex} marker did not become ${expectedMarker}: ${JSON.stringify(lastSlots)}`);
}

async function configurePage(page) {
  await page.addInitScript((targetApiUrl) => {
    try {
      localStorage.setItem('theDefierServerConfig', JSON.stringify({ baseUrl: targetApiUrl }));
    } catch {}
  }, apiUrl);
}

async function waitForGame(page) {
  const attempts = Math.max(1, Math.floor(Number(process.env.BROWSER_AUTH_UI_SMOKE_BOOT_ATTEMPTS) || 3));
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
      await page.waitForFunction(
        () => !!window.game && !!document.getElementById('login-btn'),
        null,
        { timeout: uiWaitTimeoutMs }
      );
      return;
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) break;
      await page.waitForTimeout(1000);
    }
  }
  throw new Error(`auth UI game bootstrap timed out after ${attempts} attempt(s): ${lastError?.message || 'unknown'}`);
}

async function waitForAuthIdle(page) {
  await page.waitForFunction(
    () => window.game?.isAuthBusy !== true,
    null,
    { timeout: Math.min(uiWaitTimeoutMs, 5000) }
  ).catch(() => {});
}

async function readAuthMessage(page) {
  return page.evaluate(() => document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '');
}

async function runRegistrationValidationProbe(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const registerCalls = [];
  let allowRegisterRequest = false;
  page.on('console', message => {
    if (message.type() === 'error') recordConsoleMessage(message);
  });
  page.on('pageerror', error => recordConsoleError(error.message));

  await page.route('**/api/auth/register', async route => {
    const request = route.request();
    let body = {};
    try {
      body = JSON.parse(request.postData() || '{}');
    } catch (error) {
      body = {};
    }
    registerCalls.push({
      url: request.url(),
      method: request.method(),
      username: String(body.username || ''),
      passwordLength: String(body.password || '').length,
    });
    if (!allowRegisterRequest) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, reason: 'registration_unavailable', message: '注册未完成' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        token: 'registration-validation-token',
        user: {
          objectId: 'registration-validation-user',
          username: body.username || 'StrongUser',
          sessionToken: 'registration-validation-token',
        },
      }),
    });
  });
  await page.route('**/api/saves**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data: [], isEmpty: true }),
  }));
  await page.route('**/api/user/global**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, globalData: {}, data: {}, globalUpdatedAt: 0 }),
  }));

  try {
    await configurePage(page);
    await waitForGame(page);
    await page.click('#login-btn');
    await page.waitForSelector('#auth-modal.active', { timeout: uiWaitTimeoutMs });

    await page.fill('#auth-username', 'reopen_user');
    await page.fill('#auth-password', 'Abc12345!');
    await page.evaluate(() => window.game?.showLoginModal?.());
    const reentrantModalResult = await page.evaluate(() => ({
      username: document.getElementById('auth-username')?.value || '',
      passwordLength: String(document.getElementById('auth-password')?.value || '').length,
      usernameMaxLength: document.getElementById('auth-username')?.maxLength ?? null,
      modalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
    }));

    const invalidCases = [
      {
        name: 'empty username',
        username: '',
        password: 'Abc12345!',
        field: 'username',
        expected: /账号|用户名|道号/,
      },
      {
        name: 'username length out of range',
        username: 'ab',
        password: 'Abc12345!',
        field: 'username',
        expected: /用户名|道号|长度|3|24/,
      },
      {
        name: 'username contains unsupported characters',
        username: 'bad name!',
        password: 'Abc12345!',
        field: 'username',
        expected: /字母|数字|下划线|连字符|字符/,
      },
      {
        name: 'password shorter than eight bytes',
        username: 'shortpass_user',
        password: 'Ab12!',
        field: 'password',
        expected: /密码|密语|8|字节|长度/,
      },
      {
        name: 'password contains only one category',
        username: 'singlecat_user',
        password: 'aaaaaaaa',
        field: 'password',
        expected: /两类|类别|字母|数字|符号/,
      },
    ];
    const invalidResults = [];
    for (const testCase of invalidCases) {
      allowRegisterRequest = false;
      const beforeCalls = registerCalls.length;
      await page.evaluate(() => {
        const usernameInput = document.getElementById('auth-username');
        const passwordInput = document.getElementById('auth-password');
        const message = document.getElementById('auth-message');
        usernameInput?.removeAttribute('aria-invalid');
        passwordInput?.removeAttribute('aria-invalid');
        if (message) {
          message.textContent = '';
          delete message.dataset.validationField;
        }
      });
      await page.fill('#auth-username', testCase.username);
      await page.fill('#auth-password', testCase.password);
      await page.click('#auth-modal [onclick="game.handleRegister()"]');
      await waitForAuthIdle(page);
      await page.waitForTimeout(200);
      const validationState = await page.evaluate(() => ({
        message: document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        validationField: document.getElementById('auth-message')?.dataset.validationField || '',
        usernameInvalid: document.getElementById('auth-username')?.getAttribute('aria-invalid') || '',
        passwordInvalid: document.getElementById('auth-password')?.getAttribute('aria-invalid') || '',
      }));
      const requestCount = registerCalls.length - beforeCalls;
      invalidResults.push({
        name: testCase.name,
        message: validationState.message,
        validationField: validationState.validationField,
        usernameInvalid: validationState.usernameInvalid,
        passwordInvalid: validationState.passwordInvalid,
        requestCount,
        requestBlocked: requestCount === 0,
        messageFresh: validationState.message.length > 0,
        messageMatched: testCase.expected.test(validationState.message),
        validationFieldMatched: validationState.validationField === testCase.field,
        targetMarkedInvalid: testCase.field === 'username'
          ? validationState.usernameInvalid === 'true' && validationState.passwordInvalid === ''
          : validationState.passwordInvalid === 'true' && validationState.usernameInvalid === '',
      });
    }

    const beforeStrongCalls = registerCalls.length;
    allowRegisterRequest = true;
    await page.fill('#auth-username', `StrongUser_${runId.slice(-6)}`);
    await page.fill('#auth-password', 'Abc12345!');
    await page.click('#auth-modal [onclick="game.handleRegister()"]');
    const deadline = Date.now() + Math.min(uiWaitTimeoutMs, 5000);
    while (Date.now() < deadline && registerCalls.length === beforeStrongCalls) {
      await page.waitForTimeout(100);
    }
    await waitForAuthIdle(page);
    const strongMessage = await readAuthMessage(page);
    const strongCalls = registerCalls.slice(beforeStrongCalls);
    const strongRequest = strongCalls[0] || null;

    return {
      invalidResults,
      reentrantModalResult,
      strongResult: {
        message: strongMessage,
        requestCount: strongCalls.length,
        method: strongRequest?.method || '',
        url: strongRequest?.url || '',
        username: strongRequest?.username || '',
        passwordLength: Number(strongRequest?.passwordLength || 0),
        sentToRegisterPath: /\/api\/auth\/register$/.test(strongRequest?.url || ''),
      },
      registerCalls,
    };
  } finally {
    await context.close();
  }
}

async function runLegacyPasswordBackendLoginProbe(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error') recordConsoleMessage(message);
  });
  page.on('pageerror', error => recordConsoleError(error.message));

  try {
    await configurePage(page);
    await waitForGame(page);
    await page.click('#login-btn');
    await page.waitForSelector('#auth-modal.active', { timeout: uiWaitTimeoutMs });
    await page.fill('#auth-username', legacyUsername);
    await page.fill('#auth-password', legacyPassword);
    const loginResponsePromise = page.waitForResponse(
      response => /\/api\/auth\/login$/.test(response.url()),
      { timeout: uiWaitTimeoutMs }
    );
    await page.click('#auth-modal [onclick="game.handleLogin()"]');
    const loginResponse = await loginResponsePromise;
    const loginPayload = await loginResponse.json();
    const loginResponseProbe = {
      status: loginResponse.status(),
      success: loginPayload?.success === true,
      reason: String(loginPayload?.reason || ''),
      message: String(loginPayload?.message || ''),
      tokenPresent: typeof loginPayload?.token === 'string' && loginPayload.token.length > 0,
      username: String(loginPayload?.user?.username || ''),
    };
    try {
      await page.waitForFunction(
        () => !!localStorage.getItem('theDefierServerSession'),
        null,
        { timeout: uiWaitTimeoutMs }
      );
    } catch (error) {
      const browserState = await page.evaluate(() => ({
        authMessage: document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        usernameLength: String(document.getElementById('auth-username')?.value || '').length,
        passwordLength: String(document.getElementById('auth-password')?.value || '').length,
        modalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
        authBusy: window.game?.isAuthBusy === true,
      }));
      throw new Error(`legacy backend login did not persist browser session: ${JSON.stringify({ loginResponseProbe, browserState })}; ${error.message || error}`);
    }
    await page.waitForFunction(
      expectedUsername => {
        const loginButtonText = document.getElementById('login-btn')?.textContent?.replace(/\s+/g, ' ').trim() || '';
        return loginButtonText.includes(expectedUsername);
      },
      legacyUsername,
      { timeout: uiWaitTimeoutMs }
    );
    const sessionProbe = await page.evaluate(expectedUsername => {
      const rawSession = localStorage.getItem('theDefierServerSession');
      const session = rawSession ? JSON.parse(rawSession) : null;
      const loginButtonText = document.getElementById('login-btn')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      return {
        sessionPresent: !!session?.token,
        sessionUsername: String(session?.user?.username || ''),
        loginButtonText,
        usernameMatched:
          String(session?.user?.username || '') === expectedUsername
          && loginButtonText.includes(expectedUsername),
        authMessage: document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      };
    }, legacyUsername);
    const rawSession = await page.evaluate(() => localStorage.getItem('theDefierServerSession'));
    const session = rawSession ? JSON.parse(rawSession) : null;
    const cloudSlots = await fetchCloudSlots(session?.token);
    return {
      ...sessionProbe,
      loginResponse: loginResponseProbe,
      passwordLength: legacyPassword.length,
      cloudReadSucceeded: Array.isArray(cloudSlots),
    };
  } finally {
    await context.close();
  }
}

async function runPvpDeferredSaveSlotSelectionProbe(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error') recordConsoleMessage(message);
  });
  page.on('pageerror', error => recordConsoleError(error.message));
  try {
    await configurePage(page);
    await waitForGame(page);
    await page.evaluate(async () => {
      window.__authModalProbeTrace = [];
      const recordAuthModalState = (event, stack = '') => {
        const modal = document.getElementById('auth-modal');
        window.__authModalProbeTrace.push({
          event,
          active: modal?.classList.contains('active') === true,
          usernameLength: String(document.getElementById('auth-username')?.value || '').length,
          passwordLength: String(document.getElementById('auth-password')?.value || '').length,
          stack,
        });
      };
      const originalShowLoginModal = window.game.showLoginModal.bind(window.game);
      window.game.showLoginModal = (...args) => {
        recordAuthModalState('show_login_before', new Error().stack || '');
        const result = originalShowLoginModal(...args);
        recordAuthModalState('show_login_after');
        return result;
      };
      sessionStorage.removeItem('currentSaveSlot');
      localStorage.removeItem('lastSaveSlot');
      window.game.currentSaveSlot = null;
      window.game.pendingSaveSlotSelection = false;
      window.game.saveSlotsSynced = false;
      await window.game.showPvpScreen();
      window.game.showLoginModal();
    });
    await page.waitForSelector('#auth-modal.active', { timeout: uiWaitTimeoutMs });
    await page.fill('#auth-username', username);
    await page.fill('#auth-password', password);
    await page.evaluate(() => {
      window.__authModalProbeTrace?.push({
        event: 'credentials_filled',
        active: document.getElementById('auth-modal')?.classList.contains('active') === true,
        usernameLength: String(document.getElementById('auth-username')?.value || '').length,
        passwordLength: String(document.getElementById('auth-password')?.value || '').length,
        stack: '',
      });
    });
    await page.click('#auth-modal [onclick="game.handleLogin()"]');
    try {
      await page.waitForFunction(
        () => {
          return !!localStorage.getItem('theDefierServerSession')
            || /登录成功/.test(document.getElementById('auth-message')?.textContent || '');
        },
        null,
        { timeout: uiWaitTimeoutMs }
      );
    } catch (error) {
      const loginState = await page.evaluate(() => {
        return {
          authMessage: document.getElementById('auth-message')?.textContent || '',
          authBusy: window.game?.isAuthBusy === true,
          authModalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
          sessionPresent: !!localStorage.getItem('theDefierServerSession'),
          currentScreen: window.game?.currentScreen || '',
          authModalProbeTrace: window.__authModalProbeTrace || [],
        };
      });
      throw new Error(`PVP deferred login did not authenticate: ${JSON.stringify(loginState)}; ${error.message || error}`);
    }
    try {
      await page.waitForFunction(
        () => !!localStorage.getItem('theDefierServerSession')
          && window.PVPScene?.isLiveAuthenticated?.() === true
          && window.game?.currentScreen === 'pvp-screen'
          && window.game?.currentSaveSlot === null
          && window.game?.pendingSaveSlotSelection === true
          && window.game?.saveSlotsSynced === true,
        null,
        { timeout: Math.min(uiWaitTimeoutMs, 15000) }
      );
    } catch (error) {
      const state = await page.evaluate(() => {
        return {
          authMessage: document.getElementById('auth-message')?.textContent || '',
          sessionPresent: !!localStorage.getItem('theDefierServerSession'),
          currentScreen: window.game?.currentScreen || '',
          currentSaveSlot: window.game?.currentSaveSlot ?? null,
          pendingSaveSlotSelection: window.game?.pendingSaveSlotSelection,
          saveSlotsSynced: window.game?.saveSlotsSynced,
          saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
          pvpAuthenticated: window.PVPScene?.isLiveAuthenticated?.() === true,
        };
      });
      throw new Error(`PVP deferred save-slot state did not settle: ${JSON.stringify(state)}; ${error.message || error}`);
    }
    const beforeReturn = await page.evaluate(() => ({
      currentScreen: window.game?.currentScreen || '',
      currentSaveSlot: window.game?.currentSaveSlot ?? null,
      pendingSaveSlotSelection: window.game?.pendingSaveSlotSelection === true,
      saveSlotsSynced: window.game?.saveSlotsSynced === true,
      saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
      pvpAuthenticated: window.PVPScene?.isLiveAuthenticated?.() === true,
    }));

    await page.evaluate(() => window.game?.showScreen?.('main-menu'));
    await page.waitForSelector('#save-slots-modal.active', { timeout: uiWaitTimeoutMs });
    const afterReturn = await page.evaluate(() => ({
      currentScreen: window.game?.currentScreen || '',
      currentSaveSlot: window.game?.currentSaveSlot ?? null,
      pendingSaveSlotSelection: window.game?.pendingSaveSlotSelection === true,
      saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
      hasCloudLoadAction: !!document.querySelector('#save-slots-modal [data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]'),
    }));
    return { beforeReturn, afterReturn };
  } finally {
    await context.close();
  }
}

async function runConflictDecisionProbe(browser, token, serverSession, choice, slotIndex) {
  const timestampBase = Date.now() - 120000 - (slotIndex * 10000);
  const casRaceChoice = choice === 'cas-race';
  const cloudPayload = createConflictSave({
    marker: `${choice}-cloud-conflict-${runId}`,
    timestamp: timestampBase,
    slotIndex,
    realm: choice === 'local' ? 4 : 5,
    currentHp: choice === 'local' ? 91 : 93,
    gold: choice === 'local' ? 4100 : 5100,
  });
  const localPayload = createConflictSave({
    marker: `${choice}-local-conflict-${runId}`,
    timestamp: timestampBase + 30000,
    slotIndex,
    realm: choice === 'local' ? 6 : 7,
    currentHp: choice === 'local' ? 77 : 79,
    gold: choice === 'local' ? 7600 : 8700,
  });
  await uploadCloudSave(token, slotIndex, cloudPayload, cloudPayload.timestamp);
  const seededCloudRow = await waitForCloudSlotMarker(token, slotIndex, cloudPayload.marker);

  const context = await browser.newContext();
  const conflictPage = await context.newPage();
  const dialogMessages = [];
  conflictPage.on('dialog', async dialog => {
    dialogMessages.push(dialog.message());
    await dialog.accept();
  });
  conflictPage.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  conflictPage.on('pageerror', error => recordConsoleError(error.message));

  try {
    await configurePage(conflictPage);
    await conflictPage.addInitScript(({ serverSession, localPayload, slotIndex }) => {
      try {
        localStorage.setItem('theDefierServerSession', JSON.stringify(serverSession));
        localStorage.setItem('lastSaveSlot', String(slotIndex));
        sessionStorage.setItem('currentSaveSlot', String(slotIndex));
        sessionStorage.removeItem('justLoadedSave');
        if (sessionStorage.getItem('theDefierConflictSeeded') !== 'true') {
          localStorage.setItem('theDefierSave', JSON.stringify(localPayload));
          sessionStorage.setItem('theDefierConflictSeeded', 'true');
        }
      } catch {}
    }, { serverSession, localPayload, slotIndex });
    await waitForGame(conflictPage);
    await conflictPage.evaluate(async ({ localPayload, slotIndex }) => {
      localStorage.setItem('theDefierSave', JSON.stringify(localPayload));
      localStorage.setItem('lastSaveSlot', String(slotIndex));
      sessionStorage.setItem('currentSaveSlot', String(slotIndex));
      sessionStorage.removeItem('justLoadedSave');
      window.game.currentSaveSlot = slotIndex;
      await window.game.checkForCloudSave();
    }, { localPayload, slotIndex });
    await conflictPage.waitForSelector('#save-conflict-modal.active', { timeout: uiWaitTimeoutMs });
    const before = await conflictPage.evaluate(({ cloudPayload, localPayload, slotIndex }) => {
      const modal = document.getElementById('save-conflict-modal');
      const localInfo = document.getElementById('local-save-info')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      const cloudInfo = document.getElementById('cloud-save-info')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      return {
        modalActive: !!modal?.classList.contains('active'),
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
        localInfo,
        cloudInfo,
        localInfoHasRealm: localInfo.includes(`第 ${localPayload.player.realm} 重天`),
        localInfoHasGold: localInfo.includes(String(localPayload.player.gold)),
        cloudInfoHasRealm: cloudInfo.includes(`第 ${cloudPayload.player.realm} 重天`),
        cloudInfoHasGold: cloudInfo.includes(String(cloudPayload.player.gold)),
        tempCloudMarker: window.game?.tempCloudData?.marker || '',
        tempCloudMarkerMatched: window.game?.tempCloudData?.marker === cloudPayload.marker,
        slotMatched: window.game?.currentSaveSlot === slotIndex,
      };
    }, { cloudPayload, localPayload, slotIndex });
    await safeAuditScreenshot(conflictPage, path.join(outDir, `save-conflict-${choice}-modal.png`));

    let raceCloudPayload = null;
    if (casRaceChoice) {
      raceCloudPayload = createConflictSave({
        marker: `${choice}-new-head-${runId}`,
        timestamp: timestampBase + 60000,
        slotIndex,
        realm: 8,
        currentHp: 66,
        gold: 9900,
      });
      await uploadCloudSave(token, slotIndex, raceCloudPayload, raceCloudPayload.timestamp);
      await waitForCloudSlotMarker(token, slotIndex, raceCloudPayload.marker);
    }

    let casRaceFirst = null;
    if (choice === 'local' || casRaceChoice) {
      await conflictPage.evaluate(() => {
        const original = window.game.resolveSaveConflict.bind(window.game);
        window.__lastConflictResolveResult = null;
        window.game.resolveSaveConflict = (selectedChoice) => {
          const result = original(selectedChoice);
          Promise.resolve(result)
            .then(value => {
              window.__lastConflictResolveResult = { settled: true, fulfilled: true, value };
            })
            .catch(error => {
              window.__lastConflictResolveResult = {
                settled: true,
                fulfilled: false,
                message: error && error.message ? error.message : String(error),
              };
            });
          return result;
        };
      });
      await conflictPage.click('#save-conflict-modal [onclick="game.resolveSaveConflict(\'local\')"]');
      if (casRaceChoice) {
        await conflictPage.waitForFunction(
          () => window.__lastConflictResolveResult?.settled === true,
          null,
          { timeout: uiWaitTimeoutMs }
        );
        const racedCloudRow = await waitForCloudSlotMarker(token, slotIndex, raceCloudPayload.marker);
        casRaceFirst = await conflictPage.evaluate(({ localPayload, raceCloudPayload, slotIndex }) => {
          const modal = document.getElementById('save-conflict-modal');
          const raw = localStorage.getItem('theDefierSave');
          const save = raw ? JSON.parse(raw) : null;
          const resolveResult = window.__lastConflictResolveResult || null;
          return {
            modalStillActive: !!modal?.classList.contains('active'),
            localStorageKeptLocal: save?.marker === localPayload.marker,
            cachedMarker: window.game?.cachedSlots?.[slotIndex]?.marker || '',
            cachedSlotNotOverwritten: window.game?.cachedSlots?.[slotIndex]?.marker !== localPayload.marker,
            currentSaveSlot: window.game?.currentSaveSlot ?? null,
            slotMatched: window.game?.currentSaveSlot === slotIndex,
            resolveFulfilled: !!resolveResult?.fulfilled,
            resolveConflict: !!resolveResult?.value?.conflict,
            resolveReason: resolveResult?.value?.reason || '',
            conflictStatusMentionsRace: document.getElementById('save-conflict-status')?.textContent?.includes('同步期间云端再次更新') || false,
            tempCloudMarkerIsLatest: window.game?.tempCloudData?.marker === raceCloudPayload.marker,
            cachedMarkerIsLatest: window.game?.cachedSlots?.[slotIndex]?.marker === raceCloudPayload.marker,
          };
        }, { localPayload, raceCloudPayload, slotIndex });
        casRaceFirst.cloudReadbackMarker = racedCloudRow.saveData?.marker || '';
        casRaceFirst.cloudReadbackStillLatest = racedCloudRow.saveData?.marker === raceCloudPayload.marker;
        await safeAuditScreenshot(conflictPage, path.join(outDir, 'save-conflict-cas-race-after-first-confirm.png'));
        await conflictPage.evaluate(() => {
          window.__lastConflictResolveResult = null;
        });
        await conflictPage.click('#save-conflict-modal [onclick="game.resolveSaveConflict(\'local\')"]');
      }
      await conflictPage.waitForFunction(
        () => !document.getElementById('save-conflict-modal')?.classList.contains('active'),
        null,
        { timeout: uiWaitTimeoutMs }
      );
      const cloudRow = await waitForCloudSlotMarker(token, slotIndex, localPayload.marker);
      const after = await conflictPage.evaluate(({ localPayload, slotIndex }) => {
        const modal = document.getElementById('save-conflict-modal');
        const raw = localStorage.getItem('theDefierSave');
        const save = raw ? JSON.parse(raw) : null;
        return {
          modalClosed: !modal?.classList.contains('active'),
          localStorageKeptLocal: save?.marker === localPayload.marker,
          cachedMarker: window.game?.cachedSlots?.[slotIndex]?.marker || '',
          cachedSlotUpdated: window.game?.cachedSlots?.[slotIndex]?.marker === localPayload.marker,
          currentSaveSlot: window.game?.currentSaveSlot ?? null,
          slotMatched: window.game?.currentSaveSlot === slotIndex,
        };
      }, { localPayload, slotIndex });
      await safeAuditScreenshot(conflictPage, path.join(outDir, 'save-conflict-keep-local-after.png'));
      return {
        choice,
        slotIndex,
        cloudSeedMarker: cloudPayload.marker,
        localMarker: localPayload.marker,
        before,
        casRaceFirst,
        after,
        dialogMessages,
        cloudReadbackMarker: cloudRow.saveData?.marker || '',
        cloudReadbackGold: Number(cloudRow.saveData?.player?.gold || 0),
        cloudReadbackSaveSlot: cloudRow.saveData?.saveSlot ?? null,
        cloudReadbackMarkerMatched: cloudRow.saveData?.marker === localPayload.marker,
        cloudReadbackGoldMatched: Number(cloudRow.saveData?.player?.gold || 0) === localPayload.player.gold,
        cloudReadbackSlotMatched: cloudRow.saveData?.saveSlot === slotIndex,
        cloudSaveTimeAdvanced: Number(cloudRow.saveTime || 0) > Number(seededCloudRow.saveTime || 0),
      };
    }

    const navPromise = conflictPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs })
      .then(() => true)
      .catch(() => false);
    await conflictPage.click('#save-conflict-modal [onclick="game.resolveSaveConflict(\'cloud\')"]');
    const reloadObserved = await navPromise;
    await conflictPage.waitForFunction(
      (cloudMarker) => {
        const raw = localStorage.getItem('theDefierSave');
        if (!raw || !window.game) return false;
        try {
          return JSON.parse(raw)?.marker === cloudMarker;
        } catch {
          return false;
        }
      },
      cloudPayload.marker,
      { timeout: uiWaitTimeoutMs }
    );
    const cloudRow = await waitForCloudSlotMarker(token, slotIndex, cloudPayload.marker);
    const after = await conflictPage.evaluate(({ cloudPayload, slotIndex }) => {
      const modal = document.getElementById('save-conflict-modal');
      const raw = localStorage.getItem('theDefierSave');
      const save = raw ? JSON.parse(raw) : null;
      return {
        modalClosed: !modal?.classList.contains('active'),
        localStorageRestoredCloud: save?.marker === cloudPayload.marker,
        localSavedGold: Number(save?.player?.gold || 0),
        runtimeRealm: Number(window.game?.player?.realm || 0),
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
        slotMatched: window.game?.currentSaveSlot === slotIndex,
      };
    }, { cloudPayload, slotIndex });
    await safeAuditScreenshot(conflictPage, path.join(outDir, 'save-conflict-keep-cloud-after.png'));
    return {
      choice,
      slotIndex,
      cloudSeedMarker: cloudPayload.marker,
      localMarker: localPayload.marker,
      before,
      after,
      dialogMessages,
      reloadObserved,
      cloudReadbackMarker: cloudRow.saveData?.marker || '',
      cloudReadbackGold: Number(cloudRow.saveData?.player?.gold || 0),
      cloudReadbackSaveTime: Number(cloudRow.saveTime || 0),
      cloudReadbackMarkerStillCloud: cloudRow.saveData?.marker === cloudPayload.marker,
      cloudReadbackGoldStillCloud: Number(cloudRow.saveData?.player?.gold || 0) === cloudPayload.player.gold,
      cloudSaveTimeUnchanged: Number(cloudRow.saveTime || 0) === Number(seededCloudRow.saveTime || 0),
    };
  } finally {
    await context.close();
  }
}

async function runCloudHistoryRestoreProbe(browser, token, serverSession, slotIndex = 0) {
  const activeSlotBeforeHistory = slotIndex === 3 ? 2 : 3;
  const beforeHistory = await fetchCloudHistory(token, slotIndex);
  const headRevisionId = String(
    beforeHistory.headRevisionId
      || beforeHistory.currentRevisionId
      || beforeHistory.revisions.find(revision => revision?.isHead)?.revisionId
      || beforeHistory.revisions[0]?.revisionId
      || ''
  );
  const sourceRevision = beforeHistory.revisions.find(revision => {
    const revisionId = String(revision?.revisionId || '');
    const saveData = revision?.saveData || revision?.data || null;
    return revisionId && revisionId !== headRevisionId && saveData?.marker;
  });
  if (!sourceRevision) {
    throw new Error(`cloud history did not contain a restorable prior revision: ${JSON.stringify(beforeHistory)}`);
  }
  const sourceRevisionId = String(sourceRevision.revisionId);
  const sourceData = sourceRevision.saveData || sourceRevision.data;
  const sourceMarker = String(sourceData.marker || '');
  const sourceRealm = Number(sourceData?.player?.realm || 0);
  const sourceGold = Number(sourceData?.player?.gold || 0);
  const sourceHp = Number(sourceData?.player?.currentHp || 0);
  const sourceStillPresentBefore = beforeHistory.revisions.some(revision => revision?.revisionId === sourceRevisionId);
  const maxRevisionNumberBefore = Math.max(0, ...beforeHistory.revisions.map(revision => Number(revision?.revisionNumber) || 0));

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  page.on('pageerror', error => recordConsoleError(error.message));
  try {
    await configurePage(page);
    await page.addInitScript(({ serverSession, activeSlotBeforeHistory }) => {
      localStorage.setItem('theDefierServerSession', JSON.stringify(serverSession));
      localStorage.setItem('lastSaveSlot', String(activeSlotBeforeHistory));
      sessionStorage.setItem('currentSaveSlot', String(activeSlotBeforeHistory));
    }, { serverSession, activeSlotBeforeHistory });
    await waitForGame(page);
    await page.evaluate(async (activeSlot) => {
      window.game.currentSaveSlot = activeSlot;
      localStorage.setItem('lastSaveSlot', String(activeSlot));
      sessionStorage.setItem('currentSaveSlot', String(activeSlot));
      await window.game.openSaveSlotsWithSync();
    }, activeSlotBeforeHistory);
    const historyButton = `#save-slots-modal [data-system-action="select-slot"][data-slot-index="${slotIndex}"][data-slot-mode="history"]`;
    await page.waitForSelector(historyButton, { timeout: uiWaitTimeoutMs });
    const sessionLossProbe = await page.evaluate(({ historyButton, activeSlotBeforeHistory }) => {
      localStorage.removeItem('theDefierServerSession');
      const action = document.querySelector(historyButton);
      action?.click();
      return {
        saveSlotsStayedActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
        historyStayedClosed: !document.getElementById('cloud-save-history-modal')?.classList.contains('active'),
        activeSlotUnchanged: window.game?.currentSaveSlot === activeSlotBeforeHistory
      };
    }, { historyButton, activeSlotBeforeHistory });
    await page.evaluate((restoredSession) => {
      localStorage.setItem('theDefierServerSession', JSON.stringify(restoredSession));
    }, serverSession);
    await page.click(historyButton);
    await page.waitForSelector('#cloud-save-history-modal.active', { timeout: uiWaitTimeoutMs });
    await page.waitForSelector(`[data-cloud-revision-id="${sourceRevisionId}"]:not(:disabled)`, { timeout: uiWaitTimeoutMs });
    const before = await page.evaluate(({ sourceRevisionId, activeSlotBeforeHistory }) => {
      const modal = document.getElementById('cloud-save-history-modal');
      const rows = Array.from(document.querySelectorAll('#cloud-save-history-list .cloud-history-item'));
      const currentRows = rows.filter(row => row.classList.contains('is-head'));
      const sourceButton = document.querySelector(`[data-cloud-revision-id="${sourceRevisionId}"]`);
      const panel = modal?.querySelector('.cloud-save-history-panel');
      const panelRect = panel?.getBoundingClientRect();
      const sourceRowRect = sourceButton?.closest('.cloud-history-item')?.getBoundingClientRect();
      const sourceButtonRect = sourceButton?.getBoundingClientRect();
      return {
        modalActive: !!modal?.classList.contains('active'),
        rowCount: rows.length,
        currentRowCount: currentRows.length,
        sourceRestoreEnabled: !!sourceButton && !sourceButton.disabled,
        nonDestructiveCopyVisible: modal?.textContent?.includes('原记录保持不变') || false,
        saveSlotsModalInactive: !document.getElementById('save-slots-modal')?.classList.contains('active'),
        mobilePanelContained: !!panelRect
          && panelRect.left >= -1
          && panelRect.right <= window.innerWidth + 1
          && panelRect.top >= -1
          && panelRect.bottom <= window.innerHeight + 1,
        mobileNoHorizontalOverflow: !!panel && panel.scrollWidth <= panel.clientWidth + 1,
        mobileRestoreButtonStacked: !!sourceRowRect && !!sourceButtonRect
          && sourceButtonRect.width >= sourceRowRect.width - 40,
        activeSlotUnchangedByHistory: window.game?.currentSaveSlot === activeSlotBeforeHistory,
        sessionSlotUnchangedByHistory: sessionStorage.getItem('currentSaveSlot') === String(activeSlotBeforeHistory),
        persistedSlotUnchangedByHistory: localStorage.getItem('lastSaveSlot') === String(activeSlotBeforeHistory),
      };
    }, { sourceRevisionId, activeSlotBeforeHistory });
    await safeAuditScreenshot(page, path.join(outDir, 'cloud-save-history-before-restore.png'));

    const localSaveBeforeAccountSwitch = await page.evaluate(() => localStorage.getItem('theDefierSave'));
    let accountSwitchInjected = false;
    const saveReadRoute = async (route) => {
      if (!accountSwitchInjected && route.request().method() === 'GET') {
        accountSwitchInjected = true;
        await page.evaluate(() => localStorage.removeItem('theDefierServerSession'));
      }
      await route.continue();
    };
    await page.route('**/api/saves', saveReadRoute);
    await page.click(`[data-cloud-revision-id="${sourceRevisionId}"]`);
    await page.waitForSelector('#generic-confirm-modal.active #generic-confirm-btn', { timeout: uiWaitTimeoutMs });
    await page.click('#generic-confirm-btn');
    await page.waitForFunction(() => {
      const status = document.getElementById('cloud-save-history-status')?.textContent || '';
      return status.includes('不会载入旧账号数据');
    }, null, { timeout: uiWaitTimeoutMs });
    const accountSwitchDuringRestoreProbe = await page.evaluate((expectedLocalSave) => ({
      accountSwitchInjected: !localStorage.getItem('theDefierServerSession'),
      historyModalStillActive: !!document.getElementById('cloud-save-history-modal')?.classList.contains('active'),
      localSaveUnchanged: localStorage.getItem('theDefierSave') === expectedLocalSave,
      statusBlockedOldAccountLoad: (document.getElementById('cloud-save-history-status')?.textContent || '').includes('不会载入旧账号数据')
    }), localSaveBeforeAccountSwitch);
    await page.unroute('**/api/saves', saveReadRoute);
    await page.evaluate((restoredSession) => {
      localStorage.setItem('theDefierServerSession', JSON.stringify(restoredSession));
    }, serverSession);

    await page.click(`[data-cloud-revision-id="${sourceRevisionId}"]`);
    await page.waitForSelector('#generic-confirm-modal.active #generic-confirm-btn', { timeout: uiWaitTimeoutMs });
    const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs })
      .then(() => true)
      .catch(() => false);
    await page.click('#generic-confirm-btn');
    const reloadObserved = await navigation;
    await page.waitForFunction(({ sourceRealm, sourceGold, sourceHp }) => {
      try {
        const save = JSON.parse(localStorage.getItem('theDefierSave') || 'null');
        return Number(save?.player?.realm || 0) === sourceRealm
          && Number(save?.player?.gold || 0) === sourceGold
          && Number(save?.player?.currentHp || 0) === sourceHp
          && Number(window.game?.player?.realm || 0) === sourceRealm
          && Number(window.game?.player?.gold || 0) === sourceGold;
      } catch {
        return false;
      }
    }, { sourceRealm, sourceGold, sourceHp }, { timeout: uiWaitTimeoutMs });

    const afterHistory = await fetchCloudHistory(token, slotIndex);
    const restoredHeadRevisionId = afterHistory.headRevisionId
      || afterHistory.currentRevisionId
      || afterHistory.revisions.find(revision => revision?.isHead)?.revisionId;
    const restoredHead = afterHistory.revisions.find(revision => revision?.revisionId === restoredHeadRevisionId)
      || afterHistory.revisions[0]
      || null;
    const restoredData = restoredHead?.saveData || restoredHead?.data || null;
    const cloudRows = await fetchCloudSlots(token);
    const cloudHead = cloudRows.find(row => row.slotIndex === slotIndex) || null;
    const after = await page.evaluate(({ sourceRealm, sourceGold, sourceHp }) => {
      const save = JSON.parse(localStorage.getItem('theDefierSave') || 'null');
      return {
        localMarker: save?.marker || '',
        localStateMatched: Number(save?.player?.realm || 0) === sourceRealm
          && Number(save?.player?.gold || 0) === sourceGold
          && Number(save?.player?.currentHp || 0) === sourceHp,
        runtimeStateMatched: Number(window.game?.player?.realm || 0) === sourceRealm
          && Number(window.game?.player?.gold || 0) === sourceGold,
        justLoadedMarkerSet: sessionStorage.getItem('justLoadedSave') === 'true',
      };
    }, { sourceRealm, sourceGold, sourceHp });
    return {
      slotIndex,
      sourceRevisionId,
      sourceMarker,
      sessionLossProbe,
      accountSwitchDuringRestoreProbe,
      before,
      after,
      reloadObserved,
      sourceStillPresentBefore,
      sourceStillPresentAfter: afterHistory.revisions.some(revision => revision?.revisionId === sourceRevisionId),
      restoredOperation: restoredHead?.operation || '',
      restoredSourceRevisionId: restoredHead?.sourceRevisionId || '',
      restoredRevisionAdvanced: Number(restoredHead?.revisionNumber || 0) > maxRevisionNumberBefore,
      restoredMarkerMatched: restoredData?.marker === sourceMarker,
      cloudHeadMarkerMatched: cloudHead?.saveData?.marker === sourceMarker,
      cloudHeadRevisionMatched: cloudHead?.revisionId === restoredHead?.revisionId,
    };
  } finally {
    await context.close();
  }
}

async function runInvalidConflictSlotProbe(browser, token, serverSession) {
  const slotIndex = 0;
  const timestampBase = Date.now() + 60000;
  const cloudPayload = createConflictSave({
    marker: `invalid-slot-cloud-${runId}`,
    timestamp: timestampBase,
    slotIndex,
    realm: 2,
    currentHp: 82,
    gold: 2200,
  });
  const localPayload = createConflictSave({
    marker: `invalid-slot-local-${runId}`,
    timestamp: timestampBase + 30000,
    slotIndex,
    realm: 8,
    currentHp: 66,
    gold: 8800,
  });
  await uploadCloudSave(token, slotIndex, cloudPayload, cloudPayload.timestamp);
  const seededCloudRow = await waitForCloudSlotMarker(token, slotIndex, cloudPayload.marker);

  const context = await browser.newContext();
  const invalidPage = await context.newPage();
  const dialogMessages = [];
  invalidPage.on('dialog', async dialog => {
    dialogMessages.push(dialog.message());
    await dialog.accept();
  });
  invalidPage.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  invalidPage.on('pageerror', error => recordConsoleError(error.message));

  try {
    await configurePage(invalidPage);
    await invalidPage.addInitScript(({ serverSession, localPayload }) => {
      try {
        localStorage.setItem('theDefierServerSession', JSON.stringify(serverSession));
        localStorage.setItem('theDefierSave', JSON.stringify(localPayload));
        localStorage.removeItem('lastSaveSlot');
        sessionStorage.removeItem('currentSaveSlot');
        sessionStorage.removeItem('justLoadedSave');
      } catch {}
    }, { serverSession, localPayload });
    await waitForGame(invalidPage);
    await invalidPage.evaluate((localPayload) => {
      localStorage.setItem('theDefierSave', JSON.stringify(localPayload));
      localStorage.removeItem('lastSaveSlot');
      sessionStorage.removeItem('currentSaveSlot');
      delete window.game.currentSaveSlot;
      window.game.resolveSaveConflict('local');
    }, localPayload);
    await invalidPage.waitForTimeout(250);
    const cloudRow = await waitForCloudSlotMarker(token, slotIndex, cloudPayload.marker);
    const after = await invalidPage.evaluate((localPayload) => {
      const raw = localStorage.getItem('theDefierSave');
      const save = raw ? JSON.parse(raw) : null;
      return {
        currentSaveSlotType: typeof window.game?.currentSaveSlot,
        localStorageKeptLocal: save?.marker === localPayload.marker,
        cachedSlotNotOverwritten: window.game?.cachedSlots?.[0]?.marker !== localPayload.marker,
      };
    }, localPayload);
    return {
      slotIndex,
      cloudSeedMarker: cloudPayload.marker,
      localMarker: localPayload.marker,
      dialogMessages,
      alertShown: dialogMessages.some(message => message.includes('无法确定存档位')),
      after,
      cloudReadbackMarker: cloudRow.saveData?.marker || '',
      cloudReadbackGold: Number(cloudRow.saveData?.player?.gold || 0),
      cloudReadbackSaveTime: Number(cloudRow.saveTime || 0),
      cloudReadbackMarkerStillCloud: cloudRow.saveData?.marker === cloudPayload.marker,
      cloudReadbackGoldStillCloud: Number(cloudRow.saveData?.player?.gold || 0) === cloudPayload.player.gold,
      cloudSaveTimeUnchanged: Number(cloudRow.saveTime || 0) === Number(seededCloudRow.saveTime || 0),
    };
  } finally {
    await context.close();
  }
}

async function runCleanCloudRestoreProbe(browser, serverSession, expectedGold, options = {}) {
  const expectedDeckLength = Math.max(0, Math.floor(Number(options.expectedDeckLength ?? options.expectedDeckMin) || 0));
  const expectedCardId = String(options.expectedCardId || '').trim();
  const context = await browser.newContext();
  const restorePage = await context.newPage();
  restorePage.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  restorePage.on('pageerror', error => recordConsoleError(error.message));

  try {
    await configurePage(restorePage);
    await restorePage.addInitScript((session) => {
      try {
        localStorage.setItem('theDefierServerSession', JSON.stringify(session));
        if (sessionStorage.getItem('theDefierCleanRestorePrepared') !== 'true') {
          localStorage.removeItem('theDefierSave');
          localStorage.removeItem('lastSaveSlot');
          sessionStorage.removeItem('currentSaveSlot');
          sessionStorage.removeItem('justLoadedSave');
          sessionStorage.setItem('theDefierCleanRestorePrepared', 'true');
        }
      } catch {}
    }, serverSession);
    await waitForGame(restorePage);
    await restorePage.evaluate(() => {
      if (!window.game || typeof window.game.openSaveSlotsWithSync !== 'function') {
        throw new Error('game.openSaveSlotsWithSync is unavailable for cloud restore probe');
      }
      return window.game.openSaveSlotsWithSync();
    });
    const loadSelector = '#save-slots-modal [data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]';
    await restorePage.waitForSelector(loadSelector, { timeout: uiWaitTimeoutMs });
    const before = await restorePage.evaluate(({ expectedGold, expectedDeckLength, expectedCardId }) => {
      const modal = document.getElementById('save-slots-modal');
      const loadButton = modal?.querySelector('[data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]');
      const cached = window.game?.cachedSlots?.[0] || null;
      const cachedDeck = Array.isArray(cached?.player?.deck) ? cached.player.deck : [];
      return {
        modalActive: !!modal?.classList.contains('active'),
        hasLoadButton: !!loadButton,
        cachedGold: Number(cached?.player?.gold || 0),
        cachedSaveSlot: cached?.saveSlot ?? null,
        cachedGoldMatched: Number(cached?.player?.gold || 0) === expectedGold,
        cachedDeckLength: cachedDeck.length,
        cachedDeckLengthMatched: expectedDeckLength <= 0 || cachedDeck.length === expectedDeckLength,
        cachedHasCard: !expectedCardId || cachedDeck.some(card => card?.id === expectedCardId),
      };
    }, { expectedGold, expectedDeckLength, expectedCardId });
    await safeAuditScreenshot(restorePage, path.join(outDir, 'clean-cloud-restore-slots.png'));

    const navPromise = restorePage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs })
      .then(() => true)
      .catch(() => false);
    await restorePage.click(loadSelector);
    const reloadObserved = await navPromise;
    await restorePage.waitForFunction(
      ({ expectedGold, expectedDeckLength, expectedCardId }) => {
        const raw = localStorage.getItem('theDefierSave');
        if (!raw || !window.game) return false;
        try {
          const save = JSON.parse(raw);
          const savedDeck = Array.isArray(save?.player?.deck) ? save.player.deck : [];
          const runtimeDeck = Array.isArray(window.game?.player?.deck) ? window.game.player.deck : [];
          const continueButton = document.getElementById('continue-game-btn');
          const continueStyle = continueButton ? window.getComputedStyle(continueButton) : null;
          const continueVisible = !!continueButton
            && continueStyle?.display !== 'none'
            && continueStyle?.visibility !== 'hidden'
            && continueButton.getClientRects().length > 0;
          return Number(save?.player?.gold || 0) === expectedGold
            && Number(window.game?.player?.gold || 0) === expectedGold
            && window.game?.loadGameResult === true
            && window.game?.currentSaveSlot === 0
            && continueVisible
            && !continueButton.disabled
            && (expectedDeckLength <= 0 || (savedDeck.length === expectedDeckLength && runtimeDeck.length === expectedDeckLength))
            && (!expectedCardId || (savedDeck.some(card => card?.id === expectedCardId) && runtimeDeck.some(card => card?.id === expectedCardId)));
        } catch {
          return false;
        }
      },
      { expectedGold, expectedDeckLength, expectedCardId },
      { timeout: uiWaitTimeoutMs }
    );
    const after = await restorePage.evaluate(({ expectedGold, expectedDeckLength, expectedCardId }) => {
      const raw = localStorage.getItem('theDefierSave');
      const save = raw ? JSON.parse(raw) : null;
      const savedDeck = Array.isArray(save?.player?.deck) ? save.player.deck : [];
      const runtimeDeck = Array.isArray(window.game?.player?.deck) ? window.game.player.deck : [];
      const continueButton = document.getElementById('continue-game-btn');
      const continueStyle = continueButton ? window.getComputedStyle(continueButton) : null;
      const continueVisible = !!continueButton
        && continueStyle?.display !== 'none'
        && continueStyle?.visibility !== 'hidden'
        && continueButton.getClientRects().length > 0;
      return {
        reloadObserved: !!performance.getEntriesByType('navigation')?.some(entry => entry.type === 'reload'),
        localSavedGold: Number(save?.player?.gold || 0),
        runtimeGold: Number(window.game?.player?.gold || 0),
        currentScreen: window.game?.currentScreen || '',
        savedScreen: window.game?.savedScreen || '',
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
        loadGameResult: window.game?.loadGameResult === true,
        localSaveSlot: save?.saveSlot ?? null,
        expectedGold,
        localDeckLength: savedDeck.length,
        runtimeDeckLength: runtimeDeck.length,
        expectedDeckLength,
        expectedCardId,
        continueVisible,
        continueDisabled: !!continueButton?.disabled,
        continueText: continueButton?.textContent?.replace(/\s+/g, ' ').trim() || '',
        localGoldMatched: Number(save?.player?.gold || 0) === expectedGold,
        runtimeGoldMatched: Number(window.game?.player?.gold || 0) === expectedGold,
        slotMatched: window.game?.currentSaveSlot === 0,
        localDeckLengthMatched: expectedDeckLength <= 0 || savedDeck.length === expectedDeckLength,
        runtimeDeckLengthMatched: expectedDeckLength <= 0 || runtimeDeck.length === expectedDeckLength,
        localHasCard: !expectedCardId || savedDeck.some(card => card?.id === expectedCardId),
        runtimeHasCard: !expectedCardId || runtimeDeck.some(card => card?.id === expectedCardId),
      };
    }, { expectedGold, expectedDeckLength, expectedCardId });
    await safeAuditScreenshot(restorePage, path.join(outDir, 'clean-cloud-restore-after-reload.png'));
    return {
      before,
      after: {
        ...after,
        reloadObserved: reloadObserved || after.reloadObserved,
      },
    };
  } finally {
    await context.close();
  }
}

async function runChallengeCloudSlotResumeProbe(browser, serverSession, expectedGold) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  page.on('pageerror', error => recordConsoleError(error.message));
  let stage = 'configure';

  try {
    await configurePage(page);
    await page.addInitScript((session) => {
      try {
        localStorage.setItem('theDefierDebug', 'true');
        localStorage.setItem('theDefierServerSession', JSON.stringify(session));
        if (sessionStorage.getItem('challengeCloudResumePrepared') !== 'true') {
          localStorage.removeItem('theDefierSave');
          localStorage.removeItem('lastSaveSlot');
          sessionStorage.removeItem('currentSaveSlot');
          sessionStorage.removeItem('justLoadedSave');
          sessionStorage.removeItem('theDefierPendingChallengeSlotReloadV1');
          sessionStorage.removeItem('challengeCloudResumeMarkerWitness');
          sessionStorage.setItem('challengeCloudResumePrepared', 'true');
          return;
        }
        const raw = sessionStorage.getItem('theDefierPendingChallengeSlotReloadV1');
        if (!raw) return;
        const payload = JSON.parse(raw);
        const pending = payload?.pending || null;
        sessionStorage.setItem('challengeCloudResumeMarkerWitness', JSON.stringify({
          slotIndex: payload?.slotIndex ?? null,
          userId: String(payload?.userId || ''),
          pendingSnapshot: pending ? JSON.parse(JSON.stringify(pending)) : null,
        }));
      } catch {}
    }, serverSession);
    stage = 'wait-game';
    await waitForGame(page);
    stage = 'wait-auth';
    await page.waitForFunction(() => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService;
      return authService?.isLoggedIn?.() === true;
    }, null, { timeout: uiWaitTimeoutMs });
    stage = 'start-challenge';
    await page.evaluate(async () => {
      await window.game.ensureChallengeHubLoaded();
      window.game.showChallengeHub('daily');
      window.game.beginChallengeStart('daily');
    });

    const loadSelector = '#save-slots-modal [data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]';
    stage = 'wait-slots';
    await page.waitForSelector('#save-slots-modal.active', { timeout: uiWaitTimeoutMs });
    await page.waitForSelector(loadSelector, { timeout: uiWaitTimeoutMs });
    const before = await page.evaluate((expectedGold) => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService;
      const pending = window.game?.pendingChallengeStart || null;
      const cached = window.game?.cachedSlots?.[0] || null;
      return {
        loggedIn: authService?.isLoggedIn?.() === true,
        accountUserId: String(authService?.getUserIdentity?.(authService?.getCurrentUser?.()) || ''),
        currentScreen: window.game?.currentScreen || '',
        saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
        cachedGold: Number(cached?.player?.gold || 0),
        cachedGoldMatched: Number(cached?.player?.gold || 0) === expectedGold,
        pendingSnapshot: pending ? JSON.parse(JSON.stringify(pending)) : null,
      };
    }, expectedGold);

    const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs })
      .then(() => true)
      .catch(() => false);
    await page.click(loadSelector);
    const reloadObserved = await navigation;
    stage = 'wait-selection';
    await page.waitForFunction(() => {
      const banner = document.getElementById('challenge-selection-banner');
      return window.game?.currentScreen === 'character-selection-screen'
        && window.game?.pendingChallengeStart?.mode === 'daily'
        && banner?.tagName === 'DETAILS';
    }, null, { timeout: uiWaitTimeoutMs });

    const after = await page.evaluate(() => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService;
      const pending = window.game?.pendingChallengeStart || null;
      const banner = document.getElementById('challenge-selection-banner');
      const confirm = document.getElementById('confirm-character-btn');
      const witnessRaw = sessionStorage.getItem('challengeCloudResumeMarkerWitness');
      let witness = null;
      try {
        witness = witnessRaw ? JSON.parse(witnessRaw) : null;
      } catch {}
      const rectObject = (rect) => rect ? {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      } : null;
      return {
        loggedIn: authService?.isLoggedIn?.() === true,
        accountUserId: String(authService?.getUserIdentity?.(authService?.getCurrentUser?.()) || ''),
        currentScreen: window.game?.currentScreen || '',
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
        runtimeGold: Number(window.game?.player?.gold || 0),
        pendingSnapshot: pending ? JSON.parse(JSON.stringify(pending)) : null,
        witness,
        bannerOpen: banner?.open === true,
        bannerRect: rectObject(banner?.getBoundingClientRect() || null),
        confirmRect: rectObject(confirm?.getBoundingClientRect() || null),
        saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
        markerPresent: !!sessionStorage.getItem('theDefierPendingChallengeSlotReloadV1'),
        pageOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      };
    });

    const summary = page.locator('#challenge-selection-banner > summary');
    await summary.click();
    await page.waitForTimeout(120);
    const expanded = await page.evaluate(() => {
      const banner = document.getElementById('challenge-selection-banner');
      return { open: banner?.open === true, height: Math.round(banner?.getBoundingClientRect().height || 0) };
    });
    await summary.click();
    await page.waitForTimeout(120);
    const collapsed = await page.evaluate(() => {
      const banner = document.getElementById('challenge-selection-banner');
      return { open: banner?.open === true, height: Math.round(banner?.getBoundingClientRect().height || 0) };
    });
    await safeAuditScreenshot(page, path.join(outDir, 'authenticated-challenge-cloud-slot-resume.png'));
    return {
      expectedUserId: String(serverSession?.user?.objectId || ''),
      expectedGold,
      before,
      after,
      expanded,
      collapsed,
      reloadObserved,
    };
  } catch (error) {
    const state = await page.evaluate(() => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService;
      const backendClient = window.__THE_DEFIER_SERVICES__?.BackendClient;
      return {
        url: location.href,
        loggedIn: authService?.isLoggedIn?.() === true,
        userId: String(authService?.getUserIdentity?.(authService?.getCurrentUser?.()) || ''),
        backendUserId: String(backendClient?.getCurrentUser?.()?.objectId || ''),
        sessionPresent: !!localStorage.getItem('theDefierServerSession'),
        currentScreen: window.game?.currentScreen || '',
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
        pendingMode: window.game?.pendingChallengeStart?.mode || '',
        saveSlotsActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
        markerPresent: !!sessionStorage.getItem('theDefierPendingChallengeSlotReloadV1'),
        witness: sessionStorage.getItem('challengeCloudResumeMarkerWitness') || '',
      };
    }).catch(() => null);
    throw new Error(`challenge cloud resume probe failed at ${stage}: ${error?.message || error}; state=${JSON.stringify(state)}`);
  } finally {
    await context.close();
  }
}

async function runRewardCloudRestoreProbe(page, browser, token, serverSession, expectedGold) {
  const setup = await page.evaluate((expectedGold) => {
    const game = window.game;
    if (!game || typeof game.showRewardScreen !== 'function') {
      throw new Error('game.showRewardScreen is unavailable for reward cloud restore probe');
    }
    game.currentSaveSlot = 0;
    sessionStorage.setItem('currentSaveSlot', '0');
    localStorage.setItem('lastSaveSlot', '0');
    if (game.player) {
      game.player.gold = expectedGold;
    }
    const beforeDeck = Array.isArray(game.player?.deck) ? game.player.deck : [];
    game.currentBattleNode = {
      id: 'auth_cloud_reward_probe',
      type: 'enemy',
      completed: false,
      accessible: true,
    };
    const originalRandom = Math.random;
    Math.random = () => 0.99;
    try {
      game.showRewardScreen(0, false, null, 0, null);
    } finally {
      Math.random = originalRandom;
    }
    return {
      beforeDeckLength: beforeDeck.length,
      beforeGold: Number(game.player?.gold || 0),
      currentScreen: game.currentScreen || '',
    };
  }, expectedGold);

  await page.waitForSelector('#reward-screen.active #reward-cards .reward-card', { timeout: uiWaitTimeoutMs });
  await safeAuditScreenshot(page, path.join(outDir, 'reward-cloud-before-select.png'));
  await page.click('#reward-screen.active #reward-cards .reward-card');
  await page.waitForFunction(
    () => !!window.game?.rewardCardSelected && !document.getElementById('continue-reward-btn')?.disabled,
    null,
    { timeout: uiWaitTimeoutMs }
  );
  const selected = await page.evaluate((beforeDeckLength) => {
    const deck = Array.isArray(window.game?.player?.deck) ? window.game.player.deck : [];
    const addedCards = deck.slice(beforeDeckLength);
    const addedCard = addedCards[addedCards.length - 1] || null;
    return {
      deckLength: deck.length,
      deckGrewByOne: deck.length === beforeDeckLength + 1,
      addedCardId: addedCard?.id || '',
      addedCardName: addedCard?.name || '',
      rewardCardSelected: !!window.game?.rewardCardSelected,
      continueEnabled: !document.getElementById('continue-reward-btn')?.disabled,
      runtimeGold: Number(window.game?.player?.gold || 0),
    };
  }, setup.beforeDeckLength);
  if (!selected.deckGrewByOne || !selected.addedCardId || !selected.rewardCardSelected || !selected.continueEnabled) {
    throw new Error(`reward card selection did not mutate runtime deck: ${JSON.stringify({ setup, selected })}`);
  }

  await page.waitForTimeout(25);
  await page.click('#continue-reward-btn');
  await page.waitForFunction(
    (expectedDeckLength) => {
      const raw = localStorage.getItem('theDefierSave');
      if (!raw || window.game?.currentScreen !== 'map-screen') return false;
      try {
        const save = JSON.parse(raw);
        const deck = Array.isArray(save?.player?.deck) ? save.player.deck : [];
        return deck.length === expectedDeckLength;
      } catch {
        return false;
      }
    },
    selected.deckLength,
    { timeout: uiWaitTimeoutMs }
  );
  const localAfterContinue = await page.evaluate(({ expectedDeckLength, addedCardId }) => {
    const raw = localStorage.getItem('theDefierSave');
    const save = raw ? JSON.parse(raw) : null;
    const deck = Array.isArray(save?.player?.deck) ? save.player.deck : [];
      return {
        currentScreen: window.game?.currentScreen || '',
        bodyScreen: document.body?.dataset?.currentScreen || '',
        localDeckLength: deck.length,
        localDeckLengthMatched: deck.length === expectedDeckLength,
        localHasCard: deck.some(card => card?.id === addedCardId),
        localSavedGold: Number(save?.player?.gold || 0),
        currentSaveSlot: window.game?.currentSaveSlot ?? null,
      };
  }, { expectedDeckLength: selected.deckLength, addedCardId: selected.addedCardId });
  await safeAuditScreenshot(page, path.join(outDir, 'reward-cloud-after-continue.png'));

  const cloudRow = await waitForCloudDeckLength(token, 0, selected.deckLength);
  const cloudDeck = getSaveDeck(cloudRow.saveData);
  const cloudProbe = {
    cloudDeckLength: cloudDeck.length,
    cloudDeckLengthMatched: cloudDeck.length === selected.deckLength,
    cloudHasCard: cloudDeck.some(card => card?.id === selected.addedCardId),
    cloudSavedGold: Number(cloudRow.saveData?.player?.gold || 0),
    cloudSaveSlot: cloudRow.saveData?.saveSlot ?? null,
    cloudSaveTime: Number(cloudRow.saveTime || 0),
  };
  const restoreProbe = await runCleanCloudRestoreProbe(browser, serverSession, expectedGold, {
    expectedDeckLength: selected.deckLength,
    expectedCardId: selected.addedCardId,
  });

  return {
    setup,
    selected,
    localAfterContinue,
    cloudProbe,
    restoreProbe,
  };
}

async function runSmoke(page, browser) {
  activeProbe = 'full smoke: bootstrap and register';
  await configurePage(page);
  await waitForGame(page);

  await page.evaluate(({ marker }) => {
    localStorage.removeItem('theDefierServerSession');
    localStorage.removeItem('lastSaveSlot');
    sessionStorage.removeItem('currentSaveSlot');
    sessionStorage.removeItem('justLoadedSave');
    const starterDeck = [
      'strike',
      'strike',
      'strike',
      'strike',
      'defiantWill',
      'defend',
      'defend',
      'defend',
      'defend',
      'spiritBoost',
    ].map((id, index) => ({ id, instanceId: `ui_cloud_card_${index}` }));
    localStorage.setItem('theDefierSave', JSON.stringify({
      version: '5.1.0',
      marker,
      timestamp: Date.now(),
      currentScreen: 'map-screen',
      saveSlot: 0,
      map: {
        nodes: [],
        currentNodeIndex: 0,
        completedNodes: [],
      },
      player: {
        characterId: 'linFeng',
        registerTime: Date.now() - 86400000,
        realm: 3,
        currentHp: 88,
        maxHp: 120,
        block: 0,
        gold: 188,
        heavenlyInsight: 1,
        karma: 0,
        currentEnergy: 3,
        baseEnergy: 3,
        hand: [],
        drawPile: [],
        discardPile: [],
        deck: starterDeck,
        buffs: {},
        stance: 'neutral',
        fateRing: { type: 'normal', level: 0, exp: 0 },
        collectedLaws: [],
        collectedTreasures: [],
        equippedTreasures: [],
      },
      unlockedRealms: [1, 2, 3],
    }));
  }, { marker });

  await page.click('#login-btn');
  await page.waitForSelector('#auth-modal.active');
  await safeAuditScreenshot(page, path.join(outDir, 'auth-register-modal.png'));
  await page.fill('#auth-username', username);
  await page.fill('#auth-password', password);
  await page.click('#auth-modal [onclick="game.handleRegister()"]');

  try {
    await page.waitForFunction(
      () => document.getElementById('auth-message')?.textContent?.includes('注册成功'),
      null,
      { timeout: uiWaitTimeoutMs }
    );
  } catch (error) {
    const registrationState = await page.evaluate(() => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService || window.AuthService;
      return {
        authMessage: document.getElementById('auth-message')?.textContent || '',
        authBusy: window.game?.isAuthBusy === true,
        authModalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
        usernameInvalid: document.getElementById('auth-username')?.getAttribute('aria-invalid') || '',
        passwordInvalid: document.getElementById('auth-password')?.getAttribute('aria-invalid') || '',
        authServicePresent: !!authService,
        loggedIn: authService?.isLoggedIn?.() === true,
        sessionPresent: !!localStorage.getItem('theDefierServerSession'),
      };
    });
    throw new Error(`UI registration did not complete: ${JSON.stringify(registrationState)}; ${error.message || error}`);
  }
  await page.waitForSelector('#save-slots-modal.active', { timeout: uiWaitTimeoutMs });
  await page.waitForSelector('#save-slots-modal [data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]', { timeout: uiWaitTimeoutMs });
  await safeAuditScreenshot(page, path.join(outDir, 'registered-cloud-slots.png'));

  const session = await page.evaluate(() => {
    const raw = localStorage.getItem('theDefierServerSession');
    return raw ? JSON.parse(raw) : null;
  });
  const token = session?.token;
  if (!token) throw new Error('UI registration did not persist a server session token');
  const cloudRow = await waitForCloudMarker(token);
  const originalCloudSaveTime = Number(cloudRow.saveTime || 0);
  const cloudAchievementId = 'firstBlood';
  const localAchievementId = 'veteran';
  const cloudCardBackId = 'cloudLoginBack';
  const localCardBackId = 'localLoginBack';
  const cloudUnlockId = 'cloudLoginMergeProbe';
  const localUnlockId = 'localLoginMergeProbe';
  const writebackGold = 700000 + Math.floor(Date.now() % 100000);
  const cloudGlobalProgress = {
    unlocked: [cloudAchievementId],
    claimed: [cloudAchievementId],
    stats: {
      enemiesDefeated: 11,
      uniqueCards: ['strike'],
      maxCombo: 3,
    },
    conf: {
      startBonuses: { maxHp: 7, spirit: 1 },
      unlocks: [cloudUnlockId],
      cardBacks: ['default', cloudCardBackId],
    },
    marker: `global-${marker}`,
    updatedAt: Date.now(),
    lastUpdated: Date.now(),
  };
  await uploadGlobalProgress(token, cloudGlobalProgress);
  activeProbe = 'full smoke: PVP deferred login';
  const deferredSlotProbe = await runPvpDeferredSaveSlotSelectionProbe(browser);

  const loginContext = await browser.newContext();
  const loginPage = await loginContext.newPage();
  loginPage.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  loginPage.on('pageerror', error => recordConsoleError(error.message));
  let slotProbe = null;
  let loadProbe = null;
  let saveWritebackProbe = null;
  let loginSessionProbe = null;
  let globalProbe = null;
  let saveConflictProbe = null;
  let cleanCloudRestoreProbe = null;
  let challengeCloudSlotResumeProbe = null;
  let rewardCloudRestoreProbe = null;
  let cloudHistoryProbe = null;
  let logoutProbe = null;
  try {
    activeProbe = 'full smoke: login and cloud slot list';
    await configurePage(loginPage);
    await loginPage.addInitScript(({ localAchievementId, localCardBackId, localUnlockId }) => {
      try {
        localStorage.setItem('theDefierAchievements', JSON.stringify([localAchievementId]));
        localStorage.setItem('theDefierClaimedAchievements', JSON.stringify([localAchievementId]));
        localStorage.setItem('theDefierStats', JSON.stringify({
          enemiesDefeated: 20,
          uniqueCards: ['defend'],
          maxCombo: 1,
        }));
        localStorage.setItem('theDefierStartBonuses', JSON.stringify({ maxHp: 12 }));
        localStorage.setItem('theDefierUnlocks', JSON.stringify([localUnlockId]));
        localStorage.setItem('theDefierCardBacks', JSON.stringify(['default', localCardBackId]));
      } catch {}
    }, { localAchievementId, localCardBackId, localUnlockId });
    await waitForGame(loginPage);
    await loginPage.waitForTimeout(2300);
    await loginPage.click('#login-btn');
    await loginPage.waitForSelector('#auth-modal.active');
    await loginPage.fill('#auth-username', username);
    await loginPage.fill('#auth-password', password);
    const loginCredentialsBeforeSubmit = await loginPage.evaluate(() => ({
      usernameLength: String(document.getElementById('auth-username')?.value || '').length,
      passwordLength: String(document.getElementById('auth-password')?.value || '').length,
      modalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
    }));
    const loginResponsePromise = loginPage.waitForResponse(
      response => /\/api\/auth\/login$/.test(response.url()),
      { timeout: uiWaitTimeoutMs }
    );
    await loginPage.click('#auth-modal [onclick="game.handleLogin()"]');
    let loginResponse = null;
    try {
      loginResponse = await loginResponsePromise;
    } catch (error) {
      const browserState = await loginPage.evaluate(() => ({
        authMessage: document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        usernameLength: String(document.getElementById('auth-username')?.value || '').length,
        passwordLength: String(document.getElementById('auth-password')?.value || '').length,
        modalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
        authBusy: window.game?.isAuthBusy === true,
      }));
      throw new Error(`login UI did not send a backend request: ${JSON.stringify({ loginCredentialsBeforeSubmit, browserState })}; ${error.message || error}`);
    }
    const loginPayload = await loginResponse.json();
    const loginResponseProbe = {
      status: loginResponse.status(),
      success: loginPayload?.success === true,
      reason: String(loginPayload?.reason || ''),
      message: String(loginPayload?.message || ''),
      tokenPresent: typeof loginPayload?.token === 'string' && loginPayload.token.length > 0,
      username: String(loginPayload?.user?.username || ''),
    };
    try {
      await loginPage.waitForFunction(
        () => !!localStorage.getItem('theDefierServerSession'),
        null,
        { timeout: uiWaitTimeoutMs }
      );
    } catch (error) {
      const browserState = await loginPage.evaluate(() => ({
        authMessage: document.getElementById('auth-message')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        usernameLength: String(document.getElementById('auth-username')?.value || '').length,
        passwordLength: String(document.getElementById('auth-password')?.value || '').length,
        modalActive: document.getElementById('auth-modal')?.classList.contains('active') === true,
        authBusy: window.game?.isAuthBusy === true,
      }));
      throw new Error(`login backend response did not persist browser session: ${JSON.stringify({
        loginCredentialsBeforeSubmit,
        loginResponseProbe,
        browserState,
      })}; ${error.message || error}`);
    }
    await loginPage.waitForSelector('#save-slots-modal.active', { timeout: uiWaitTimeoutMs });
    globalProbe = await loginPage.evaluate(({ cloudAchievementId, localAchievementId, cloudCardBackId, localCardBackId, cloudUnlockId, localUnlockId }) => {
      const system = window.game?.achievementSystem;
      const unlocked = JSON.parse(localStorage.getItem('theDefierAchievements') || '[]');
      const claimed = JSON.parse(localStorage.getItem('theDefierClaimedAchievements') || '[]');
      const stats = JSON.parse(localStorage.getItem('theDefierStats') || '{}');
      const startBonuses = JSON.parse(localStorage.getItem('theDefierStartBonuses') || '{}');
      const unlocks = JSON.parse(localStorage.getItem('theDefierUnlocks') || '[]');
      const cardBacks = JSON.parse(localStorage.getItem('theDefierCardBacks') || '[]');
      return {
        cloudAchievementId,
        localAchievementId,
        unlockedInRuntime: !!system?.unlockedAchievements?.includes(cloudAchievementId),
        claimedInRuntime: !!system?.claimedAchievements?.includes(cloudAchievementId),
        keptLocalUnlockedInRuntime: !!system?.unlockedAchievements?.includes(localAchievementId),
        keptLocalClaimedInRuntime: !!system?.claimedAchievements?.includes(localAchievementId),
        enemiesDefeated: Number(system?.stats?.enemiesDefeated || 0),
        enemiesUsedMax: Number(system?.stats?.enemiesDefeated || 0) === 20 && Number(stats.enemiesDefeated || 0) === 20,
        maxComboUsedCloudMax: Number(system?.stats?.maxCombo || 0) >= 3 && Number(stats.maxCombo || 0) >= 3,
        uniqueCardsUnion: Array.isArray(system?.stats?.uniqueCards)
          && system.stats.uniqueCards.includes('strike')
          && system.stats.uniqueCards.includes('defend'),
        localUnlocked: unlocked.includes(cloudAchievementId),
        localClaimed: claimed.includes(cloudAchievementId),
        keptLocalUnlocked: unlocked.includes(localAchievementId),
        keptLocalClaimed: claimed.includes(localAchievementId),
        startBonusMerged: Number(startBonuses.spirit || 0) >= 1,
        startBonusKeptLocalMax: Number(startBonuses.maxHp || 0) === 12,
        unlockMerged: unlocks.includes(cloudUnlockId),
        unlockKeptLocal: unlocks.includes(localUnlockId),
        cardBackMerged: cardBacks.includes(cloudCardBackId),
        cardBackKeptLocal: cardBacks.includes(localCardBackId),
        modalAlreadyActive: !!document.getElementById('save-slots-modal')?.classList.contains('active'),
      };
    }, {
      cloudAchievementId,
      localAchievementId,
      cloudCardBackId,
      localCardBackId,
      cloudUnlockId,
      localUnlockId,
    });
    if (!globalProbe.unlockedInRuntime
      || !globalProbe.claimedInRuntime
      || !globalProbe.keptLocalUnlockedInRuntime
      || !globalProbe.keptLocalClaimedInRuntime
      || !globalProbe.enemiesUsedMax
      || !globalProbe.maxComboUsedCloudMax
      || !globalProbe.uniqueCardsUnion
      || !globalProbe.localUnlocked
      || !globalProbe.localClaimed
      || !globalProbe.keptLocalUnlocked
      || !globalProbe.keptLocalClaimed
      || !globalProbe.startBonusMerged
      || !globalProbe.startBonusKeptLocalMax
      || !globalProbe.unlockMerged
      || !globalProbe.unlockKeptLocal
      || !globalProbe.cardBackMerged
      || !globalProbe.cardBackKeptLocal
      || !globalProbe.modalAlreadyActive) {
      throw new Error(`global progress was not merged before save slots modal: ${JSON.stringify(globalProbe)}`);
    }
    const loadSelector = '#save-slots-modal [data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]';
    slotProbe = await loginPage.evaluate((marker) => {
      const modal = document.getElementById('save-slots-modal');
      const loadButton = modal?.querySelector('[data-system-action="select-slot"][data-slot-index="0"][data-slot-mode="load"]');
      const slot = loadButton?.closest('.save-slot');
      return {
        modalActive: !!modal?.classList.contains('active'),
        hasLoadButton: !!loadButton,
        slotText: slot?.textContent?.replace(/\s+/g, ' ').trim() || '',
        cachedMarker: window.game?.cachedSlots?.[0]?.marker || '',
        loginButtonText: document.getElementById('login-btn')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        markerMatched: window.game?.cachedSlots?.[0]?.marker === marker,
      };
    }, marker);
    await safeAuditScreenshot(loginPage, path.join(outDir, 'login-cloud-slots.png'));

    activeProbe = 'full smoke: load cloud slot';
    await Promise.all([
      loginPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs }),
      loginPage.click(loadSelector),
    ]);
    await loginPage.waitForFunction(
      (expectedMarker) => {
        const raw = localStorage.getItem('theDefierSave');
        if (!raw) return false;
        try {
          const save = JSON.parse(raw);
          return save?.marker === expectedMarker
            && window.game?.player?.realm === 3
            && window.game?.savedScreen === 'map-screen';
        } catch {
          return false;
        }
      },
      marker,
      { timeout: uiWaitTimeoutMs }
    );
    loadProbe = await loginPage.evaluate((marker) => {
      const raw = localStorage.getItem('theDefierSave');
      const save = raw ? JSON.parse(raw) : null;
      return {
        savedMarker: save?.marker || '',
        currentScreen: window.game?.currentScreen || '',
        savedScreen: window.game?.savedScreen || '',
        playerRealm: window.game?.player?.realm ?? null,
        localSaveMatched: save?.marker === marker,
        playerRealmMatched: window.game?.player?.realm === 3,
        savedScreenMatched: window.game?.savedScreen === 'map-screen',
      };
    }, marker);
    await safeAuditScreenshot(loginPage, path.join(outDir, 'loaded-cloud-save.png'));

    const loginSession = await loginPage.evaluate(() => {
      const raw = localStorage.getItem('theDefierServerSession');
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        token: parsed?.token || '',
        username: parsed?.user?.username || '',
        objectId: parsed?.user?.objectId || '',
      };
    });
    const loginToken = loginSession?.token || '';
    loginSessionProbe = {
      hasToken: !!loginToken,
      username: loginSession?.username || '',
      objectId: loginSession?.objectId || '',
      usernameMatched: loginSession?.username === username,
      usedLoginSessionForReadback: false,
    };
    if (!loginToken || !loginSessionProbe.usernameMatched) {
      throw new Error(`login page did not persist the expected server session: ${JSON.stringify(loginSessionProbe)}`);
    }
    const serverSession = {
      token: loginToken,
      user: {
        objectId: loginSession.objectId,
        username: loginSession.username,
        sessionToken: loginToken,
      },
    };

    activeProbe = 'full smoke: save writeback';
    saveWritebackProbe = await loginPage.evaluate(async ({ writebackGold }) => {
      if (!window.game || typeof window.game.saveGame !== 'function') {
        throw new Error('game.saveGame is unavailable after cloud slot load');
      }
      window.game.currentSaveSlot = 0;
      sessionStorage.setItem('currentSaveSlot', '0');
      localStorage.setItem('lastSaveSlot', '0');
      if (window.game.player) {
        window.game.player.gold = writebackGold;
      }
      const result = window.game.saveGame();
      const finalResult = result && result.cloudPromise ? await result.cloudPromise : result;
      const raw = localStorage.getItem('theDefierSave');
      const saved = raw ? JSON.parse(raw) : null;
      return {
        localSuccess: !!result?.success,
        cloudPending: !!result?.cloudPending,
        cloudSuccess: !!finalResult?.cloud,
        cloudSkipped: !!finalResult?.cloudSkipped,
        slot: finalResult?.slot ?? result?.slot ?? null,
        runtimeGold: Number(window.game.player?.gold || 0),
        localSavedGold: Number(saved?.player?.gold || 0),
        localSaveSlot: saved?.saveSlot ?? null,
        finalResult,
      };
    }, { writebackGold });
    if (!saveWritebackProbe.localSuccess
      || !saveWritebackProbe.cloudPending
      || !saveWritebackProbe.cloudSuccess
      || saveWritebackProbe.cloudSkipped
      || saveWritebackProbe.slot !== 0
      || saveWritebackProbe.runtimeGold !== writebackGold
      || saveWritebackProbe.localSavedGold !== writebackGold
      || saveWritebackProbe.localSaveSlot !== 0) {
      throw new Error(`saveGame did not complete local+cloud writeback: ${JSON.stringify(saveWritebackProbe)}`);
    }
    const writebackRow = await waitForCloudGold(loginToken, writebackGold);
    loginSessionProbe.usedLoginSessionForReadback = true;
    saveWritebackProbe.cloudSavedGold = Number(writebackRow.saveData?.player?.gold || 0);
    saveWritebackProbe.cloudSaveSlot = writebackRow.saveData?.saveSlot ?? null;
    saveWritebackProbe.cloudSaveTime = Number(writebackRow.saveTime || 0);
    saveWritebackProbe.cloudSaveTimeAdvanced = saveWritebackProbe.cloudSaveTime >= originalCloudSaveTime;
    await safeAuditScreenshot(loginPage, path.join(outDir, 'cloud-save-writeback.png'));
    activeProbe = 'full smoke: clean cloud restore';
    cleanCloudRestoreProbe = await runCleanCloudRestoreProbe(browser, serverSession, writebackGold);
    activeProbe = 'full smoke: challenge cloud resume';
    challengeCloudSlotResumeProbe = await runChallengeCloudSlotResumeProbe(browser, serverSession, writebackGold);
    activeProbe = 'full smoke: reward cloud restore';
    rewardCloudRestoreProbe = await runRewardCloudRestoreProbe(loginPage, browser, loginToken, serverSession, writebackGold);
    activeProbe = 'full smoke: cloud history restore';
    cloudHistoryProbe = await runCloudHistoryRestoreProbe(browser, loginToken, serverSession, 0);
    activeProbe = 'full smoke: save conflict decisions';
    saveConflictProbe = {
      invalidSlot: await runInvalidConflictSlotProbe(browser, loginToken, serverSession),
      casRace: await runConflictDecisionProbe(browser, loginToken, serverSession, 'cas-race', 1),
      local: await runConflictDecisionProbe(browser, loginToken, serverSession, 'local', 2),
      cloud: await runConflictDecisionProbe(browser, loginToken, serverSession, 'cloud', 3),
    };

    activeProbe = 'full smoke: account security logout';
    await loginPage.evaluate(() => {
      document.getElementById('auth-modal')?.classList.remove('active');
      document.getElementById('save-slots-modal')?.classList.remove('active');
      document.getElementById('generic-confirm-modal')?.classList.remove('active');
      window.game?.showScreen?.('main-menu');
    });
    let logoutAllRequestCount = 0;
    let logoutDialogCount = 0;
    const countLogoutAllRequest = (request) => {
      if (/\/api\/auth\/logout-all(?:\?|$)/.test(request.url())) logoutAllRequestCount += 1;
    };
    loginPage.on('request', countLogoutAllRequest);
    await loginPage.click('#login-btn');
    await loginPage.waitForSelector('#social-screen.active', { timeout: uiWaitTimeoutMs });
    await loginPage.waitForFunction(() => {
      const screen = document.getElementById('social-screen');
      const tabs = [...document.querySelectorAll('[data-social-tab]')];
      return !!window.game?.socialView
        && screen?.getAttribute('aria-busy') === 'false'
        && tabs.length > 0
        && tabs.every(tab => !tab.disabled);
    }, { timeout: uiWaitTimeoutMs });
    await loginPage.click('[data-social-tab="security"]');
    await loginPage.waitForSelector('[data-social-action="logout-all"]', { timeout: uiWaitTimeoutMs });
    const hubProbe = await loginPage.evaluate(() => ({
      socialActive: !!document.getElementById('social-screen')?.classList.contains('active'),
      securitySelected: document.querySelector('[data-social-tab="security"]')?.getAttribute('aria-selected') === 'true',
      authActive: !!document.getElementById('auth-modal')?.classList.contains('active'),
      sessionPresent: !!localStorage.getItem('theDefierServerSession'),
    }));

    let firstDialogMessage = '';
    loginPage.once('dialog', async (dialog) => {
      logoutDialogCount += 1;
      firstDialogMessage = dialog.message();
      await dialog.dismiss();
    });
    await loginPage.click('[data-social-action="logout-all"]');
    await loginPage.waitForTimeout(250);
    const firstPrompt = await loginPage.evaluate(() => ({
      socialActive: !!document.getElementById('social-screen')?.classList.contains('active'),
      securitySelected: document.querySelector('[data-social-tab="security"]')?.getAttribute('aria-selected') === 'true',
      authActive: !!document.getElementById('auth-modal')?.classList.contains('active'),
      sessionPresent: !!localStorage.getItem('theDefierServerSession'),
    }));
    firstPrompt.dialogMessage = firstDialogMessage;
    firstPrompt.dialogCount = logoutDialogCount;
    firstPrompt.requestCount = logoutAllRequestCount;
    const afterCancel = { ...firstPrompt };

    let secondDialogMessage = '';
    loginPage.once('dialog', async (dialog) => {
      logoutDialogCount += 1;
      secondDialogMessage = dialog.message();
      await dialog.accept();
    });
    await Promise.all([
      loginPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs }),
      loginPage.click('[data-social-action="logout-all"]'),
    ]);
    await waitForGame(loginPage);
    await loginPage.waitForTimeout(900);
    const afterConfirm = await loginPage.evaluate(() => {
      const authService = window.__THE_DEFIER_SERVICES__?.AuthService || window.AuthService;
      return {
        sessionPresent: !!localStorage.getItem('theDefierServerSession'),
        authServicePresent: !!authService,
        authLoggedIn: !!authService?.isLoggedIn?.(),
        loginButtonText: document.getElementById('login-btn')?.textContent?.replace(/\s+/g, ' ').trim() || '',
        confirmActive: !!document.getElementById('generic-confirm-modal')?.classList.contains('active'),
        authActive: !!document.getElementById('auth-modal')?.classList.contains('active'),
      };
    });
    const secondPrompt = {
      dialogMessage: secondDialogMessage,
      dialogCount: logoutDialogCount,
      requestCount: logoutAllRequestCount,
    };
    afterConfirm.dialogCount = logoutDialogCount;
    afterConfirm.requestCount = logoutAllRequestCount;
    loginPage.off('request', countLogoutAllRequest);
    logoutProbe = { hubProbe, firstPrompt, afterCancel, secondPrompt, afterConfirm };
  } finally {
    await loginContext.close();
  }

  return {
    username,
    marker,
    tokenPersisted: !!token,
    cloudSlotIndex: cloudRow.slotIndex,
    cloudSaveTime: cloudRow.saveTime,
    originalCloudSaveTime,
    writebackGold,
    cloudAchievementId,
    globalProbe,
    slotProbe,
    loadProbe,
    saveWritebackProbe,
    loginSessionProbe,
    cleanCloudRestoreProbe,
    challengeCloudSlotResumeProbe,
    rewardCloudRestoreProbe,
    cloudHistoryProbe,
    saveConflictProbe,
    deferredSlotProbe,
    logoutProbe,
  };
}

function writeReport() {
  const report = {
    url: appUrl,
    apiUrl,
    localLoopbackApiFromHttpsApp: usesHttpsAppWithLoopbackApi(),
    generatedAt: new Date().toISOString(),
    summary: {
      total: findings.length,
      failed: findings.filter(item => item.pass === false).length,
      consoleErrors: consoleErrors.length,
    },
    findings,
    consoleErrors,
  };
  assertCredentialSafeReport(report);
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
}

let server = null;
let browser = null;
let activeProbe = 'backend startup';
try {
  port = await reserveAvailablePort(requestedPort);
  apiUrl = `http://127.0.0.1:${port}`;
  server = startBackend();
  await waitForHealth(server);
  activeProbe = 'browser launch';
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    args: chromiumLaunchArgsForLocalApi(),
  });
  const page = await browser.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') recordConsoleMessage(msg);
  });
  page.on('pageerror', error => recordConsoleError(error.message));
  activeProbe = 'registration validation';
  const registrationValidationProbe = await runRegistrationValidationProbe(browser);
  add(
    REGISTRATION_VALIDATION_FINDING,
    registrationValidationProbe.invalidResults.every(item => (
      item.requestBlocked
      && item.messageFresh
      && item.messageMatched
      && item.validationFieldMatched
      && item.targetMarkedInvalid
    ))
      && registrationValidationProbe.reentrantModalResult.modalActive
      && registrationValidationProbe.reentrantModalResult.username === 'reopen_user'
      && registrationValidationProbe.reentrantModalResult.passwordLength === 9
      && registrationValidationProbe.reentrantModalResult.usernameMaxLength === -1
      && registrationValidationProbe.strongResult.requestCount === 1
      && registrationValidationProbe.strongResult.method === 'POST'
      && registrationValidationProbe.strongResult.sentToRegisterPath
      && /^StrongUser_/.test(registrationValidationProbe.strongResult.username)
      && registrationValidationProbe.strongResult.passwordLength >= 8,
    JSON.stringify(registrationValidationProbe)
  );
  activeProbe = 'legacy account fixture';
  await seedLegacyPasswordAccount();
  activeProbe = 'legacy password browser login';
  const legacyPasswordLoginProbe = await runLegacyPasswordBackendLoginProbe(browser);
  add(
    LEGACY_PASSWORD_LOGIN_FINDING,
    legacyPasswordLoginProbe.sessionPresent
      && legacyPasswordLoginProbe.usernameMatched
      && legacyPasswordLoginProbe.loginResponse.status === 200
      && legacyPasswordLoginProbe.loginResponse.success
      && legacyPasswordLoginProbe.loginResponse.tokenPresent
      && legacyPasswordLoginProbe.loginResponse.username === legacyUsername
      && legacyPasswordLoginProbe.passwordLength === 6
      && legacyPasswordLoginProbe.cloudReadSucceeded,
    JSON.stringify(legacyPasswordLoginProbe)
  );
  activeProbe = 'full auth and cloud smoke';
  const result = await runSmoke(page, browser);
  await page.close();
  const invalidSlotConflict = result.saveConflictProbe?.invalidSlot || null;
  const casRaceConflict = result.saveConflictProbe?.casRace || null;
  const localConflict = result.saveConflictProbe?.local || null;
  const cloudConflict = result.saveConflictProbe?.cloud || null;

  add(
    AUTH_UI_CLOUD_FINDING,
    result.tokenPersisted
      && result.cloudSlotIndex === 0
      && result.loginSessionProbe.hasToken
      && result.loginSessionProbe.usernameMatched
      && result.loginSessionProbe.usedLoginSessionForReadback
      && result.globalProbe
      && result.globalProbe.unlockedInRuntime
      && result.globalProbe.claimedInRuntime
      && result.globalProbe.keptLocalUnlockedInRuntime
      && result.globalProbe.keptLocalClaimedInRuntime
      && result.globalProbe.enemiesUsedMax
      && result.globalProbe.maxComboUsedCloudMax
      && result.globalProbe.uniqueCardsUnion
      && result.globalProbe.localUnlocked
      && result.globalProbe.localClaimed
      && result.globalProbe.keptLocalUnlocked
      && result.globalProbe.keptLocalClaimed
      && result.globalProbe.startBonusMerged
      && result.globalProbe.startBonusKeptLocalMax
      && result.globalProbe.unlockMerged
      && result.globalProbe.unlockKeptLocal
      && result.globalProbe.cardBackMerged
      && result.globalProbe.cardBackKeptLocal
      && result.globalProbe.modalAlreadyActive
      && result.slotProbe.modalActive
      && result.slotProbe.hasLoadButton
      && result.slotProbe.markerMatched
      && result.loadProbe.localSaveMatched
      && result.loadProbe.playerRealmMatched
      && result.loadProbe.savedScreenMatched
      && result.saveWritebackProbe.localSuccess
      && result.saveWritebackProbe.cloudPending
      && result.saveWritebackProbe.cloudSuccess
      && !result.saveWritebackProbe.cloudSkipped
      && result.saveWritebackProbe.slot === 0
      && result.saveWritebackProbe.runtimeGold === result.writebackGold
      && result.saveWritebackProbe.localSavedGold === result.writebackGold
      && result.saveWritebackProbe.localSaveSlot === 0
      && result.saveWritebackProbe.cloudSavedGold === result.writebackGold
      && result.saveWritebackProbe.cloudSaveSlot === 0
      && result.saveWritebackProbe.cloudSaveTimeAdvanced
      && result.cleanCloudRestoreProbe?.before?.modalActive
      && result.cleanCloudRestoreProbe?.before?.hasLoadButton
      && result.cleanCloudRestoreProbe?.before?.cachedGoldMatched
      && result.cleanCloudRestoreProbe?.after?.reloadObserved
	      && result.cleanCloudRestoreProbe?.after?.loadGameResult
	      && result.cleanCloudRestoreProbe?.after?.localGoldMatched
	      && result.cleanCloudRestoreProbe?.after?.runtimeGoldMatched
	      && result.cleanCloudRestoreProbe?.after?.slotMatched
	      && result.cleanCloudRestoreProbe?.after?.continueVisible
	      && !result.cleanCloudRestoreProbe?.after?.continueDisabled
	      && result.rewardCloudRestoreProbe?.selected?.deckGrewByOne
	      && result.rewardCloudRestoreProbe?.selected?.addedCardId
	      && result.rewardCloudRestoreProbe?.localAfterContinue?.currentScreen === 'map-screen'
	      && result.rewardCloudRestoreProbe?.localAfterContinue?.localDeckLengthMatched
	      && result.rewardCloudRestoreProbe?.localAfterContinue?.localHasCard
      && result.rewardCloudRestoreProbe?.cloudProbe?.cloudDeckLengthMatched
      && result.rewardCloudRestoreProbe?.cloudProbe?.cloudHasCard
      && result.rewardCloudRestoreProbe?.restoreProbe?.before?.cachedDeckLengthMatched
	      && result.rewardCloudRestoreProbe?.restoreProbe?.before?.cachedHasCard
	      && result.rewardCloudRestoreProbe?.restoreProbe?.after?.reloadObserved
	      && result.rewardCloudRestoreProbe?.restoreProbe?.after?.runtimeDeckLengthMatched
	      && result.rewardCloudRestoreProbe?.restoreProbe?.after?.runtimeHasCard
	      && result.rewardCloudRestoreProbe?.restoreProbe?.after?.continueVisible
	      && !result.rewardCloudRestoreProbe?.restoreProbe?.after?.continueDisabled,
    JSON.stringify(result)
  );
  add(
    DEFERRED_SLOT_FINDING,
    result.deferredSlotProbe?.beforeReturn?.currentScreen === 'pvp-screen'
      && result.deferredSlotProbe.beforeReturn.currentSaveSlot === null
      && result.deferredSlotProbe.beforeReturn.pendingSaveSlotSelection
      && result.deferredSlotProbe.beforeReturn.saveSlotsSynced
      && !result.deferredSlotProbe.beforeReturn.saveSlotsActive
      && result.deferredSlotProbe.beforeReturn.pvpAuthenticated
      && result.deferredSlotProbe.afterReturn?.currentScreen === 'main-menu'
      && result.deferredSlotProbe.afterReturn.currentSaveSlot === null
      && !result.deferredSlotProbe.afterReturn.pendingSaveSlotSelection
      && result.deferredSlotProbe.afterReturn.saveSlotsActive
      && result.deferredSlotProbe.afterReturn.hasCloudLoadAction,
    JSON.stringify(result.deferredSlotProbe || null)
  );
  add(
    CHALLENGE_CLOUD_RESUME_FINDING,
    result.challengeCloudSlotResumeProbe?.reloadObserved
      && result.challengeCloudSlotResumeProbe.before?.loggedIn
      && result.challengeCloudSlotResumeProbe.before?.accountUserId === result.challengeCloudSlotResumeProbe.expectedUserId
      && result.challengeCloudSlotResumeProbe.before?.saveSlotsActive
      && result.challengeCloudSlotResumeProbe.before?.cachedGoldMatched
      && !!result.challengeCloudSlotResumeProbe.before?.pendingSnapshot?.rotationKey
      && !!result.challengeCloudSlotResumeProbe.before?.pendingSnapshot?.rule?.id
      && result.challengeCloudSlotResumeProbe.before?.pendingSnapshot?.replayOnly !== true
      && result.challengeCloudSlotResumeProbe.before?.pendingSnapshot?.practiceOnly !== true
      && result.challengeCloudSlotResumeProbe.after?.loggedIn
      && result.challengeCloudSlotResumeProbe.after?.accountUserId === result.challengeCloudSlotResumeProbe.expectedUserId
      && result.challengeCloudSlotResumeProbe.after?.currentScreen === 'character-selection-screen'
      && result.challengeCloudSlotResumeProbe.after?.currentSaveSlot === 0
      && result.challengeCloudSlotResumeProbe.after?.runtimeGold === result.challengeCloudSlotResumeProbe.expectedGold
      && JSON.stringify(result.challengeCloudSlotResumeProbe.after?.pendingSnapshot) === JSON.stringify(result.challengeCloudSlotResumeProbe.before?.pendingSnapshot)
      && result.challengeCloudSlotResumeProbe.after?.witness?.slotIndex === 0
      && result.challengeCloudSlotResumeProbe.after?.witness?.userId === result.challengeCloudSlotResumeProbe.expectedUserId
      && JSON.stringify(result.challengeCloudSlotResumeProbe.after?.witness?.pendingSnapshot) === JSON.stringify(result.challengeCloudSlotResumeProbe.before?.pendingSnapshot)
      && result.challengeCloudSlotResumeProbe.after?.bannerOpen === false
      && result.challengeCloudSlotResumeProbe.after?.bannerRect?.left >= 0
      && result.challengeCloudSlotResumeProbe.after?.bannerRect?.right <= 390
      && result.challengeCloudSlotResumeProbe.after?.confirmRect?.left >= 0
      && result.challengeCloudSlotResumeProbe.after?.confirmRect?.right <= 390
      && !result.challengeCloudSlotResumeProbe.after?.saveSlotsActive
      && !result.challengeCloudSlotResumeProbe.after?.markerPresent
      && result.challengeCloudSlotResumeProbe.after?.pageOverflow === 0
      && result.challengeCloudSlotResumeProbe.expanded?.open === true
      && result.challengeCloudSlotResumeProbe.expanded?.height > result.challengeCloudSlotResumeProbe.collapsed?.height + 24
      && result.challengeCloudSlotResumeProbe.collapsed?.open === false,
    JSON.stringify(result.challengeCloudSlotResumeProbe || null)
  );
  add(
    LOGOUT_UI_FINDING,
    result.logoutProbe?.hubProbe?.socialActive
      && result.logoutProbe.hubProbe.securitySelected
      && !result.logoutProbe.hubProbe.authActive
      && result.logoutProbe.hubProbe.sessionPresent
      && result.logoutProbe.firstPrompt?.dialogCount === 1
      && result.logoutProbe.firstPrompt.requestCount === 0
      && /退出所有设备/.test(result.logoutProbe.firstPrompt.dialogMessage || '')
      && result.logoutProbe.firstPrompt.socialActive
      && result.logoutProbe.firstPrompt.securitySelected
      && !result.logoutProbe.firstPrompt.authActive
      && result.logoutProbe.firstPrompt.sessionPresent
      && result.logoutProbe.afterCancel?.requestCount === 0
      && result.logoutProbe.afterCancel.socialActive
      && result.logoutProbe.afterCancel.securitySelected
      && !result.logoutProbe.afterCancel.authActive
      && result.logoutProbe.afterCancel.sessionPresent
      && result.logoutProbe.secondPrompt?.dialogCount === 2
      && result.logoutProbe.secondPrompt.requestCount === 1
      && /退出所有设备/.test(result.logoutProbe.secondPrompt.dialogMessage || '')
      && !result.logoutProbe.afterConfirm?.sessionPresent
      && !result.logoutProbe.afterConfirm?.authLoggedIn
      && result.logoutProbe.afterConfirm?.dialogCount === 2
      && result.logoutProbe.afterConfirm?.requestCount === 1
      && /登入轮回|登录/.test(result.logoutProbe.afterConfirm?.loginButtonText || '')
      && !result.logoutProbe.afterConfirm?.confirmActive
      && !result.logoutProbe.afterConfirm?.authActive,
    JSON.stringify(result.logoutProbe || null)
  );
  add(
    SAVE_CONFLICT_FINDING,
    invalidSlotConflict
      && invalidSlotConflict.alertShown
      && invalidSlotConflict.after?.currentSaveSlotType === 'undefined'
      && invalidSlotConflict.after?.localStorageKeptLocal
      && invalidSlotConflict.after?.cachedSlotNotOverwritten
      && invalidSlotConflict.cloudReadbackMarkerStillCloud
      && invalidSlotConflict.cloudReadbackGoldStillCloud
      && invalidSlotConflict.cloudSaveTimeUnchanged
      && casRaceConflict
      && casRaceConflict.before?.modalActive
      && casRaceConflict.before?.slotMatched
      && casRaceConflict.before?.localInfoHasRealm
      && casRaceConflict.before?.localInfoHasGold
      && casRaceConflict.before?.cloudInfoHasRealm
      && casRaceConflict.before?.cloudInfoHasGold
      && casRaceConflict.before?.tempCloudMarkerMatched
      && casRaceConflict.casRaceFirst?.modalStillActive
      && casRaceConflict.casRaceFirst?.slotMatched
      && casRaceConflict.casRaceFirst?.localStorageKeptLocal
      && casRaceConflict.casRaceFirst?.cachedSlotNotOverwritten
      && casRaceConflict.casRaceFirst?.resolveFulfilled
      && casRaceConflict.casRaceFirst?.resolveConflict
      && casRaceConflict.casRaceFirst?.resolveReason === 'save_conflict'
      && casRaceConflict.casRaceFirst?.conflictStatusMentionsRace
      && casRaceConflict.casRaceFirst?.tempCloudMarkerIsLatest
      && casRaceConflict.casRaceFirst?.cachedMarkerIsLatest
      && casRaceConflict.casRaceFirst?.cloudReadbackStillLatest
      && casRaceConflict.after?.modalClosed
      && casRaceConflict.after?.localStorageKeptLocal
      && casRaceConflict.after?.cachedSlotUpdated
      && casRaceConflict.cloudReadbackMarkerMatched
      && casRaceConflict.cloudReadbackGoldMatched
      && localConflict
      && localConflict.before?.modalActive
      && localConflict.before?.slotMatched
      && localConflict.before?.localInfoHasRealm
      && localConflict.before?.localInfoHasGold
      && localConflict.before?.cloudInfoHasRealm
      && localConflict.before?.cloudInfoHasGold
      && localConflict.before?.tempCloudMarkerMatched
      && localConflict.after?.modalClosed
      && localConflict.after?.slotMatched
      && localConflict.after?.localStorageKeptLocal
      && localConflict.after?.cachedSlotUpdated
      && localConflict.cloudReadbackMarkerMatched
      && localConflict.cloudReadbackGoldMatched
      && localConflict.cloudReadbackSlotMatched
      && localConflict.cloudSaveTimeAdvanced
      && cloudConflict
      && cloudConflict.before?.modalActive
      && cloudConflict.before?.slotMatched
      && cloudConflict.before?.localInfoHasRealm
      && cloudConflict.before?.localInfoHasGold
      && cloudConflict.before?.cloudInfoHasRealm
      && cloudConflict.before?.cloudInfoHasGold
      && cloudConflict.before?.tempCloudMarkerMatched
      && cloudConflict.reloadObserved
      && cloudConflict.dialogMessages?.includes('已从云端恢复存档！')
      && cloudConflict.after?.modalClosed
      && cloudConflict.after?.slotMatched
      && cloudConflict.after?.localStorageRestoredCloud
      && cloudConflict.after?.localSavedGold === cloudConflict.cloudReadbackGold
      && cloudConflict.cloudReadbackMarkerStillCloud
      && cloudConflict.cloudReadbackGoldStillCloud
      && cloudConflict.cloudSaveTimeUnchanged,
    JSON.stringify(result.saveConflictProbe)
  );
  add(
    CLOUD_HISTORY_FINDING,
    result.cloudHistoryProbe?.before?.modalActive
      && result.cloudHistoryProbe.before.rowCount >= 2
      && result.cloudHistoryProbe.before.currentRowCount === 1
      && result.cloudHistoryProbe.before.sourceRestoreEnabled
      && result.cloudHistoryProbe.before.nonDestructiveCopyVisible
      && result.cloudHistoryProbe.before.saveSlotsModalInactive
      && result.cloudHistoryProbe.before.mobilePanelContained
      && result.cloudHistoryProbe.before.mobileNoHorizontalOverflow
      && result.cloudHistoryProbe.before.mobileRestoreButtonStacked
      && result.cloudHistoryProbe.before.activeSlotUnchangedByHistory
      && result.cloudHistoryProbe.before.sessionSlotUnchangedByHistory
      && result.cloudHistoryProbe.before.persistedSlotUnchangedByHistory
      && result.cloudHistoryProbe.sessionLossProbe?.saveSlotsStayedActive
      && result.cloudHistoryProbe.sessionLossProbe?.historyStayedClosed
      && result.cloudHistoryProbe.sessionLossProbe?.activeSlotUnchanged
      && result.cloudHistoryProbe.accountSwitchDuringRestoreProbe?.accountSwitchInjected
      && result.cloudHistoryProbe.accountSwitchDuringRestoreProbe?.historyModalStillActive
      && result.cloudHistoryProbe.accountSwitchDuringRestoreProbe?.localSaveUnchanged
      && result.cloudHistoryProbe.accountSwitchDuringRestoreProbe?.statusBlockedOldAccountLoad
      && result.cloudHistoryProbe.reloadObserved
      && result.cloudHistoryProbe.after?.localStateMatched
      && result.cloudHistoryProbe.after?.runtimeStateMatched
      && result.cloudHistoryProbe.sourceStillPresentBefore
      && result.cloudHistoryProbe.sourceStillPresentAfter
      && result.cloudHistoryProbe.restoredOperation === 'restore'
      && result.cloudHistoryProbe.restoredSourceRevisionId === result.cloudHistoryProbe.sourceRevisionId
      && result.cloudHistoryProbe.restoredRevisionAdvanced
      && result.cloudHistoryProbe.restoredMarkerMatched
      && result.cloudHistoryProbe.cloudHeadMarkerMatched
      && result.cloudHistoryProbe.cloudHeadRevisionMatched,
    JSON.stringify(result.cloudHistoryProbe)
  );
} catch (error) {
  const failureDetail = `${activeProbe}: ${error?.message || String(error)}`;
  [
    REGISTRATION_VALIDATION_FINDING,
    LEGACY_PASSWORD_LOGIN_FINDING,
    AUTH_UI_CLOUD_FINDING,
    DEFERRED_SLOT_FINDING,
    LOGOUT_UI_FINDING,
    SAVE_CONFLICT_FINDING,
    CLOUD_HISTORY_FINDING,
    CHALLENGE_CLOUD_RESUME_FINDING,
  ].forEach(name => {
    if (!findings.some(item => item.name === name)) add(name, false, failureDetail);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  await stopBackend(server);
  ensureRequiredFindings();
  writeReport();
}

console.log(JSON.stringify({
  url: appUrl,
  apiUrl,
  findings,
  consoleErrors,
  timestamp: new Date().toISOString(),
}, null, 2));

if (findings.some(item => item.pass === false) || consoleErrors.length > 0) {
  process.exit(1);
}
