const express = require('express');
const { authenticate } = require('../middleware/auth');
const {
    asyncHandler,
    getSignedBusinessPayload,
    requireOpsToken,
    requireSignedPayload
} = require('./route-helpers');
const {
    claimChallengeLadderReward,
    getChallengeLadderOpsOverview,
    getCurrentChallengeLadder,
    startChallengeLadderAttempt,
    submitChallengeLadderResult
} = require('../challenge-ladder/service');

const router = express.Router();

router.get('/current', authenticate, asyncHandler(async (req, res) => {
    res.json(await getCurrentChallengeLadder(req.user.id));
}));

router.post('/attempts', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, {
        route: 'POST /api/challenge-ladder/attempts'
    })) return;
    res.json(await startChallengeLadderAttempt(req.user.id, payload));
}));

router.post('/results', authenticate, asyncHandler(async (req, res) => {
    const payload = getSignedBusinessPayload(req.body);
    if (!requireSignedPayload(req, res, payload, {
        route: 'POST /api/challenge-ladder/results'
    })) return;
    res.json(await submitChallengeLadderResult(req.user.id, payload));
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
    if (!requireSignedPayload(req, res, payload, {
        route: 'POST /api/challenge-ladder/rewards/:milestoneId/claim'
    })) return;
    res.json(await claimChallengeLadderReward(req.user.id, milestoneId, payload));
}));

router.get('/ops/overview', authenticate, requireOpsToken, asyncHandler(async (req, res) => {
    res.json(await getChallengeLadderOpsOverview());
}));

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error && error.statusCode) || 500;
    if (status >= 500) console.error('[ChallengeLadder] Route failed:', error);
    res.status(status).json({
        success: false,
        reason: error && error.reason || 'challenge_ladder_error',
        message: status >= 500 ? '众生试炼服务暂时不可用' : error.message,
        details: status < 500 && error && error.details || undefined,
        requestId: req.requestId
    });
});

module.exports = router;
