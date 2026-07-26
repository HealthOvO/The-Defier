const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ROUTE_DIR = path.join(ROOT, 'server', 'routes');
const { generateSessionSignature } = require('../server/utils/hmac');
const {
  asyncHandler,
  getSignedBusinessPayload,
  getSignedRequestRoute,
  requireOpsToken,
  requireSignedPayload,
} = require('../server/routes/route-helpers');

const SHARED_ASYNC_ROUTES = [
  'auth.js',
  'challenge-ladder.js',
  'fate-chronicle.js',
  'progression.js',
  'relay-expedition.js',
  'saves.js',
  'season-ops.js',
  'social.js',
  'weekly-archive.js',
  'world-rift.js',
];
const SHARED_SIGNED_PAYLOAD_ROUTES = [
  'challenge-ladder.js',
  'fate-chronicle.js',
  'progression.js',
  'relay-expedition.js',
  'social.js',
  'weekly-archive.js',
  'world-rift.js',
];
const SHARED_SIGNATURE_ROUTES = [
  'auth.js',
  'challenge-ladder.js',
  'fate-chronicle.js',
  'progression.js',
  'relay-expedition.js',
  'season-ops.js',
  'social.js',
  'weekly-archive.js',
  'world-rift.js',
];
const SHARED_OPS_ROUTES = [
  'challenge-ladder.js',
  'fate-chronicle.js',
  'relay-expedition.js',
  'weekly-archive.js',
  'world-rift.js',
];

function readRoute(fileName) {
  return fs.readFileSync(path.join(ROUTE_DIR, fileName), 'utf8');
}

