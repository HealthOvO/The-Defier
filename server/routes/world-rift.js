const express = require('express');
const { authenticate } = require('../middleware/auth');
const {
    asyncHandler,
    getSignedBusinessPayload,
    requireOpsToken,
    requireSignedPayload
} = require('./route-helpers');
const {
    claimWorldRiftDirective,
    claimWorldRiftReward,
    getCurrentWorldRift,
    getWorldRiftOpsOverview,
    reconcileWorldRiftDirectives,
    replayWorldRiftDirectiveContribution,
    startWorldRiftAttempt,
    submitWorldRiftContribution
} = require('../world-rift/service');

const router = express.Router();
const SIGNATURE_OPTIONS = {
    requiredMode: 'session-v2',
    modeMismatchMessage: '天穹裂隙操作需要绑定请求路径的会话签名'
};

router.get('/current', authenticate, asyncHandler(async (req, res) => {
    res.json(await getCurrentWorldRift(req.user.id));
}));

router.post('/attempts', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await startWorldRiftAttempt(req.user.id, payload));
}));

router.post('/contributions', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await submitWorldRiftContribution(req.user.id, payload));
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
    res.json(await claimWorldRiftReward(req.user.id, milestoneId, payload));
}));

router.post('/directives/:directiveId/claim', authenticate, asyncHandler(async (req, res) => {
    const directiveId = String(req.params.directiveId || '').trim();
    const payload = getSignedBusinessPayload(req.body);
    if (!directiveId || String(payload.directiveId || '').trim() !== directiveId) {
        return res.status(400).json({
            success: false,
            reason: 'directive_id_mismatch',
            message: '战役指令与请求路径不一致'
        });
    }
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await claimWorldRiftDirective(req.user.id, directiveId, payload));
}));

router.get('/ops/overview', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await getWorldRiftOpsOverview());
}));

router.post('/ops/directives/replay', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await replayWorldRiftDirectiveContribution(req.body));
}));

router.post('/ops/directives/reconcile', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await reconcileWorldRiftDirectives(req.body));
}));

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error && error.statusCode) || 500;
    if (status >= 500) console.error('[WorldRift] Route failed:', error);
    res.status(status).json({
        success: false,
        reason: error && error.reason || 'world_rift_error',
        message: status >= 500 ? '天穹裂隙服务暂时不可用' : error.message,
        details: status < 500 && error && error.details || undefined,
        requestId: req.requestId
    });
});

module.exports = router;
