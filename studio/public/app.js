const DIM_LABELS = {
  A: '受众(20%)',
  B: '低门槛(15%)',
  I: '关联(15%)',
  M: '势能(10%)',
  diff: '差异(15%)',
  utility: '实用(10%)',
  fit: '延展(10%)',
  pack: '包装(5%)',
};

const LLM_PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  doubao: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-pro-32k' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
};

const state = {
  activeTab: 'topics',
  dashboard: null,
  topics: [],
  zoneFilter: 'all',
  tierFilter: 'all',
  expandedTopicIds: new Set(),
  scripts: [],
  selectedScriptId: null,
  isEditingScript: false,
  structures: [],
  contentTypes: {},
  topicZones: {},
  settings: null,
  douyinCli: null,
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function copyText(text, label = '内容') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制${label}`, 'success');
  } catch {
    showToast('复制失败，请手动选中复制', 'error');
  }
}

async function apiFetch(url, options = {}) {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || data.message || `请求失败 (${resp.status})`);
  }
  return data;
}

function setBusy(btn, busy, labelText) {
  if (!btn) return;
  btn.disabled = busy;
  if (labelText) btn.textContent = labelText;
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabName}`);
  });

  if (tabName === 'topics') {
    loadTopicsOverview();
    loadTopics();
  }
  if (tabName === 'scripts') loadScripts();
  if (tabName === 'settings') loadSettings();
}

/* ==================== 视图 1：优质选题 ==================== */
async function loadTopicsOverview() {
  const data = await apiFetch('/api/dashboard');
  state.dashboard = data;
  state.settings = data.settings;
  state.douyinCli = data.douyinCli;
  renderTopicsOverview(data);
}

function renderTopicsOverview(data) {
  const pill = document.getElementById('engineStatusPill');
  const pillText = document.getElementById('engineStatusText');
  if (data.llmReady) {
    pillText.textContent = data.settings.llmProvider.model;
    pill.classList.add('live');
  } else {
    pillText.textContent = '调研公式引擎';
    pill.classList.remove('live');
  }

  document.getElementById('brandSub').textContent = data.settings.accountName || '游sir';

  const s = data.stats || {};
  document.getElementById('metricStrip').innerHTML = `
    <div class="metric-item">
      <span class="metric-val">${s.totalTopics ?? 0}</span>
      <span class="metric-lbl">选题储备</span>
    </div>
    <div class="metric-item">
      <span class="metric-val" style="color:var(--primary)">${s.aiHighFitPendingCount ?? 0}</span>
      <span class="metric-lbl">AI 高契合待选</span>
    </div>
    <div class="metric-item">
      <span class="metric-val" style="color:var(--green)">${s.totalScripts ?? 0}</span>
      <span class="metric-lbl">已写文案</span>
    </div>
  `;

  const runs = data.recentRuns || [];
  const latestRun = runs[0];
  document.getElementById('latestRunSummary').textContent = latestRun
    ? `最近更新：${latestRun.createdAt.slice(11, 16)} · ${latestRun.notes}`
    : '最近更新：暂无记录';

  renderAiRecommendedTopics(data.aiRecommendedTopics || []);
}

function renderAiRecommendedTopics(list) {
  const badge = document.getElementById('aiRecommendCount');
  const box = document.getElementById('aiRecommendList');
  badge.textContent = String(list.length);

  if (!list.length) {
    box.innerHTML = `<div class="empty-state compact-empty">暂无待挑选的 AI 高契合选题，可点击“扫描新选题”或在下方输入灵感。</div>`;
    return;
  }

  box.innerHTML = list
    .map(
      (t, idx) => `
      <div class="ai-rank-item">
        <div class="ai-rank-num">#${idx + 1}</div>
        <div class="ai-rank-body">
          <div class="ai-rank-title">${escapeHtml(t.title)}</div>
          <div class="ai-rank-meta">
            <span class="tag tag-indigo">${escapeHtml(t.topicZoneName || '综合')}</span>
            <span class="tag tag-green">AI 契合 ${t.aiFitScore}</span>
            <span class="tag">选题 ${t.totalScore} 分</span>
            <span class="ai-rank-angle">${escapeHtml(t.aiCombineAngle)}</span>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-ai-write="${t.id}">写视频文案 →</button>
      </div>`
    )
    .join('');

  box.querySelectorAll('button[data-ai-write]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.aiWrite);
      generateCopyAndOpen(id, 'ai_combine', btn);
    });
  });
}

