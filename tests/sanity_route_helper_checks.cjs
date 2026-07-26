const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ROUTE_DIR = path.join(ROOT, 'server', 'routes');
const {
  asyncHandler,
  getSignedBusinessPayload,
  requireOpsToken,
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
    routeFiles.filter(fileName => /function\s+requireOpsToken\s*\(/.test(sources.get(fileName))),
    ['progression.js', 'route-helpers.js', 'saves.js', 'season-ops.js'],
    'only semantically different ops helpers and the shared middleware should keep definitions',
  );

  for (const fileName of SHARED_ASYNC_ROUTES) {
    assert.match(sources.get(fileName), /\basyncHandler\b[^;\n]*require\('\.\/route-helpers'\)/s, `${fileName} should import shared asyncHandler`);
  }
  for (const fileName of SHARED_SIGNED_PAYLOAD_ROUTES) {
    assert.match(sources.get(fileName), /\bgetSignedBusinessPayload\b[^;\n]*require\('\.\/route-helpers'\)/s, `${fileName} should import shared signed payload extraction`);
  }
  for (const fileName of SHARED_OPS_ROUTES) {
    const source = sources.get(fileName);
    assert.match(source, /\brequireOpsToken\b[^;\n]*require\('\.\/route-helpers'\)/s, `${fileName} should import shared ops middleware`);
    assert.doesNotMatch(source, /require\('node:crypto'\)/, `${fileName} should not retain an ops-only crypto import`);
  }

  for (const fileName of ['progression.js', 'saves.js', 'season-ops.js']) {
    assert.doesNotMatch(
      sources.get(fileName),
      /\brequireOpsToken\b[^;\n]*require\('\.\/route-helpers'\)/s,
      `${fileName} should retain its behavior-specific ops helper`,
    );
  }
}

async function main() {
  await checkAsyncHandler();
  checkSignedBusinessPayload();
  checkOpsToken();
  checkNoDuplicateHelpers();
  console.log('sanity_route_helper_checks passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
