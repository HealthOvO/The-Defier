import assert from 'node:assert/strict';

const { BackendClient } = await import('../js/services/backend-client.js');

const original = {
  getServerConfig: BackendClient.getServerConfig,
  fetch: globalThis.fetch,
  abortController: globalThis.AbortController,
  networkRetry: BackendClient.NETWORK_RETRY,
  requestTimeoutMs: BackendClient.REQUEST_TIMEOUT_MS,
};

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

BackendClient.getServerConfig = () => ({ baseUrl: 'https://backend-client.test' });
BackendClient.NETWORK_RETRY = 1;
BackendClient.REQUEST_TIMEOUT_MS = 25;

try {
  {
    const methods = [];
    globalThis.fetch = async (_url, init = {}) => {
      methods.push(init.method);
      if (methods.length === 1) throw BackendClient.createError('simulated-network-failure');
      return response(200, { success: true, attempts: methods.length });
    };

    const result = await BackendClient.requestServer('/get-retry', {
      method: 'get',
      auth: false,
    });

    assert.equal(result.success, true);
    assert.deepEqual(methods, ['GET', 'GET'], 'GET should normalize its method and retry a network failure');
  }

  {
    let attempts = 0;
    globalThis.fetch = async (_url, init = {}) => {
      attempts += 1;
      assert.equal(init.method, 'POST');
      assert.equal(init.body, '{"value":"single-attempt"}');
      throw BackendClient.createError('simulated-network-failure');
    };

    await assert.rejects(
      BackendClient.requestServer('/ordinary-post', {
        method: 'post',
        auth: false,
        data: { value: 'single-attempt' },
      }),
      /simulated-network-failure/
    );
    assert.equal(attempts, 1, 'ordinary POST should not retry a network failure');
  }

  {
    const bodies = [];
    globalThis.fetch = async (_url, init = {}) => {
      bodies.push(init.body);
      if (bodies.length === 1) throw BackendClient.createError('simulated-network-failure');
      return response(200, { success: true });
    };

    const result = await BackendClient.requestServer('/idempotent-post', {
      method: 'post',
      auth: false,
      idempotencyKey: 'stable-operation-key',
      data: { value: 'fixed-body' },
    });

    assert.equal(result.success, true);
    assert.equal(bodies.length, 2, 'idempotencyKey should authorize POST network retries');
    assert.equal(bodies[0], bodies[1], 'all attempts should reuse the same serialized body');
    assert.equal(bodies[0], '{"value":"fixed-body"}', 'idempotencyKey must not be injected into the body');
  }

  {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) throw BackendClient.createError('simulated-network-failure');
      return response(200, { success: true });
    };

    const result = await BackendClient.requestServer('/explicitly-retryable-post', {
      method: 'POST',
      auth: false,
      retryable: true,
    });

    assert.equal(result.success, true);
    assert.equal(attempts, 2, 'retryable:true should explicitly authorize POST network retries');
  }

  {
    let attempts = 0;
    let activeFetches = 0;
    let maxActiveFetches = 0;
    let abortedFetches = 0;
    globalThis.fetch = async (_url, init = {}) => {
      attempts += 1;
      activeFetches += 1;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      if (attempts === 1) {
        return await new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            abortedFetches += 1;
            activeFetches -= 1;
            reject(init.signal.reason);
          }, { once: true });
        });
      }
      activeFetches -= 1;
      return response(200, { success: true });
    };

    const result = await BackendClient.requestServer('/fetch-timeout', {
      method: 'GET',
      auth: false,
      timeoutMs: 15,
    });

    assert.equal(result.success, true);
    assert.equal(attempts, 2, 'a timed-out GET fetch should retry');
    assert.equal(abortedFetches, 1, 'fetch timeout should abort the active attempt');
    assert.equal(maxActiveFetches, 1, 'the next fetch attempt must not overlap the timed-out attempt');
  }

  {
    let attempts = 0;
    let activeParses = 0;
    let maxActiveParses = 0;
    let abortedParses = 0;
    globalThis.fetch = async (_url, init = {}) => {
      attempts += 1;
      const attempt = attempts;
      return {
        ok: true,
        status: 200,
        json: async () => {
          if (attempt > 1) return { success: true };
          activeParses += 1;
          maxActiveParses = Math.max(maxActiveParses, activeParses);
          return await new Promise((resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              abortedParses += 1;
              activeParses -= 1;
              reject(init.signal.reason);
            }, { once: true });
          });
        },
      };
    };

    const result = await BackendClient.requestServer('/json-timeout', {
      method: 'GET',
      auth: false,
      timeoutMs: 15,
    });

    assert.equal(result.success, true);
    assert.equal(attempts, 2, 'response.json timeout should remain inside the retry attempt');
    assert.equal(abortedParses, 1, 'response.json timeout should abort the active attempt');
    assert.equal(maxActiveParses, 1, 'the next attempt must not overlap the timed-out response parse');
  }

  {
    const controller = new AbortController();
    let attempts = 0;
    let markStarted = null;
    const started = new Promise(resolve => {
      markStarted = resolve;
    });
    globalThis.fetch = async (_url, init = {}) => {
      attempts += 1;
      markStarted();
      return await new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    };

    const pending = BackendClient.requestServer('/external-abort', {
      method: 'GET',
      auth: false,
      signal: controller.signal,
      timeoutMs: 1000,
    });
    await started;
    controller.abort(new Error('caller-aborted'));

    await assert.rejects(pending, /caller-aborted/);
    assert.equal(attempts, 1, 'an external abort should never start another attempt');
  }

  {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) return response(503, { message: 'temporarily unavailable' });
      return response(200, { success: true });
    };

    const result = await BackendClient.requestServer('/retryable-http-status', {
      method: 'GET',
      auth: false,
    });

    assert.equal(result.success, true);
    assert.equal(attempts, 2, 'HTTP 503 should retry for a retry-authorized method');
  }

  {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      return response(503, { message: 'temporarily unavailable' });
    };

    await assert.rejects(
      BackendClient.requestServer('/ordinary-post-503', {
        method: 'POST',
        auth: false,
      }),
      error => {
        assert.equal(error.code, 503);
        return true;
      }
    );
    assert.equal(attempts, 1, 'ordinary POST should not retry HTTP 503 without explicit authorization');
  }

  for (const status of [400, 401, 403, 409]) {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      return response(status, { message: `network-looking-${status}` });
    };

    await assert.rejects(
      BackendClient.requestServer(`/non-retryable-http-${status}`, {
        method: 'GET',
        auth: false,
      }),
      error => {
        assert.equal(error.code, status);
        return true;
      }
    );
    assert.equal(attempts, 1, `HTTP ${status} should not retry`);
  }

  {
    globalThis.AbortController = undefined;
    let attempts = 0;
    globalThis.fetch = async (_url, init = {}) => {
      attempts += 1;
      assert.equal(Object.prototype.hasOwnProperty.call(init, 'signal'), false);
      return response(200, { success: true });
    };

    const result = await BackendClient.requestServer('/abort-controller-fallback', {
      method: 'GET',
      auth: false,
    });

    assert.equal(result.success, true);
    assert.equal(attempts, 1, 'missing AbortController should not break ordinary requests');

    globalThis.fetch = async () => {
      attempts += 1;
      return await new Promise(() => {});
    };
    await assert.rejects(
      BackendClient.requestServer('/abort-controller-timeout', {
        method: 'GET',
        auth: false,
        timeoutMs: 10,
      }),
      /network-timeout/
    );
    assert.equal(attempts, 2, 'fallback timeouts should not retry an uncancellable request');
    globalThis.AbortController = original.abortController;
  }

  console.log('Backend client retry policy checks passed.');
} finally {
  BackendClient.getServerConfig = original.getServerConfig;
  BackendClient.NETWORK_RETRY = original.networkRetry;
  BackendClient.REQUEST_TIMEOUT_MS = original.requestTimeoutMs;
  globalThis.fetch = original.fetch;
  globalThis.AbortController = original.abortController;
}