async function loadStructures() {
  const data = await apiFetch('/api/structures');
  state.structures = data.structures || [];
  state.contentTypes = data.contentTypes || {};
  state.topicZones = data.topicZones || {};
}

async function loadTopics() {
  const q = document.getElementById('topicSearchInput').value.trim();
  const sort = document.getElementById('topicSortFilter').value;
  const status = document.getElementById('topicStatusFilter').value;
  const qs = new URLSearchParams({
    q,
    zone: state.zoneFilter,
    tier: state.tierFilter,
    sort,
    status,
  }).toString();
  const data = await apiFetch(`/api/topics?${qs}`);
  state.topics = data.topics || [];
  renderTopics();
}

function renderTopics() {
  const listEl = document.getElementById('topicsList');
  document.getElementById('allTopicsCount').textContent = String(state.topics.length);

  if (!state.topics.length) {
    listEl.innerHTML = `<div class="empty-state">当前选题区域暂无匹配项，可切换区域或点击右上角“扫描新选题”。</div>`;
    return;
  }

  listEl.innerHTML = state.topics
    .map((t) => {
      const vetoed = t.vetoFlags?.length > 0;
      const scoreClass = vetoed || t.totalScore < 65 ? 'low' : t.totalScore >= 80 ? 'high' : 'mid';
      const expanded = state.expandedTopicIds.has(t.id);
      const isAiHigh = t.aiFitScore >= 75 && !vetoed;
      const recSt = state.structures.find((s) => s.code === t.recommendedStructureCode);
      const recLabel = recSt ? `${recSt.code} ${recSt.name}` : (t.recommendedStructureCode || '自动匹配');

      const dimsHtml = Object.entries(DIM_LABELS)
        .map(([k, label]) => {
          const score = Number(t.scores?.[k]?.score ?? 0);
          return `
            <div class="dim-cell">
              <div class="dim-cell-top"><span>${label}</span><span>${score}/5</span></div>
              <div class="dim-track"><div class="dim-fill" style="width:${(score / 5) * 100}%"></div></div>
            </div>`;
        })
        .join('');

      const primaryActionBtn = vetoed
        ? ''
        : t.status === 'scripted'
          ? `<button type="button" class="btn btn-secondary btn-sm" data-action="view-copy" data-id="${t.id}">查看文案</button>`
          : `<button type="button" class="btn btn-secondary btn-sm" data-action="gen-auto" data-id="${t.id}">写文案</button>`;

      return `
      <div class="topic-row ${vetoed ? 'vetoed' : ''} ${expanded ? 'expanded' : ''}" data-topic-id="${t.id}">
        <div class="topic-row-main" data-toggle-row="${t.id}">
          <div class="score-pill ${scoreClass}">${t.totalScore}</div>
          <div>
            <div class="topic-row-title">${escapeHtml(t.title)}</div>
            <div class="topic-row-sub">
              <span class="tag tag-indigo">${escapeHtml(t.topicZoneName || '综合')}</span>
              ${
                isAiHigh
                  ? `<span class="tag tag-green">AI 契合 ${t.aiFitScore}</span>`
                  : `<span class="tag">原题视角</span>`
              }
              <span>${escapeHtml(t.contentTypeName || '案例拆解')}</span>
              <span>封面：${escapeHtml(t.coverText)}</span>
              ${t.status === 'scripted' ? '<span class="tag tag-green">已写文案</span>' : ''}
              ${t.status === 'published' ? `<span class="tag">${t.perfViews ?? 0}播 / ${t.perfFollowers ?? 0}粉</span>` : ''}
              ${vetoed ? `<span class="tag tag-red">已拦截</span>` : ''}
            </div>
          </div>
          <div class="topic-row-right">
            ${primaryActionBtn}
            <span class="expand-chevron">▾</span>
          </div>
        </div>

        <div class="topic-drawer">
          <div class="drawer-meta-lines">
            <div><strong>原始命题：</strong>${escapeHtml(t.rawSignal)}</div>
            <div><strong>思考切口：</strong>${escapeHtml(t.coreAngle)}</div>
            <div><strong>AI 结合评估（${t.aiFitScore}分）：</strong>${escapeHtml(t.aiCombineAngle)}</div>
            <div><strong>建议叙事结构：</strong>${escapeHtml(recLabel)} · <strong>核心词：</strong>${escapeHtml((t.seoKeywords || []).join('、'))}</div>
          </div>
          ${vetoed ? `<div class="veto-inline">拦截原因：${escapeHtml(t.vetoFlags.join('；'))}</div>` : ''}
          ${t.perfDiagnosis ? `<div class="diagnosis-result">${escapeHtml(t.perfDiagnosis)}</div>` : ''}
          <div class="dim-bars-grid">${dimsHtml}</div>
          <div class="drawer-actions">
            ${
              !vetoed
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="gen-ai" data-id="${t.id}">结合 AI 写文案</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-action="gen-original" data-id="${t.id}">按原题视角写文案</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" data-action="feedback" data-id="${t.id}">数据复盘</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete" data-id="${t.id}">删除</button>
          </div>
        </div>
      </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-toggle-row]').forEach((rowMain) => {
    rowMain.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const id = Number(rowMain.dataset.toggleRow);
      if (state.expandedTopicIds.has(id)) {
        state.expandedTopicIds.delete(id);
      } else {
        state.expandedTopicIds.add(id);
      }
      rowMain.closest('.topic-row').classList.toggle('expanded');
    });
  });

  listEl.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleTopicAction(btn);
    });
  });
}

async function generateCopyAndOpen(topicId, angleMode, btn) {
  const orig = btn ? btn.textContent : '';
  if (btn) setBusy(btn, true, '撰写中...');
  try {
    const res = await apiFetch('/api/scripts/generate', {
      method: 'POST',
      body: JSON.stringify({ topicId, angleMode }),
    });
    state.selectedScriptId = res.script.id;
    state.isEditingScript = false;
    showToast('已生成视频文案', 'success');
    switchTab('scripts');
    loadTopicsOverview();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) setBusy(btn, false, orig);
  }
}

async function handleTopicAction(btn) {
  const action = btn.dataset.action;
  const id = Number(btn.dataset.id);
  const topic = state.topics.find((t) => t.id === id);

  if (action === 'gen-auto') {
    await generateCopyAndOpen(id, 'auto', btn);
  } else if (action === 'gen-ai') {
    await generateCopyAndOpen(id, 'ai_combine', btn);
  } else if (action === 'gen-original') {
    await generateCopyAndOpen(id, 'original', btn);
  } else if (action === 'view-copy') {
    await loadScripts();
    const existing = state.scripts.find((s) => s.topicId === id);
    if (existing) {
      state.selectedScriptId = existing.id;
    }
    switchTab('scripts');
  } else if (action === 'feedback') {
    openFeedbackModal(topic);
  } else if (action === 'delete') {
    await apiFetch(`/api/topics/${id}`, { method: 'DELETE' });
    state.expandedTopicIds.delete(id);
    showToast('已删除选题', 'success');
    loadTopics();
    loadTopicsOverview();
  }
}

/* ==================== 视图 2：视频文案（选题区域 + 纯净正文 + 文案体检） ==================== */
async function loadScripts() {
  const data = await apiFetch('/api/scripts');
  state.scripts = data.scripts || [];
  if (!state.selectedScriptId && state.scripts.length) {
    state.selectedScriptId = state.scripts[0].id;
  }
  renderScriptsSidebar();
  const current = state.scripts.find((s) => s.id === state.selectedScriptId) || state.scripts[0];
  if (current) {
    state.selectedScriptId = current.id;
    renderScriptWorkspace(current);
  } else {
    document.getElementById('workshopMain').innerHTML = `
      <div class="empty-state">
        <div style="margin-bottom:12px;">还没有生成视频文案</div>
        <button type="button" class="btn btn-primary" id="btnGoPickTopic">去「优质选题」挑选课题 →</button>
      </div>`;
    const goBtn = document.getElementById('btnGoPickTopic');
    if (goBtn) goBtn.onclick = () => switchTab('topics');
    document.getElementById('linterPanelBody').innerHTML = `<div class="empty-state">暂无数据</div>`;
  }
}

function renderScriptsSidebar() {
  document.getElementById('scriptCountBadge').textContent = String(state.scripts.length);
  const listEl = document.getElementById('scriptsSidebarList');
  if (!state.scripts.length) {
    listEl.innerHTML = `<div class="empty-state">暂无文案</div>`;
    return;
  }
  listEl.innerHTML = state.scripts
    .map(
      (s) => `
      <button type="button" class="script-nav-item ${s.id === state.selectedScriptId ? 'active' : ''}" data-script-id="${s.id}">
        <div class="script-nav-title">${escapeHtml(s.titleOptions?.[0] || s.topicTitle || `文案 #${s.id}`)}</div>
        <div class="script-nav-sub">
          <span>${escapeHtml(s.topicZoneName || '综合')} · ${s.aiAngleMode === 'ai_combine' ? '结合AI' : '原题视角'}</span>
          <span>${s.lintReport?.overallScore ?? 100}分</span>
        </div>
      </button>`
    )
    .join('');

  listEl.querySelectorAll('.script-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedScriptId = Number(btn.dataset.scriptId);
      state.isEditingScript = false;
      renderScriptsSidebar();
      const s = state.scripts.find((x) => x.id === state.selectedScriptId);
      if (s) renderScriptWorkspace(s);
    });
  });
}

function renderScriptWorkspace(script) {
  const mainEl = document.getElementById('workshopMain');
  const editing = state.isEditingScript;
  const stObj = state.structures.find((s) => s.code === script.structureCode);
  const ctName = state.contentTypes[script.contentType]?.name || '';
  const structureLabel = script.structureCode
    ? `${script.structureCode} ${script.structureName || stObj?.name || ''}`
    : script.hookType;
  const structureOptionsHtml = [
    '<option value="">自动匹配调研结构</option>',
    ...state.structures.map(
      (st) =>
        `<option value="${escapeHtml(st.code)}" ${script.structureCode === st.code ? 'selected' : ''}>${escapeHtml(st.code)} ${escapeHtml(st.name)}</option>`
    ),
  ].join('');

  const paragraphs = (script.paragraphs && script.paragraphs.length > 0)
    ? script.paragraphs
    : String(script.fullText || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  mainEl.innerHTML = `
    <!-- 上半区：独立的选题区域 -->
    <div class="topic-context-zone">
      <div class="context-zone-head">
        <div class="context-zone-tags">
          <span class="zone-badge">选题区域 · ${escapeHtml(script.topicZoneName || '综合观察')}</span>
          ${script.topicScore ? `<span class="tag">选题评分 ${script.topicScore}</span>` : ''}
          <span class="tag ${script.topicAiFitScore >= 75 ? 'tag-green' : ''}">AI 契合 ${script.topicAiFitScore ?? 0}</span>
        </div>
        <button type="button" class="btn-link" id="btnBackToTopics">更换选题</button>
      </div>
      <div class="context-zone-lines">
        <div><strong>原始命题：</strong>${escapeHtml(script.topicRawSignal || script.topicTitle || '')}</div>
        ${script.topicCoreAngle ? `<div><strong>思考切口：</strong>${escapeHtml(script.topicCoreAngle)}</div>` : ''}
        ${script.topicAiCombineAngle ? `<div><strong>AI 结合建议：</strong>${escapeHtml(script.topicAiCombineAngle)}</div>` : ''}
      </div>
    </div>

    <!-- 下半区：纯净的视频文案区 -->
    <div class="copy-stage-zone">
      <div class="stage-toolbar">
        <div class="stage-toolbar-left">
          <select id="wsAngleSelect" class="compact-select">
            <option value="ai_combine" ${script.aiAngleMode === 'ai_combine' ? 'selected' : ''}>结合 AI 视角</option>
            <option value="original" ${script.aiAngleMode === 'original' ? 'selected' : ''}>保持原题视角</option>
          </select>
          <select id="wsTierSelect" class="compact-select">
            <option value="short_60s" ${script.durationTier === 'short_60s' ? 'selected' : ''}>精炼短篇</option>
            <option value="mid_2_4m" ${script.durationTier === 'mid_2_4m' ? 'selected' : ''}>标准中篇</option>
            <option value="long_5_10m" ${script.durationTier === 'long_5_10m' ? 'selected' : ''}>深度长篇</option>
          </select>
          <select id="wsStructureSelect" class="compact-select">
            ${structureOptionsHtml}
          </select>
          <button type="button" class="btn btn-ghost btn-sm" id="btnRegenScript">↻ 重新撰写</button>
          <button type="button" class="btn btn-ghost btn-sm" id="btnToggleEdit">${editing ? '取消编辑' : '编辑文案'}</button>
        </div>
        <div class="stage-toolbar-right">
          ${
            editing
              ? `<button type="button" class="btn btn-primary btn-sm" id="btnSaveScriptEdits">保存并体检</button>`
              : `<button type="button" class="btn btn-primary btn-sm" id="btnPrimaryCopy">复制文案</button>`
          }
          <button type="button" class="btn btn-ghost btn-sm" id="btnCopyTitle0">复制标题</button>
          <a class="btn btn-ghost btn-sm" href="/api/scripts/${script.id}/export">导出 .md</a>
        </div>
      </div>

      ${
        editing
          ? `
          <div class="edit-meta-fields">
            <label class="field">
              <span>视频主标题</span>
              <input type="text" id="editTitleInput" value="${escapeHtml(script.titleOptions?.[0] || '')}" />
            </label>
            <label class="field">
              <span>封面短句（≤12字）</span>
              <input type="text" id="editCoverInput" maxlength="12" value="${escapeHtml(script.coverText || '')}" />
            </label>
          </div>
          <textarea class="pure-copy-editor" id="editFullTextArea" rows="16">${escapeHtml(script.fullText || '')}</textarea>
        `
          : `
          <div class="stage-title-row">
            <h2 class="stage-title">${escapeHtml(script.titleOptions?.[0] || '')}</h2>
          </div>

          <div class="stage-tags">
            <span class="tag tag-indigo">封面：${escapeHtml(script.coverText)}</span>
            <span class="tag">${escapeHtml(structureLabel)}</span>
            ${ctName ? `<span class="tag">${escapeHtml(ctName)}</span>` : ''}
            <span class="tag">${escapeHtml((script.hashtags || []).join(' '))}</span>
          </div>

          <details class="pack-more">
            <summary>备选标题与结构依据</summary>
            <div class="pack-more-body">
              ${stObj?.basis ? `<div><strong>调研依据：</strong>${escapeHtml(stObj.basis)}</div>` : ''}
              <div><strong>备选标题：</strong>${escapeHtml((script.titleOptions || []).slice(1).join(' ｜ ') || '无')}</div>
            </div>
          </details>

          <article class="pure-copy-article">
            ${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
          </article>
        `
      }
    </div>
  `;

  document.getElementById('btnBackToTopics').onclick = () => switchTab('topics');
  document.getElementById('btnCopyTitle0').onclick = () => copyText(script.titleOptions?.[0] || '', '主标题');

  if (!editing) {
    document.getElementById('btnPrimaryCopy').onclick = () =>
      copyText(`${script.titleOptions?.[0] || ''}\n\n${script.fullText || ''}`.trim(), '视频文案');
  } else {
    document.getElementById('btnSaveScriptEdits').onclick = async () => {
      const nextTitle = document.getElementById('editTitleInput').value.trim();
      const nextCover = document.getElementById('editCoverInput').value.trim();
      const nextFullText = document.getElementById('editFullTextArea').value;
      const res = await apiFetch(`/api/scripts/${script.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: nextTitle,
          coverText: nextCover,
          fullText: nextFullText,
        }),
      });
      state.isEditingScript = false;
      const idx = state.scripts.findIndex((s) => s.id === script.id);
      if (idx !== -1) state.scripts[idx] = res.script;
      renderScriptWorkspace(res.script);
      renderScriptsSidebar();
      showToast(`已保存并体检：${res.script.lintReport.overallScore} 分`, 'success');
    };
  }

  document.getElementById('btnToggleEdit').onclick = () => {
    state.isEditingScript = !state.isEditingScript;
    renderScriptWorkspace(script);
  };

  document.getElementById('btnRegenScript').onclick = async () => {
    const angleMode = document.getElementById('wsAngleSelect').value;
    const tier = document.getElementById('wsTierSelect').value;
    const structureCode = document.getElementById('wsStructureSelect')?.value || '';
    const btn = document.getElementById('btnRegenScript');
    setBusy(btn, true, '撰写中...');
    try {
      const res = await apiFetch('/api/scripts/generate', {
        method: 'POST',
        body: JSON.stringify({
          topicId: script.topicId,
          durationTier: tier,
          structureCode,
          angleMode,
        }),
      });
      state.selectedScriptId = res.script.id;
      state.isEditingScript = false;
      showToast('已按新设置重新撰写文案', 'success');
      await loadScripts();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '↻ 重新撰写');
    }
  };

  renderLinterPanel(script);
}