function createResponseRecorder() {
  return {
    statusCode: null,
    payload: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

function createSessionRequest({
  payload,
  baseUrl,
  pathname,
  salt,
  signatureMode = 'session-v2',
  signedRoute,
  authToken = 'route-helper-session-token-0001',
  signingToken = authToken,
  requestId,
}) {
  const req = {
    method: 'post',
    baseUrl,
    path: pathname,
    user: { id: 'route-helper-user' },
    authToken,
    requestId,
  };
  const route = signedRoute || getSignedRequestRoute(req);
  req.body = {
    ...payload,
    salt,
    signature: generateSessionSignature(
      JSON.stringify(payload),
      salt,
      signingToken,
      signatureMode === 'session-v2' ? route : '',
    ),
    signatureMode,
  };
  return req;
}

function routeHelperImportPattern(exportName) {
  return new RegExp(
    `const\\s*\\{[^}]*\\b${exportName}\\b[^}]*\\}\\s*=\\s*require\\('\\.\\/route-helpers'\\)`,
    's',
  );
}

async function checkAsyncHandler() {
  const req = { requestId: 'route-helper-success' };
  const res = {};
  const next = () => {
    throw new Error('success path must not call next');
  };
  let receivedArgs = null;
  const successResult = await asyncHandler(async (...args) => {
    receivedArgs = args;
    return 'async-success';
  })(req, res, next);

  assert.equal(successResult, 'async-success', 'asyncHandler should preserve successful resolution values');
  assert.deepEqual(receivedArgs, [req, res, next], 'asyncHandler should forward req, res, and next unchanged');

  const rejected = new Error('async rejection');
  let forwardedError = null;
  const rejectionResult = await asyncHandler(async () => {
    throw rejected;
  })(req, res, error => {
    forwardedError = error;
    return 'forwarded';
  });

  assert.equal(forwardedError, rejected, 'asyncHandler should forward the original rejection to next');
  assert.equal(rejectionResult, 'forwarded', 'asyncHandler should preserve the next callback result');

  const synchronous = new Error('synchronous throw');
  let synchronousNextCalls = 0;
  const synchronousWrapper = asyncHandler(() => {
    throw synchronous;
  });
  assert.throws(
    () => synchronousWrapper(req, res, () => {
      synchronousNextCalls += 1;
    }),
    error => error === synchronous,
    'asyncHandler should preserve synchronous throw behavior',
  );
  assert.equal(synchronousNextCalls, 0, 'synchronous throws should not be converted into next calls');
}

function checkSignedBusinessPayload() {
  const signedRequest = {
    headers: {
      salt: 'header-salt',
      signature: 'header-signature',
      signatureMode: 'header-mode',
      mutationId: 'header-mutation',
    },
    body: {
      salt: 'body-salt',
      first: 'body-first',
      signature: 'body-signature',
      mutationId: 'body-mutation',
      second: 'body-second',
      signatureMode: 'session-v2',
    },
  };
  const originalBody = { ...signedRequest.body };
  const payload = getSignedBusinessPayload(signedRequest.body);

  assert.deepEqual(payload, {
    first: 'body-first',
    mutationId: 'body-mutation',
    second: 'body-second',
  }, 'signed business payload should use body fields and ignore conflicting request headers');
  assert.deepEqual(
    Object.keys(payload),
    ['first', 'mutationId', 'second'],
    'stripping signature envelope fields should preserve body key order',
  );
  assert.deepEqual(signedRequest.body, originalBody, 'signed business payload extraction must not mutate req.body');
  assert.deepEqual(getSignedBusinessPayload(null), {}, 'null bodies should produce an empty payload');
  assert.deepEqual(getSignedBusinessPayload(['not', 'a', 'body']), {}, 'array bodies should produce an empty payload');
}

function checkSignedPayloadRequirement() {
  const previousIntegrityRequired = process.env.DEFIER_INTEGRITY_REQUIRED;

  try {
    delete process.env.DEFIER_INTEGRITY_REQUIRED;

    const explicitPayload = { runId: 'run-explicit', action: 'advance' };
    const explicitRoute = 'POST /api/progression/authoritative-runs/:runId/actions';
    const explicitReq = createSessionRequest({
      payload: explicitPayload,
      baseUrl: '/api/progression',
      pathname: '/authoritative-runs/run-explicit/actions',
      salt: 'route-explicit-salt-0001',
      signedRoute: explicitRoute,
    });
    assert.equal(
      getSignedRequestRoute(explicitReq),
      'POST /api/progression/authoritative-runs/run-explicit/actions',
      'real request routes should uppercase the method and preserve the concrete baseUrl + path',
    );
    const explicitRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(explicitReq, explicitRes, explicitPayload, { route: explicitRoute }),
      true,
      'an explicitly supplied legacy route should remain the verification route',
    );
    assert.equal(explicitRes.statusCode, null, 'successful explicit-route verification should not write a response');

    const actualPayload = { directiveId: 'directive-real', mutationId: 'mutation-real' };
    const actualReq = createSessionRequest({
      payload: actualPayload,
      baseUrl: '/api/world-rift',
      pathname: '/directives/directive-real/claim',
      salt: 'route-actual-salt-0001',
    });
    const actualRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(actualReq, actualRes, actualPayload, { requiredMode: 'session-v2' }),
      true,
      'omitting an explicit route should verify against the concrete request pathname',
    );
    assert.equal(actualRes.statusCode, null, 'successful real-route verification should not write a response');

    const missingReq = {
      method: 'POST',
      baseUrl: '/api/social',
      path: '/preferences',
      body: {},
      user: { id: 'route-helper-user' },
      authToken: 'route-helper-session-token-0001',
    };
    const missingRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(missingReq, missingRes, {}, { requiredMode: 'session-v2' }),
      false,
      'missing signatures should be rejected even when global integrity is optional',
    );
    assert.equal(missingRes.statusCode, 400, 'missing signatures should keep the route-level 400 status');
    assert.deepEqual(missingRes.payload, {
      success: false,
      reason: 'missing-signature',
      message: '\u7f3a\u5c11\u5b8c\u6574\u6027\u7b7e\u540d',
    }, 'missing signature responses should keep the existing contract');

    const legacyPayload = { mutationId: 'legacy-mode-mutation' };
    const legacyReq = createSessionRequest({
      payload: legacyPayload,
      baseUrl: '/api/social',
      pathname: '/preferences',
      salt: 'route-legacy-salt-0001',
      signatureMode: 'session',
    });
    const legacyRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(legacyReq, legacyRes, legacyPayload, { requiredMode: 'session-v2' }),
      false,
      'a valid signature in the wrong mode should fail a route-bound mode requirement',
    );
    assert.equal(legacyRes.statusCode, 400, 'mode mismatches should keep the route-level 400 status');
    assert.equal(legacyRes.payload.reason, 'route-bound-signature-required');

    const failedPayload = { milestoneId: 'failed-verification' };
    const failedReq = createSessionRequest({
      payload: failedPayload,
      baseUrl: '/api/fate-chronicle',
      pathname: '/rewards/failed-verification/claim',
      salt: 'route-failed-salt-0001',
      signingToken: 'different-session-token-0001',
    });
    const failedRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(failedReq, failedRes, failedPayload, { requiredMode: 'session-v2' }),
      false,
      'underlying verification failures should be rejected',
    );
    assert.equal(failedRes.statusCode, 403, 'underlying verification status should pass through unchanged');
    assert.deepEqual(failedRes.payload, {
      success: false,
      reason: 'session-signature-mismatch',
      message: '\u4f1a\u8bdd\u5b8c\u6574\u6027\u7b7e\u540d\u6821\u9a8c\u5931\u8d25',
    }, 'underlying verification reason and message should pass through unchanged');

    const customReq = createSessionRequest({
      payload: legacyPayload,
      baseUrl: '/api/auth',
      pathname: '/logout-all',
      salt: 'route-custom-salt-0001',
      signatureMode: 'session',
      requestId: 'route-helper-custom-request',
    });
    const customRes = createResponseRecorder();
    assert.equal(
      requireSignedPayload(customReq, customRes, legacyPayload, {
        requiredMode: 'session-v2',
        modeMismatchMessage: '\u81ea\u5b9a\u4e49\u8def\u7531\u7b7e\u540d\u6587\u6848',
        includeRequestId: true,
      }),
      false,
      'custom mode-mismatch responses should still reject the request',
    );
    assert.deepEqual(customRes.payload, {
      success: false,
      reason: 'route-bound-signature-required',
      message: '\u81ea\u5b9a\u4e49\u8def\u7531\u7b7e\u540d\u6587\u6848',
      requestId: 'route-helper-custom-request',
    }, 'custom copy and requestId inclusion should be opt-in and stable');
  } finally {
    if (previousIntegrityRequired === undefined) delete process.env.DEFIER_INTEGRITY_REQUIRED;
    else process.env.DEFIER_INTEGRITY_REQUIRED = previousIntegrityRequired;
  }
}

