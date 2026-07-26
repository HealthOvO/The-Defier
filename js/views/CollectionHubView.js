import { collectionHubViewSupport } from "../core/collection_hub.js";

const {
  buildHeavenlyMandateOverviewModel,
  buildSeasonBoardOverviewModel,
  clampInt,
  describeSeasonVerificationArchiveFollowup,
  escapeHtml,
  getSeasonBoardVerificationOrderPair,
  resolveSeasonBoardActionMeta,
  shouldSurfaceSeasonBoardVerification
} = collectionHubViewSupport;

const collectionHubViewMethods = Object.create(null);
  collectionHubViewMethods.renderCollectionHubChrome = function () {
    if (typeof document === 'undefined') return;
    const state = this.getCollectionHubState();
    const meta = this.getCollectionSectionMeta(state.section);
    const titleEl = document.getElementById('collection-title');
    const subtitleEl = document.getElementById('collection-subtitle');
    if (titleEl) titleEl.textContent = meta.title;
    if (subtitleEl) subtitleEl.textContent = meta.subtitle;
    this.renderRewardSeasonBoardHandoffArrival(state.section);
    this.renderSeasonBoardTaskFollowArrival(state.section);
    let activeTabButton = null;
    document.querySelectorAll('#collection [data-collection-tab]').forEach(button => {
      const active = button.dataset.collectionTab === state.section;
      button.classList.toggle('active', active);
      if (active) activeTabButton = button;
    });
    document.querySelectorAll('#collection [data-collection-panel]').forEach(panel => {
      panel.classList.toggle('active', panel.dataset.collectionPanel === state.section);
    });
    if (activeTabButton && typeof window !== 'undefined' && window.matchMedia?.('(max-width: 768px)').matches) {
      const tabRail = activeTabButton.parentElement;
      if (tabRail && typeof tabRail.scrollTo === 'function') {
        const centeredLeft = activeTabButton.offsetLeft - (tabRail.clientWidth - activeTabButton.offsetWidth) / 2;
        const maxScrollLeft = Math.max(0, tabRail.scrollWidth - tabRail.clientWidth);
        tabRail.scrollTo({
          left: Math.min(maxScrollLeft, Math.max(0, centeredLeft)),
          behavior: 'auto'
        });
      }
    }
  };
  collectionHubViewMethods.renderSpiritCodex = function () {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('spirit-codex-grid');
    const detail = document.getElementById('spirit-codex-detail');
    const summary = document.getElementById('spirit-codex-summary');
    const research = document.getElementById('spirit-codex-research');
    const searchInput = document.getElementById('spirit-codex-search');
    const focusSelect = document.getElementById('spirit-codex-focus-filter');
    if (!grid || !detail || !summary || !research) return;
    const state = this.getCollectionHubState();
    if (searchInput && searchInput.value !== state.spiritQuery) searchInput.value = state.spiritQuery;
    if (focusSelect && focusSelect.value !== state.spiritFocus) focusSelect.value = state.spiritFocus;
    const entries = this.getSpiritCodexEntries();
    const filtered = entries.filter(entry => this.passesSpiritCodexFilter(entry));
    const selected = filtered.find(entry => entry.id === this.selectedSpiritCodexId) || filtered[0] || null;
    this.selectedSpiritCodexId = selected?.id || '';
    grid.innerHTML = filtered.length > 0 ? filtered.map(entry => `
                <button type="button"
                    class="collection-card spirit-codex-card ${entry.id === this.selectedSpiritCodexId ? 'selected' : ''} ${entry.status}"
                    data-collection-action="select-codex-entry"
                    data-collection-target="spirit"
                    data-entry-id="${escapeHtml(entry.id)}">
                    <div class="collection-card-top">
                        <span class="collection-card-icon">${escapeHtml(entry.displayIcon)}</span>
                        <span class="collection-status-chip ${entry.status}">${escapeHtml(entry.statusLabel)}</span>
                    </div>
                    <div class="collection-card-body">
                        <span class="collection-card-kicker">${escapeHtml(entry.tierLabel || '灵契')}</span>
                        <h4>${escapeHtml(entry.displayName)}</h4>
                        <p>${escapeHtml(entry.summary)}</p>
                    </div>
                    <div class="collection-card-tags">
                        ${(entry.roleTags || []).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                    </div>
                </button>
            `).join('') : '<div class="codex-empty-state">当前检索条件下没有匹配的灵契记录，试试放宽检索或切换关注对象。</div>';
    if (!selected) {
      detail.innerHTML = '<div class="codex-empty-state">暂无灵契档案。</div>';
      return;
    }
    detail.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(selected.displayIcon)}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">灵契档案</span>
                            <h3>${escapeHtml(selected.displayName)}${selected.isHidden ? '' : ` · ${escapeHtml(selected.title || '')}`}</h3>
                            <p>${escapeHtml(selected.description || selected.summary || '')}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip ${selected.status}">${escapeHtml(selected.statusLabel)}</span>
                        <span class="detail-status-chip">${escapeHtml(selected.tierLabel || '初契')}</span>
                        <span class="detail-status-chip">蓄能 ${escapeHtml(selected.chargeMax || 0)}</span>
                    </div>
                </section>
                <div class="collection-detail-grid">
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">护道被动</span>
                        <strong>${escapeHtml(selected.passiveLabel)}</strong>
                        <p>${escapeHtml(selected.passiveDesc)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">蓄能主动</span>
                        <strong>${escapeHtml(selected.activeLabel)}</strong>
                        <p>${escapeHtml(selected.activeDesc)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">来源与线索</span>
                        <p>${escapeHtml(selected.sourceText)}</p>
                        <p class="collection-muted">${escapeHtml(selected.unlockClue)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">下一步研究</span>
                        <p>${escapeHtml(selected.storyProfile?.growthGoal || selected.nextGrowthText)}</p>
                        <p class="collection-muted">推荐角色：${escapeHtml((selected.affinityNames || []).join('、') || '暂无')}</p>
                    </section>
                </div>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">${escapeHtml(selected.storyProfile?.acquisitionTitle || '灵识故事')}</span>
                    <p>${escapeHtml(selected.storyProfile?.acquisitionSummary || selected.story)}</p>
                    <p class="collection-muted">${escapeHtml(selected.storyProfile?.source || '线索来源未明')}</p>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">${escapeHtml(selected.storyProfile?.witnessTitle || '同行见证')}</span>
                    <p>${escapeHtml(selected.storyProfile?.witnessSummary || selected.story)}</p>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">适配章节</span>
                    <div class="collection-card-tags">
                        ${(selected.chapterFits || []).length > 0 ? selected.chapterFits.map(name => `<span class="collection-tag">${escapeHtml(name)}</span>`).join('') : '<span class="collection-tag muted">等待更多章节数据验证</span>'}
                    </div>
                </section>
            </div>
        `;
    const alignedCount = entries.filter(entry => entry.isCurrent || entry.isAligned).length;
    const hiddenCount = entries.filter(entry => entry.isHidden).length;
    summary.innerHTML = ['<span class="codex-side-kicker">灵契总览</span>', '<h3>灵契收录状态</h3>', '<div class="codex-summary-grid two-cols">', `<div class="codex-summary-chip"><strong>${entries.length}</strong><span>总条目</span></div>`, `<div class="codex-summary-chip"><strong>${alignedCount}</strong><span>当前角色更易共鸣</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.isCurrent).length}</strong><span>当前同行</span></div>`, `<div class="codex-summary-chip"><strong>${hiddenCount}</strong><span>未补全线索</span></div>`, '</div>', `<p class="codex-side-note">当前可见 ${filtered.length} 条灵契记录，优先补齐与当前角色共鸣的灵契会更容易形成章节闭环。</p>`].join('');
    const currentSpirit = entries.find(entry => entry.isCurrent) || null;
    research.innerHTML = ['<span class="codex-side-kicker">研究方向</span>', '<h3>灵契追索建议</h3>', '<ul class="codex-side-list compact">', `<li>${escapeHtml(currentSpirit ? `当前灵契【${currentSpirit.name}】已挂接，可优先围绕 ${currentSpirit.roleTags.join(' / ') || '护道节奏'} 补牌。` : '当前还没有挂接灵契，建议先从开局灵契草案或灵契窟补一个稳定护道。')}</li>`, `<li>${escapeHtml(selected.selectedCharacterName)} 更容易与 ${(selected.affinityNames || []).join('、') || '特定灵契'} 建立共鸣。</li>`, `<li>章节推荐灵契会同步出现在章节档案中，适合和天象 / 地脉一起看。</li>`, '</ul>'].join('');
  };
  collectionHubViewMethods.renderChapterCodex = function () {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('chapter-codex-grid');
    const detail = document.getElementById('chapter-codex-detail');
    const quickAction = document.getElementById('chapter-codex-quick-action');
    const summary = document.getElementById('chapter-codex-summary');
    const hints = document.getElementById('chapter-codex-hints');
    const searchInput = document.getElementById('chapter-codex-search');
    const focusSelect = document.getElementById('chapter-codex-focus-filter');
    if (!grid || !detail || !summary || !hints) return;
    const state = this.getCollectionHubState();
    if (searchInput && searchInput.value !== state.chapterQuery) searchInput.value = state.chapterQuery;
    if (focusSelect && focusSelect.value !== state.chapterFocus) focusSelect.value = state.chapterFocus;
    const entries = this.getChapterCodexEntries();
    const filtered = entries.filter(entry => this.passesChapterCodexFilter(entry));
    const selected = filtered.find(entry => entry.id === this.selectedChapterCodexId) || filtered[0] || null;
    this.selectedChapterCodexId = selected?.id || '';
    grid.innerHTML = filtered.length > 0 ? filtered.map(entry => `
                <button type="button"
                    class="collection-card chapter-codex-card ${entry.id === this.selectedChapterCodexId ? 'selected' : ''} ${entry.status}"
                    data-collection-action="select-codex-entry"
                    data-collection-target="chapter"
                    data-entry-id="${escapeHtml(entry.id)}">
                    <div class="collection-card-top">
                        <span class="collection-card-icon">${escapeHtml(entry.icon)}</span>
                        <span class="collection-status-chip ${entry.status}">${escapeHtml(entry.statusLabel)}</span>
                    </div>
                    <div class="collection-card-body">
                        <span class="collection-card-kicker">${escapeHtml(entry.realmLabel)}</span>
                        <h4>${escapeHtml(entry.fullName)}</h4>
                        <p>${escapeHtml(entry.skyOmen?.name || entry.mechanic || '章节规则未定')}</p>
                    </div>
                    <div class="collection-card-tags">
                        ${(entry.focusTags || []).slice(0, 3).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                    </div>
                </button>
            `).join('') : '<div class="codex-empty-state">当前检索条件下没有匹配的章节档案。</div>';
    if (!selected) {
      detail.innerHTML = '<div class="codex-empty-state">暂无章节档案。</div>';
      if (quickAction) quickAction.innerHTML = '';
      return;
    }
    const drillFocus = typeof this.buildChapterCodexTrainingFocus === 'function' ? this.buildChapterCodexTrainingFocus(selected) : null;
    const drillModesMarkup = drillFocus ? this.getChapterCodexDrillModes().map(mode => `<button type="button" class="collection-inline-btn"
        data-collection-action="apply-chapter-drill-focus"
        data-chapter-quick-action="true"
        data-chapter-id="${escapeHtml(selected.id)}"
        data-challenge-mode="${escapeHtml(mode.mode)}"
        aria-label="将${escapeHtml(selected.fullName)}设为${escapeHtml(mode.shortLabel)}章节演练"
        title="${escapeHtml(mode.description)}">${escapeHtml(mode.shortLabel)}</button>`).join('') : '';
    if (quickAction) {
      quickAction.innerHTML = drillFocus ? `
            <div class="chapter-codex-quick-copy">
                <span class="codex-side-kicker">当前章节演练</span>
                <strong>${escapeHtml(selected.fullName)}</strong>
                <span>${escapeHtml(drillFocus.themeLabel || '章节复盘')} · 选择观星赛道后直接开始</span>
            </div>
            <div class="collection-action-row">${drillModesMarkup}</div>
        ` : '';
    }
    detail.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(selected.icon)}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">章节档案</span>
                            <h3>${escapeHtml(selected.fullName)}</h3>
                            <p>${escapeHtml(selected.mechanic)} · ${escapeHtml(selected.mood)}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip ${selected.status}">${escapeHtml(selected.statusLabel)}</span>
                        <span class="detail-status-chip">${escapeHtml(selected.realmLabel)}</span>
                        <span class="detail-status-chip">${escapeHtml(selected.stageLabel)}</span>
                    </div>
                </section>
                ${drillFocus ? `
                    <section class="collection-detail-card" data-chapter-codex-drill="true" data-chapter-codex-drill-id="${escapeHtml(selected.id)}" data-chapter-codex-drill-theme="${escapeHtml(drillFocus.themeKey || '')}">
                        <span class="detail-mini-label">章节演练</span>
                        <strong>${escapeHtml(drillFocus.themeLabel || '章节复盘')}</strong>
                        <p>${escapeHtml(drillFocus.trainingAdvice)}</p>
                        <div class="collection-card-tags">
                            ${(drillFocus.trainingTags || []).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                        </div>
                        <ul class="collection-detail-list compact">
                            ${(drillFocus.goalHighlights || []).slice(0, 3).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                        </ul>
                        <div class="collection-action-row">
                            ${this.getChapterCodexDrillModes().map(mode => `<button type="button" class="collection-inline-btn"
                                data-collection-action="apply-chapter-drill-focus"
                                data-chapter-id="${escapeHtml(selected.id)}"
                                data-challenge-mode="${escapeHtml(mode.mode)}"
                                title="${escapeHtml(mode.description)}">设为${escapeHtml(mode.shortLabel)}章节演练</button>`).join('')}
                        </div>
                    </section>
                ` : ''}
                <div class="collection-detail-grid">
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">章节天象</span>
                        <strong>${escapeHtml(selected.skyOmen?.name || '未定')}</strong>
                        <p>${escapeHtml(selected.skyOmen?.desc || '')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">地脉规则</span>
                        <strong>${escapeHtml(selected.leyline?.name || '未定')}</strong>
                        <p>${escapeHtml(selected.leyline?.desc || '')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">路线提示</span>
                        <p>${escapeHtml(selected.routePrompt)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">Boss 传闻</span>
                        <p>${escapeHtml(selected.bossPrompt)}</p>
                    </section>
                </div>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">生态模板</span>
                    <div class="collection-card-tags">
                        ${(selected.ecologyTags || []).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                    </div>
                    <div class="collection-mini-grid">
                        <div class="collection-mini-card">
                            <strong>${selected.enemies.length}</strong>
                            <span>常驻敌人</span>
                            <p>${escapeHtml(selected.enemies.slice(0, 4).map(enemy => enemy.name).join('、') || '暂无')}</p>
                        </div>
                        <div class="collection-mini-card">
                            <strong>${selected.bosses.length}</strong>
                            <span>章节主宰</span>
                            <p>${escapeHtml(selected.bosses.map(boss => boss.name).join('、') || '暂无')}</p>
                        </div>
                    </div>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">顺势建议</span>
                    <ul class="collection-detail-list">
                        <li>推荐命格：${escapeHtml(selected.recommendedDestinies.map(meta => meta.name).join('、') || '暂无')}</li>
                        <li>推荐灵契：${escapeHtml(selected.recommendedSpirits.map(meta => meta.name).join('、') || '暂无')}</li>
                        <li>推荐誓约：${escapeHtml(selected.recommendedVows.map(meta => meta.name).join('、') || '暂无')}</li>
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">连续叙事线</span>
                    <p>${escapeHtml(selected.narrativeProfile?.summary || '章节叙事线正在归档整理。')}</p>
                    <div class="collection-mini-grid">
                        ${Array.isArray(selected.narrativeProfile?.beats) && selected.narrativeProfile.beats.length > 0 ? selected.narrativeProfile.beats.map(beat => `
                            <div class="collection-mini-card">
                                <strong>${escapeHtml(beat.stage || '章节片段')}</strong>
                                <span>${escapeHtml(beat.title || '命线未定')}</span>
                                <p>${escapeHtml(beat.summary || '')}</p>
                            </div>
                        `).join('') : '<div class="collection-mini-card"><strong>归档中</strong><span>当前未展示额外叙事节点</span><p>本章资料正在整理为标准档案。</p></div>'}
                    </div>
                </section>
                ${selected.chapterIndex === 6 && selected.narrativeProfile?.finaleRecall?.summary ? `
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">${escapeHtml(selected.narrativeProfile.finaleRecall.title || '终章总回收')}</span>
                        <p>${escapeHtml(selected.narrativeProfile.finaleRecall.summary)}</p>
                        <div class="collection-card-tags">
                            ${(selected.narrativeProfile.finaleRecall.systems || []).map(item => `<span class="collection-tag">${escapeHtml(item)}</span>`).join('')}
                        </div>
                    </section>
                ` : ''}
            </div>
        `;
    summary.innerHTML = ['<span class="codex-side-kicker">章节总览</span>', '<h3>世界规则进度</h3>', '<div class="codex-summary-grid two-cols">', `<div class="codex-summary-chip"><strong>${entries.length}</strong><span>章节档案</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.isCleared).length}</strong><span>已贯通章节</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.isCurrent).length}</strong><span>当前章节</span></div>`, `<div class="codex-summary-chip"><strong>${entries.reduce((sum, entry) => sum + entry.bosses.length, 0)}</strong><span>已编入主宰</span></div>`, '</div>', `<p class="codex-side-note">章节档案会把“天象 / 地脉 / 生态 / Boss 传闻”压在同一页，方便在开局前就判断路线。</p>`].join('');
    hints.innerHTML = ['<span class="codex-side-kicker">复盘提示</span>', '<h3>怎么读章节</h3>', '<ul class="codex-side-list compact">', '<li>先看天象和地脉，确定这章要放大的是什么玩法。</li>', '<li>再看生态模板，判断是输出压力、控制压力还是资源压力更高。</li>', '<li>最后再用 Boss 传闻回头修正路线，不要把精英和营地价值看成固定不变。</li>', '</ul>'].join('');
  };
  collectionHubViewMethods.renderEnemyCodex = function () {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('enemy-codex-grid');
    const detail = document.getElementById('enemy-codex-detail');
    const summary = document.getElementById('enemy-codex-summary');
    const hints = document.getElementById('enemy-codex-hints');
    const searchInput = document.getElementById('enemy-codex-search');
    const focusSelect = document.getElementById('enemy-codex-focus-filter');
    if (!grid || !detail || !summary || !hints) return;
    const state = this.getCollectionHubState();
    if (searchInput && searchInput.value !== state.enemyQuery) searchInput.value = state.enemyQuery;
    if (focusSelect && focusSelect.value !== state.enemyFocus) focusSelect.value = state.enemyFocus;
    const entries = this.getEnemyCodexEntries();
    const filtered = entries.filter(entry => this.passesEnemyCodexFilter(entry));
    const selected = filtered.find(entry => entry.id === this.selectedEnemyCodexId) || filtered[0] || null;
    this.selectedEnemyCodexId = selected?.id || '';
    grid.innerHTML = filtered.length > 0 ? filtered.map(entry => `
                <button type="button"
                    class="collection-card enemy-codex-card ${entry.id === this.selectedEnemyCodexId ? 'selected' : ''} ${entry.status}"
                    data-collection-action="select-codex-entry"
                    data-collection-target="enemy"
                    data-entry-id="${escapeHtml(entry.id)}">
                    <div class="collection-card-top">
                        <span class="collection-card-icon">${escapeHtml(entry.icon)}</span>
                        <span class="collection-status-chip ${entry.status}">${escapeHtml(entry.statusLabel)}</span>
                    </div>
                    <div class="collection-card-body">
                        <span class="collection-card-kicker">${escapeHtml(entry.realmLabel)}</span>
                        <h4>${escapeHtml(entry.name)}</h4>
                        <p>${escapeHtml(entry.roleLabel)} · ${escapeHtml(entry.firstMoveText || '正在整理招式速记')}</p>
                    </div>
                    <div class="collection-card-tags">
                        ${(entry.threatTags || []).slice(0, 3).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                    </div>
                </button>
            `).join('') : '<div class="codex-empty-state">当前检索条件下没有匹配的敌影档案。</div>';
    if (!selected) {
      detail.innerHTML = '<div class="codex-empty-state">暂无敌影档案。</div>';
      return;
    }
    detail.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(selected.icon)}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">敌影档案</span>
                            <h3>${escapeHtml(selected.name)}</h3>
                            <p>${escapeHtml(selected.chapterFullName)} · ${escapeHtml(selected.roleLabel)}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip ${selected.status}">${escapeHtml(selected.statusLabel)}</span>
                        <span class="detail-status-chip">${escapeHtml(selected.realmLabel)}</span>
                        ${selected.elementLabel ? `<span class="detail-status-chip">${escapeHtml(selected.elementLabel)}属性</span>` : ''}
                    </div>
                </section>
                <div class="collection-detail-grid">
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">战术画像</span>
                        <strong>${escapeHtml(selected.roleLabel)}</strong>
                        <p>${escapeHtml(selected.counterHints[0] || '正在补充战术建议。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">主要威胁</span>
                        <div class="collection-card-tags">
                            ${(selected.threatTags || []).length > 0 ? selected.threatTags.map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('') : '<span class="collection-tag muted">威胁标签未记录</span>'}
                        </div>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">资源与掉落</span>
                        <p>${escapeHtml(selected.goldText)}</p>
                        <p class="collection-muted">${escapeHtml(selected.stealLawName ? `可盗取法则：${selected.stealLawName}` : '当前未记录可盗取法则。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">元素与抗性</span>
                        <div class="collection-card-tags">
                            ${(selected.resistTags || []).length > 0 ? selected.resistTags.map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('') : '<span class="collection-tag muted">当前未记录显著抗性</span>'}
                        </div>
                    </section>
                </div>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">招式速记</span>
                    <ul class="collection-detail-list">
                        ${(selected.patternPreview || []).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">建议应对</span>
                    <ul class="collection-detail-list">
                        ${(selected.counterHints || []).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">章节生态</span>
                    <div class="collection-card-tags">
                        ${(selected.ecologyTags || []).length > 0 ? selected.ecologyTags.map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('') : '<span class="collection-tag muted">该敌影的章节焦点仍在整理中</span>'}
                    </div>
                </section>
            </div>
        `;
    summary.innerHTML = ['<span class="codex-side-kicker">敌影总览</span>', '<h3>敌影档案进度</h3>', '<div class="codex-summary-grid two-cols">', `<div class="codex-summary-chip"><strong>${entries.length}</strong><span>敌影总数</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.isScouted).length}</strong><span>已遭遇</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.isUpcoming).length}</strong><span>未来敌影</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.aiProfile === 'control').length}</strong><span>控场型</span></div>`, '</div>', '<p class="codex-side-note">敌影档案会把常驻敌人的压制手段、首拍动作和章节归属压在同一页，方便提前做路线与解法准备。</p>'].join('');
    hints.innerHTML = ['<span class="codex-side-kicker">复盘提示</span>', '<h3>怎么读敌影</h3>', '<ul class="codex-side-list compact">', '<li>先看战术画像和首拍速记，判断这只敌影是在抢血线、压状态还是拖回合。</li>', '<li>再看元素与抗性，确认当前主输出轴会不会被天然克制。</li>', '<li>最后回到章节档案，判断它是单卡问题还是整章生态都在逼你补同一种应对。</li>', '</ul>'].join('');
  };
  collectionHubViewMethods.renderBossArchive = function () {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('boss-archive-grid');
    const detail = document.getElementById('boss-archive-detail');
    const summary = document.getElementById('boss-archive-summary');
    const hints = document.getElementById('boss-archive-hints');
    const searchInput = document.getElementById('boss-archive-search');
    const focusSelect = document.getElementById('boss-archive-focus-filter');
    if (!grid || !detail || !summary || !hints) return;
    const state = this.getCollectionHubState();
    if (searchInput && searchInput.value !== state.bossQuery) searchInput.value = state.bossQuery;
    if (focusSelect && focusSelect.value !== state.bossFocus) focusSelect.value = state.bossFocus;
    const entries = this.getBossArchiveEntries();
    const progress = this.getCollectionProgressSnapshot();
    const filtered = entries.filter(entry => this.passesBossArchiveFilter(entry));
    const selected = filtered.find(entry => entry.id === this.selectedBossArchiveId) || filtered[0] || null;
    this.selectedBossArchiveId = selected?.id || '';
    grid.innerHTML = filtered.length > 0 ? filtered.map(entry => `
                <button type="button"
                    class="collection-card boss-archive-card ${entry.id === this.selectedBossArchiveId ? 'selected' : ''} ${entry.status}"
                    data-collection-action="select-codex-entry"
                    data-collection-target="boss"
                    data-entry-id="${escapeHtml(entry.id)}">
                    <div class="collection-card-top">
                        <span class="collection-card-icon">${escapeHtml(entry.icon)}</span>
                        <span class="collection-status-chip ${entry.status}">${escapeHtml(entry.statusLabel)}</span>
                    </div>
                    <div class="collection-card-body">
                        <span class="collection-card-kicker">${escapeHtml(entry.chapterName)}</span>
                        <h4>${escapeHtml(entry.name)}</h4>
                        <p>${escapeHtml(entry.mechanicText)}</p>
                    </div>
                    <div class="collection-card-tags">
                        <span class="collection-tag danger">${escapeHtml(entry.pressureLabel)}</span>
                        ${entry.runPathFitLabel ? `<span class="collection-tag">${escapeHtml(entry.runPathFitLabel)}</span>` : ''}
                        ${entry.counterTreasures.slice(0, 2).map(item => `<span class="collection-tag">${escapeHtml(item.name)}</span>`).join('')}
                    </div>
                </button>
            `).join('') : '<div class="codex-empty-state">当前检索条件下没有匹配的 Boss 档案。</div>';
    if (!selected) {
      detail.innerHTML = '<div class="codex-empty-state">暂无 Boss 档案。</div>';
      return;
    }
    detail.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(selected.icon)}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">Boss 档案</span>
                            <h3>${escapeHtml(selected.name)}</h3>
                            <p>${escapeHtml(selected.chapterFullName)} · 风险等级 ${escapeHtml(selected.pressureLabel)}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip ${selected.status}">${escapeHtml(selected.statusLabel)}</span>
                        <span class="detail-status-chip">第 ${escapeHtml(selected.realm)} 重</span>
                        <span class="detail-status-chip">无反制难度 ${escapeHtml(selected.withoutCounter.toFixed(2))}</span>
                    </div>
                </section>
                <div class="collection-detail-grid">
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">主机制</span>
                        <p>${escapeHtml(selected.mechanicText)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">开场立场</span>
                        <p>${escapeHtml(selected.openingStance || '当前档案尚未整理该主宰的开场立场。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">破局窗口</span>
                        <p>${escapeHtml(selected.breakHint)}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">当前命途解法</span>
                        <p>${escapeHtml(selected.runPathMatchup ? `${selected.runPathName} · ${selected.runPathCounterText}` : '当前未挂命途，挂接命途后这里会给出适配评级与拆招建议。')}</p>
                        ${selected.runPathMatchup ? `<div class="collection-card-tags"><span class="collection-tag">${escapeHtml(selected.runPathName || '当前命途')}</span><span class="collection-tag">${escapeHtml(selected.runPathFitLabel || '常规拆解')}</span></div>` : ''}
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">章节传闻</span>
                        <p>${escapeHtml(selected.bossPrompt || '暂无额外传闻')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">三幕压轴</span>
                        <p>${escapeHtml(selected.finisher ? `${selected.finisher} · ${selected.visualCue || '已记录专属视觉断章。'}` : '当前档案尚未整理该主宰的压轴大招。')}</p>
                        ${(selected.actPreview || []).length > 0 ? `<div class="collection-card-tags">${selected.actPreview.map(item => `<span class="collection-tag">${escapeHtml(item)}</span>`).join('')}</div>` : ''}
                    </section>
                    <section class="collection-detail-card collection-memory-panel">
                        <span class="detail-mini-label">伏魔台记忆战</span>
                        <div class="detail-status-strip">
                            <span class="detail-status-chip ${escapeHtml(selected.memoryStatus)}">${escapeHtml(selected.memoryStatusLabel)}</span>
                            <span class="detail-status-chip">试作 ${escapeHtml(selected.memoryRecord.attempts || 0)} 次</span>
                            <span class="detail-status-chip">${selected.memoryRecord.bestTurn > 0 ? `最快 ${escapeHtml(selected.memoryRecord.bestTurn)} 回合` : '尚无最快轮次'}</span>
                        </div>
                        <p>${escapeHtml(selected.memorySummary)}</p>
                        <div class="collection-detail-actions">
                            <button type="button"
                                class="collection-inline-btn ${selected.memoryReady ? '' : 'secondary'}"
                                data-collection-action="start-boss-memory-battle"
                                data-boss-id="${escapeHtml(selected.id)}"
                                ${selected.memoryReady ? '' : 'disabled'}
                                >${selected.memoryReady ? '发起记忆战' : '需先击破本体'}</button>
                            <button type="button"
                                class="collection-inline-btn secondary"
                                data-collection-action="switch-section"
                                data-collection-section="chapters">对照章节档案</button>
                        </div>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">建议反制法宝</span>
                        <div class="collection-card-tags">
                            ${selected.counterTreasures.length > 0 ? selected.counterTreasures.map(item => `<span class="collection-tag">${escapeHtml(item.icon)} ${escapeHtml(item.name)}</span>`).join('') : '<span class="collection-tag muted">暂无明确法宝反制</span>'}
                        </div>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">通关样本对照</span>
                        ${selected.sampleBoard && selected.sampleBoard.count > 0 ? `
                            <div class="detail-status-strip">
                                <span class="detail-status-chip">样本 ${escapeHtml(selected.sampleBoard.count)}</span>
                                <span class="detail-status-chip">角色 ${escapeHtml(selected.sampleBoard.uniqueCharacters)}</span>
                                <span class="detail-status-chip">${selected.sampleBoard.bestTurn > 0 ? `最快 ${escapeHtml(selected.sampleBoard.bestTurn)} 回合` : '暂无轮次记录'}</span>
                            </div>
                            <ul class="collection-detail-list">
                                ${selected.sampleBoard.entries.map(sample => `
                                    <li>
                                        ${escapeHtml(sample.headline)} · ${escapeHtml(sample.subtitle)}
                                        ${sample.tagLine.length > 0 ? `（${escapeHtml(sample.tagLine.join(' / '))}）` : ''}
                                    </li>
                                `).join('')}
                            </ul>
                            ${Array.isArray(selected.sampleBoard.recommendation?.lines) && selected.sampleBoard.recommendation.lines.length > 0 ? `
                                <p class="collection-muted">自动推荐摘要</p>
                                <ul class="collection-detail-list">
                                    ${selected.sampleBoard.recommendation.lines.slice(0, 4).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                                </ul>
                            ` : ''}
                        ` : `<p>${escapeHtml(selected.sampleBoard?.emptyText || '当前还没有这位主宰的通关样本。')}</p>`}
                    </section>
                </div>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">招式速记</span>
                    <ul class="collection-detail-list">
                        ${(selected.patternPreview || []).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
            </div>
        `;
    summary.innerHTML = ['<span class="codex-side-kicker">主宰总览</span>', '<h3>Boss 档案进度</h3>', '<div class="codex-summary-grid two-cols">', `<div class="codex-summary-chip"><strong>${entries.length}</strong><span>主宰总数</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.status === 'defeated').length}</strong><span>已击破</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.memoryRecord.clears > 0).length}</strong><span>记忆战留痕</span></div>`, `<div class="codex-summary-chip"><strong>${entries.reduce((sum, entry) => sum + clampInt(entry.memoryRecord.attempts || 0, 0), 0)}</strong><span>总试作次数</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.pressureScore >= 1.45).length}</strong><span>高压主宰</span></div>`, `<div class="codex-summary-chip"><strong>${progress.runPathBossSampleCount || 0}</strong><span>样本对照</span></div>`, '</div>', `<p class="codex-side-note">Boss 档案现在会把章节背景、核心机制、反制法宝与伏魔台记忆战记录压在同一页${entries.some(entry => entry.runPathMatchup) ? '，并按当前命途补充适配评级与拆招建议' : ''}${(progress.runPathBossSampleCount || 0) > 0 ? '，同时把已归档的角色 × 命途 × Boss 样本放进对照榜' : ''}，方便边读边练。</p>`].join('');
    hints.innerHTML = ['<span class="codex-side-kicker">复盘提示</span>', '<h3>怎么读主宰</h3>', '<ul class="codex-side-list compact">', '<li>先看主机制决定这场是抢节奏、稳资源，还是必须带净化 / 反制法宝。</li>', '<li>再看招式速记，提前规划哪一拍要留防、哪一拍能转攻。</li>', '<li>最后用伏魔台记忆战把理论过一遍，最快轮次会比单次胜负更能说明你是否真的读懂了这位主宰。</li>', '</ul>'].join('');
  };
  collectionHubViewMethods.renderBuildSnapshot = function () {
    if (typeof document === 'undefined') return;
    const hero = document.getElementById('build-snapshot-hero');
    const metrics = document.getElementById('build-snapshot-metrics');
    const notes = document.getElementById('build-snapshot-notes');
    const highlights = document.getElementById('build-snapshot-highlights');
    const summary = document.getElementById('build-snapshot-summary');
    const guide = document.getElementById('build-snapshot-guide');
    if (!hero || !metrics || !notes || !highlights || !summary || !guide) return;
    const snapshot = this.getBuildSnapshotData();
    const selectedGuide = typeof this.getSelectedObservatoryExpeditionGuide === 'function' ? this.getSelectedObservatoryExpeditionGuide({
      silentSync: true
    }) : null;
    const lineage = snapshot.lineage && typeof snapshot.lineage === 'object' ? snapshot.lineage : null;
    const profile = snapshot.profile;
    hero.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(snapshot.runPath?.icon || snapshot.spirit?.icon || snapshot.destiny?.icon || '🧭')}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">构筑总览</span>
                            <h3>${escapeHtml(snapshot.archetypeLabel)}</h3>
                            <p>${escapeHtml(snapshot.chapter?.fullName || '当前尚未进入章节')}${snapshot.chapter?.skyOmen?.name ? ` · 天象 ${escapeHtml(snapshot.chapter.skyOmen.name)}` : ''}${snapshot.runPath?.name ? ` · 命途 ${escapeHtml(snapshot.runPath.name)}` : ''}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip">牌组 ${escapeHtml(profile.size)} 张</span>
                        <span class="detail-status-chip">均费 ${escapeHtml(profile.avgCost.toFixed(1))}</span>
                        <span class="detail-status-chip">装配法则 ${escapeHtml(snapshot.loadedLaws.length)}</span>
                        <span class="detail-status-chip">法宝 ${escapeHtml(snapshot.equippedTreasures.length)}</span>
                        <span class="detail-status-chip">命途 ${escapeHtml(snapshot.runPath?.name || '未挂')}</span>
                    </div>
                    ${snapshot.nextChapterRiskTags.length > 0 ? `
                        <div class="collection-card-tags">
                            ${snapshot.nextChapterRiskTags.map(tag => `<span class="collection-tag danger">${escapeHtml(tag)}</span>`).join('')}
                        </div>
                    ` : ''}
                    ${snapshot.sampleMismatchWarning ? `<p class="collection-alert danger">${escapeHtml(snapshot.sampleMismatchWarning.title)}：${escapeHtml(snapshot.sampleMismatchWarning.text)}</p>` : ''}
                </section>
            </div>
        `;
    metrics.innerHTML = `
            <div class="build-metric-grid">
                <div class="build-metric-card">
                    <strong>${escapeHtml(profile.counts.attack || 0)}</strong>
                    <span>攻击牌</span>
                </div>
                <div class="build-metric-card">
                    <strong>${escapeHtml(profile.counts.defense || 0)}</strong>
                    <span>防御牌</span>
                </div>
                <div class="build-metric-card">
                    <strong>${escapeHtml(profile.counts.law || 0)}</strong>
                    <span>法则牌</span>
                </div>
                <div class="build-metric-card">
                    <strong>${escapeHtml(snapshot.vows.length)}</strong>
                    <span>当前誓约</span>
                </div>
            </div>
            <div class="collection-mini-grid">
                <div class="collection-mini-card">
                    <strong>${escapeHtml(snapshot.destiny?.name || '未挂命格')}</strong>
                    <span>命格</span>
                    <p>${escapeHtml(snapshot.destiny?.summary || '先选命格再看章节顺势建议。')}</p>
                </div>
                <div class="collection-mini-card">
                    <strong>${escapeHtml(snapshot.spirit?.name || '未挂灵契')}</strong>
                    <span>灵契</span>
                    <p>${escapeHtml(snapshot.spirit?.summary || '灵契缺位时，中后段章节很难补足护道。')}</p>
                </div>
                <div class="collection-mini-card">
                    <strong>${escapeHtml(snapshot.runPath?.name || '未挂命途')}</strong>
                    <span>命途碑廊</span>
                    <p>${escapeHtml(snapshot.runPathRecord?.clears > 0 ? `已收录 ${snapshot.runPathRecord.clears} 份战录，最近完成于${this.formatCollectionTimestamp(snapshot.runPathRecord.lastCompletedAt)}。` : '当前命途尚未圆满，完成后会把战录自动收入洞府。')}</p>
                </div>
            </div>
        `;
    notes.innerHTML = `
            <div class="collection-detail-grid">
                <section class="collection-detail-card">
                    <span class="detail-mini-label">当前优势</span>
                    <ul class="collection-detail-list">
                        ${snapshot.strengths.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">主要缺口</span>
                    <ul class="collection-detail-list">
                        ${snapshot.gaps.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">补件优先级队列</span>
                    <ul class="collection-detail-list">
                        ${snapshot.priorityQueue.length > 0 ? snapshot.priorityQueue.map(entry => `<li>${entry.rank}. ${escapeHtml(entry.label)}：${escapeHtml(entry.detail)}</li>`).join('') : snapshot.nextTargets.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                    </ul>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">当前装配</span>
                    <div class="collection-card-tags">
                        ${snapshot.loadedLaws.length > 0 ? snapshot.loadedLaws.map(law => `<span class="collection-tag">${escapeHtml(law.icon || '📜')} ${escapeHtml(law.name || law.id)}</span>`).join('') : '<span class="collection-tag muted">命环暂未装满</span>'}
                        ${snapshot.equippedTreasures.length > 0 ? snapshot.equippedTreasures.slice(0, 3).map(treasure => `<span class="collection-tag">${escapeHtml(treasure.icon || '🏺')} ${escapeHtml(treasure.name || treasure.id)}</span>`).join('') : '<span class="collection-tag muted">法宝位未装配</span>'}
                    </div>
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">样本对照</span>
                    ${snapshot.runPathSampleBoard && snapshot.runPathSampleBoard.count > 0 ? `
                        <div class="detail-status-strip">
                            <span class="detail-status-chip">样本 ${escapeHtml(snapshot.runPathSampleBoard.count)}</span>
                            <span class="detail-status-chip">角色 ${escapeHtml(snapshot.runPathSampleBoard.uniqueCharacters)}</span>
                            <span class="detail-status-chip">${snapshot.runPathSampleBoard.bestTurn > 0 ? `最快 ${escapeHtml(snapshot.runPathSampleBoard.bestTurn)} 回合` : '暂无轮次记录'}</span>
                        </div>
                        <ul class="collection-detail-list">
                            ${snapshot.runPathSampleBoard.entries.map(sample => `
                                <li>
                                    ${escapeHtml(sample.headline)} · ${escapeHtml(sample.subtitle)}
                                    ${sample.tagLine.length > 0 ? `（${escapeHtml(sample.tagLine.join(' / '))}）` : ''}
                                </li>
                            `).join('')}
                        </ul>
                        ${Array.isArray(snapshot.runPathSampleBoard.recommendation?.lines) && snapshot.runPathSampleBoard.recommendation.lines.length > 0 ? `
                            <p class="collection-muted">自动推荐摘要</p>
                            <ul class="collection-detail-list">
                                ${snapshot.runPathSampleBoard.recommendation.lines.slice(0, 4).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                            </ul>
                        ` : ''}
                    ` : `<p>${escapeHtml(snapshot.runPathSampleBoard?.emptyText || '当前还没有命途样本，先把一位章节 Boss 打成稳定收官。')}</p>`}
                </section>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">下一章风险镜像</span>
                    ${snapshot.nextChapter ? `
                        <div class="detail-status-strip">
                            <span class="detail-status-chip ${snapshot.sampleMismatchWarning ? 'pending' : 'ready'}">${escapeHtml(snapshot.nextChapter.name || '下一章')}</span>
                            <span class="detail-status-chip">${escapeHtml(snapshot.nextChapter.dangerProfile?.tierLabel || '待推演')}压力</span>
                            <span class="detail-status-chip">${escapeHtml(snapshot.nextChapter.dangerProfile?.dominantLabel || '风险未定')}</span>
                        </div>
                        <div class="collection-card-tags">
                            ${snapshot.nextChapterRiskTags.map(tag => `<span class="collection-tag danger">${escapeHtml(tag)}</span>`).join('')}
                        </div>
                        <p>${escapeHtml(snapshot.nextChapter.dangerProfile?.counterplay || '先保留至少一条护阵与净化链路，再考虑扩伤。')}</p>
                        ${snapshot.sampleMismatchWarning ? `<p class="collection-alert danger">${escapeHtml(snapshot.sampleMismatchWarning.text)}</p>` : ''}
                    ` : '<p>当前已在终章，没有下一章风险镜像，重点转向终局答卷校验。</p>'}
                </section>
                ${lineage?.available ? `
                <section class="collection-detail-card" data-fate-lineage-card="build">
                    <span class="detail-mini-label">命盘谱系</span>
                    <strong data-fate-lineage-summary="true">${escapeHtml(lineage.summaryLine || '长期主修待沉淀')}</strong>
                    <p>${escapeHtml(lineage.detailLine || '当前谱系会把角色、流派、节点与研究四条线压成同一份长期画像。')}</p>
                    <ul class="collection-detail-list compact">
                        ${(lineage.tracks || []).map(track => `<li data-fate-lineage-track="${escapeHtml(track.id || '')}">${escapeHtml(`${track.icon || '✦'} ${track.label || '谱系'}：${track.summaryLine || track.progressText || '等待留痕。'}`)}</li>`).join('')}
                    </ul>
                </section>
                ` : ''}
            </div>
        `;
    highlights.innerHTML = `
            <div class="build-metric-grid">
                ${snapshot.highlights.map(item => `
                    <div class="build-metric-card">
                        <strong>${escapeHtml(item.value)}</strong>
                        <span>${escapeHtml(item.label)}</span>
                        <p>${escapeHtml(item.note)}</p>
                    </div>
                `).join('')}
            </div>
        `;
    summary.innerHTML = ['<span class="codex-side-kicker">构筑概览</span>', '<h3>这一套在打什么</h3>', '<ul class="codex-side-list compact">', `<li>${escapeHtml(snapshot.archetypeLabel)}</li>`, `<li>主类型：${escapeHtml(profile.dominantType)} · 当前章节：${escapeHtml(snapshot.chapter?.name || '未定')}</li>`, `<li>当前誓约：${escapeHtml(snapshot.vows.map(meta => meta.name).join('、') || '暂无')}</li>`, `<li>当前命途：${escapeHtml(snapshot.runPath?.name || '未挂')} · 已完成命途 ${escapeHtml(snapshot.completedRunPaths || 0)} / ${escapeHtml(snapshot.totalRunPaths || 0)}</li>`, `<li>样本对照：${escapeHtml(snapshot.runPathSampleBoard?.count || 0)} 份 · ${snapshot.runPathSampleBoard?.bestTurn > 0 ? `当前最快 ${escapeHtml(snapshot.runPathSampleBoard.bestTurn)} 回合` : '尚未形成最快轮次'}</li>`, `<li>当前精选命盘：${escapeHtml(selectedGuide ? `${selectedGuide.title} · ${selectedGuide.themeLabel || '观星样本'}` : '未锁定，可先去观星台精选一份命盘答卷')}</li>`, lineage?.available ? `<li data-fate-lineage-summary="true">命盘谱系：${escapeHtml(lineage.summaryLine || '长期主修待沉淀')}</li>` : '', `<li>下一章风险：${escapeHtml(snapshot.nextChapterRiskTags.join(' / ') || '终章前暂无额外镜像')}</li>`, snapshot.sampleMismatchWarning ? `<li>误配告警：${escapeHtml(snapshot.sampleMismatchWarning.text)}</li>` : '', '</ul>'].join('');
    guide.innerHTML = ['<span class="codex-side-kicker">阅读顺序</span>', '<h3>怎么用这页复盘</h3>', '<ul class="codex-side-list compact">', '<li>先看“下一章风险镜像”，确认下一章真正高危的是爆发、续航、控场还是资源税。</li>', '<li>再看“补件优先级队列”，按 1/2/3 的顺序补，不要平均摊资源。</li>', '<li>样本对照会告诉你这条命途到底是谁在打、打哪位 Boss 最稳、最快能压到多少回合。</li>', lineage?.available ? `<li data-fate-lineage-guide="build">${escapeHtml(lineage.guideLine || lineage.detailLine || '命盘谱系会把角色、流派、节点与研究压成一份长期身份画像。')}</li>` : '', selectedGuide ? `<li>当前精选命盘：${escapeHtml(selectedGuide.title)} · ${escapeHtml(selectedGuide.themeLabel || '观星样本')}，适合先按这份开局答卷补前两手资源与路线。</li>` : '<li>若还没有锁定精选命盘，先去观星台选一份高分答卷，再回这里对照补件顺序。</li>', '<li>若出现“误配告警”，优先纠偏场域，而不是继续硬抬当前章的随机收益。</li>', '</ul>'].join('');
  };
  collectionHubViewMethods.renderRunSlateShelf = function () {
    if (typeof document === 'undefined') return;
    const grid = document.getElementById('run-slate-shelf-grid');
    const detail = document.getElementById('run-slate-shelf-detail');
    const summary = document.getElementById('run-slate-shelf-summary');
    const guide = document.getElementById('run-slate-shelf-guide');
    const themeFilter = document.getElementById('run-slate-shelf-theme-filter');
    const chapterFilter = document.getElementById('run-slate-shelf-chapter-filter');
    const ratingFilter = document.getElementById('run-slate-shelf-rating-filter');
    if (!grid || !detail || !summary || !guide) return;
    const state = this.getCollectionHubState();
    const entries = this.getRunSlateShelfEntries();
    const activeTrainingFocus = typeof this.getObservatoryTrainingFocus === 'function' ? this.getObservatoryTrainingFocus() : null;
    const themeOptions = [{
      value: 'all',
      label: `全部主题 · ${entries.length}`
    }, ...Array.from(entries.reduce((map, entry) => {
      if (!entry.themeKey || map.has(entry.themeKey)) return map;
      map.set(entry.themeKey, {
        value: entry.themeKey,
        label: `${entry.themeLabel || entry.themeKey} · ${entries.filter(item => item.themeKey === entry.themeKey).length}`
      });
      return map;
    }, new Map()).values())];
    const chapterOptions = [{
      value: 'all',
      label: `全部章节 · ${entries.length}`
    }, ...Array.from(entries.reduce((map, entry) => {
      const key = String(entry.chapterIndex || '');
      if (!key || map.has(key)) return map;
      map.set(key, {
        value: key,
        label: `${entry.chapterName} · ${entries.filter(item => String(item.chapterIndex) === key).length}`
      });
      return map;
    }, new Map()).values())];
    const ratingOptions = [{
      value: 'all',
      label: `全部评级 · ${entries.length}`
    }, ...Array.from(entries.reduce((map, entry) => {
      const key = String(entry.ratingLabel || '').trim();
      if (!key || map.has(key)) return map;
      map.set(key, {
        value: key,
        label: `${key} · ${entries.filter(item => item.ratingLabel === key).length}`
      });
      return map;
    }, new Map()).values())];
    if (themeFilter) {
      themeFilter.innerHTML = themeOptions.map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('');
      themeFilter.value = themeOptions.some(option => option.value === state.slateTheme) ? state.slateTheme : 'all';
    }
    if (chapterFilter) {
      chapterFilter.innerHTML = chapterOptions.map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('');
      chapterFilter.value = chapterOptions.some(option => option.value === state.slateChapter) ? state.slateChapter : 'all';
    }
    if (ratingFilter) {
      ratingFilter.innerHTML = ratingOptions.map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('');
      ratingFilter.value = ratingOptions.some(option => option.value === state.slateRating) ? state.slateRating : 'all';
    }
    const filtered = entries.filter(entry => this.passesRunSlateShelfFilter(entry));
    const selected = filtered.find(entry => entry.id === this.selectedRunSlateId) || filtered[0] || null;
    this.selectedRunSlateId = selected?.id || '';
    grid.innerHTML = filtered.length > 0 ? filtered.map(entry => `
                <button type="button"
                    class="collection-card run-slate-card ${entry.id === this.selectedRunSlateId ? 'selected' : ''} tone-${escapeHtml(entry.ratingTone)}"
                    data-run-slate-card="true"
                    data-run-slate-action="select"
                    data-run-slate-id="${escapeHtml(entry.id)}"
                    data-run-slate-selected="${entry.id === this.selectedRunSlateId ? 'true' : 'false'}">
                    <div class="collection-card-top">
                        <span class="collection-card-icon">${escapeHtml(entry.endingIcon || '🧭')}</span>
                        <span class="collection-status-chip ${escapeHtml(entry.ratingTone)}">${escapeHtml(entry.ratingLabel)}</span>
                    </div>
                    <div class="collection-card-body">
                        <span class="collection-card-kicker">${escapeHtml(entry.themeLabel || '归卷档案')}</span>
                        <h4>${escapeHtml(`${entry.chapterName} · ${entry.endingName}`)}</h4>
                        <p>${escapeHtml(entry.highlightLine || entry.trainingAdvice || `${entry.branchName} · ${entry.score} 分`)}</p>
                    </div>
                    <div class="collection-card-tags">
                        <span class="collection-tag">评分 ${escapeHtml(entry.score)}</span>
                        ${entry.sourceTitle ? `<span class="collection-tag">${escapeHtml(entry.sourceTitle)}</span>` : `<span class="collection-tag">${escapeHtml(entry.branchName)}</span>`}
                        ${entry.trainingTags[0] ? `<span class="collection-tag">${escapeHtml(`主练·${entry.trainingTags[0]}`)}</span>` : ''}
                        ${entry.currentTraining ? '<span class="collection-tag emphasis">当前主练</span>' : ''}
                    </div>
                </button>
            `).join('') : '<div class="codex-empty-state">当前筛面下还没有匹配的归卷答卷，试着切回全部主题或先完成一章远征。</div>';
    summary.innerHTML = ['<span class="codex-side-kicker">书架总览</span>', '<h3>这轮都留下了什么</h3>', '<div class="codex-summary-grid two-cols">', `<div class="codex-summary-chip"><strong>${entries.length}</strong><span>已归卷答卷</span></div>`, `<div class="codex-summary-chip"><strong>${filtered.length}</strong><span>当前筛中</span></div>`, `<div class="codex-summary-chip"><strong>${entries.reduce((max, entry) => Math.max(max, entry.score), 0)}</strong><span>最高评分</span></div>`, `<div class="codex-summary-chip"><strong>${entries.filter(entry => entry.trainingReady).length}</strong><span>可回流主练</span></div>`, '</div>', '<ul class="codex-side-list compact">', activeTrainingFocus?.trainingAdvice ? `<li>当前主练：${escapeHtml(activeTrainingFocus.chapterName || '最近归卷')} · ${escapeHtml(activeTrainingFocus.trainingAdvice)}</li>` : '<li>当前还没有主练回流，可从任意一份归卷答卷里指定新的训练参考。</li>', selected ? `<li>选中答卷：${escapeHtml(selected.chapterName)} · ${escapeHtml(selected.ratingLabel)} · 记录于 ${escapeHtml(selected.timestampLabel)}</li>` : '<li>先完成一章远征，书架就会自动收进第一份章节答卷。</li>', selected?.bountyLine ? `<li>悬赏收官：${escapeHtml(selected.bountyLine)}</li>` : '', selected?.factionLine ? `<li>势力走向：${escapeHtml(selected.factionLine)}</li>` : '', selected?.nemesisName ? `<li>追猎结果：${escapeHtml(`${selected.nemesisName} · ${selected.nemesisStatusLabel || '待定'}`)}</li>` : '', '</ul>'].join('');
    guide.innerHTML = ['<span class="codex-side-kicker">使用建议</span>', '<h3>怎么把书架喂回主线</h3>', '<ul class="codex-side-list compact">', '<li>先按主题筛一遍，看自己最近是在补哪类题，不要把不同课题的答卷混着比。</li>', '<li>再按章节和评级缩小范围，优先复盘“高分但仍有偏题提醒”的卷子，这类最适合转成稳定主练。</li>', '<li>“设为当前训练参考”只会更新这轮主练，不会清空观星留痕或旧样本。</li>', '<li>“回观星复盘”会带着当前答卷的主练主题回到观察站，方便直接继续筛留痕。</li>', selected?.compareHint ? `<li>当前卷的对照抓手：${escapeHtml(selected.compareHint)}</li>` : '', '</ul>'].join('');
    if (!selected) {
      detail.innerHTML = '<div class="codex-empty-state">归卷书架当前为空，先打一章远征再回来复盘。</div>';
      return;
    }
    const canSetTraining = selected.trainingReady && typeof this.buildObservatoryTrainingFocusFromSlate === 'function' && typeof this.setObservatoryTrainingFocus === 'function';
    const canReviewInObservatory = canSetTraining && typeof this.showChallengeHub === 'function';
    detail.innerHTML = `
            <div class="collection-detail-shell">
                <section class="collection-detail-hero">
                    <div class="collection-detail-hero-main">
                        <div class="collection-detail-icon">${escapeHtml(selected.endingIcon || '🧭')}</div>
                        <div class="collection-detail-meta">
                            <span class="codex-side-kicker">章节答卷</span>
                            <h3>${escapeHtml(`${selected.chapterName} · ${selected.endingName}`)}</h3>
                            <p>${escapeHtml(selected.highlightLine || selected.trainingAdvice || '这份答卷已经归卷，可继续拿来做路线与训练复盘。')}</p>
                        </div>
                    </div>
                    <div class="detail-status-strip">
                        <span class="detail-status-chip ${escapeHtml(selected.ratingTone)}">${escapeHtml(selected.ratingLabel)}</span>
                        <span class="detail-status-chip">${escapeHtml(`评分 ${selected.score}`)}</span>
                        <span class="detail-status-chip">${escapeHtml(selected.themeLabel || selected.branchName)}</span>
                        ${selected.currentTraining ? '<span class="detail-status-chip ready">当前主练</span>' : ''}
                    </div>
                </section>
                <div class="collection-action-row">
                    <button type="button" class="collection-inline-btn"
                        data-run-slate-action="train-focus"
                        data-run-slate-train-focus="true"
                        data-run-slate-id="${escapeHtml(selected.id)}"
                        ${!canSetTraining || selected.currentTraining ? 'disabled' : ''}>${selected.currentTraining ? '当前训练参考' : '设为当前训练参考'}</button>
                    <button type="button" class="collection-inline-btn secondary"
                        data-run-slate-action="review-observatory"
                        data-run-slate-review-observatory="true"
                        data-run-slate-id="${escapeHtml(selected.id)}"
                        ${!canReviewInObservatory ? 'disabled' : ''}>回观星复盘</button>
                </div>
                <div class="collection-detail-grid">
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">主练建议</span>
                        <strong>${escapeHtml(selected.sourceTitle || selected.themeLabel || '章节回响')}</strong>
                        <p>${escapeHtml(selected.trainingAdvice || '当前这份答卷还没有生成训练建议，先去完成带训练提示的章节答卷。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">路线指引</span>
                        <p>${escapeHtml(selected.routeFocusLine || '这份归卷暂未留下路线指引，后续可在观星台继续补齐路线记录。')}</p>
                        ${selected.compareHint ? `<p class="collection-muted">${escapeHtml(`对照抓手：${selected.compareHint}`)}</p>` : ''}
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">章节留痕</span>
                        <p>${escapeHtml(selected.branchName)}</p>
                        <p class="collection-muted">${escapeHtml(selected.bountyLine || '本卷没有额外悬赏收官记录。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">势力与追猎</span>
                        <p>${escapeHtml(selected.factionLine || '本卷没有留下明显势力倾向。')}</p>
                        <p class="collection-muted">${escapeHtml(selected.nemesisName ? `${selected.nemesisName} · ${selected.nemesisStatusLabel || '待定'}${selected.nemesisVariantLabel ? ` · ${selected.nemesisVariantLabel}` : ''}` : '本卷没有留下额外宿敌追猎记录。')}</p>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">偏题与抓手</span>
                        <ul class="collection-detail-list">
                            ${(selected.goalHighlights.length > 0 ? selected.goalHighlights : ['当前卷没有额外抓手摘要，先看评分拆解里的路线记录。']).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                        </ul>
                    </section>
                    <section class="collection-detail-card">
                        <span class="detail-mini-label">评分拆解</span>
                        <ul class="collection-detail-list">
                            ${(selected.scoreBreakdown.length > 0 ? selected.scoreBreakdown : ['这份归卷还没有额外拆解条目。']).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                        </ul>
                    </section>
                </div>
                <section class="collection-detail-card">
                    <span class="detail-mini-label">答卷标签</span>
                    <div class="collection-card-tags">
                        ${(selected.tags.length > 0 ? selected.tags : ['归卷书架', selected.ratingLabel, selected.themeLabel || '未定课题']).filter(Boolean).map(tag => `<span class="collection-tag">${escapeHtml(tag)}</span>`).join('')}
                        ${selected.trainingTags.map(tag => `<span class="collection-tag emphasis">${escapeHtml(`主练·${tag}`)}</span>`).join('')}
                    </div>
                    ${selected.nemesisClueLine ? `<p class="collection-muted">${escapeHtml(`追猎线索：${selected.nemesisClueLine}`)}</p>` : ''}
                </section>
            </div>
        `;
  };
  collectionHubViewMethods.renderSanctumOverview = function () {
    if (typeof document === 'undefined') return;
    const roomGrid = document.getElementById('sanctum-room-grid');
    const researchList = document.getElementById('sanctum-research-list');
    const goalList = document.getElementById('sanctum-goal-list');
    const unlockFeed = document.getElementById('sanctum-unlock-feed');
    const summary = document.getElementById('sanctum-summary');
    const progressCard = document.getElementById('sanctum-progress');
    const guide = document.getElementById('sanctum-guide');
    if (!roomGrid || !researchList || !goalList || !unlockFeed || !summary || !progressCard || !guide) return;
    const data = this.getSanctumOverviewData();
    const selectedGuide = typeof this.getSelectedObservatoryExpeditionGuide === 'function' ? this.getSelectedObservatoryExpeditionGuide({
      silentSync: true
    }) : null;
    const agenda = data.agenda && typeof data.agenda === 'object' ? data.agenda : {};
    const activeAgenda = agenda.active && typeof agenda.active === 'object' ? agenda.active : null;
    const lastAgenda = agenda.lastResolved && typeof agenda.lastResolved === 'object' ? agenda.lastResolved : null;
    const seasonBoard = buildSeasonBoardOverviewModel(data.seasonBoard && typeof data.seasonBoard === 'object' ? data.seasonBoard : null);
    const seasonHonorShowcase = data.seasonHonorShowcase && typeof data.seasonHonorShowcase === 'object' ? data.seasonHonorShowcase : null;
    const lineage = data.lineage && typeof data.lineage === 'object' ? data.lineage : null;
    const aftereffects = data.aftereffects && typeof data.aftereffects === 'object' ? data.aftereffects : null;
    const primaryAftereffect = aftereffects?.primary || aftereffects?.records?.[0] || null;
    const heavenlyMandate = buildHeavenlyMandateOverviewModel(data.mandate && typeof data.mandate === 'object' ? data.mandate : null, data.heavenlyMandate && typeof data.heavenlyMandate === 'object' ? data.heavenlyMandate : null);
    const heavenlyMandateFocusTask = heavenlyMandate.focusTask && typeof heavenlyMandate.focusTask === 'object' ? heavenlyMandate.focusTask : heavenlyMandate.nextTask && typeof heavenlyMandate.nextTask === 'object' ? heavenlyMandate.nextTask : null;
    const heavenlyMandateFocusActionMeta = resolveSeasonBoardActionMeta(heavenlyMandateFocusTask?.anchorSection, 'sanctum');
    const seasonBoardLanes = Array.isArray(seasonBoard.lanes) ? seasonBoard.lanes : [];
    const seasonBoardLaneRewards = Array.isArray(seasonBoard.laneRewards) ? seasonBoard.laneRewards.filter(entry => entry && typeof entry === 'object') : [];
    const seasonBoardClaimableLaneRewards = seasonBoardLaneRewards.filter(entry => entry.claimable);
    const seasonSettlement = seasonBoard.settlement && typeof seasonBoard.settlement === 'object' ? seasonBoard.settlement : null;
    const seasonDebtPack = seasonBoard.debtPack && typeof seasonBoard.debtPack === 'object' ? seasonBoard.debtPack : null;
    const seasonFrontier = seasonBoard.frontier && typeof seasonBoard.frontier === 'object' ? seasonBoard.frontier : null;
    const seasonFrontierDecree = seasonFrontier?.decree && typeof seasonFrontier.decree === 'object' ? seasonFrontier.decree : null;
    const seasonFrontierChronicle = seasonFrontier?.chronicle && typeof seasonFrontier.chronicle === 'object' ? seasonFrontier.chronicle : null;
    const seasonFrontierChronicleArchive = seasonFrontier?.chronicleArchive && typeof seasonFrontier.chronicleArchive === 'object' ? seasonFrontier.chronicleArchive : null;
    const seasonFrontierChronicleArchiveEntries = Array.isArray(seasonFrontierChronicleArchive?.entries) ? seasonFrontierChronicleArchive.entries.filter(entry => entry && typeof entry === 'object').slice(0, 4) : [];
    const seasonFrontierChronicleArchiveLatest = seasonFrontierChronicleArchive?.latestEntry && typeof seasonFrontierChronicleArchive.latestEntry === 'object' ? seasonFrontierChronicleArchive.latestEntry : seasonFrontierChronicleArchiveEntries[0] || null;
    const seasonFrontierCouncil = seasonFrontier?.council && typeof seasonFrontier.council === 'object' ? seasonFrontier.council : null;
    const seasonFrontierResolution = seasonFrontier?.resolution && typeof seasonFrontier.resolution === 'object' ? seasonFrontier.resolution : null;
    const seasonChapterArc = seasonBoard.chapterArc && typeof seasonBoard.chapterArc === 'object' ? seasonBoard.chapterArc : null;
    const seasonChapterArcObjective = seasonChapterArc?.objective && typeof seasonChapterArc.objective === 'object' ? seasonChapterArc.objective : null;
    const seasonChapterArcPressureWindow = seasonChapterArc?.pressureWindow && typeof seasonChapterArc.pressureWindow === 'object' ? seasonChapterArc.pressureWindow : null;
    const seasonFrontierResolutionChoiceLabels = {
      hold_primary: '守主战线',
      rebalance_support: '副线补证',
      seal_dispute: '封存争议'
    };
    const seasonFrontierResolutionChoices = seasonFrontierResolution ? [{
      id: 'hold_primary',
      label: seasonFrontierResolutionChoiceLabels.hold_primary,
      note: `守住${seasonFrontierResolution.laneLabel || '主战线'}`
    }, {
      id: 'rebalance_support',
      label: seasonFrontierResolutionChoiceLabels.rebalance_support,
      note: `补证${seasonFrontierResolution.supportLaneLabel || '副战线'}`
    }, {
      id: 'seal_dispute',
      label: seasonFrontierResolutionChoiceLabels.seal_dispute,
      note: '封存争议'
    }] : [];
    const seasonFrontierResolutionSuggestedChoiceId = seasonFrontierResolutionChoiceLabels[seasonFrontierResolution?.suggestedChoiceId] ? seasonFrontierResolution.suggestedChoiceId : 'hold_primary';
    const seasonVerificationArchive = seasonBoard.verificationArchive && typeof seasonBoard.verificationArchive === 'object' ? seasonBoard.verificationArchive : null;
    const seasonVerificationArchiveAllEntries = Array.isArray(seasonVerificationArchive?.entries) ? seasonVerificationArchive.entries.filter(entry => entry && typeof entry === 'object') : [];
    const seasonVerificationArchiveEntries = seasonVerificationArchiveAllEntries.slice(0, 3);
    const seasonVerificationArchiveLatest = seasonVerificationArchive?.latestEntry && typeof seasonVerificationArchive.latestEntry === 'object' ? seasonVerificationArchive.latestEntry : seasonVerificationArchiveEntries[0] || null;
    const shouldSurfaceSeasonVerification = shouldSurfaceSeasonBoardVerification(seasonBoard, seasonSettlement);
    const seasonVerificationOrders = shouldSurfaceSeasonVerification && Array.isArray(seasonBoard.verificationOrders) ? seasonBoard.verificationOrders.filter(entry => entry && typeof entry === 'object') : [];
    const seasonVerificationOrderPair = getSeasonBoardVerificationOrderPair(seasonVerificationOrders);
    const primarySeasonVerification = seasonVerificationOrderPair.primary;
    const seasonChapterArcFollowTask = seasonChapterArc?.available && seasonBoard?.nextTask?.id ? seasonBoard.nextTask : null;
    const seasonChapterArcClosed = !!(seasonChapterArc && Number(seasonChapterArc.sealedWeeks || 0) >= Number(seasonChapterArc.targetWeeks || 3));
    const seasonChapterArcFollowLabel = seasonChapterArc?.rescueWindow?.open ? '按本周主线救火' : seasonChapterArcClosed ? '按本周主线复盘' : '跟进本周主线';
    const seasonChapterArcFollowLine = seasonChapterArcFollowTask ? `章程不另开任务，当前仍跟随「${seasonChapterArcFollowTask.label || seasonChapterArcFollowTask.id || '本周季盘行动'}」。` : '';
    const seasonChapterArcObjectiveLine = seasonChapterArcObjective ? [seasonChapterArcObjective.summaryLine || '', seasonChapterArcObjective.goalLine || '', seasonChapterArcObjective.reasonLine || ''].filter(Boolean).join(' · ') : '';
    const seasonChapterArcPressureLine = seasonChapterArcPressureWindow ? [seasonChapterArcPressureWindow.reasonLine || seasonChapterArcPressureWindow.shortLine || '', seasonChapterArcPressureWindow.guideLine || ''].filter(Boolean).join(' · ') : '';
    const heavenlyMandateBoard = Array.isArray(heavenlyMandate.lanes) ? heavenlyMandate.lanes : [];
    const seasonHonorSummaryMarkup = seasonHonorShowcase ? `<p class="collection-muted"
        data-season-honor-showcase="true"
        data-season-honor-showcase-report="pvp-live-season-honor-showcase-v1"
        data-season-honor-showcase-impact="cosmetic_only"
        data-season-honor-showcase-power="none"
        data-season-honor-showcase-visibility="self_only_ranked_economy">${escapeHtml(`赛季荣誉陈列：${seasonHonorShowcase.summaryLine || '正式论道外观收藏已同步'} · ${seasonHonorShowcase.recordLine || `本季 ${seasonHonorShowcase.gamesPlayed || 0} 场`}`)}</p>` : '';
    const seasonHonorUnlockedChipMarkup = seasonHonorShowcase ? `<div class="codex-summary-chip"
        data-season-honor-showcase-chip="unlocked"
        data-season-honor-showcase-report="pvp-live-season-honor-showcase-v1"><strong>${escapeHtml(`${seasonHonorShowcase.totalUnlocked || 0}/${seasonHonorShowcase.totalRewards || 0}`)}</strong><span>赛季荣誉</span></div>` : '';
    const seasonHonorNextChipMarkup = seasonHonorShowcase?.nextReward ? `<div class="codex-summary-chip"
        data-season-honor-showcase-chip="next"><strong>${escapeHtml(seasonHonorShowcase.nextReward.remainingGames > 0 ? `${seasonHonorShowcase.nextReward.remainingGames} 场` : '已达成')}</strong><span>${escapeHtml(seasonHonorShowcase.nextReward.rewardName || '下一档荣誉')}</span></div>` : '';
    const seasonHonorBoardMarkup = seasonHonorShowcase ? `<div class="collection-detail-grid" data-season-honor-showcase-board="true">
                    <section class="collection-detail-card"
                        data-season-honor-showcase-card="true"
                        data-season-honor-showcase-report="pvp-live-season-honor-showcase-v1"
                        data-season-honor-showcase-impact="cosmetic_only"
                        data-season-honor-showcase-power="none"
                        data-season-honor-showcase-visibility="self_only_ranked_economy">
                        <span class="detail-mini-label">${escapeHtml(`${seasonHonorShowcase.seasonName || '开天赛季'} · 正式论道`)}</span>
                        <strong>${escapeHtml(seasonHonorShowcase.latestReward?.rewardName || '赛季荣誉陈列')}</strong>
                        <p>${escapeHtml(seasonHonorShowcase.progressLine || '完成正式论道后，赛季荣誉会自动入库。')}</p>
                        <ul class="collection-detail-list compact">
                            <li>${escapeHtml(seasonHonorShowcase.summaryLine || '本季荣誉陈列尚未点亮。')}</li>
                            <li>${escapeHtml(seasonHonorShowcase.nextReward?.label || '当前最高档荣誉目标已达成。')}</li>
                            <li>${escapeHtml(seasonHonorShowcase.visibilityLine || '仅本人洞府只读可见，不进入公开回放或审计回放。')}</li>
                            <li>${escapeHtml(seasonHonorShowcase.boundary || '赛季荣誉陈列只展示正式论道外观收藏，不授予卡牌、属性、资源、起手、匹配或战斗效果。')}</li>
                        </ul>
                        <div class="collection-action-row">
                            <button type="button" class="collection-inline-btn secondary"
                                data-season-honor-showcase-cta="true"
                                data-collection-action="show-screen"
                                data-screen-id="pvp-screen">${escapeHtml(seasonHonorShowcase.ctaLabel || '继续正式论道')}</button>
                        </div>
                    </section>
                </div>` : '';
    const resolveResearchAction = research => {
      if (research.actionType === 'agenda_activate') {
        return {
          label: research.buttonLabel || '立为本轮议程',
          disabled: !!research.disabled,
          extraAttrs: `data-sanctum-agenda-activate="true" data-sanctum-agenda-id="${escapeHtml(research.agendaId || research.actionValue || '')}"`
        };
      }
      if (research.actionType === 'agenda_decision') {
        return {
          label: research.buttonLabel || '采用处置',
          disabled: !!research.disabled,
          extraAttrs: `data-sanctum-agenda-decision="true" data-sanctum-agenda-id="${escapeHtml(research.agendaId || '')}" data-sanctum-agenda-decision-id="${escapeHtml(research.actionValue || '')}"`
        };
      }
      if (research.actionType === 'agenda_contract') {
        return {
          label: research.buttonLabel || '立契锁线',
          disabled: !!research.disabled,
          extraAttrs: `data-sanctum-agenda-contract="true" data-sanctum-agenda-id="${escapeHtml(research.agendaId || '')}" data-sanctum-agenda-contract-id="${escapeHtml(research.actionValue || '')}"`
        };
      }
      if (research.actionType === 'treasure') {
        return {
          label: research.buttonLabel || '查看成果',
          disabled: false,
          extraAttrs: 'data-collection-action="show-treasure-compendium"'
        };
      }
      if (research.actionType === 'challenge') {
        return {
          label: research.buttonLabel || '查看成果',
          disabled: false,
          extraAttrs: `data-collection-action="show-challenge-hub" data-challenge-mode="${escapeHtml(research.actionValue || 'daily')}"`
        };
      }
      if (research.actionType === 'screen') {
        return {
          label: research.buttonLabel || '前往查看',
          disabled: false,
          extraAttrs: `data-collection-action="show-screen" data-screen-id="${escapeHtml(research.actionValue || 'map-screen')}"`
        };
      }
      if (research.actionType === 'season_board_lane_reward') {
        return {
          label: research.buttonLabel || (research.ready ? '领取结题赏' : '查看结题赏'),
          disabled: !!research.disabled || !research.ready,
          extraAttrs: `data-season-board-lane-reward-claim="true" data-season-board-lane-reward-lane-id="${escapeHtml(research.actionValue || research.laneId || '')}"`
        };
      }
      return {
        label: research.buttonLabel || (research.ready ? '查看成果' : '查看线索'),
        disabled: false,
        extraAttrs: `data-collection-action="switch-section" data-collection-section="${escapeHtml(research.section || research.actionValue || 'builds')}"`
      };
    };
    roomGrid.innerHTML = data.rooms.map(room => `
            <article class="sanctum-room-card">
                <div class="sanctum-room-top">
                    <span class="sanctum-room-icon">${escapeHtml(room.icon)}</span>
                    <div>
                        <h4>${escapeHtml(room.name)}</h4>
                        <p>${escapeHtml(room.focus)}</p>
                    </div>
                </div>
                <p class="collection-muted">${escapeHtml(room.note)}</p>
                <button type="button" class="collection-inline-btn"
                    data-collection-action="${room.actionType === 'treasure' ? 'show-treasure-compendium' : room.actionType === 'challenge' ? 'show-challenge-hub' : 'switch-section'}"
                    ${room.actionType === 'challenge' ? `data-challenge-mode="${escapeHtml(room.actionValue || 'daily')}"` : room.actionType === 'treasure' ? '' : `data-collection-section="${escapeHtml(room.actionValue)}"`}
                    >${escapeHtml(room.actionLabel)}</button>
            </article>
        `).join('');
    researchList.innerHTML = data.researches.map(research => {
      const action = resolveResearchAction(research);
      const isSeasonBoardResearch = !!research.isSeasonBoardResearch || /^season_board/.test(String(research.id || ''));
      return `
            <article class="sanctum-research-item ${escapeHtml(research.toneClass || (research.ready ? 'ready' : 'tracking'))}"
                ${research.isAgenda ? `data-sanctum-agenda-card="true" data-sanctum-agenda-id="${escapeHtml(research.agendaId || '')}" data-sanctum-agenda-state="${escapeHtml(research.agendaState || '')}"` : ''}
                ${isSeasonBoardResearch ? `data-season-board-research="true" data-season-board-research-id="${escapeHtml(research.id || '')}" data-season-board-research-source="${escapeHtml(research.source || '')}" data-season-board-research-source-id="${escapeHtml(research.sourceId || '')}" data-season-board-research-task-source="${escapeHtml(research.taskSource || '')}" data-season-board-research-task-source-id="${escapeHtml(research.taskSourceId || '')}" data-season-board-research-task-id="${escapeHtml(research.taskId || '')}" data-season-board-research-lane-id="${escapeHtml(research.laneId || '')}"` : ''}>
                <div class="sanctum-research-meta">
                    <strong>${escapeHtml(research.name)}</strong>
                    <span>${escapeHtml(research.room)} · ${escapeHtml(research.progressLabel || '进度')} ${escapeHtml(research.progressText)}</span>
                </div>
                <p>${escapeHtml(research.reward)}</p>
                ${research.noteLine ? `<p class="collection-muted">${escapeHtml(research.noteLine)}</p>` : ''}
                <button type="button" class="collection-inline-btn"
                    ${isSeasonBoardResearch ? 'data-season-board-research-action="true"' : ''}
                    ${action.disabled ? 'disabled' : ''}
                    ${action.extraAttrs}
                    >${escapeHtml(action.label)}</button>
            </article>
        `;
    }).join('');
    goalList.innerHTML = data.goals.length > 0 ? data.goals.map(goal => {
      const isHeavenlyMandateGoal = !!goal.isHeavenlyMandate || /^heavenly_mandate/.test(String(goal.id || ''));
      const isSeasonBoardGoal = !!goal.isSeasonBoardGoal || /^season_board/.test(String(goal.id || ''));
      return `
                <article class="sanctum-goal-item"
                    ${isHeavenlyMandateGoal ? `data-heavenly-mandate-goal="true" data-heavenly-mandate-week="${escapeHtml(goal.weekTag || heavenlyMandate.weekTag || '')}" data-heavenly-mandate-directive="${escapeHtml(goal.directiveName || heavenlyMandate.directiveName || '')}"` : ''}
                    ${isSeasonBoardGoal ? `data-season-board-goal="true" data-season-board-goal-id="${escapeHtml(goal.id || '')}" data-season-board-goal-source="${escapeHtml(goal.source || '')}" data-season-board-goal-source-id="${escapeHtml(goal.sourceId || '')}" data-season-board-goal-task-source="${escapeHtml(goal.taskSource || '')}" data-season-board-goal-task-source-id="${escapeHtml(goal.taskSourceId || '')}" data-season-board-goal-task-id="${escapeHtml(goal.taskId || '')}" data-season-board-goal-lane-id="${escapeHtml(goal.laneId || '')}"` : ''}>
                    <div class="sanctum-goal-top">
                        <span class="sanctum-goal-icon">${escapeHtml(goal.icon || '🎯')}</span>
                        <div>
                            <strong>${escapeHtml(goal.title)}</strong>
                            <p>${escapeHtml(goal.note)}</p>
                        </div>
                    </div>
                    <button type="button" class="collection-inline-btn"
                        ${isHeavenlyMandateGoal ? 'data-heavenly-mandate-action="true"' : ''}
                        ${isSeasonBoardGoal ? 'data-season-board-action="true"' : ''}
                        ${goal.action === 'season_board_lane_reward' ? `data-season-board-lane-reward-claim="true" data-season-board-lane-reward-lane-id="${escapeHtml(goal.laneId || goal.value || '')}" data-season-board-lane-reward-claimable="true"` : ''}
                        ${isHeavenlyMandateGoal && goal.followTaskId ? `data-collection-action="follow-heavenly-mandate-task" data-heavenly-mandate-task-id="${escapeHtml(goal.followTaskId)}" data-heavenly-mandate-task-anchor-section="${escapeHtml(goal.followTaskAnchorSection || '')}" data-heavenly-mandate-task-action-type="${escapeHtml(goal.followTaskActionType || '')}" data-heavenly-mandate-task-action-value="${escapeHtml(goal.followTaskActionValue || '')}"` : goal.action === 'claim' ? `data-collection-action="claim-achievement" data-achievement-id="${escapeHtml(goal.id)}"` : goal.action === 'treasure' ? 'data-collection-action="show-treasure-compendium"' : goal.action === 'challenge' ? `data-collection-action="show-challenge-hub" data-challenge-mode="${escapeHtml(goal.value || 'global')}"` : goal.action === 'screen' ? `data-collection-action="show-screen" data-screen-id="${escapeHtml(goal.value || 'map-screen')}"` : goal.action === 'season_board_lane_reward' ? '' : `data-collection-action="switch-section" data-collection-section="${escapeHtml(goal.value || 'builds')}"`}
                        ${goal.disabled ? 'disabled' : ''}
                        >${goal.action === 'claim' ? '领取奖励' : escapeHtml(goal.buttonLabel || '前往查看')}</button>
                </article>
            `;
    }).join('') : '<div class="codex-empty-state">当前没有待领取目标，可以继续推进章节、法则或灵契研究。</div>';
    unlockFeed.innerHTML = data.recentUnlocks.length > 0 ? data.recentUnlocks.map(entry => `
                <article class="unlock-feed-item">
                    <div class="unlock-feed-main">
                        <span class="unlock-feed-icon">${escapeHtml(entry.icon || '✦')}</span>
                        <div>
                            <strong>${escapeHtml(entry.name)}</strong>
                            <p>${escapeHtml(entry.note || '已更新藏经阁记录')}</p>
                        </div>
                    </div>
                    <span class="unlock-feed-time">${escapeHtml(this.formatCollectionTimestamp(entry.timestamp))}</span>
                </article>
            `).join('') : '<div class="codex-empty-state">近期还没有新的藏经阁记录，去打一局或补一条研究线索吧。</div>';
    summary.innerHTML = ['<span class="codex-side-kicker">洞府概览</span>', '<h3>局外中枢进度</h3>', activeAgenda ? `<p data-sanctum-agenda-summary="true">${escapeHtml(`当前议程：${activeAgenda.name} · ${activeAgenda.progress}/${activeAgenda.target}${activeAgenda.phaseLabel ? ` · ${activeAgenda.phaseLabel}` : ''}`)}</p>` : lastAgenda ? `<p data-sanctum-agenda-summary="true">${escapeHtml(`最近结题：${lastAgenda.name} · ${lastAgenda.outcomeLabel || '研究留痕'}`)}</p>` : '<p data-sanctum-agenda-summary="true">当前还没有立下洞府议程，可先从归卷书架挑一份答卷作为本轮承诺。</p>', activeAgenda ? `<p class="collection-muted">${escapeHtml(activeAgenda.selectedContractLabel ? `已立契约：${activeAgenda.selectedContractLabel} · ${activeAgenda.selectedContractLine || activeAgenda.phaseLine || activeAgenda.focusNodeLine || ''}` : activeAgenda.selectedDecisionLabel ? `已选处置：${activeAgenda.selectedDecisionLabel} · ${activeAgenda.selectedDecisionLine || activeAgenda.phaseLine || activeAgenda.focusNodeLine || ''}` : activeAgenda.phaseLine || activeAgenda.focusNodeLine || activeAgenda.summaryLine || '')}</p>` : lastAgenda && (lastAgenda.recoveryLine || lastAgenda.grantedLine || lastAgenda.reasonLine || lastAgenda.summaryLine) ? `<p class="collection-muted">${escapeHtml(lastAgenda.recoveryLine || lastAgenda.grantedLine || lastAgenda.reasonLine || lastAgenda.summaryLine)}</p>` : '', heavenlyMandate.available ? `<p data-heavenly-mandate-summary="true" data-heavenly-mandate-week="${escapeHtml(heavenlyMandate.weekTag || '')}" data-heavenly-mandate-directive="${escapeHtml(heavenlyMandate.directiveName || '')}">${escapeHtml(heavenlyMandate.summaryLine || '天道敕令待启封')}</p>` : '', heavenlyMandate.detailLine ? `<p class="collection-muted" data-heavenly-mandate-detail="true">${escapeHtml(heavenlyMandate.detailLine)}</p>` : '', seasonBoard.available ? `<p data-season-board-summary="true">${escapeHtml(seasonBoard.summaryLine || '赛季天道盘待同步')}</p>` : '', seasonHonorSummaryMarkup, seasonChapterArc?.available ? `<p class="collection-muted" data-season-board-chapter-arc="true">${escapeHtml(seasonChapterArc.summaryLine || seasonChapterArc.statusLine || '章节弧线待同步')}</p>` : '', seasonChapterArcObjective?.available ? `<p class="collection-muted" data-season-board-chapter-arc-objective="true">${escapeHtml(seasonChapterArcObjectiveLine || seasonChapterArcObjective.shortLine || '章目标待同步')}</p>` : '', seasonChapterArc?.available && seasonChapterArc.feedbackLine ? `<p class="collection-muted" data-season-board-chapter-arc-feedback="true">${escapeHtml(seasonChapterArc.feedbackLine)}</p>` : '', seasonBoard.detailLine ? `<p class="collection-muted" data-season-board-detail="true">${escapeHtml(seasonBoard.detailLine)}</p>` : '', seasonFrontier ? `<p class="collection-muted" data-season-board-frontier="true" data-season-board-frontier-id="${escapeHtml(seasonFrontier.primaryFrontId || '')}" data-season-board-frontier-pressure="${escapeHtml(seasonFrontier.statusId || '')}">${escapeHtml(seasonFrontier.summaryLine || `诸界战线：${seasonFrontier.primaryFrontLabel || '主战线'} · ${seasonFrontier.pressureLabel || seasonFrontier.statusLabel || '稳态'}`)}</p>` : '', seasonFrontierDecree ? `<p class="collection-muted" data-season-board-frontier-decree="true" data-season-board-frontier-decree-id="${escapeHtml(seasonFrontierDecree.id || '')}" data-season-board-frontier-decree-lane-id="${escapeHtml(seasonFrontierDecree.laneId || '')}">${escapeHtml([seasonFrontierDecree.summaryLine || seasonFrontierDecree.title || '', seasonFrontierDecree.constraintLine || ''].filter(Boolean).join(' · '))}</p>` : '', seasonFrontierChronicle ? `<p class="collection-muted" data-season-board-frontier-chronicle="true" data-season-board-frontier-chronicle-id="${escapeHtml(seasonFrontierChronicle.id || '')}" data-season-board-frontier-chronicle-lane-id="${escapeHtml(seasonFrontierChronicle.laneId || '')}">${escapeHtml([seasonFrontierChronicle.summaryLine || seasonFrontierChronicle.title || '', seasonFrontierChronicle.progressLine || ''].filter(Boolean).join(' · '))}</p>` : '', seasonFrontierChronicleArchive ? `<p class="collection-muted" data-season-board-frontier-chronicle-archive="true" data-season-board-frontier-chronicle-archive-id="${escapeHtml(seasonFrontierChronicleArchive.id || '')}" data-season-board-frontier-chronicle-archive-total="${escapeHtml(String(seasonFrontierChronicleArchive.totalRecords || 0))}">${escapeHtml([seasonFrontierChronicleArchive.summaryLine || '', seasonFrontierChronicleArchive.detailLine || ''].filter(Boolean).join(' · '))}</p>` : '', seasonFrontierCouncil ? `<p class="collection-muted" data-season-board-frontier-council="true" data-season-board-frontier-council-id="${escapeHtml(seasonFrontierCouncil.id || '')}" data-season-board-frontier-council-lane-id="${escapeHtml(seasonFrontierCouncil.laneId || '')}">${escapeHtml([seasonFrontierCouncil.summaryLine || seasonFrontierCouncil.title || '', seasonFrontierCouncil.verdictLine || ''].filter(Boolean).join(' · '))}</p>` : '', seasonFrontierResolution ? `<p class="collection-muted" data-season-board-frontier-resolution="true" data-season-board-frontier-resolution-id="${escapeHtml(seasonFrontierResolution.id || '')}" data-season-board-frontier-resolution-submitted="${seasonFrontierResolution.submitted ? 'true' : 'false'}" data-season-board-frontier-resolution-choice-id="${escapeHtml(seasonFrontierResolution.choiceId || seasonFrontierResolution.suggestedChoiceId || '')}">${escapeHtml([seasonFrontierResolution.summaryLine || '', seasonFrontierResolution.submitted ? seasonFrontierResolution.chronicleSealLine || '' : `建议：${seasonFrontierResolution.suggestedChoiceLabel || seasonFrontierResolutionChoiceLabels[seasonFrontierResolutionSuggestedChoiceId] || '守主战线'}`].filter(Boolean).join(' · '))}</p>` : '', seasonSettlement ? `<p class="collection-muted" data-season-board-settlement="true">${escapeHtml(`季押卷：${seasonSettlement.outcomeLabel || '待押卷'}${seasonSettlement.summaryLine ? ` · ${seasonSettlement.summaryLine}` : ''}`)}</p>` : '', seasonDebtPack ? `<p class="collection-muted" data-season-board-debt="true">${escapeHtml(`债账：${seasonDebtPack.summaryLine || seasonDebtPack.guideLine || seasonDebtPack.progressText || '待清账'}`)}</p>` : '', primarySeasonVerification ? `<p class="collection-muted" data-season-board-verification="true">${escapeHtml(`结业验证：${primarySeasonVerification.summaryLine || primarySeasonVerification.hintLine || primarySeasonVerification.statusLine || primarySeasonVerification.label || '待验证'}`)}</p>` : '', lineage?.available ? `<p data-fate-lineage-summary="true">${escapeHtml(lineage.summaryLine || '命盘谱系待同步')}</p>` : '', lineage?.detailLine ? `<p class="collection-muted" data-fate-lineage-detail="true">${escapeHtml(lineage.detailLine)}</p>` : '', aftereffects?.summaryLine ? `<p data-fate-aftereffect-summary="true">${escapeHtml(aftereffects.summaryLine)}</p>` : '', aftereffects?.detailLine ? `<p class="collection-muted" data-fate-aftereffect-detail="true">${escapeHtml(aftereffects.detailLine)}</p>` : '', '<div class="codex-summary-grid two-cols">', `${activeAgenda ? `<div class="codex-summary-chip"><strong>${escapeHtml(`${activeAgenda.progress}/${activeAgenda.target}`)}</strong><span>当前议程</span></div>` : ''}`, `${heavenlyMandate.available ? `<div class="codex-summary-chip" data-heavenly-mandate-chip="directive" data-heavenly-mandate-theme="true"><strong>${escapeHtml(heavenlyMandate.directiveName || '待启敕令')}</strong><span>天道敕令</span></div>` : ''}`, `${heavenlyMandate.available ? `<div class="codex-summary-chip" data-heavenly-mandate-chip="week"><strong>${escapeHtml(heavenlyMandate.weekLabel || heavenlyMandate.weekTag || '本周轮转')}</strong><span>当前周签</span></div>` : ''}`, `${heavenlyMandate.available ? `<div class="codex-summary-chip" data-heavenly-mandate-chip="progress" data-heavenly-mandate-progress="true"><strong>${escapeHtml(heavenlyMandate.progressText || '待同步')}</strong><span>周进度</span></div>` : ''}`, `${seasonBoard.available ? `<div class="codex-summary-chip" data-season-board-chip="phase"><strong>${escapeHtml(seasonBoard.phaseLabel || '采样期')}</strong><span>季盘阶段</span></div>` : ''}`, `${seasonBoard.available ? `<div class="codex-summary-chip" data-season-board-chip="theme"><strong>${escapeHtml(seasonBoard.themeLabel || '本周主轴')}</strong><span>赛季主轴</span></div>` : ''}`, `${seasonBoard.available ? `<div class="codex-summary-chip" data-season-board-chip="status"><strong>${escapeHtml(seasonBoard.progressText || '待同步')}</strong><span>季盘进度</span></div>` : ''}`, seasonHonorUnlockedChipMarkup, seasonHonorNextChipMarkup, `${seasonChapterArc?.available ? `<div class="codex-summary-chip" data-season-board-chip="chapter-arc"><strong>${escapeHtml(seasonChapterArc.arcLabel || seasonChapterArc.chapterLabel || '章节弧线')}</strong><span>${escapeHtml(seasonChapterArc.weekSlot || seasonChapterArc.windowLabel || seasonChapterArc.progressText || '本周窗口')}</span></div>` : ''}`, `${seasonChapterArcPressureWindow?.available ? `<div class="codex-summary-chip" data-season-board-chip="chapter-arc-pressure"><strong>${escapeHtml(seasonChapterArcPressureWindow.statusLabel || '章势压强')}</strong><span>${escapeHtml(`章势 · ${seasonChapterArcPressureWindow.shortLine || seasonChapterArcPressureWindow.reasonLine || '待同步'}`)}</span></div>` : ''}`, `${seasonChapterArcObjective?.available ? `<div class="codex-summary-chip" data-season-board-chip="chapter-arc-objective"><strong>${escapeHtml(seasonChapterArcObjective.statusLabel || seasonChapterArcObjective.label || '章目标')}</strong><span>${escapeHtml(`章目标 · ${seasonChapterArcObjective.focusLaneLabel || '经营目标'}`)}</span></div>` : ''}`, `${seasonFrontier ? `<div class="codex-summary-chip" data-season-board-chip="frontier" data-season-board-frontier-chip="true"><strong>${escapeHtml(seasonFrontier.primaryFrontShortLabel || seasonFrontier.primaryFrontLabel || '主战线')}</strong><span>${escapeHtml(seasonFrontier.pressureLabel || seasonFrontier.statusLabel || '战线态势')}</span></div>` : ''}`, `${seasonFrontierDecree ? `<div class="codex-summary-chip" data-season-board-chip="frontier-decree" data-season-board-frontier-decree-chip="true"><strong>${escapeHtml(seasonFrontierDecree.laneLabel || seasonFrontier.primaryFrontShortLabel || '主战线')}</strong><span>${escapeHtml(`法旨 · ${seasonFrontierDecree.toneLabel || '本周'}`)}</span></div>` : ''}`, `${seasonFrontierChronicle ? `<div class="codex-summary-chip" data-season-board-chip="frontier-chronicle" data-season-board-frontier-chronicle-chip="true"><strong>${escapeHtml(seasonFrontierChronicle.laneLabel || seasonFrontier.primaryFrontShortLabel || '主战线')}</strong><span>${escapeHtml(`史卷 · ${seasonFrontierChronicle.phaseLabel || '本周'}`)}</span></div>` : ''}`, `${seasonFrontierChronicleArchive ? `<div class="codex-summary-chip" data-season-board-chip="frontier-chronicle-archive" data-season-board-frontier-chronicle-archive-chip="true"><strong>${escapeHtml(seasonFrontierChronicleArchive.dominantStanceLabel || seasonFrontierChronicleArchiveLatest?.stanceLabel || '待沉淀')}</strong><span>${escapeHtml(seasonFrontierChronicleArchive.progressText || `史卷 ${seasonFrontierChronicleArchive.totalRecords || 0} 条`)}</span></div>` : ''}`, `${seasonFrontierCouncil ? `<div class="codex-summary-chip" data-season-board-chip="frontier-council" data-season-board-frontier-council-chip="true"><strong>${escapeHtml(seasonFrontierCouncil.laneLabel || seasonFrontier.primaryFrontShortLabel || '主战线')}</strong><span>${escapeHtml(`会审 · ${seasonFrontierCouncil.phaseLabel || '本周'}`)}</span></div>` : ''}`, `${seasonFrontierResolution ? `<div class="codex-summary-chip" data-season-board-chip="frontier-resolution" data-season-board-frontier-resolution-chip="true"><strong>${escapeHtml(seasonFrontierResolution.submitted ? seasonFrontierResolution.choiceLabel || '已封记' : seasonFrontierResolution.suggestedChoiceLabel || seasonFrontierResolutionChoiceLabels[seasonFrontierResolutionSuggestedChoiceId] || '待裁记')}</strong><span>${escapeHtml(seasonFrontierResolution.submitted ? '裁记已封' : '会审裁记')}</span></div>` : ''}`, `${seasonBoardLaneRewards.length > 0 ? `<div class="codex-summary-chip" data-season-board-chip="lane-reward"><strong>${escapeHtml(`${seasonBoardClaimableLaneRewards.length}/${seasonBoardLaneRewards.length}`)}</strong><span>分线结题赏</span></div>` : ''}`, `${seasonSettlement ? `<div class="codex-summary-chip" data-season-board-chip="settlement"><strong>${escapeHtml(seasonSettlement.outcomeLabel || '待押卷')}</strong><span>季押卷</span></div>` : ''}`, `${seasonDebtPack ? `<div class="codex-summary-chip" data-season-board-chip="debt"><strong>${escapeHtml(seasonDebtPack.progressText || seasonDebtPack.settleWindowText || seasonDebtPack.debtThemeLabel || '待清账')}</strong><span>债账窗口</span></div>` : ''}`, `${primarySeasonVerification ? `<div class="codex-summary-chip" data-season-board-chip="verification"><strong>${escapeHtml(primarySeasonVerification.label || '待验证')}</strong><span>结业验证</span></div>` : ''}`, `${lineage?.available ? `<div class="codex-summary-chip" data-fate-lineage-chip="style"><strong>${escapeHtml(lineage.styleTrack?.dominantLabel || '待沉淀')}</strong><span>主修流派</span></div>` : ''}`, `${lineage?.available ? `<div class="codex-summary-chip" data-fate-lineage-chip="research"><strong>${escapeHtml(lineage.researchTrack?.dominantLabel || '待结题')}</strong><span>研究倾向</span></div>` : ''}`, `${lineage?.frontierTrack ? `<div class="codex-summary-chip" data-fate-lineage-chip="frontier"><strong>${escapeHtml(lineage.frontierTrack.dominantLabel || '待封记')}</strong><span>会审风格</span></div>` : ''}`, `${primaryAftereffect?.templateLabel ? `<div class="codex-summary-chip" data-fate-aftereffect-chip="template"><strong>${escapeHtml(primaryAftereffect.templateLabel || '跨章偏置')}</strong><span>界痕类型</span></div>` : ''}`, `${primaryAftereffect?.statusLabel ? `<div class="codex-summary-chip" data-fate-aftereffect-chip="status"><strong>${escapeHtml(primaryAftereffect.statusLabel || '待生效')}</strong><span>当前状态</span></div>` : ''}`, `<div class="codex-summary-chip"><strong>${data.progress.sanctumAgendaCompleted || 0}</strong><span>议程结题</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.sanctumAgendaFailed || 0}</strong><span>未成研究</span></div>`, `<div class="codex-summary-chip"><strong>${data.rooms.length}</strong><span>房间总览</span></div>`, `<div class="codex-summary-chip"><strong>${data.researches.filter(item => item.ready).length}</strong><span>已满足研究</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.clearedChapters}</strong><span>已贯通章节</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.clearedBossMemories || 0}</strong><span>记忆战留痕</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.completedRunPaths || 0}</strong><span>命途战录</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.runPathBossSampleCount || 0}</strong><span>样本对照</span></div>`, `${data.progress.runSlateArchives !== undefined ? `<div class="codex-summary-chip"><strong>${data.progress.runSlateArchives || 0}</strong><span>归卷书架</span></div>` : ''}`, `<div class="codex-summary-chip"><strong>${data.progress.forgeActiveWorkshops || 0}</strong><span>炼器铭刻</span></div>`, `<div class="codex-summary-chip"><strong>${data.progress.forgeFullSets || 0}</strong><span>三段套装</span></div>`, `${data.progress.observatoryTraces !== undefined ? `<div class="codex-summary-chip"><strong>${data.progress.observatoryTraces || 0}</strong><span>观星留痕</span></div>` : ''}`, `<div class="codex-summary-chip"><strong>${data.progress.unclaimedAchievements}</strong><span>可领取目标</span></div>`, '</div>', seasonHonorBoardMarkup, seasonBoard.available ? `<div class="collection-detail-grid"
                    data-season-board-board="true"
                    data-season-board-week="${escapeHtml(seasonBoard.weekTag || '')}"
                    data-season-board-theme="${escapeHtml(seasonBoard.themeLabel || '')}"
                    data-season-board-progress-value="${escapeHtml(seasonBoard.progressText || '待同步')}">
                    <section class="collection-detail-card" data-season-board-overview="true">
                        <span class="detail-mini-label">${escapeHtml(`${seasonBoard.phaseIcon || seasonBoard.icon || '🜂'} ${seasonBoard.title || '赛季天道盘'}`)}</span>
                        <strong>${escapeHtml(seasonBoard.themeLabel || '本周主轴')}</strong>
                        <p data-season-board-progress-row="true">${escapeHtml(`${seasonBoard.weekLabel || seasonBoard.weekTag || '本周轮转'} · ${seasonBoard.phaseLabel || '采样期'} · ${seasonBoard.progressText || '待同步'}`)}</p>
                        ${seasonBoard.statusLine ? `<p class="collection-muted">${escapeHtml(seasonBoard.statusLine)}</p>` : ''}
                        ${seasonChapterArc?.available ? `
                        <div
                            data-season-board-chapter-arc-card="true"
                            data-season-board-chapter-arc-open="${seasonChapterArc?.rescueWindow?.open ? 'true' : 'false'}"
                            data-season-board-chapter-arc-pressure-open="${seasonChapterArcPressureWindow?.open ? 'true' : 'false'}"
                            data-season-board-chapter-arc-pressure-status="${escapeHtml(seasonChapterArcPressureWindow?.statusId || '')}">
                                <p class="collection-muted">${escapeHtml(seasonChapterArc.summaryLine || '章节弧线待同步')}</p>
                                ${seasonChapterArcPressureLine ? `<p class="collection-muted" data-season-board-chapter-arc-pressure="true">${escapeHtml(seasonChapterArcPressureLine)}</p>` : ''}
                                ${seasonChapterArcObjective?.available ? `<p class="collection-muted" data-season-board-chapter-arc-objective="true">${escapeHtml(seasonChapterArcObjectiveLine || seasonChapterArcObjective.shortLine || '章目标待同步')}</p>` : ''}
                                ${seasonChapterArc.feedbackLine ? `<p class="collection-muted" data-season-board-chapter-arc-feedback="true">${escapeHtml(seasonChapterArc.feedbackLine)}</p>` : ''}
                                ${seasonChapterArc.entries.length > 0 ? `
                                    <ul class="collection-detail-list compact">
                                        ${seasonChapterArc.entries.map(entry => `
                                            <li data-season-board-chapter-arc-entry="true">${escapeHtml(entry.shortLine || entry.summaryLine || '章节节点待同步')}</li>
                                        `).join('')}
                                    </ul>
                                ` : ''}
                                ${seasonChapterArc.rescueWindow?.shortLine ? `<p class="collection-muted" data-season-board-chapter-arc-rescue="true">${escapeHtml(seasonChapterArc.rescueWindow.shortLine)}</p>` : seasonChapterArc.statusLine ? `<p class="collection-muted" data-season-board-chapter-arc-rescue="true">${escapeHtml(seasonChapterArc.statusLine)}</p>` : ''}
                                ${seasonChapterArc.review?.shortLine ? `<p class="collection-muted" data-season-board-chapter-arc-review="true">${escapeHtml(seasonChapterArc.review.shortLine)}</p>` : seasonChapterArc.goalLine ? `<p class="collection-muted" data-season-board-chapter-arc-review="true">${escapeHtml(seasonChapterArc.goalLine)}</p>` : ''}
                                ${seasonChapterArcFollowTask ? `
                                    <div class="season-board-task-action-row" data-season-board-chapter-arc-follow-row="true">
                                        <button type="button" class="collection-inline-btn secondary compact"
                                            data-season-board-chapter-arc-follow="true"
                                            data-season-board-chapter-arc-follow-task-id="${escapeHtml(seasonChapterArcFollowTask.id || '')}"
                                            data-season-board-chapter-arc-follow-source="${escapeHtml(seasonChapterArcFollowTask.source || '')}"
                                            data-season-board-chapter-arc-follow-lane-id="${escapeHtml(seasonChapterArcFollowTask.laneId || '')}"
                                            >${escapeHtml(seasonChapterArcFollowLabel)}</button>
                                        <span class="collection-muted" data-season-board-chapter-arc-follow-line="true">${escapeHtml(seasonChapterArcFollowLine)}</span>
                                    </div>
                                ` : ''}
                            </div>
                        ` : ''}
                        ${seasonFrontier ? `<p class="collection-muted" data-season-board-frontier-card="true">${escapeHtml(seasonFrontier.detailLine || seasonFrontier.guideLine || seasonFrontier.summaryLine || `${seasonFrontier.primaryFrontLabel || '主战线'} · ${seasonFrontier.pressureLabel || '稳态'}`)}</p>` : ''}
                        ${seasonFrontierDecree ? `<p class="collection-muted" data-season-board-frontier-decree-card="true">${escapeHtml(seasonFrontierDecree.focusLine || seasonFrontierDecree.successLine || seasonFrontierDecree.summaryLine || seasonFrontierDecree.title || '本周法旨待同步')}</p>` : ''}
                        ${seasonFrontierChronicle ? `<p class="collection-muted" data-season-board-frontier-chronicle-card="true">${escapeHtml(seasonFrontierChronicle.currentEntryLine || seasonFrontierChronicle.progressLine || seasonFrontierChronicle.summaryLine || '战役史卷待同步')}</p>` : ''}
                        ${seasonFrontierChronicleArchive ? `<p class="collection-muted" data-season-board-frontier-chronicle-archive-card="true">${escapeHtml(seasonFrontierChronicleArchive.detailLine || seasonFrontierChronicleArchive.summaryLine || '战役史卷长期回看待同步')}</p>` : ''}
                        ${seasonFrontierCouncil ? `<p class="collection-muted" data-season-board-frontier-council-card="true">${escapeHtml(seasonFrontierCouncil.focusLine || seasonFrontierCouncil.supportLine || seasonFrontierCouncil.summaryLine || '诸界会审待同步')}</p>` : ''}
                        ${seasonFrontierResolution ? `<p class="collection-muted" data-season-board-frontier-resolution-card="true">${escapeHtml(seasonFrontierResolution.councilResolutionLine || seasonFrontierResolution.summaryLine || '会审裁记待同步')}</p>` : ''}
                    </section>
                    ${seasonFrontierResolution ? `
                        <section class="collection-detail-card"
                            data-season-board-frontier-resolution-panel="true"
                            data-season-board-frontier-resolution-id="${escapeHtml(seasonFrontierResolution.id || '')}"
                            data-season-board-frontier-resolution-submitted="${seasonFrontierResolution.submitted ? 'true' : 'false'}">
                            <span class="detail-mini-label">${escapeHtml('⚖️ 会审裁记')}</span>
                            <strong>${escapeHtml(seasonFrontierResolution.submitted ? seasonFrontierResolution.choiceLabel || '已封记' : seasonFrontierResolution.suggestedChoiceLabel || seasonFrontierResolutionChoiceLabels[seasonFrontierResolutionSuggestedChoiceId] || '待裁记')}</strong>
                            <p data-season-board-frontier-resolution-status="true">${escapeHtml(seasonFrontierResolution.summaryLine || '选择一条本周会审裁记，封入周判账本。')}</p>
                            <ul class="collection-detail-list compact">
                                ${[seasonFrontierResolution.councilResolutionLine || '', seasonFrontierResolution.chronicleSealLine || '', seasonFrontierResolution.supportLaneLabel ? `副线候选：${seasonFrontierResolution.supportLaneLabel}` : '', seasonFrontierResolution.settlementOutcomeLabel ? `押卷结果：${seasonFrontierResolution.settlementOutcomeLabel}` : ''].filter(Boolean).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                            </ul>
                            ${seasonFrontierResolution.submitted ? `<p class="collection-muted" data-season-board-frontier-resolution-submitted="true">${escapeHtml(`已封记：${seasonFrontierResolution.choiceLabel || '裁记'}${seasonFrontierResolution.submittedAt ? ` · ${new Date(seasonFrontierResolution.submittedAt).toLocaleString('zh-CN')}` : ''}`)}</p>` : `<div class="season-board-task-action-row" data-season-board-frontier-resolution-choice-row="true">
                                    ${seasonFrontierResolutionChoices.map(choice => `
                                        <button type="button" class="collection-inline-btn secondary compact"
                                            data-season-board-frontier-resolution-choice="true"
                                            data-season-board-frontier-resolution-id="${escapeHtml(seasonFrontierResolution.id || '')}"
                                            data-season-board-frontier-resolution-choice-id="${escapeHtml(choice.id)}"
                                            data-season-board-frontier-resolution-suggested="${choice.id === seasonFrontierResolutionSuggestedChoiceId ? 'true' : 'false'}"
                                            >${escapeHtml(choice.label)}</button>
                                    `).join('')}
                                </div>`}
                        </section>
                    ` : ''}
                    ${seasonFrontierChronicleArchive ? `
                        <section class="collection-detail-card"
                            data-season-board-frontier-chronicle-archive-panel="true"
                            data-season-board-frontier-chronicle-archive-id="${escapeHtml(seasonFrontierChronicleArchive.id || '')}"
                            data-season-board-frontier-chronicle-archive-total="${escapeHtml(String(seasonFrontierChronicleArchive.totalRecords || 0))}">
                            <span class="detail-mini-label">${escapeHtml('🗂️ 战役史卷回看')}</span>
                            <strong>${escapeHtml(seasonFrontierChronicleArchive.dominantStanceLabel || seasonFrontierChronicleArchiveLatest?.stanceLabel || '裁记谱系')}</strong>
                            <p data-season-board-frontier-chronicle-archive-status="true">${escapeHtml(seasonFrontierChronicleArchive.summaryLine || '会审裁记会在这里压成长线风格。')}</p>
                            <ul class="collection-detail-list compact">
                                ${seasonFrontierChronicleArchiveEntries.length > 0 ? seasonFrontierChronicleArchiveEntries.map(entry => `
                                    <li
                                        data-season-board-frontier-chronicle-archive-entry="true"
                                        data-season-board-frontier-chronicle-archive-record-id="${escapeHtml(entry.recordId || '')}"
                                        data-season-board-frontier-chronicle-archive-choice-id="${escapeHtml(entry.choiceId || '')}">
                                        <div>${escapeHtml(`${entry.weekLabel || entry.weekTag || '未标周'} · ${entry.choiceLabel || '裁记'} · ${entry.stanceLabel || '裁记风格'}`)}</div>
                                        <div class="collection-muted">${escapeHtml(entry.summaryLine || entry.chronicleSealLine || entry.councilResolutionLine || '战役史卷已封记。')}</div>
                                    </li>
                                `).join('') : `<li>${escapeHtml(seasonFrontierChronicleArchive.detailLine || '完成一次会审裁记后，战役史卷会开始累计长期风格。')}</li>`}
                            </ul>
                            <p class="collection-muted">${escapeHtml(seasonFrontierChronicleArchive.detailLine || seasonFrontierChronicleArchive.progressText || `已封 ${seasonFrontierChronicleArchive.totalRecords || 0} 条`)}</p>
                        </section>
                    ` : ''}
                    ${seasonSettlement ? `
                        <section class="collection-detail-card" data-season-board-settlement-card="true">
                            <span class="detail-mini-label">${escapeHtml(`${seasonSettlement.outcomeId === 'positive_sheet' ? '🧾' : seasonSettlement.outcomeId === 'debt_sheet' ? '📉' : '⚖️'} 季押卷裁定`)}</span>
                            <strong>${escapeHtml(seasonSettlement.outcomeLabel || '待押卷')}</strong>
                            <p data-season-board-settlement-status="true">${escapeHtml(seasonSettlement.progressText || seasonSettlement.statusLine || seasonSettlement.guideLine || '等待赛季裁定同步')}</p>
                            <ul class="collection-detail-list compact">
                                ${[seasonSettlement.summaryLine || '', seasonSettlement.detailLine || '', seasonSettlement.guideLine ? `下一步：${seasonSettlement.guideLine}` : '', seasonSettlement.contractResolutionLine ? `回执：${seasonSettlement.contractResolutionLine}` : ''].filter(Boolean).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                            </ul>
                        </section>
                    ` : ''}
                    ${seasonDebtPack ? `
                        <section class="collection-detail-card" data-season-board-debt-card="true">
                            <span class="detail-mini-label">${escapeHtml('📚 研究债账包')}</span>
                            <strong>${escapeHtml(seasonDebtPack.debtThemeLabel || '待清债账')}</strong>
                            <p data-season-board-debt-progress="true">${escapeHtml(seasonDebtPack.progressText || seasonDebtPack.settleWindowText || seasonDebtPack.statusLine || '待清账')}</p>
                            <ul class="collection-detail-list compact">
                                ${[seasonDebtPack.summaryLine || '', seasonDebtPack.detailLine || '', seasonDebtPack.guideLine ? `清账路径：${seasonDebtPack.guideLine}` : '', seasonDebtPack.recommendedValidationLabel ? `推荐验证：${seasonDebtPack.recommendedValidationLabel}` : ''].filter(Boolean).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                            </ul>
                        </section>
                    ` : ''}
                    ${seasonVerificationOrders.length > 0 ? `
                        <section class="collection-detail-card" data-season-board-verification-card="true">
                            <span class="detail-mini-label">${escapeHtml('📌 结业验证状')}</span>
                            <strong>${escapeHtml(primarySeasonVerification?.label || '待验证')}</strong>
                            <p data-season-board-verification-status="true">${escapeHtml(primarySeasonVerification?.statusLine || primarySeasonVerification?.summaryLine || '等待验证同步')}</p>
                            <ul class="collection-detail-list compact">
                                ${seasonVerificationOrders.map(entry => `
                                    <li
                                        data-season-board-verification-order="true"
                                        data-season-board-verification-id="${escapeHtml(entry.id || '')}"
                                        data-season-board-verification-anchor="${escapeHtml(entry.anchorSection || '')}">
                                        ${escapeHtml(`${entry.label || '验证状'}：${entry.summaryLine || entry.hintLine || entry.statusLine || '待验证'}${entry.statusLine ? ` · ${entry.statusLine}` : ''}${entry.anchorSection ? ` · 去向 ${entry.anchorSection}` : ''}`)}
                                    </li>
                                `).join('')}
                            </ul>
                        </section>
                    ` : ''}
                    ${seasonVerificationArchive?.available ? `
                        <section class="collection-detail-card"
                            data-season-board-archive-card="true"
                            data-season-board-archive-total="${escapeHtml(String(seasonVerificationArchive.totalRecords || 0))}">
                            <span class="detail-mini-label">${escapeHtml('🗂️ 周判记录')}</span>
                            <strong>${escapeHtml(seasonVerificationArchiveLatest?.weekLabel || seasonBoard.weekLabel || '本周轮转')}</strong>
                            <p data-season-board-archive-status="true">${escapeHtml(seasonVerificationArchive.summaryLine || '周判记录会把每周主验证与旁验证压成长期归档。')}</p>
                            <div class="collection-card-tags" data-season-board-archive-summary-tags="true">
                                <span class="collection-tag" data-season-board-archive-count="verified">${escapeHtml(`通过 ${seasonVerificationArchive.verifiedCount || 0}`)}</span>
                                <span class="collection-tag" data-season-board-archive-count="failed">${escapeHtml(`失利 ${seasonVerificationArchive.failedCount || 0}`)}</span>
                                <span class="collection-tag" data-season-board-archive-count="deferred">${escapeHtml(`延期 ${seasonVerificationArchive.deferredCount || 0}`)}</span>
                                <span class="collection-tag" data-season-board-archive-count="pending">${escapeHtml(`待验证 ${seasonVerificationArchive.pendingCount || 0}`)}</span>
                                <span class="collection-tag" data-season-board-archive-count="carry">${escapeHtml(`转入下周 ${seasonVerificationArchiveAllEntries.filter(entry => entry.carryIntoNextWeek || entry.carryIntoWeekTag).length}`)}</span>
                            </div>
                            ${seasonVerificationArchiveLatest ? `<p class="collection-muted" data-season-board-archive-followup="true">${escapeHtml(describeSeasonVerificationArchiveFollowup(seasonVerificationArchiveLatest))}</p>` : ''}
                            <ul class="collection-detail-list compact">
                                ${seasonVerificationArchiveEntries.length > 0 ? seasonVerificationArchiveEntries.map(entry => `
                                    <li
                                        data-season-board-archive-entry="true"
                                        data-season-board-archive-record-id="${escapeHtml(entry.recordId || '')}"
                                        data-season-board-archive-anchor="${escapeHtml(entry.anchorSection || '')}">
                                        <div>${escapeHtml(entry.kicker || `${entry.weekLabel || entry.weekTag || '本周轮转'} · ${entry.roleLabel || '周判记录'}`)}</div>
                                        <div class="collection-muted">${escapeHtml(entry.noteLine || entry.summaryLine || entry.writebackLine || entry.detailLine || '周判记录已归档。')}</div>
                                        <button type="button" class="collection-inline-btn secondary"
                                            data-season-board-archive-action="true"
                                            >${escapeHtml(entry.ctaLabel || '沿此复核')}</button>
                                    </li>
                                `).join('') : `<li>${escapeHtml(seasonVerificationArchive.detailLine || '当前还没有真正落档的周判记录，先去补一张主验证或旁验证。')}</li>`}
                            </ul>
                            <p class="collection-muted">${escapeHtml(seasonVerificationArchive.progressText || `已归档 ${seasonVerificationArchive.totalRecords || 0} 条`)}</p>
                        </section>
                    ` : ''}
                    ${seasonBoardLanes.map(lane => `
                        <section class="collection-detail-card"
                            data-season-board-lane="true"
                            data-season-board-lane-id="${escapeHtml(lane.id)}">
                            <span class="detail-mini-label">${escapeHtml(`${lane.icon || '✦'} ${lane.label || '玩法线'}`)}</span>
                            <strong>${escapeHtml(`${lane.completedCount || 0}/${lane.totalCount || 0}`)}</strong>
                            <p>${escapeHtml(lane.summaryLine || '本条玩法线正在等待赛季同步。')}</p>
                            ${lane.reward ? `
                                <div class="season-board-task-action-row"
                                    data-season-board-lane-reward="true"
                                    data-season-board-lane-reward-lane-id="${escapeHtml(lane.reward.laneId || lane.id || '')}"
                                    data-season-board-lane-reward-status="${escapeHtml(lane.reward.status || '')}"
                                    data-season-board-lane-reward-week="${escapeHtml(lane.reward.weekTag || seasonBoard.weekTag || '')}">
                                    <span class="collection-muted">${escapeHtml(`${lane.reward.statusLabel || '结题赏'}：${lane.reward.rewardLine || lane.reward.summaryLine || '完成后领取'}`)}</span>
                                    <button type="button" class="collection-inline-btn secondary compact"
                                        data-season-board-lane-reward-claim="true"
                                        data-season-board-lane-reward-lane-id="${escapeHtml(lane.reward.laneId || lane.id || '')}"
                                        data-season-board-lane-reward-claimable="${lane.reward.claimable ? 'true' : 'false'}"
                                        ${lane.reward.claimable ? '' : 'disabled'}
                                        >${escapeHtml(lane.reward.buttonLabel || (lane.reward.claimable ? '领取结题赏' : lane.reward.statusLabel || '未结题'))}</button>
                                </div>
                            ` : ''}
                            <ul class="collection-detail-list compact">
                                ${(lane.tasks.length > 0 ? lane.tasks : [{
      id: `${lane.id || 'lane'}_empty`,
      label: '等待任务同步',
      progressText: '',
      completed: false,
      hintLine: '',
      statusLine: '',
      anchorSection: ''
    }]).map(task => `
                                    <li
                                        data-season-board-task="true"
                                        data-season-board-task-id="${escapeHtml(task.id)}"
                                        data-season-board-task-completed="${task.completed ? 'true' : 'false'}"
                                        data-season-board-lane-id="${escapeHtml(lane.id)}"
                                        data-season-board-task-anchor="${escapeHtml(task.anchorSection || '')}"
                                        data-season-board-task-action-type="${escapeHtml(task.actionType || '')}"
                                        data-season-board-task-action-value="${escapeHtml(task.actionValue || '')}">
                                        <div>${escapeHtml(`${task.completed ? '已成' : '进行中'} · ${task.label}${task.progressText ? ` · ${task.progressText}` : ''}${task.statusLine ? ` · ${task.statusLine}` : ''}${task.hintLine ? ` · ${task.hintLine}` : ''}`)}</div>
                                        ${task.actionType || task.anchorSection || task.actionValue ? `
                                            <div class="season-board-task-action-row">
                                                <span class="collection-muted"
                                                    data-season-board-task-target-label="${escapeHtml(task.id)}">${escapeHtml(`去向：${resolveSeasonBoardActionMeta(task.anchorSection || task.actionValue || 'sanctum', 'sanctum').targetLabel || task.anchorSection || '洞府'}`)}</span>
                                                <button type="button" class="collection-inline-btn secondary compact"
                                                    data-season-board-task-action="true"
                                                    data-season-board-task-action-id="${escapeHtml(task.id)}"
                                                    data-season-board-task-action-type="${escapeHtml(task.actionType || '')}"
                                                    data-season-board-task-action-value="${escapeHtml(task.actionValue || '')}"
                                                    data-season-board-task-target-label="${escapeHtml(resolveSeasonBoardActionMeta(task.anchorSection || task.actionValue || 'sanctum', 'sanctum').targetLabel || '')}"
                                                    >${escapeHtml(task.ctaLabel || (task.completed ? '沿此复核' : '前往推进'))}</button>
                                            </div>
                                        ` : ''}
                                    </li>
                                `).join('')}
                            </ul>
                        </section>
                    `).join('')}
                </div>` : '', heavenlyMandateBoard.length > 0 ? `<div class="collection-detail-grid"
                    data-heavenly-mandate-board="true"
                    data-heavenly-mandate-week="${escapeHtml(heavenlyMandate.weekTag || '')}"
                    data-heavenly-mandate-theme="${escapeHtml(heavenlyMandate.themeLabel || heavenlyMandate.directiveName || '')}"
                    data-heavenly-mandate-progress-value="${escapeHtml(heavenlyMandate.progressText || '待同步')}">
                    <section class="collection-detail-card" data-heavenly-mandate-overview="true">
                        <span class="detail-mini-label">${escapeHtml(`${heavenlyMandate.icon || '📜'} ${heavenlyMandate.title || '天道敕令'}`)}</span>
                        <strong data-heavenly-mandate-theme="true">${escapeHtml(heavenlyMandate.themeLabel || heavenlyMandate.directiveName || '待启敕令')}</strong>
                        <p data-heavenly-mandate-progress="true">${escapeHtml(`${heavenlyMandate.weekLabel || heavenlyMandate.weekTag || '本周轮转'} · 周进度 ${heavenlyMandate.progressText || '待同步'}`)}</p>
                        ${heavenlyMandate.detailLine ? `<p class="collection-muted">${escapeHtml(heavenlyMandate.detailLine)}</p>` : ''}
                    </section>
                    ${heavenlyMandateFocusTask ? `
                        <section class="collection-detail-card"
                            data-heavenly-mandate-focus-card="true"
                            data-heavenly-mandate-focus-id="${escapeHtml(heavenlyMandateFocusTask.id || '')}"
                            data-heavenly-mandate-focus-anchor="${escapeHtml(heavenlyMandateFocusTask.anchorSection || '')}">
                            <span class="detail-mini-label">${escapeHtml(`${heavenlyMandateFocusTask.icon || '📜'} 当前焦点`)}</span>
                            <strong>${escapeHtml(heavenlyMandateFocusTask.label || heavenlyMandate.goalTitle || '当前焦点')}</strong>
                            <p data-heavenly-mandate-focus-progress="true">${escapeHtml(heavenlyMandateFocusTask.progressText || heavenlyMandate.goalProgressText || '待推进')}</p>
                            <ul class="collection-detail-list compact">
                                ${[heavenlyMandateFocusTask.hintLine || '', heavenlyMandateFocusTask.statusLine || '', heavenlyMandateFocusTask.anchorSection ? `去向：${heavenlyMandateFocusActionMeta.targetLabel || heavenlyMandateFocusTask.anchorSection}` : ''].filter(Boolean).map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                            </ul>
                            <button type="button" class="collection-inline-btn"
                                data-heavenly-mandate-focus-action="true"
                                data-heavenly-mandate-focus-task-id="${escapeHtml(heavenlyMandateFocusTask.id || '')}"
                                data-collection-action="follow-heavenly-mandate-task"
                                data-heavenly-mandate-task-id="${escapeHtml(heavenlyMandateFocusTask.id || '')}"
                                data-heavenly-mandate-task-anchor-section="${escapeHtml(heavenlyMandateFocusTask.anchorSection || '')}"
                                data-heavenly-mandate-task-action-type="${escapeHtml(heavenlyMandateFocusTask.actionType || '')}"
                                data-heavenly-mandate-task-action-value="${escapeHtml(heavenlyMandateFocusTask.actionValue || '')}">${escapeHtml(heavenlyMandateFocusTask.ctaLabel || heavenlyMandate.ctaLabel || '前往推进')}</button>
                        </section>
                    ` : ''}
                    ${heavenlyMandateBoard.map(lane => `
                        <section class="collection-detail-card"
                            data-heavenly-mandate-lane="true"
                            data-heavenly-mandate-lane-id="${escapeHtml(lane.id)}">
                            <span class="detail-mini-label">${escapeHtml(`${lane.icon || '✦'} ${lane.label || '玩法线'}`)}</span>
                            <strong>${escapeHtml(`${lane.completedCount || 0}/${lane.totalCount || 0}`)}</strong>
                            <p>${escapeHtml(lane.summaryLine || '本条玩法线正在等待本周题面。')}</p>
                            <ul class="collection-detail-list compact">
                                ${(lane.tasks.length > 0 ? lane.tasks : [{
      id: `${lane.id || 'lane'}_empty`,
      label: '等待任务同步',
      progressText: '',
      completed: false,
      hintLine: '',
      statusLine: '',
      anchorSection: ''
    }]).map(task => `
                                    <li
                                        data-heavenly-mandate-task="true"
                                        data-heavenly-mandate-task-id="${escapeHtml(task.id)}"
                                        data-heavenly-mandate-task-completed="${task.completed ? 'true' : 'false'}"
                                        data-heavenly-mandate-lane-id="${escapeHtml(lane.id)}"
                                        data-heavenly-mandate-task-anchor="${escapeHtml(task.anchorSection || '')}">
                                        <div>${escapeHtml(`${task.completed ? '已成' : '进行中'} · ${task.label}${task.progressText ? ` · ${task.progressText}` : ''}${task.statusLine ? ` · ${task.statusLine}` : ''}${task.hintLine ? ` · ${task.hintLine}` : ''}`)}</div>
                                        <button type="button" class="collection-inline-btn secondary"
                                            data-heavenly-mandate-task-action="true"
                                            data-heavenly-mandate-task-action-id="${escapeHtml(task.id)}"
                                            data-collection-action="follow-heavenly-mandate-task"
                                            data-heavenly-mandate-task-id="${escapeHtml(task.id)}"
                                            data-heavenly-mandate-task-anchor-section="${escapeHtml(task.anchorSection || '')}"
                                            data-heavenly-mandate-task-action-type="${escapeHtml(task.actionType || '')}"
                                            data-heavenly-mandate-task-action-value="${escapeHtml(task.actionValue || '')}">${escapeHtml(task.ctaLabel || (task.completed ? '沿此复核' : '前往推进'))}</button>
                                    </li>
                                `).join('')}
                            </ul>
                        </section>
                    `).join('')}
                </div>` : ''].join('');
    progressCard.innerHTML = ['<span class="codex-side-kicker">图鉴进度</span>', '<h3>收藏总览</h3>', '<ul class="codex-side-list compact">', `<li>法则：${data.progress.collectedLaws} / ${data.progress.totalLaws}</li>`, `<li>法宝：${data.progress.collectedTreasures} / ${data.progress.totalTreasures}</li>`, `<li>炼器研究：核心件 ${data.progress.forgeCoreOwned || 0} / ${data.progress.forgeCoreTotal || 0} · 形态件 ${data.progress.forgeFormOwned || 0} / ${data.progress.forgeFormTotal || 0}</li>`, `<li>套装共鸣：${data.progress.forgeResonantSets || 0} 组达到二段阈值 / ${data.progress.forgeFullSets || 0} 组达到三段共鸣</li>`, `<li>炼器铭刻：重铸 ${data.progress.forgeReforges || 0} / 器灵 ${data.progress.forgeInfusions || 0} / 套装修正 ${data.progress.forgeSetEchoes || 0}</li>`, `<li>灵契线索：${data.progress.seenSpirits} / ${data.progress.totalSpirits}</li>`, `<li>敌影档案：${data.progress.seenEnemies} / ${data.progress.totalEnemies}</li>`, `<li>Boss 档案：${data.progress.defeatedBosses} / ${data.progress.totalBosses}</li>`, `<li>伏魔台记忆战：${data.progress.clearedBossMemories || 0} 次留痕 / ${data.progress.totalBossMemoryAttempts || 0} 次试作</li>`, `<li>命途碑廊：${data.progress.completedRunPaths || 0} / ${data.progress.totalRunPaths || 0} 条命途留痕 · 累计 ${data.progress.totalRunPathClears || 0} 次圆满</li>`, `<li>样本对照：${data.progress.runPathBossSampleCount || 0} 份实战样本 · 涉及 ${data.progress.sampledCharacters || 0} 名角色 / ${data.progress.sampledBosses || 0} 位主宰</li>`, `${data.progress.runSlateArchives !== undefined ? `<li>归卷书架：${data.progress.runSlateArchives || 0} 份章节答卷 · 最高评分 ${data.progress.topRunSlateScore || 0}</li>` : ''}`, `${data.progress.observatoryTraces !== undefined ? `<li>观星留痕：${data.progress.observatoryTraces || 0} 条归档 / ${data.progress.observatoryReplays || 0} 次回放</li>` : ''}`, `<li>洞府议程：${data.progress.sanctumAgendaCompleted || 0} 次结题 / ${data.progress.sanctumAgendaFailed || 0} 次未成</li>`, `${heavenlyMandate.available ? `<li data-heavenly-mandate-progress-row="true">天道敕令：${escapeHtml(heavenlyMandate.weekLabel || heavenlyMandate.weekTag || '本周轮转')} · ${escapeHtml(heavenlyMandate.themeLabel || heavenlyMandate.directiveName || '待启敕令')} · ${escapeHtml(heavenlyMandate.progressText || '待同步')}</li>` : ''}`, `${seasonBoard.available ? `<li data-season-board-progress-row="true">赛季天道盘：${escapeHtml(seasonBoard.weekLabel || seasonBoard.weekTag || '本周轮转')} · ${escapeHtml(seasonBoard.phaseLabel || '采样期')} · ${escapeHtml(seasonBoard.progressText || '待同步')}</li>` : ''}`, `${seasonSettlement ? `<li data-season-board-progress-settlement="true">季押卷：${escapeHtml(seasonSettlement.outcomeLabel || '待押卷')} · ${escapeHtml(seasonSettlement.progressText || seasonSettlement.statusLine || seasonSettlement.summaryLine || '待裁定')}</li>` : ''}`, `${lineage?.available ? `<li data-fate-lineage-progress-row="true">命盘谱系：角色 ${escapeHtml(data.progress.lineageCharacters || 0)} / 流派 ${escapeHtml(data.progress.lineageStyles || 0)} / 节点 ${escapeHtml(data.progress.lineageNodes || 0)} / 研究 ${escapeHtml(data.progress.lineageResearchHistory || 0)} / 会审 ${escapeHtml(data.progress.lineageFrontierResolutions || 0)}</li>` : ''}`, `${aftereffects?.available ? `<li data-fate-aftereffect-progress-row="true">界痕后效：生效 ${escapeHtml(data.progress.fateAftereffectActive || 0)} / 待生效 ${escapeHtml(data.progress.fateAftereffectPending || 0)} · ${escapeHtml(primaryAftereffect?.templateLabel || primaryAftereffect?.name || '跨章偏置')}</li>` : ''}`, '</ul>'].join('');
    guide.innerHTML = ['<span class="codex-side-kicker">使用建议</span>', '<h3>洞府怎么喂主线</h3>', '<ul class="codex-side-list compact">', activeAgenda ? `<li>当前议程：${escapeHtml(activeAgenda.name)} · ${escapeHtml(activeAgenda.sourceLine || activeAgenda.themeLabel || '主练样本')}。</li>` : lastAgenda ? `<li>最近结题：${escapeHtml(lastAgenda.name)} · ${escapeHtml(lastAgenda.outcomeLabel || '研究留痕')}，${escapeHtml(lastAgenda.recoveryLine || lastAgenda.grantedLine || lastAgenda.reasonLine || '可回归卷书架继续校卷。')}</li>` : '<li>若还没有立项，先从归卷书架挑一份答卷设为主练，再回洞府选一个本轮议程。</li>', activeAgenda?.phaseLabel ? `<li>当前阶段：${escapeHtml(activeAgenda.phaseLabel)} · ${escapeHtml(activeAgenda.phaseLine || activeAgenda.summaryLine || '本轮研究正在推进。')}</li>` : '', activeAgenda?.decisionState === 'pending' ? `<li>章中处置：${escapeHtml(activeAgenda.decisionPromptLine || '已解锁一轮议程处置，可在研究列表里二选一。')}</li>` : '', activeAgenda?.contractState === 'pending' ? `<li>锁线契约：${escapeHtml(activeAgenda.contractPromptLine || '已解锁一条锁线契约，可回研究列表里补签 bonus 条件。')}</li>` : '', activeAgenda?.selectedDecisionLabel ? `<li>当前处置：${escapeHtml(activeAgenda.selectedDecisionLabel)} · ${escapeHtml(activeAgenda.selectedDecisionLine || '本章研究条件已按所选处置更新。')}</li>` : '', activeAgenda?.selectedContractLabel ? `<li>当前契约：${escapeHtml(activeAgenda.selectedContractLabel)} · ${escapeHtml(activeAgenda.selectedContractLine || '本章已追加一条 bonus 锁线条件。')}</li>` : '', activeAgenda?.selectedContractLabel && activeAgenda?.contractSignCostLine ? `<li>契押代价：${escapeHtml(activeAgenda.contractSignCostLine)}。</li>` : '', activeAgenda?.selectedContractLabel && activeAgenda?.contractBurdenLine ? `<li>契约负担：${escapeHtml(activeAgenda.contractBurdenLine)}</li>` : '', activeAgenda ? `<li>${escapeHtml(activeAgenda.focusNodeLine || '优先节点暂未锁定，先从观星与归卷线补出一条主轴。')}</li>` : '', activeAgenda ? `<li>结题门槛：${escapeHtml(activeAgenda.successLine || '命中关键节点并把答卷维持在贴题以上。')}</li>` : '', heavenlyMandate.available ? `<li data-heavenly-mandate-guide="overview">天道敕令：${escapeHtml(heavenlyMandate.weekTag || heavenlyMandate.weekLabel || '本周轮转')} 当前轮转「${escapeHtml(heavenlyMandate.directiveName || '待启敕令')}」，${escapeHtml(heavenlyMandate.detailLine || '本周题面正在整理。')}</li>` : '', heavenlyMandate.guideLine ? `<li data-heavenly-mandate-guide="goal">${escapeHtml(heavenlyMandate.guideLine)}</li>` : '', seasonBoard.available ? `<li data-season-board-guide="overview">赛季天道盘：${escapeHtml(seasonBoard.summaryLine || '赛季主轴正在同步。')}${seasonBoard.guideLine ? ` · ${escapeHtml(seasonBoard.guideLine)}` : ''}</li>` : '', seasonFrontier ? `<li data-season-board-frontier-guide="true">${escapeHtml(seasonFrontier.guideLine || seasonFrontier.summaryLine || `诸界战线当前主压在 ${seasonFrontier.primaryFrontLabel || '主战线'}。`)}</li>` : '', seasonFrontierDecree ? `<li data-season-board-frontier-decree-guide="true">${escapeHtml([seasonFrontierDecree.title || '本周法旨', seasonFrontierDecree.successLine || seasonFrontierDecree.riskLine || '优先补主战线一格。'].filter(Boolean).join('：'))}</li>` : '', seasonFrontierChronicle ? `<li data-season-board-frontier-chronicle-guide="true">${escapeHtml([seasonFrontierChronicle.title || '战役史卷', seasonFrontierChronicle.nextRecordLine || seasonFrontierChronicle.lessonLine || '完成主战线后回季盘复核史卷。'].filter(Boolean).join('：'))}</li>` : '', seasonFrontierChronicleArchive ? `<li data-season-board-frontier-chronicle-archive-guide="true">${escapeHtml(['战役史卷回看', seasonFrontierChronicleArchive.summaryLine || seasonFrontierChronicleArchive.detailLine || '多周会审裁记会在这里累计成长期风格。'].filter(Boolean).join('：'))}</li>` : '', seasonFrontierCouncil ? `<li data-season-board-frontier-council-guide="true">${escapeHtml([seasonFrontierCouncil.title || '诸界会审', seasonFrontierCouncil.verdictLine || seasonFrontierCouncil.supportLine || '先守主线，副线保留证据。'].filter(Boolean).join('：'))}</li>` : '', seasonFrontierResolution ? `<li data-season-board-frontier-resolution-guide="true">${escapeHtml([seasonFrontierResolution.submitted ? '会审裁记已封' : '会审裁记待封', seasonFrontierResolution.submitted ? seasonFrontierResolution.councilResolutionLine || seasonFrontierResolution.summaryLine || '' : seasonFrontierResolution.summaryLine || `建议先封记「${seasonFrontierResolution.suggestedChoiceLabel || seasonFrontierResolutionChoiceLabels[seasonFrontierResolutionSuggestedChoiceId] || '守主战线'}」。`].filter(Boolean).join('：'))}</li>` : '', seasonSettlement ? `<li data-season-board-guide="settlement">${escapeHtml(`季押卷：${seasonSettlement.summaryLine || seasonSettlement.detailLine || seasonSettlement.guideLine || seasonSettlement.outcomeLabel || '等待裁定同步。'}`)}</li>` : '', seasonDebtPack ? `<li data-season-board-guide="debt">${escapeHtml(`债账包：${seasonDebtPack.guideLine || seasonDebtPack.summaryLine || seasonDebtPack.progressText || '优先把欠卷清回可验证状态。'}`)}</li>` : '', primarySeasonVerification ? `<li data-season-board-guide="verification">${escapeHtml(`结业验证：${primarySeasonVerification.summaryLine || primarySeasonVerification.hintLine || primarySeasonVerification.statusLine || primarySeasonVerification.label || '等待验证同步。'}`)}</li>` : '', lineage?.available ? `<li data-fate-lineage-guide="overview">${escapeHtml(lineage.detailLine || lineage.guideLine || lineage.summaryLine || '命盘谱系正在同步。')}</li>` : '', aftereffects?.available ? `<li data-fate-aftereffect-guide="overview">${escapeHtml(aftereffects.guideLine || aftereffects.currentStatusLine || aftereffects.detailLine || '界痕后效正在同步。')}</li>` : '', ...seasonBoardLanes.map(lane => `<li data-season-board-guide-lane="${escapeHtml(lane.id)}">${escapeHtml(`${lane.label}：${lane.summaryLine || `当前已完成 ${lane.completedCount}/${lane.totalCount}`}。`)}</li>`), ...(lineage?.tracks || []).map(track => `<li data-fate-lineage-track="${escapeHtml(track.id || '')}">${escapeHtml(`${track.label || '谱系'}：${track.summaryLine || track.progressText || '等待留痕。'}`)}</li>`), ...heavenlyMandateBoard.slice(0, 3).map(lane => `<li data-heavenly-mandate-guide-lane="${escapeHtml(lane.id)}">${escapeHtml(`${lane.label}：${lane.summaryLine || `当前已完成 ${lane.completedCount}/${lane.totalCount}`}。`)}</li>`), ...(aftereffects?.records || []).slice(0, 2).map(entry => `<li data-fate-aftereffect-track="${escapeHtml(entry.recordId || '')}">${escapeHtml(`${entry.name || entry.templateLabel || '界痕'}：${entry.statusLine || entry.summaryLine || entry.positiveLine || '后效已登记。'}`)}</li>`), activeAgenda?.selectedContractLabel ? `<li>契约奖赏：${escapeHtml(activeAgenda.contractBonusLine || '若锁线条件兑现，会额外结算一笔契约奖赏。')}</li>` : '', !activeAgenda && lastAgenda?.recoveryEligible ? `<li>失败回收：${escapeHtml(lastAgenda.recoveryLine || '本轮未能结题，但洞府已回收一部分残卷。')}</li>` : '', !activeAgenda && lastAgenda?.recoveryHintLine ? `<li>${escapeHtml(lastAgenda.recoveryHintLine)}</li>` : '', activeAgenda ? `<li>风险提醒：${escapeHtml(activeAgenda.failureLine || '若路线偏题或章节折损，本轮研究不会结成结构奖励。')}</li>` : '', '<li>先从可领取目标拿到即时收益，再回到章节或 Boss 档案定路线。</li>', '<li>研究项全部偏“解锁信息与入口”，不直接堆数值，方便后续继续扩系统。</li>', '<li>样本对照榜会把角色、命途裂变和 Boss 收官轮次压在一起，适合开局前先找一份稳定模板。</li>', '<li>命途碑廊会把圆满后的命途样本长期保存下来，适合拿来决定下一轮该追哪条主线、补哪组套装、怎么读 Boss。</li>', `${data.progress.runSlateArchives !== undefined ? '<li>归卷书架会长期保存章节答卷与训练建议，适合先挑一份高分卷设为当前主练，再回观星台继续筛留痕。</li>' : ''}`, selectedGuide ? `<li>当前精选命盘：${escapeHtml(selectedGuide.title)} · ${escapeHtml(selectedGuide.themeLabel || '观星样本')}，它会作为洞府里最值得先复刻的一份命盘档案。</li>` : '<li>若还没有锁定当前精选命盘，先去观星台选一份答卷，再回来把它当作洞府里的主参考样本。</li>', '<li>炼器室现在会标出核心件、形态件与器灵灌注资格，适合先在图鉴里定研究目标，再决定路线要去商店、精英还是事件。</li>', '<li>伏魔台的记忆战更适合拿来检验“我是否真的读懂了 Boss 出题”，而不是单纯比一次输赢。</li>', `${data.progress.observatoryTraces !== undefined ? '<li>观星台现在会沉淀命盘签和留痕，适合把高分轮换或好用命盘重新回放验证。</li>' : ''}`, '</ul>'].join('');
  };
  collectionHubViewMethods.renderCollectionHub = function () {
    this.renderCollectionHubChrome();
    this.renderSpiritCodex();
    this.renderChapterCodex();
    this.renderEnemyCodex();
    this.renderBossArchive();
    this.renderBuildSnapshot();
    this.renderRunSlateShelf();
    this.renderSanctumOverview();
  };
  collectionHubViewMethods.bindSeasonBoardDelegates = function () {
    if (typeof document === 'undefined' || this.__seasonBoardDelegatesBound) return;
    const root = document.querySelector('#collection-screen') || document.querySelector('#collection');
    if (!root) return;
    root.addEventListener('click', event => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const codexEntryBtn = target.closest('[data-collection-action="select-codex-entry"]');
      if (codexEntryBtn) {
        const targetType = String(codexEntryBtn.dataset.collectionTarget || '');
        const entryId = String(codexEntryBtn.dataset.entryId || '');
        if (!entryId) return;
        if (targetType === 'spirit' && typeof this.selectSpiritCodexEntry === 'function') {
          this.selectSpiritCodexEntry(entryId);
          return;
        }
        if (targetType === 'chapter' && typeof this.selectChapterCodexEntry === 'function') {
          this.selectChapterCodexEntry(entryId);
          return;
        }
        if (targetType === 'enemy' && typeof this.selectEnemyCodexEntry === 'function') {
          this.selectEnemyCodexEntry(entryId);
          return;
        }
        if (targetType === 'boss' && typeof this.selectBossArchiveEntry === 'function') {
          this.selectBossArchiveEntry(entryId);
          return;
        }
      }
      const collectionActionBtn = target.closest('[data-collection-action]');
      if (collectionActionBtn && !collectionActionBtn.disabled) {
        const action = String(collectionActionBtn.dataset.collectionAction || '');
        if (action === 'start-boss-memory-battle') {
          const bossId = String(collectionActionBtn.dataset.bossId || '');
          if (bossId && typeof this.startBossMemoryBattle === 'function') {
            this.startBossMemoryBattle(bossId);
            return;
          }
        }
        if (action === 'switch-section') {
          const section = String(collectionActionBtn.dataset.collectionSection || '');
          if (section && typeof this.switchCollectionSection === 'function') {
            this.switchCollectionSection(section);
            return;
          }
        }
        if (action === 'show-treasure-compendium') {
          if (typeof this.showTreasureCompendium === 'function') {
            this.showTreasureCompendium();
            return;
          }
        }
        if (action === 'show-challenge-hub') {
          const mode = String(collectionActionBtn.dataset.challengeMode || 'daily');
          if (typeof this.showChallengeHub === 'function') {
            this.showChallengeHub(mode);
            return;
          }
        }
        if (action === 'apply-chapter-drill-focus') {
          const chapterId = String(collectionActionBtn.dataset.chapterId || this.selectedChapterCodexId || '');
          const mode = String(collectionActionBtn.dataset.challengeMode || 'daily');
          if (typeof this.applyChapterCodexDrillFocus === 'function') {
            this.applyChapterCodexDrillFocus(chapterId, mode);
            return;
          }
        }
        if (action === 'show-screen') {
          const screenId = String(collectionActionBtn.dataset.screenId || '');
          if (screenId === 'pvp-screen' && typeof this.showPvpScreen === 'function') {
            this.showPvpScreen();
            return;
          }
          if (screenId && typeof this.showScreen === 'function') {
            this.showScreen(screenId);
            return;
          }
        }
        if (action === 'claim-achievement') {
          const achievementId = String(collectionActionBtn.dataset.achievementId || '');
          if (achievementId && typeof this.claimAchievement === 'function') {
            this.claimAchievement(achievementId);
            return;
          }
        }
        if (action === 'follow-heavenly-mandate-task') {
          const taskId = String(collectionActionBtn.dataset.heavenlyMandateTaskId || '');
          const taskAnchorSection = String(collectionActionBtn.dataset.heavenlyMandateTaskAnchorSection || '');
          const taskActionType = String(collectionActionBtn.dataset.heavenlyMandateTaskActionType || '');
          const taskActionValue = String(collectionActionBtn.dataset.heavenlyMandateTaskActionValue || '');
          if (taskActionType === 'collection' && typeof this.switchCollectionSection === 'function') {
            this.switchCollectionSection(taskActionValue || taskAnchorSection || 'sanctum');
            return;
          }
          if (taskActionType === 'challenge' && typeof this.showChallengeHub === 'function') {
            this.showChallengeHub(taskActionValue || 'weekly');
            return;
          }
          if (taskActionType === 'screen' && taskActionValue && typeof this.showScreen === 'function') {
            if (taskActionValue === 'pvp-screen' && typeof this.showPvpScreen === 'function') {
              this.showPvpScreen();
              return;
            }
            this.showScreen(taskActionValue);
            return;
          }
          if (taskAnchorSection && typeof this.jumpToHeavenlyMandateAnchor === 'function') {
            this.jumpToHeavenlyMandateAnchor(taskAnchorSection, {
              fallbackSection: 'sanctum',
              taskId
            });
            return;
          }
          if (taskId && typeof this.followHeavenlyMandateTask === 'function') {
            this.followHeavenlyMandateTask(taskId);
            return;
          }
        }
      }
      const runSlateActionBtn = target.closest('[data-run-slate-action]');
      if (runSlateActionBtn) {
        const runId = String(runSlateActionBtn.dataset.runSlateId || '');
        const action = String(runSlateActionBtn.dataset.runSlateAction || '');
        if (!runId) return;
        if (action === 'select' && typeof this.selectRunSlateShelfEntry === 'function') {
          this.selectRunSlateShelfEntry(runId);
          return;
        }
        if (action === 'train-focus' && !runSlateActionBtn.disabled && typeof this.applyRunSlateShelfTrainingFocus === 'function') {
          this.applyRunSlateShelfTrainingFocus(runId);
          return;
        }
        if (action === 'review-observatory' && !runSlateActionBtn.disabled && typeof this.reviewRunSlateInObservatory === 'function') {
          this.reviewRunSlateInObservatory(runId);
          return;
        }
      }
      const arrivalBtn = target.closest('[data-season-board-task-arrival-focus="true"]');
      if (arrivalBtn) {
        this.focusSeasonBoardTaskFollowArrival();
        return;
      }
      const chapterArcFollowBtn = target.closest('[data-season-board-chapter-arc-follow="true"]');
      if (chapterArcFollowBtn) {
        const taskId = String(chapterArcFollowBtn.dataset.seasonBoardChapterArcFollowTaskId || '');
        if (taskId) {
          this.followSeasonBoardTask(taskId);
        }
        return;
      }
      const frontierResolutionBtn = target.closest('[data-season-board-frontier-resolution-choice="true"]');
      if (frontierResolutionBtn) {
        const choiceId = String(frontierResolutionBtn.dataset.seasonBoardFrontierResolutionChoiceId || '');
        if (choiceId) {
          this.commitSeasonBoardFrontierResolution(choiceId);
        }
        return;
      }
      const archiveActionBtn = target.closest('[data-season-board-archive-action="true"]');
      if (archiveActionBtn) {
        const entry = archiveActionBtn.closest('[data-season-board-archive-entry="true"]');
        const recordId = String(entry?.dataset?.seasonBoardArchiveRecordId || '');
        if (recordId) {
          this.followSeasonVerificationRecord(recordId);
        }
        return;
      }
      const laneRewardBtn = target.closest('[data-season-board-lane-reward-claim="true"]');
      if (laneRewardBtn) {
        const claimable = String(laneRewardBtn.dataset.seasonBoardLaneRewardClaimable || 'false') === 'true';
        if (!claimable) return;
        const laneId = String(laneRewardBtn.dataset.seasonBoardLaneRewardLaneId || '');
        if (laneId) {
          this.claimSeasonBoardLaneReward(laneId);
        }
        return;
      }
      const taskActionBtn = target.closest('[data-season-board-task-action="true"]');
      if (taskActionBtn) {
        const taskId = String(taskActionBtn.dataset.seasonBoardTaskActionId || '');
        if (taskId) {
          this.followSeasonBoardTask(taskId);
          return;
        }
      }
      const agendaActivateBtn = target.closest('[data-sanctum-agenda-activate="true"]');
      if (agendaActivateBtn) {
        const agendaId = String(agendaActivateBtn.dataset.sanctumAgendaId || '');
        if (agendaId && typeof this.activateSanctumAgenda === 'function') {
          this.activateSanctumAgenda(agendaId);
        }
        return;
      }
      const agendaDecisionBtn = target.closest('[data-sanctum-agenda-decision="true"]');
      if (agendaDecisionBtn) {
        const decisionId = String(agendaDecisionBtn.dataset.sanctumAgendaDecisionId || '');
        if (decisionId && typeof this.chooseSanctumAgendaDecision === 'function') {
          this.chooseSanctumAgendaDecision(decisionId);
        }
        return;
      }
      const agendaContractBtn = target.closest('[data-sanctum-agenda-contract="true"]');
      if (agendaContractBtn) {
        const contractId = String(agendaContractBtn.dataset.sanctumAgendaContractId || '');
        if (contractId && typeof this.chooseSanctumAgendaContract === 'function') {
          this.chooseSanctumAgendaContract(contractId);
        }
      }
    });
    this.__seasonBoardDelegatesBound = true;
  };

export const COLLECTION_HUB_VIEW_METHOD_NAMES = Object.freeze(Object.keys(collectionHubViewMethods));

export class CollectionHubView {
  constructor(game, controller = game?.collectionHub || null) {
    this.game = game;
    this.controller = controller;
    Object.entries(collectionHubViewMethods).forEach(([name, method]) => {
      const bound = (...args) => method.apply(game, args);
      this[name] = bound;
      game[name] = bound;
      if (controller) controller[name] = bound;
    });
  }

  initCollection() {
    this.game.renderCollectionHub();
    this.game.bindSeasonBoardDelegates();
    return true;
  }
}

export function createCollectionHubView(game, controller = game?.collectionHub || null) {
  if (game.collectionHubView instanceof CollectionHubView) return game.collectionHubView;
  game.collectionHubView = new CollectionHubView(game, controller);
  return game.collectionHubView;
}
