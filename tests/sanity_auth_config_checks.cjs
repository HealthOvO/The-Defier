const fs = require('fs');

const originalReadFileSync = fs.readFileSync;
fs.readFileSync = function(p, enc) {
    let c = originalReadFileSync(p, enc);
    if (enc === 'utf8' && p.endsWith('.js')) {
        c = c.replace(/^export\s+(const|let|var|class|function|default)/gm, '$1');
        c = c.replace(/^export\s+\{.*?\};?/gm, '');
        c = c.replace(/^import\s+.*?;/gm, '');
    }
    return c;
};

const path = require('path');
const vm = require('vm');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function loadScript(p) {
  let c = fs.readFileSync(p, 'utf8');
  c = c.replace(/^export\s+(const|let|var|class|function|default)/gm, '$1');
  c = c.replace(/^export\s+\{.*?\};?/gm, '');
  c = c.replace(/^import\s+.*?;/gm, '');
  return c;
}

(async function run() {
  const configCode = loadScript(path.resolve(__dirname, '../js/config/bmob.config.js'));
  const code = loadScript(path.resolve(__dirname, '../js/services/authService.js'));
  const backendCode = loadScript(path.resolve(__dirname, '../js/services/backend-client.js'));

  const store = new Map();

  const ctx = vm.createContext({
    console,
    window: {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  });
  ctx.window = ctx;
  ctx.global = ctx;
  ctx.globalThis = ctx;

  vm.runInContext(configCode, ctx, { filename: 'bmob.config.js' });
  vm.runInContext(backendCode, ctx, { filename: 'backend-client.js' });
  vm.runInContext(code, ctx, { filename: 'authService.js' });
  const AuthService = vm.runInContext('AuthService', ctx);
  const BackendClient = vm.runInContext('BackendClient', ctx);

  // 1) Deploy-safe defaults should not contain secrets or a hardcoded server URL.
  const defaultConfig = vm.runInContext('window.__THE_DEFIER_CONFIG__', ctx);
  assert(defaultConfig.server.baseUrl === '', 'default server baseUrl should be empty');
  assert(defaultConfig.bmob.secretKey === '', 'default Bmob secretKey should be empty');
  assert(defaultConfig.bmob.securityCode === '', 'default Bmob securityCode should be empty');
  assert(defaultConfig.server.authPathPrefix === '/api/auth', 'default auth prefix should use /api/auth');
  assert(defaultConfig.server.savePathPrefix === '/api/saves', 'default save prefix should use /api/saves');
  assert(defaultConfig.server.userPathPrefix === '/api/user', 'default user prefix should use /api/user');
  assert(defaultConfig.server.ghostPathPrefix === '/api/ghosts', 'default ghost prefix should use /api/ghosts');

  // 2) Missing baseUrl should disable cloud without throwing.
  AuthService.init();
  assert(AuthService.isCloudEnabled() === false, 'cloud should be disabled without config');
  const loginWithoutConfig = await AuthService.login('u', 'p');
  assert(loginWithoutConfig.success === false, 'login should fail when config missing');

  // 3) Runtime localStorage override should take priority over the empty default.
  store.set('theDefierServerConfig', JSON.stringify({
    baseUrl: 'http://127.0.0.1:9000',
    authPathPrefix: '/api/auth',
    savePathPrefix: '/api/saves',
    userPathPrefix: '/api/user',
    ghostPathPrefix: '/api/ghosts'
  }));

  AuthService.init();
  assert(AuthService.isCloudEnabled() === true, 'cloud should be enabled with config');
  const resolvedConfig = BackendClient.getServerConfig();
  assert(resolvedConfig.baseUrl === 'http://127.0.0.1:9000', 'localStorage baseUrl override should be used');
  assert(resolvedConfig.authPathPrefix === '/api/auth', 'auth prefix should resolve to /api/auth');

  // 4) Production host without a local override should use same-origin API routes.
  const prodStore = new Map();
  const prodRequests = [];
  const prodLocation = {
    hostname: '080305.xyz',
    origin: 'https://080305.xyz',
    href: 'https://080305.xyz/',
    protocol: 'https:'
  };
  const prodCtx = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    window: {},
    location: prodLocation,
    navigator: { platform: 'MacIntel' },
    localStorage: {
      getItem: (k) => (prodStore.has(k) ? prodStore.get(k) : null),
      setItem: (k, v) => prodStore.set(k, String(v)),
      removeItem: (k) => prodStore.delete(k)
    },
    fetch: async (url, options = {}) => {
      prodRequests.push({
        url: String(url),
        method: String(options.method || 'GET'),
        body: options.body ? JSON.parse(options.body) : null
      });
      if (String(url) === 'https://080305.xyz/api/auth/register') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            token: 'prod-session-token',
            user: {
              objectId: 'prod-user-id',
              username: 'ProdUser123',
              sessionToken: 'prod-session-token'
            }
          })
        };
      }
      if (String(url) === 'https://080305.xyz/api/saves') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: [], isEmpty: true })
        };
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ success: false, message: `unexpected url ${url}` })
      };
    }
  });
  prodCtx.window = prodCtx;
  prodCtx.global = prodCtx;
  prodCtx.globalThis = prodCtx;
  prodCtx.location = prodLocation;

  vm.runInContext(configCode, prodCtx, { filename: 'bmob.config.js' });
  vm.runInContext(backendCode, prodCtx, { filename: 'backend-client.js' });
  const prodDefaultConfig = vm.runInContext('window.__THE_DEFIER_CONFIG__', prodCtx);
  const ProdBackendClient = vm.runInContext('BackendClient', prodCtx);
  ProdBackendClient.NETWORK_RETRY = 0;
  ProdBackendClient.REQUEST_TIMEOUT_MS = 1000;

  assert(prodDefaultConfig.server.baseUrl === 'https://080305.xyz', 'production host should default to same-origin baseUrl');
  assert(prodDefaultConfig.server.authPathPrefix === '/api/auth', 'production auth prefix should stay same-origin /api/auth');
  assert(prodDefaultConfig.server.savePathPrefix === '/api/saves', 'production save prefix should stay same-origin /api/saves');
  assert(!prodStore.has('theDefierServerConfig'), 'production default check must run without a local server override');

  const prodResolved = ProdBackendClient.getServerConfig();
  assert(prodResolved.baseUrl === 'https://080305.xyz', 'BackendClient should resolve production baseUrl from the current origin');
  assert(prodResolved.authPathPrefix === '/api/auth', 'BackendClient should resolve production auth prefix to /api/auth');
  assert(prodResolved.savePathPrefix === '/api/saves', 'BackendClient should resolve production save prefix to /api/saves');

  const prodRegister = await ProdBackendClient.register('ProdUser123', 'Abc12345!');
  assert(prodRegister.success === true, 'production same-origin register mock should succeed');
  const prodCloud = await ProdBackendClient.getCloudData();
  assert(prodCloud.success === true, 'production same-origin saves mock should succeed');
  assert(prodRequests.some(call => call.method === 'POST' && call.url === 'https://080305.xyz/api/auth/register'), 'register should call same-origin /api/auth/register');
  assert(prodRequests.some(call => call.method === 'GET' && call.url === 'https://080305.xyz/api/saves'), 'cloud load should call same-origin /api/saves');

  console.log('Auth config sanity checks passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
