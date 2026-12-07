const DIM_LABELS = {
  A: '受众(20%)',
  B: '低门槛(15%)',
  I: '痛点(15%)',
  M: '风口(10%)',
  diff: '差异(15%)',
  utility: '实用(10%)',
  fit: '契合(10%)',
  pack: '包装(5%)',
};

const LLM_PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  doubao: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-pro-32k' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
};

const state = {
  activeTab: 'dashboard',
  dashboard: null,
  topics: [],
  tierFilter: 'all',
  expandedTopicIds: new Set(),
  scripts: [],
  selectedScriptId: null,
  isEditingScript: false,
  structures: [],
  contentTypes: {},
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

function formatTtsForReading(text) {
  const escaped = escapeHtml(text);
  return escaped.replace(/\[(停顿[^\]]+|重音[:：]?\s*[^\]]+|语速[^\]]+)\]/g, (_, inner) => {
    return `<span class="tts-chip">${inner}</span>`;
  });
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

  if (tabName === 'topics') loadTopics();
  if (tabName === 'scripts') loadScripts();
  if (tabName === 'settings') loadSettings();
}

/* ==================== 视图 1：今日 ==================== */
async function loadDashboard() {
  const data = await apiFetch('/api/dashboard');
  state.dashboard = data;
  state.settings = data.settings;
  state.douyinCli = data.douyinCli;
  if (!state.selectedScriptId && data.latestScript) {
    state.selectedScriptId = data.latestScript.id;
  }
  renderDashboard(data);
}

function renderDashboard(data) {
  const pill = document.getElementById('engineStatusPill');
  const pillText = document.getElementById('engineStatusText');
  if (data.llmReady) {
    pillText.textContent = data.settings.llmProvider.model;
    pill.classList.add('live');
  } else {
    pillText.textContent = '公式引擎';
    pill.classList.remove('live');
  }

  document.getElementById('brandSub').textContent = data.settings.accountName || 'AI 获客';

  const s = data.stats;
  const lb = s.legBalance;
  document.getElementById('metricStrip').innerHTML = `
    <div class="metric-numbers">
      <div class="metric-item">
        <span class="metric-val" style="color:var(--green)">${s.doNowPendingCount}</span>
        <span class="metric-lbl">待拍高分</span>
      </div>
      <div class="metric-item">
        <span class="metric-val">${s.totalTopics}</span>
        <span class="metric-lbl">选题储备</span>
      </div>
      <div class="metric-item">
        <span class="metric-val">${s.totalScripts}</span>
        <span class="metric-lbl">已出脚本</span>
      </div>
    </div>
    <div class="leg-mini-wrap">
      <div class="leg-mini-head">
        <span>引流 ${lb.trafficRatio}% · 承接 ${lb.trustRatio}%</span>
        ${lb.needsMoreTrust ? '<span class="tag tag-amber">建议补连载</span>' : '<span class="tag tag-green">配比均衡</span>'}
      </div>
      <div class="leg-mini-bar">
        <div class="leg-mini-traffic" style="width:${lb.trafficRatio}%"></div>
        <div class="leg-mini-trust" style="width:${lb.trustRatio}%"></div>
      </div>
    </div>
  `;

  const hero = document.getElementById('heroStage');
  const latest = data.latestScript;
  if (!latest) {
    hero.innerHTML = `
      <div class="hero-meta"><span class="tag tag-indigo">今日待生成</span></div>
      <h1 class="hero-title">尚未生成今日精选脚本</h1>
      <div class="hero-hook">点击下方按钮扫描最新 AI 选题并生成 1 篇高留存口播脚本。</div>
      <div class="hero-actions">
        <button type="button" class="btn btn-primary" id="btnHeroGenerate">生成今日精选</button>
      </div>
    `;
    document.getElementById('btnHeroGenerate').onclick = runTodayPipelineFromHero;
  } else {
    const isAvatar = latest.presenterMode === 'avatar';
    const modeLabel = isAvatar ? '数字人 + 录屏' : '真人 + 画中画';
    const firstHook = latest.segments?.[0]?.spokenText || '';
    hero.innerHTML = `
      <div class="hero-meta">
        <span class="tag tag-indigo">今日首推</span>
        <span class="tag">${escapeHtml(modeLabel)}</span>
        <span class="tag tag-green">质检 ${latest.lintReport?.overallScore ?? 100} 分</span>
      </div>
      <h1 class="hero-title">${escapeHtml(latest.titleOptions?.[0] || '')}</h1>
      <div class="hero-hook">
        <div class="hero-cover-line">封面大字：${escapeHtml(latest.coverText)}</div>
        <div>${formatTtsForReading(firstHook)}</div>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn btn-primary" id="btnHeroOpenScript">打开脚本开拍 →</button>
        <button type="button" class="btn btn-secondary" id="btnHeroCopyPrimary">${isAvatar ? '复制数字人配音稿' : '复制提词器口播稿'}</button>
        <button type="button" class="btn btn-ghost" id="btnHeroRefresh">↻ 更新今日精选</button>
      </div>
    `;

    document.getElementById('btnHeroOpenScript').onclick = () => {
      state.selectedScriptId = latest.id;
      switchTab('scripts');
    };
    document.getElementById('btnHeroCopyPrimary').onclick = () => {
      copyText(isAvatar ? latest.avatarTtsText : latest.cleanSpokenText, isAvatar ? '数字人配音稿' : '提词器口播稿');
    };
    document.getElementById('btnHeroRefresh').onclick = runTodayPipelineFromHero;
  }

  const runs = data.recentRuns || [];
  const latestRun = runs[0];
  document.getElementById('latestRunSummary').textContent = latestRun
    ? `最近更新：${latestRun.createdAt.slice(11, 16)} · ${latestRun.notes}`
    : '最近更新：暂无记录';

  document.getElementById('recentRunsList').innerHTML = runs
    .map(
      (r) => `
      <div class="run-item">
        <span>${escapeHtml(r.notes || r.runKind)}</span>
        <span style="color:var(--text-tertiary)">${escapeHtml(r.createdAt.slice(0, 16).replace('T', ' '))}</span>
      </div>`
    )
    .join('');
}