function renderLinterPanel(script) {
  const el = document.getElementById('linterPanelBody');
  const report = script.lintReport;
  if (!report || !Array.isArray(report.checks)) {
    el.innerHTML = `<div class="empty-state">暂无体检数据</div>`;
    return;
  }

  const warn = report.overallScore < 100;
  el.innerHTML = `
    <div class="linter-score-head">
      <div>
        <span class="linter-big-num ${warn ? 'warn' : ''}">${report.overallScore}</span>
        <span class="muted-note" style="margin-left:6px;">${report.passedCount}/${report.totalChecks} 通过 · ${report.wordCount}字</span>
      </div>
      ${warn ? `<button type="button" class="btn btn-ghost btn-sm" id="btnPurifyScript">一键净化</button>` : ''}
    </div>
    <div class="linter-list">
      ${report.checks
        .map(
          (c) => `
        <details class="linter-detail-row ${c.passed ? 'pass' : 'fail'}" ${c.passed ? '' : 'open'}>
          <summary>
            <span class="linter-icon">${c.passed ? '✓' : '!'}</span>
            <span>${escapeHtml(c.name)}</span>
          </summary>
          <div class="linter-detail-text">${escapeHtml(c.detail)}</div>
        </details>`
        )
        .join('')}
    </div>
  `;

  const purifyBtn = document.getElementById('btnPurifyScript');
  if (purifyBtn) {
    purifyBtn.onclick = async () => {
      const res = await apiFetch(`/api/scripts/${script.id}/purify`, { method: 'POST', body: '{}' });
      const idx = state.scripts.findIndex((s) => s.id === script.id);
      if (idx !== -1) state.scripts[idx] = res.script;
      renderScriptWorkspace(res.script);
      renderScriptsSidebar();
      showToast('已净化并完成重检', 'success');
    };
  }
}

