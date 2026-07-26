function getTacticLineRequirement(line, metric) {
  return Array.isArray(line?.requirements)
    ? line.requirements.find(requirement => requirement?.metric === metric) || null
    : null;
}

function parseRoleSequence(line) {
  const requirement = getTacticLineRequirement(line, 'roleSequence');
  return String(requirement?.label || '')
    .split('后接')
    .map((segment) => {
      if (segment === '攻式') return 'attack';
      if (segment === '守式') return 'guard';
      return '';
    })
    .filter(Boolean);
}

function getNextRequiredRole(line) {
  const requirement = getTacticLineRequirement(line, 'roleSequence');
  const expectedRoles = parseRoleSequence(line);
  if (!requirement || expectedRoles.length === 0) return '';
  const progress = Math.max(0, Math.min(expectedRoles.length, Number(requirement.actual || 0)));
  return progress < expectedRoles.length ? expectedRoles[progress] : '';
}

function canStillReachLine(line, cards, energy) {
  if (!line) return false;
  const maxCardsRequirement = getTacticLineRequirement(line, 'cardsPlayedMax');
  if (maxCardsRequirement && Number(maxCardsRequirement.actual || 0) >= Number(maxCardsRequirement.target || 0)) {
    return false;
  }
  if (line.completed) return true;
  const nextRole = getNextRequiredRole(line);
  return !nextRole || cards.some(card => card.cost <= energy && card.tacticRole === nextRole);
}

function selectPreferredTacticLine(tactic, cards, energy) {
  const lines = Array.isArray(tactic?.lines) ? tactic.lines : [];
  if (lines.length === 0) return tactic || null;
  const standard = lines.find(line => line?.tier === 'standard') || null;
  const advanced = lines.find(line => line?.tier === 'advanced') || null;
  if (advanced && canStillReachLine(advanced, cards, energy)) return advanced;
  return standard || advanced || null;
}

function getCompletedLineDamageReduction(tactic) {
  if (!Array.isArray(tactic?.lines)) {
    return tactic?.completed ? Number(tactic.effects?.damageReduction || 0) : 0;
  }
  const completedLines = tactic.lines.filter(line => line?.completed);
  const selectedLine = completedLines.find(line => line?.tier === 'advanced')
    || completedLines.find(line => line?.tier === 'standard')
    || null;
  return Number(selectedLine?.effects?.damageReduction || 0);
}

function chooseLowestRiskRoute(projection) {
  if (projection?.phase !== 'route') {
    throw new Error(`route projection is required, received: ${projection?.phase || 'missing'}`);
  }
  const choices = Array.isArray(projection.route?.choices)
    ? projection.route.choices.slice()
    : [];
  if (choices.length === 0) {
    throw new Error('route projection must include at least one choice');
  }
  choices.sort((left, right) => {
    const leftRating = Number(left?.routeContract?.difficultyRating || 0);
    const rightRating = Number(right?.routeContract?.difficultyRating || 0);
    return leftRating - rightRating
      || String(left?.nodeId || '').localeCompare(String(right?.nodeId || ''));
  });
  return ['select_node', { nodeId: choices[0].nodeId }];
}

function createBattleCommandChooser({ blockCardIds = [], damageCardIds = [] } = {}) {
  const blockCards = new Set(blockCardIds);
  const damageCards = new Set(damageCardIds);

  return function chooseBattleCommand(projection) {
    if (projection?.phase !== 'battle') {
      throw new Error(`battle projection is required, received: ${projection?.phase || 'missing'}`);
    }
    const incomingDamage = Number(projection.battle?.enemy?.intent?.amount || 0);
    const enemyBlock = Number(projection.battle?.enemy?.block || 0);
    const tactic = projection.battle?.tactic;
    const hand = Array.isArray(projection.player?.hand) ? projection.player.hand : [];
    const completedAdvancedLine = Array.isArray(tactic?.lines)
      ? tactic.lines.find(line => line?.tier === 'advanced' && line.completed)
      : null;
    if (completedAdvancedLine) return ['end_turn', {}];

    const preferredLine = selectPreferredTacticLine(tactic, hand, projection.player.energy);
    const blockRequirement = getTacticLineRequirement(preferredLine, 'blockGained');
    const damageRequirement = getTacticLineRequirement(preferredLine, 'damageDealt');
    const nextRole = getNextRequiredRole(preferredLine);
    const needsBlock = !!blockRequirement && !blockRequirement.met;
    const needsDamage = !!damageRequirement && !damageRequirement.met;
    const effectiveIncomingDamage = Math.max(
      0,
      incomingDamage - getCompletedLineDamageReduction(tactic),
    );
    const isAttackCard = card => card?.tacticRole === 'attack' || damageCards.has(card?.cardId);
    const isGuardCard = card => card?.tacticRole === 'guard' || blockCards.has(card?.cardId);
    const cards = hand.slice().sort((left, right) => {
      const leftBlocks = isGuardCard(left) ? 1 : 0;
      const rightBlocks = isGuardCard(right) ? 1 : 0;
      const leftDamages = isAttackCard(left) ? 1 : 0;
      const rightDamages = isAttackCard(right) ? 1 : 0;
      const leftRoleMatch = nextRole && left.tacticRole === nextRole ? 1 : 0;
      const rightRoleMatch = nextRole && right.tacticRole === nextRole ? 1 : 0;
      const roleOrder = rightRoleMatch - leftRoleMatch;
      const mixedRequirementOrder = needsBlock && needsDamage
        ? (rightBlocks + rightDamages) - (leftBlocks + leftDamages)
        : 0;
      const tacticOrder = needsBlock
        ? rightBlocks - leftBlocks
        : needsDamage
          ? rightDamages - leftDamages
          : 0;
      const defenseOrder = effectiveIncomingDamage > projection.player.block
        ? rightBlocks - leftBlocks
        : leftBlocks - rightBlocks;
      const guardBreakOrder = enemyBlock > 0 ? rightDamages - leftDamages : 0;
      return roleOrder
        || mixedRequirementOrder
        || tacticOrder
        || defenseOrder
        || guardBreakOrder
        || right.cost - left.cost
        || left.instanceId.localeCompare(right.instanceId);
    });
    const damageIntoGuard = enemyBlock > 0 && nextRole !== 'guard'
      ? cards.find(entry => isAttackCard(entry) && entry.cost <= projection.player.energy)
      : null;
    const card = damageIntoGuard || cards.find(entry => entry.cost <= projection.player.energy);
    return card
      ? ['play_card', { cardInstanceId: card.instanceId }]
      : ['end_turn', {}];
  };
}

module.exports = {
  chooseLowestRiskRoute,
  createBattleCommandChooser,
};