async function runTodayPipelineFromHero(e) {
  const btn = e.currentTarget;
  const orig = btn.textContent;
  setBusy(btn, true, '生成中...');
  try {
    const res = await apiFetch('/api/pipeline/run', { method: 'POST', body: '{}' });
    if (res.generatedScripts?.[0]) {
      state.selectedScriptId = res.generatedScripts[0].id;
    }
    showToast(`新增 ${res.scanRes.insertedCount} 条选题，已生成 ${res.generatedScripts.length} 篇脚本`, 'success');
    await loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy(btn, false, orig);
  }
}

async function loadStructures() {
  const data = await apiFetch('/api/structures');
  state.structures = data.structures || [];
  state.contentTypes = data.contentTypes || {};
  const typeSel = document.getElementById('topicTypeFilter');
  if (typeSel) {
    const cur = typeSel.value || 'all';
    typeSel.innerHTML = `<option value="all">全部类型</option>${Object.values(state.contentTypes)
      .map((ct) => `<option value="${escapeHtml(ct.code)}">${escapeHtml(ct.name)}</option>`)
      .join('')}`;
    typeSel.value = cur;
  }
}

/* ==================== 视图 2：选题库 ==================== */
async function loadTopics() {
  const q = document.getElementById('topicSearchInput').value.trim();
  const leg = document.getElementById('topicLegFilter').value;
  const contentType = document.getElementById('topicTypeFilter')?.value || 'all';
  const status = document.getElementById('topicStatusFilter').value;
  const qs = new URLSearchParams({ q, leg, tier: state.tierFilter, contentType, status }).toString();
  const data = await apiFetch(`/api/topics?${qs}`);
  state.topics = data.topics || [];
  renderTopics();
}