function checkOpsToken() {
  const previousOpsToken = process.env.DEFIER_OPS_TOKEN;
  const hiddenResponse = { success: false, message: '\u8fd0\u8425\u63a5\u53e3\u4e0d\u5b58\u5728' };
  const rejectedResponse = { success: false, message: '\u8fd0\u8425\u63a5\u53e3\u9274\u6743\u5931\u8d25' };

  try {
    delete process.env.DEFIER_OPS_TOKEN;
    let nextCalls = 0;
    const unconfiguredRes = createResponseRecorder();
    requireOpsToken(
      { headers: { 'x-defier-ops-token': 'provided-token' }, body: { opsToken: 'provided-token' } },
      unconfiguredRes,
      () => {
        nextCalls += 1;
      },
    );
    assert.equal(unconfiguredRes.statusCode, 404, 'unconfigured ops middleware should hide the route');
    assert.deepEqual(unconfiguredRes.payload, hiddenResponse, 'unconfigured ops response body should stay stable');
    assert.equal(nextCalls, 0, 'unconfigured ops middleware must not continue');

    process.env.DEFIER_OPS_TOKEN = ' configured-token ';
    const missingHeaderRes = createResponseRecorder();
    requireOpsToken(
      { headers: {}, body: { opsToken: 'configured-token' } },
      missingHeaderRes,
      () => {
        nextCalls += 1;
      },
    );
    assert.equal(missingHeaderRes.statusCode, 404, 'a body token must not replace the missing ops header');
    assert.deepEqual(missingHeaderRes.payload, hiddenResponse, 'missing ops header response body should stay stable');
    assert.equal(nextCalls, 0, 'missing ops header must not continue');

    const incorrectHeaderRes = createResponseRecorder();
    requireOpsToken(
      { headers: { 'x-defier-ops-token': 'incorrect-token' }, body: { opsToken: 'configured-token' } },
      incorrectHeaderRes,
      () => {
        nextCalls += 1;
      },
    );
    assert.equal(incorrectHeaderRes.statusCode, 403, 'an incorrect ops header should be rejected');
    assert.deepEqual(incorrectHeaderRes.payload, rejectedResponse, 'incorrect ops token response body should stay stable');
    assert.equal(nextCalls, 0, 'incorrect ops header must not continue');

    const correctHeaderRes = createResponseRecorder();
    let nextArgs = null;
    requireOpsToken(
      { headers: { 'x-defier-ops-token': ' configured-token ' }, body: { opsToken: 'incorrect-token' } },
      correctHeaderRes,
      (...args) => {
        nextCalls += 1;
        nextArgs = args;
      },
    );
    assert.equal(nextCalls, 1, 'a correct ops header should continue exactly once');
    assert.deepEqual(nextArgs, [], 'successful ops middleware should call next without an error');
    assert.equal(correctHeaderRes.statusCode, null, 'successful ops middleware should not set a response status');
    assert.equal(correctHeaderRes.payload, null, 'successful ops middleware should not send a response body');
  } finally {
    if (previousOpsToken === undefined) delete process.env.DEFIER_OPS_TOKEN;
    else process.env.DEFIER_OPS_TOKEN = previousOpsToken;
  }
}

