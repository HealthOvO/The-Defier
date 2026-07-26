const express = require('express');
const { authenticate } = require('../middleware/auth');
const { asyncHandler, getSignedBusinessPayload, requireSignedPayload } = require('./route-helpers');
const {
    acceptFriendRequest,
    cancelFriendRequest,
    declineFriendRequest,
    getSocialDashboard,
    recordPresenceHeartbeat,
    removeFriend,
    searchProfile,
    sendFriendRequest,
    setRelationshipControl,
    updateSocialPreferences
} = require('../account-social/social-service');
const {
    acceptRiftSquadInvite,
    claimRiftSquadReward,
    createRiftSquad,
    declineRiftSquadInvite,
    getRiftSquadDashboard,
    inviteRiftSquadFriend,
    leaveRiftSquad
} = require('../account-social/squad-service');

const router = express.Router();
const SIGNATURE_OPTIONS = {
    requiredMode: 'session-v2',
    modeMismatchMessage: '道友操作需要绑定请求路径的会话签名'
};

function signedMutation(handler, bindPayload = (req, payload) => payload) {
    return [authenticate, asyncHandler(async (req, res) => {
        const payload = bindPayload(req, getSignedBusinessPayload(req.body));
        if (!requireSignedPayload(req, res, payload, SIGNATURE_OPTIONS)) return;
        res.json(await handler(req, payload));
    })];
}

router.get('/dashboard', authenticate, asyncHandler(async (req, res) => {
    const [social, riftSquad] = await Promise.all([
        getSocialDashboard(req.user.id),
        getRiftSquadDashboard(req.user.id)
    ]);
    res.json({
        ...(social && typeof social === 'object' ? social : { success: true }),
        riftSquad
    });
}));

router.get('/search', authenticate, asyncHandler(async (req, res) => {
    res.json(await searchProfile(req.user.id, { targetUsername: String(req.query.username || '') }));
}));

router.post('/requests', ...signedMutation((req, payload) => (
    sendFriendRequest(req.user.id, payload)
)));
router.post('/requests/:requestId/accept', ...signedMutation((req, payload) => (
    acceptFriendRequest(req.user.id, payload)
), (req, payload) => ({ ...payload, requestId: String(req.params.requestId || '') })));
router.post('/requests/:requestId/decline', ...signedMutation((req, payload) => (
    declineFriendRequest(req.user.id, payload)
), (req, payload) => ({ ...payload, requestId: String(req.params.requestId || '') })));
router.post('/requests/:requestId/cancel', ...signedMutation((req, payload) => (
    cancelFriendRequest(req.user.id, payload)
), (req, payload) => ({ ...payload, requestId: String(req.params.requestId || '') })));
router.post('/friends/:profileId/remove', ...signedMutation((req, payload) => (
    removeFriend(req.user.id, payload)
), (req, payload) => ({ ...payload, profileId: String(req.params.profileId || '') })));

for (const action of ['block', 'unblock', 'mute', 'unmute']) {
    router.post(`/controls/:profileId/${action}`, ...signedMutation((req, payload) => (
        setRelationshipControl(req.user.id, payload)
    ), (req, payload) => ({ ...payload, profileId: String(req.params.profileId || ''), action })));
}

router.post('/preferences', ...signedMutation((req, payload) => (
    updateSocialPreferences(req.user.id, payload)
)));
router.post('/presence/heartbeat', ...signedMutation((req, payload) => (
    recordPresenceHeartbeat(req.user.id, payload)
)));

router.post('/rift-squads', ...signedMutation((req, payload) => (
    createRiftSquad(req.user.id, payload)
)));
router.post('/rift-squads/invites', ...signedMutation((req, payload) => {
    const { squadId, rotationId, ...request } = payload;
    return inviteRiftSquadFriend(req.user.id, String(squadId || ''), request);
}));
router.post('/rift-squads/invites/:inviteId/accept', ...signedMutation((req, payload) => {
    const { inviteId, ...request } = payload;
    return acceptRiftSquadInvite(req.user.id, String(inviteId || ''), request);
}, (req, payload) => ({ ...payload, inviteId: String(req.params.inviteId || '') })));
router.post('/rift-squads/invites/:inviteId/decline', ...signedMutation((req, payload) => {
    const { inviteId, ...request } = payload;
    return declineRiftSquadInvite(req.user.id, String(inviteId || ''), request);
}, (req, payload) => ({ ...payload, inviteId: String(req.params.inviteId || '') })));
router.post('/rift-squads/leave', ...signedMutation((req, payload) => {
    const { squadId, rotationId, ...request } = payload;
    return leaveRiftSquad(req.user.id, String(squadId || ''), request);
}));
router.post('/rift-squads/rewards/:milestoneId/claim', ...signedMutation((req, payload) => {
    const { squadId, ...request } = payload;
    return claimRiftSquadReward(req.user.id, String(squadId || ''), String(req.params.milestoneId || ''), request);
}, (req, payload) => ({ ...payload, milestoneId: String(req.params.milestoneId || '') })));

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error && error.statusCode) || 500;
    if (status >= 500) console.error('[AccountSocial] Route failed:', error);
    res.status(status).json({
        success: false,
        reason: error && error.reason || 'account_social_error',
        message: status >= 500 ? '道友录服务暂时不可用' : error.message,
        details: status < 500 && error && error.details || undefined,
        requestId: req.requestId
    });
});

module.exports = router;
