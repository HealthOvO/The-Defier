const express = require('express');
const { authenticate } = require('../middleware/auth');
const {
    asyncHandler,
    getSignedBusinessPayload,
    requireOpsToken,
    requireSignedPayload
} = require('./route-helpers');
const {
    claimRelayExpeditionLeg,
    claimRelayExpeditionReward,
    createRelayExpeditionSession,
    getCurrentRelayExpedition,
    getRelayExpeditionOpsOverview,
    passRelayExpeditionBaton,
    projectRelayExpeditionLeg
} = require('../relay-expedition/service');

const router = express.Router();
const SIGNATURE_OPTIONS = {
    requiredMode: 'session-v2',
    modeMismatchMessage: '同道远征操作需要绑定请求路径的会话签名'
};

router.get('/current', authenticate, asyncHandler(async (req, res) => {
    res.json(await getCurrentRelayExpedition(req.user.id));
}));

router.post('/sessions', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await createRelayExpeditionSession(req.user.id, payload));
}));

router.post('/legs/claim', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await claimRelayExpeditionLeg(req.user.id, payload));
}));

router.post('/baton/pass', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await passRelayExpeditionBaton(req.user.id, payload));
}));

router.post('/legs/:legId/project', authenticate, asyncHandler(async (req, res) => {
    const legId = String(req.params.legId || '').trim();
    const payload = getSignedBusinessPayload(req.body);
    if (!legId || String(payload.legId || '').trim() !== legId) {
        return res.status(400).json({
            success: false,
            reason: 'relay_leg_id_mismatch',
            message: '接力棒次与请求路径不一致'
        });
    }
    if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
    res.json(await projectRelayExpeditionLeg(req.user.id, legId, payload));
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
    res.json(await claimRelayExpeditionReward(req.user.id, milestoneId, payload));
}));

router.get('/ops/overview', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await getRelayExpeditionOpsOverview());
}));

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error && error.statusCode) || 500;
    if (status >= 500) console.error('[RelayExpedition] Route failed:', error);
    res.status(status).json({
        success: false,
        reason: error && error.reason || 'relay_expedition_error',
        message: status >= 500 ? '同道远征服务暂时不可用' : error.message,
        details: status < 500 && error && error.details || undefined,
        requestId: req.requestId
    });
});

module.exports = router;
