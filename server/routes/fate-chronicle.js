const express = require('express');
const { authenticate } = require('../middleware/auth');
const {
    asyncHandler,
    getSignedBusinessPayload,
    requireOpsToken,
    requireSignedPayload
} = require('./route-helpers');
const {
    claimFateChronicleReward,
    getCurrentFateChronicle,
    getFateChronicleOpsOverview,
    startFateChronicleAttempt,
    submitFateChronicleResult
} = require('../fate-chronicle/service');

const router = express.Router();
const SIGNATURE_OPTIONS = {
    requiredMode: 'session-v2',
    modeMismatchMessage: '命途长卷操作需要绑定请求路径的会话签名'
};

router.get('/current', authenticate, asyncHandler(async (req, res) => {
    res.json(await getCurrentFateChronicle(req.user.id));
}));

router.post('/attempts', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await startFateChronicleAttempt(req.user.id, payload));
}));

router.post('/results', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await submitFateChronicleResult(req.user.id, payload));
}));

router.post('/rewards/:milestoneId/claim', authenticate, asyncHandler(async (req, res) => {
    const milestoneId = String(req.params.milestoneId || '').trim();
    const payload = getSignedBusinessPayload(req.body);
    if (!milestoneId || String(payload.milestoneId || '').trim() !== milestoneId) {
        return res.status(400).json({
            success: false,
            reason: 'milestone_id_mismatch',
            message: '里程碑与请求路径不一致'
        });
    }
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await claimFateChronicleReward(req.user.id, milestoneId, payload));
}));

router.get('/ops/overview', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await getFateChronicleOpsOverview());
}));

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error && error.statusCode) || 500;
    if (status >= 500) console.error('[FateChronicle] Route failed:', error);
    res.status(status).json({
        success: false,
        reason: error && error.reason || 'fate_chronicle_error',
        message: status >= 500 ? '命途长卷服务暂时不可用' : error.message,
        details: status < 500 && error && error.details || undefined,
        requestId: req.requestId
    });
});

module.exports = router;