/* ==================== 视图 3：设置 ==================== */
function syncLlmVisibility() {
  const checked = document.getElementById('cfgLlmEnabled').checked;
  document.getElementById('llmConfigBody').classList.toggle('hidden', !checked);
  const model = document.getElementById('cfgLlmModel').value.trim();
  document.getElementById('llmSwitchSub').textContent = checked
    ? `已启用 · ${model || '待填模型'}`
    : '未启用 · 使用内置调研公式引擎';
}

function syncScheduleSummary() {
  const enabled = document.getElementById('cfgScheduleEnabled').checked;
  const time = document.getElementById('cfgScheduleTime').value || '08:30';
  document.getElementById('scheduleSummaryStatus').textContent = enabled ? `每日 ${time}` : '未开启';
}

async function loadSettings() {
  const data = await apiFetch('/api/settings');
  state.settings = data.settings;
  state.douyinCli = data.douyinCli;
  renderSettings(data.settings, data.douyinCli);
}

function renderSettings(cfg, cli) {
  document.getElementById('cfgAccountName').value = cfg.accountName || '';
  document.getElementById('cfgSeriesTitle').value = cfg.seriesTitle || '';
  document.getElementById('cfgSeriesEp').value = cfg.seriesNextEpisode || 1;
  document.getElementById('cfgDefaultTier').value = cfg.defaultDurationTier || 'mid_2_4m';
  document.getElementById('cfgTargetAudience').value = cfg.targetAudience || '';
  document.getElementById('cfgConversionCta').value = cfg.conversionCta || '';

  const llm = cfg.llmProvider || {};
  document.getElementById('cfgLlmEnabled').checked = Boolean(llm.enabled);
  document.getElementById('cfgLlmPreset').value = llm.preset || 'deepseek';
  document.getElementById('cfgLlmModel').value = llm.model || '';
  document.getElementById('cfgLlmBaseUrl').value = llm.baseUrl || '';
  document.getElementById('cfgLlmApiKey').value = llm.apiKey || '';
  syncLlmVisibility();

  document.getElementById('cfgScheduleEnabled').checked = Boolean(cfg.scheduleEnabled);
  document.getElementById('cfgScheduleTime').value = cfg.scheduleTime || '08:30';
  document.getElementById('cfgFeishuWebhook').value = cfg.feishuWebhookUrl || '';
  syncScheduleSummary();

  document.getElementById('cliInstallBadge').textContent = cli.installed ? '已就绪' : '未安装';
  document.getElementById('cliStatusBox').textContent = cli.capabilitiesNote;
}

