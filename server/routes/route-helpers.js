const crypto = require('node:crypto');
const { verifyRequestIntegrity } = require('../utils/hmac');

function asyncHandler(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function getSignedBusinessPayload(body) {
    const source = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {};
    delete source.salt;
    delete source.signature;
    delete source.signatureMode;
    return source;
}

function getSignedRequestRoute(req) {
    const method = String(req && req.method || '').toUpperCase();
    const baseUrl = String(req && req.baseUrl || '');
    const pathname = String(req && req.path || '');
    return `${method} ${baseUrl}${pathname}`;
}

function requireSignedPayload(req, res, payload, {
    route = getSignedRequestRoute(req),
    requiredMode,
    missingSignatureMessage = '缺少完整性签名',
    modeMismatchMessage = '请求需要绑定请求路径的会话签名',
    includeRequestId = false
} = {}) {
    const integrity = verifyRequestIntegrity(
        JSON.stringify(payload),
        req.body && req.body.salt,
        req.body && req.body.signature,
        {
            route,
            userId: req.user && req.user.id,
            sessionToken: req.authToken,
            signatureMode: req.body && req.body.signatureMode
        }
    );
    const modeMismatch = integrity.ok
        && !integrity.skipped
        && requiredMode
        && integrity.mode !== requiredMode;
    if (integrity.ok && !integrity.skipped && !modeMismatch) {
        return true;
    }

    const response = {
        success: false,
        reason: integrity.ok
            ? (integrity.skipped ? 'missing-signature' : 'route-bound-signature-required')
            : integrity.reason,
        message: integrity.ok
            ? (integrity.skipped ? missingSignatureMessage : modeMismatchMessage)
            : integrity.message
    };
    if (includeRequestId) {
        response.requestId = req.requestId;
    }
    res.status(integrity.ok ? 400 : integrity.status).json(response);
    return false;
}

function getOpsToken() {
    return String(process.env.DEFIER_OPS_TOKEN || '').trim();
}

function tokensEqual(left, right) {
    const leftBuffer = Buffer.from(String(left || ''));
    const rightBuffer = Buffer.from(String(right || ''));
    return leftBuffer.length === rightBuffer.length
        && leftBuffer.length > 0
        && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function requireOpsToken(req, res, next) {
    const configured = getOpsToken();
    const provided = String(req.headers['x-defier-ops-token'] || '').trim();
    if (!configured || !provided) {
        res.status(404).json({ success: false, message: '运营接口不存在' });
        return;
    }
    if (!tokensEqual(provided, configured)) {
        res.status(403).json({ success: false, message: '运营接口鉴权失败' });
        return;
    }
    next();
}

module.exports = {
    asyncHandler,
    getSignedBusinessPayload,
    getSignedRequestRoute,
    requireSignedPayload,
    requireOpsToken
};