function checkNoDuplicateHelpers() {
  const routeFiles = fs.readdirSync(ROUTE_DIR)
    .filter(fileName => fileName.endsWith('.js'))
    .sort();
  const sources = new Map(routeFiles.map(fileName => [fileName, readRoute(fileName)]));

  assert.deepEqual(
    routeFiles.filter(fileName => /function\s+asyncHandler\s*\(/.test(sources.get(fileName))),
    ['pvp-live.js', 'pvp.js', 'route-helpers.js'],
    'only the two behavior-specific PVP wrappers and the shared helper should define asyncHandler',
  );
  assert.deepEqual(
    routeFiles.filter(fileName => /function\s+getSignedBusinessPayload\s*\(/.test(sources.get(fileName))),
    ['route-helpers.js'],
    'getSignedBusinessPayload should have one shared definition',
  );
  assert.deepEqual(
    routeFiles.filter(fileName => /function\s+requireSignedPayload\s*\(/.test(sources.get(fileName))),
    ['route-helpers.js'],
    'requireSignedPayload should have one shared definition',
  );
  assert.deepEqual(
    routeFiles.filter(fileName => /function\s+requireOpsToken\s*\(/.test(sources.get(fileName))),
    ['progression.js', 'route-helpers.js', 'saves.js', 'season-ops.js'],
    'only semantically different ops helpers and the shared middleware should keep definitions',
  );

  for (const fileName of SHARED_ASYNC_ROUTES) {
    assert.match(sources.get(fileName), routeHelperImportPattern('asyncHandler'), `${fileName} should import shared asyncHandler`);
  }
  for (const fileName of SHARED_SIGNED_PAYLOAD_ROUTES) {
    assert.match(sources.get(fileName), routeHelperImportPattern('getSignedBusinessPayload'), `${fileName} should import shared signed payload extraction`);
  }
  for (const fileName of SHARED_SIGNATURE_ROUTES) {
    const source = sources.get(fileName);
    assert.match(source, routeHelperImportPattern('requireSignedPayload'), `${fileName} should import shared signature validation`);
    assert.doesNotMatch(source, /\bverifyRequestIntegrity\b/, `${fileName} should not call the low-level integrity verifier directly`);
  }
  for (const fileName of SHARED_OPS_ROUTES) {
    const source = sources.get(fileName);
    assert.match(source, routeHelperImportPattern('requireOpsToken'), `${fileName} should import shared ops middleware`);
    assert.doesNotMatch(source, /require\('node:crypto'\)/, `${fileName} should not retain an ops-only crypto import`);
  }

  for (const fileName of ['progression.js', 'saves.js', 'season-ops.js']) {
    assert.doesNotMatch(
      sources.get(fileName),
      routeHelperImportPattern('requireOpsToken'),
      `${fileName} should retain its behavior-specific ops helper`,
    );
  }
}

async function main() {
  await checkAsyncHandler();
  checkSignedBusinessPayload();
  checkSignedPayloadRequirement();
  checkOpsToken();
  checkNoDuplicateHelpers();
  console.log('sanity_route_helper_checks passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