/* ==================== 弹窗：数据复盘 ==================== */
function openFeedbackModal(topic) {
  if (!topic) return;
  document.getElementById('fbTopicId').value = topic.id;
  document.getElementById('fbTopicTitle').textContent = topic.title;
  document.getElementById('fbViews').value = topic.perfViews ?? '';
  document.getElementById('fbFollowers').value = topic.perfFollowers ?? '';
  document.getElementById('fbNotes').value = '';
  const diagEl = document.getElementById('fbDiagnosisResult');
  if (topic.perfDiagnosis) {
    diagEl.textContent = topic.perfDiagnosis;
    diagEl.classList.remove('hidden');
  } else {
    diagEl.classList.add('hidden');
  }
  document.getElementById('feedbackModal').classList.remove('hidden');
}

/* ==================== 事件绑定 ==================== */
function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('engineStatusPill').addEventListener('click', () => switchTab('settings'));

  document.getElementById('btnScanTopics').addEventListener('click', async () => {
    const btn = document.getElementById('btnScanTopics');
    setBusy(btn, true, '扫描中...');
    try {
      const res = await apiFetch('/api/scan', { method: 'POST', body: '{}' });
      showToast(`新增 ${res.insertedCount} 条选题`, 'success');
      loadTopicsOverview();
      loadTopics();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '扫描新选题');
    }
  });

  document.getElementById('manualIdeaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawIdea = document.getElementById('manualRawIdea').value.trim();
    if (!rawIdea) return;
    const btn = document.getElementById('btnManualTransform');
    setBusy(btn, true, '评估中...');
    try {
      const res = await apiFetch('/api/topics/manual', {
        method: 'POST',
        body: JSON.stringify({
          rawIdea,
          preferredFormula: document.getElementById('manualFormula').value,
          preferredLeg: document.getElementById('manualLeg').value,
        }),
      });
      document.getElementById('manualRawIdea').value = '';
      showToast(`已入库：选题 ${res.topic.totalScore} 分 · AI契合 ${res.topic.aiFitScore}`, 'success');
      state.expandedTopicIds.add(res.topic.id);
      await loadTopicsOverview();
      await loadTopics();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '评估入库');
    }
  });

  // 选题区域分段
  document.querySelectorAll('#zoneSegmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.zoneFilter = btn.dataset.zone;
      document.querySelectorAll('#zoneSegmented .seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      loadTopics();
    });
  });

  // 质量档位分段
  document.querySelectorAll('#tierSegmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tierFilter = btn.dataset.tier;
      document.querySelectorAll('#tierSegmented .seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      loadTopics();
    });
  });

  ['topicSortFilter', 'topicStatusFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadTopics);
  });
  document.getElementById('topicSearchInput').addEventListener('input', () => {
    clearTimeout(window.__topicSearchTimer);
    window.__topicSearchTimer = setTimeout(loadTopics, 220);
  });

  // 设置页开关
  document.getElementById('cfgLlmEnabled').addEventListener('change', syncLlmVisibility);
  document.getElementById('cfgScheduleEnabled').addEventListener('change', syncScheduleSummary);
  document.getElementById('cfgScheduleTime').addEventListener('change', syncScheduleSummary);

  document.getElementById('cfgLlmPreset').addEventListener('change', (e) => {
    const p = LLM_PRESETS[e.target.value];
    if (p) {
      document.getElementById('cfgLlmBaseUrl').value = p.baseUrl;
      document.getElementById('cfgLlmModel').value = p.model;
    }
  });

  function collectSettingsPayload() {
    return {
      accountName: document.getElementById('cfgAccountName').value.trim(),
      seriesTitle: document.getElementById('cfgSeriesTitle').value.trim(),
      seriesNextEpisode: Number(document.getElementById('cfgSeriesEp').value || 1),
      defaultDurationTier: document.getElementById('cfgDefaultTier').value,
      targetAudience: document.getElementById('cfgTargetAudience').value.trim(),
      conversionCta: document.getElementById('cfgConversionCta').value.trim(),
      scheduleEnabled: document.getElementById('cfgScheduleEnabled').checked,
      scheduleTime: document.getElementById('cfgScheduleTime').value,
      feishuWebhookUrl: document.getElementById('cfgFeishuWebhook').value.trim(),
      llmProvider: {
        enabled: document.getElementById('cfgLlmEnabled').checked,
        preset: document.getElementById('cfgLlmPreset').value,
        baseUrl: document.getElementById('cfgLlmBaseUrl').value.trim(),
        model: document.getElementById('cfgLlmModel').value.trim(),
        apiKey: document.getElementById('cfgLlmApiKey').value.trim(),
      },
    };
  }

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(collectSettingsPayload()),
    });
    state.settings = res.settings;
    showToast('设置已保存', 'success');
    loadTopicsOverview();
  });

  document.getElementById('btnTestLlm').addEventListener('click', async () => {
    const out = document.getElementById('llmTestResult');
    out.textContent = '连接中...';
    try {
      const res = await apiFetch('/api/settings/test-llm', {
        method: 'POST',
        body: JSON.stringify({ llmProvider: collectSettingsPayload().llmProvider }),
      });
      out.textContent = `连接成功：${res.reply}`;
      showToast('模型测试通过', 'success');
    } catch (err) {
      out.textContent = `失败：${err.message}`;
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btnTestFeishu').addEventListener('click', async () => {
    try {
      const url = document.getElementById('cfgFeishuWebhook').value.trim();
      const res = await apiFetch('/api/settings/test-feishu', {
        method: 'POST',
        body: JSON.stringify({ feishuWebhookUrl: url }),
      });
      showToast(res.message || '推送成功', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btnCopySchedulerCmd').addEventListener('click', () => {
    const t = document.getElementById('cfgScheduleTime').value || '08:30';
    const cmd = `schtasks /Create /SC DAILY /TN "TopicCopyDailyScan" /TR "node e:\\codex-all\\viedio_study\\studio\\cli-daily.mjs" /ST ${t} /F`;
    copyText(cmd, '计划任务命令');
  });

  document.getElementById('btnSyncDouyinCli').addEventListener('click', async () => {
    const res = await apiFetch('/api/douyin-cli/sync', { method: 'POST', body: '{}' });
    showToast(res.message, res.ok ? 'success' : 'info');
  });

  document.getElementById('btnCopyCliInstall').addEventListener('click', () => {
    if (state.douyinCli?.installCommandPowershell) {
      copyText(state.douyinCli.installCommandPowershell, 'CLI 安装命令');
    }
  });

  document.getElementById('btnCloseFeedback').addEventListener('click', () => {
    document.getElementById('feedbackModal').classList.add('hidden');
  });

  document.getElementById('feedbackForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number(document.getElementById('fbTopicId').value);
    const res = await apiFetch(`/api/topics/${id}/feedback`, {
      method: 'POST',
      body: JSON.stringify({
        views: Number(document.getElementById('fbViews').value || 0),
        followers: Number(document.getElementById('fbFollowers').value || 0),
        notes: document.getElementById('fbNotes').value.trim(),
      }),
    });
    const diagEl = document.getElementById('fbDiagnosisResult');
    diagEl.textContent = `转化率 ${res.diagnosis.conversionRatePercent}%（参考 ${res.diagnosis.baselinePercent}%）\n${res.diagnosis.summary}`;
    diagEl.classList.remove('hidden');
    showToast('已生成诊断', 'success');
    loadTopics();
  });
}

bindEvents();
Promise.all([loadStructures(), loadTopicsOverview(), loadTopics()]).catch((err) => showToast(err.message, 'error'));