function renderTopics() {
  const listEl = document.getElementById('topicsList');
  if (!state.topics.length) {
    listEl.innerHTML = `<div class="empty-state">暂无匹配选题，可切换筛选或点击右上角“扫描新选题”。</div>`;
    return;
  }

  listEl.innerHTML = state.topics
    .map((t) => {
      const vetoed = t.vetoFlags?.length > 0;
      const scoreClass = vetoed || t.totalScore < 65 ? 'low' : t.totalScore >= 80 ? 'high' : 'mid';
      const expanded = state.expandedTopicIds.has(t.id);
      const legLabel = t.legType === 'trust' ? '承接腿' : '引流腿';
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

      return `
      <div class="topic-row ${vetoed ? 'vetoed' : ''} ${expanded ? 'expanded' : ''}" data-topic-id="${t.id}">
        <div class="topic-row-main" data-toggle-row="${t.id}">
          <div class="score-pill ${scoreClass}">${t.totalScore}</div>
          <div>
            <div class="topic-row-title">${escapeHtml(t.title)}</div>
            <div class="topic-row-sub">
              <span class="tag ${t.legType === 'trust' ? 'tag-green' : 'tag-indigo'}">${legLabel}</span>
              <span class="tag">${escapeHtml(t.contentTypeName || '老板落地案例')}</span>
              <span>${escapeHtml(t.formulaName)}</span>
              <span>封面：${escapeHtml(t.coverText)}</span>
              ${t.status === 'scripted' ? '<span class="tag tag-green">已出脚本</span>' : ''}
              ${t.status === 'published' ? `<span class="tag">${t.perfViews ?? 0}播 / ${t.perfFollowers ?? 0}粉</span>` : ''}
              ${vetoed ? `<span class="tag tag-red">一票否决</span>` : ''}
            </div>
          </div>
          <div class="topic-row-right">
            ${!vetoed ? `<button type="button" class="btn btn-secondary btn-sm" data-action="gen-default" data-id="${t.id}">写脚本</button>` : ''}
            <span class="expand-chevron">▾</span>
          </div>
        </div>

        <div class="topic-drawer">
          <div class="drawer-meta-lines">
            <div><strong>推荐结构：</strong>${escapeHtml(recLabel)}</div>
            <div><strong>原始信号：</strong>${escapeHtml(t.rawSignal)}</div>
            <div><strong>切入与缺点：</strong>${escapeHtml(t.coreAngle)}</div>
            <div><strong>搜索词：</strong>${escapeHtml((t.seoKeywords || []).join('、'))}</div>
          </div>
          ${vetoed ? `<div class="veto-inline">拦截原因：${escapeHtml(t.vetoFlags.join('；'))}</div>` : ''}
          ${t.perfDiagnosis ? `<div class="diagnosis-result">${escapeHtml(t.perfDiagnosis)}</div>` : ''}
          <div class="dim-bars-grid">${dimsHtml}</div>
          <div class="drawer-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="gen-avatar" data-id="${t.id}">数字人脚本</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="gen-real" data-id="${t.id}">真人脚本</button>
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

async function handleTopicAction(btn) {
  const action = btn.dataset.action;
  const id = Number(btn.dataset.id);
  const topic = state.topics.find((t) => t.id === id);

  if (action === 'gen-default' || action === 'gen-avatar' || action === 'gen-real') {
    const mode =
      action === 'gen-avatar'
        ? 'avatar'
        : action === 'gen-real'
          ? 'real_person'
          : topic?.legType === 'trust'
            ? 'real_person'
            : state.settings?.defaultPresenterMode || 'avatar';
    const orig = btn.textContent;
    setBusy(btn, true, '生成中...');
    try {
      const res = await apiFetch('/api/scripts/generate', {
        method: 'POST',
        body: JSON.stringify({ topicId: id, presenterMode: mode }),
      });
      state.selectedScriptId = res.script.id;
      state.isEditingScript = false;
      showToast(`已生成脚本 #${res.script.id}`, 'success');
      switchTab('scripts');
      loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, orig);
    }
  } else if (action === 'feedback') {
    openFeedbackModal(topic);
  } else if (action === 'delete') {
    await apiFetch(`/api/topics/${id}`, { method: 'DELETE' });
    state.expandedTopicIds.delete(id);
    showToast('已删除选题', 'success');
    loadTopics();
    loadDashboard();
  }
}

/* ==================== 视图 3：脚本 ==================== */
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
    document.getElementById('workshopMain').innerHTML = `<div class="empty-state">暂无脚本，可在“今日”或“选题库”生成。</div>`;
    document.getElementById('linterPanelBody').innerHTML = `<div class="empty-state">暂无数据</div>`;
  }
}

function renderScriptsSidebar() {
  document.getElementById('scriptCountBadge').textContent = String(state.scripts.length);
  const listEl = document.getElementById('scriptsSidebarList');
  if (!state.scripts.length) {
    listEl.innerHTML = `<div class="empty-state">暂无脚本</div>`;
    return;
  }
  listEl.innerHTML = state.scripts
    .map(
      (s) => `
      <button type="button" class="script-nav-item ${s.id === state.selectedScriptId ? 'active' : ''}" data-script-id="${s.id}">
        <div class="script-nav-title">${escapeHtml(s.titleOptions?.[0] || s.topicTitle || `脚本 #${s.id}`)}</div>
        <div class="script-nav-sub">
          <span>${s.presenterMode === 'avatar' ? '数字人' : '真人出镜'}</span>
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
  const isAvatar = script.presenterMode === 'avatar';
  const editing = state.isEditingScript;
  const stObj = state.structures.find((s) => s.code === script.structureCode);
  const ctName = state.contentTypes[script.contentType]?.name || '';
  const structureLabel = script.structureCode
    ? `${script.structureCode} ${script.structureName || stObj?.name || ''}`
    : script.hookType;
  const structureOptionsHtml = [
    '<option value="">自动匹配结构</option>',
    ...state.structures.map(
      (st) =>
        `<option value="${escapeHtml(st.code)}" ${script.structureCode === st.code ? 'selected' : ''}>${escapeHtml(st.code)} ${escapeHtml(st.name)}</option>`
    ),
  ].join('');

  mainEl.innerHTML = `
    <div class="stage-toolbar">
      <div class="stage-toolbar-left">
        <select id="wsModeSelect" class="compact-select">
          <option value="avatar" ${isAvatar ? 'selected' : ''}>数字人 + 录屏</option>
          <option value="real_person" ${!isAvatar ? 'selected' : ''}>真人 + 画中画</option>
        </select>
        <select id="wsTierSelect" class="compact-select">
          <option value="short_60s" ${script.durationTier === 'short_60s' ? 'selected' : ''}>60秒短片</option>
          <option value="mid_2_4m" ${script.durationTier === 'mid_2_4m' ? 'selected' : ''}>2-4分实测</option>
          <option value="long_5_10m" ${script.durationTier === 'long_5_10m' ? 'selected' : ''}>5-10分深度</option>
        </select>
        <select id="wsStructureSelect" class="compact-select">
          ${structureOptionsHtml}
        </select>
        <button type="button" class="btn btn-ghost btn-sm" id="btnRegenScript">↻ 重生成</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btnToggleEdit">${editing ? '取消编辑' : '编辑台词'}</button>
      </div>
      <div class="stage-toolbar-right">
        ${
          editing
            ? `<button type="button" class="btn btn-primary btn-sm" id="btnSaveScriptEdits">保存并重检</button>`
            : `<button type="button" class="btn btn-primary btn-sm" id="btnPrimaryCopy">${isAvatar ? '复制数字人配音稿' : '复制提词器口播稿'}</button>`
        }
        <button type="button" class="btn btn-ghost btn-sm" id="btnSecondaryCopy">${isAvatar ? '复制纯享稿' : '复制TTS稿'}</button>
        <a class="btn btn-ghost btn-sm" href="/api/scripts/${script.id}/export">导出 .md</a>
      </div>
    </div>

    <div class="stage-title-row">
      <h2 class="stage-title">${escapeHtml(script.titleOptions?.[0] || '')}</h2>
      <button type="button" class="btn btn-ghost btn-sm" id="btnCopyTitle0">复制标题</button>
    </div>

    <div class="stage-tags">
      <span class="tag tag-indigo">封面：${escapeHtml(script.coverText)}</span>
      <span class="tag">${escapeHtml(structureLabel)}</span>
      ${ctName ? `<span class="tag">${escapeHtml(ctName)}</span>` : ''}
      <span class="tag">${escapeHtml((script.hashtags || []).join(' '))}</span>
    </div>

    <details class="pack-more">
      <summary>备选标题、必念检索词与混音参数</summary>
      <div class="pack-more-body">
        ${stObj?.basis ? `<div><strong>研究依据：</strong>${escapeHtml(stObj.basis)}</div>` : ''}
        <div><strong>备选标题：</strong>${escapeHtml((script.titleOptions || []).slice(1).join(' ｜ '))}</div>
        <div><strong>前30秒 ASR 必念词：</strong>${escapeHtml((script.asrKeywords || []).join('、'))}</div>
        <div><strong>混音标准：</strong>${escapeHtml(script.bgmMixGuide)}</div>
      </div>
    </details>

    <div class="timeline-list">
      ${(script.segments || [])
        .map(
          (seg, idx) => `
        <div class="timeline-item">
          <div class="timeline-head">
            <span class="timeline-time">${escapeHtml(seg.timeRange)}</span>
            <span class="timeline-phase">${escapeHtml(seg.phase)}</span>
          </div>
          ${
            editing
              ? `<textarea class="timeline-spoken-edit" data-seg-idx="${idx}" rows="3">${escapeHtml(seg.spokenText)}</textarea>`
              : `<div class="timeline-spoken-read">${formatTtsForReading(seg.spokenText)}</div>`
          }
          <div class="timeline-cues-line">
            <span><strong>画面：</strong>${escapeHtml(seg.visualCue)}</span>
            <span><strong>字幕：</strong>${escapeHtml(seg.subtitleCard)} · <strong>声效：</strong>${escapeHtml(seg.audioCue)}</span>
          </div>
        </div>`
        )
        .join('')}
    </div>

    <div class="stage-footer-box">
      <strong>尾段截屏清单</strong>
      <pre>${escapeHtml(script.checklistCard)}</pre>
      <div><strong>评论埋点：</strong>${escapeHtml(script.commentTrigger)}</div>
    </div>
  `;

  document.getElementById('btnCopyTitle0').onclick = () => copyText(script.titleOptions?.[0] || '', '主标题');
  document.getElementById('btnSecondaryCopy').onclick = () =>
    copyText(isAvatar ? script.cleanSpokenText : script.avatarTtsText, isAvatar ? '纯享口播稿' : 'TTS配音稿');

  if (!editing) {
    document.getElementById('btnPrimaryCopy').onclick = () =>
      copyText(isAvatar ? script.avatarTtsText : script.cleanSpokenText, isAvatar ? '数字人配音稿' : '提词器口播稿');
  } else {
    document.getElementById('btnSaveScriptEdits').onclick = async () => {
      const updatedSegments = (script.segments || []).map((seg, idx) => {
        const ta = mainEl.querySelector(`textarea[data-seg-idx="${idx}"]`);
        return { ...seg, spokenText: ta ? ta.value : seg.spokenText };
      });
      const res = await apiFetch(`/api/scripts/${script.id}`, {
        method: 'PUT',
        body: JSON.stringify({ segments: updatedSegments }),
      });
      state.isEditingScript = false;
      const idx = state.scripts.findIndex((s) => s.id === script.id);
      if (idx !== -1) state.scripts[idx] = res.script;
      renderScriptWorkspace(res.script);
      renderScriptsSidebar();
      showToast(`已保存并重检：${res.script.lintReport.overallScore} 分`, 'success');
    };
  }

  document.getElementById('btnToggleEdit').onclick = () => {
    state.isEditingScript = !state.isEditingScript;
    renderScriptWorkspace(script);
  };

  document.getElementById('btnRegenScript').onclick = async () => {
    const mode = document.getElementById('wsModeSelect').value;
    const tier = document.getElementById('wsTierSelect').value;
    const structureCode = document.getElementById('wsStructureSelect')?.value || '';
    const btn = document.getElementById('btnRegenScript');
    setBusy(btn, true, '生成中...');
    try {
      const res = await apiFetch('/api/scripts/generate', {
        method: 'POST',
        body: JSON.stringify({ topicId: script.topicId, presenterMode: mode, durationTier: tier, structureCode }),
      });
      state.selectedScriptId = res.script.id;
      state.isEditingScript = false;
      showToast('已按新模式重生成', 'success');
      await loadScripts();
      loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '↻ 重生成');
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

/* ==================== 视图 4：设置 ==================== */
function syncSegmentedGroup(containerId, hiddenInputId, value) {
  document.getElementById(hiddenInputId).value = value;
  document.querySelectorAll(`#${containerId} .seg-btn`).forEach((b) => {
    b.classList.toggle('active', b.dataset.val === String(value));
  });
}

function syncLlmVisibility() {
  const checked = document.getElementById('cfgLlmEnabled').checked;
  document.getElementById('llmConfigBody').classList.toggle('hidden', !checked);
  const model = document.getElementById('cfgLlmModel').value.trim();
  document.getElementById('llmSwitchSub').textContent = checked
    ? `已启用 · ${model || '待填模型'}`
    : '未启用 · 使用内置公式引擎';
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
  syncSegmentedGroup('quotaSegmented', 'cfgDailyQuota', String(cfg.dailyScriptQuota || 1));
  syncSegmentedGroup('defaultModeSegmented', 'cfgDefaultMode', cfg.defaultPresenterMode || 'avatar');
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

  document.getElementById('btnQuickScan').addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const btn = document.getElementById('btnQuickScan');
    setBusy(btn, true, '扫描中...');
    try {
      const res = await apiFetch('/api/scan', { method: 'POST', body: '{}' });
      showToast(`新入库 ${res.insertedCount} 条选题`, 'success');
      loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '扫描题库');
    }
  });

  document.getElementById('btnScanTopics').addEventListener('click', async () => {
    const btn = document.getElementById('btnScanTopics');
    setBusy(btn, true, '扫描中...');
    try {
      const res = await apiFetch('/api/scan', { method: 'POST', body: '{}' });
      showToast(`新增 ${res.insertedCount} 条选题`, 'success');
      loadTopics();
      loadDashboard();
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
    setBusy(btn, true, '转化中...');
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
      showToast(`已入库：${res.topic.totalScore} 分`, 'success');
      await loadDashboard();
      state.expandedTopicIds.add(res.topic.id);
      switchTab('topics');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(btn, false, '转化入库');
    }
  });

  // 选题库筛选
  document.querySelectorAll('#tierSegmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tierFilter = btn.dataset.tier;
      document.querySelectorAll('#tierSegmented .seg-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      loadTopics();
    });
  });

  ['topicLegFilter', 'topicTypeFilter', 'topicStatusFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadTopics);
  });
  document.getElementById('topicSearchInput').addEventListener('input', () => {
    clearTimeout(window.__topicSearchTimer);
    window.__topicSearchTimer = setTimeout(loadTopics, 220);
  });

  // 设置页分段器与开关
  document.querySelectorAll('#quotaSegmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => syncSegmentedGroup('quotaSegmented', 'cfgDailyQuota', btn.dataset.val));
  });
  document.querySelectorAll('#defaultModeSegmented .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => syncSegmentedGroup('defaultModeSegmented', 'cfgDefaultMode', btn.dataset.val));
  });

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
      dailyScriptQuota: Number(document.getElementById('cfgDailyQuota').value || 1),
      defaultPresenterMode: document.getElementById('cfgDefaultMode').value,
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
    loadDashboard();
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
    const cmd = `schtasks /Create /SC DAILY /TN "DouyinAIGrowthDaily" /TR "node e:\\codex-all\\viedio_study\\studio\\cli-daily.mjs" /ST ${t} /F`;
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
Promise.all([loadStructures(), loadDashboard()]).catch((err) => showToast(err.message, 'error'));
