import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CONTENT_TYPES, classifyContentType, pickStructure } from './structures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(STUDIO_ROOT, 'data');
export const EXPORTS_DIR = path.join(STUDIO_ROOT, 'exports');
export const DB_PATH = path.join(DATA_DIR, 'studio.db');
export const CONFIG_JSON_PATH = path.join(DATA_DIR, 'config.json');

export const DEFAULT_SETTINGS = {
  accountName: '游sir说AI落地',
  targetAudience: '中小企业老板（主：降本增效/自动获客/省人工）+ C端超级个体（辅：办公提效/一人公司）',
  seriesTitle: '《老板的AI降本获客实录》',
  seriesNextEpisode: 1,
  conversionCta: '这套流程我整理在主页置顶那一期里，需要的可以去看。',
  dailyScriptQuota: 1,
  defaultPresenterMode: 'avatar',
  defaultDurationTier: 'mid_2_4m',
  scheduleEnabled: false,
  scheduleTime: '08:30',
  feishuWebhookUrl: '',
  llmProvider: {
    enabled: false,
    preset: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
  },
};

let dbInstance = null;

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
}

export function getDb() {
  if (dbInstance) return dbInstance;
  ensureDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      raw_signal TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_url TEXT DEFAULT '',
      title TEXT NOT NULL,
      cover_text TEXT NOT NULL,
      formula_code TEXT NOT NULL,
      formula_name TEXT NOT NULL,
      leg_type TEXT NOT NULL,
      audience_tag TEXT NOT NULL,
      seo_keywords TEXT NOT NULL DEFAULT '[]',
      core_angle TEXT NOT NULL DEFAULT '',
      scores_json TEXT NOT NULL DEFAULT '{}',
      total_score REAL NOT NULL DEFAULT 0,
      veto_flags TEXT NOT NULL DEFAULT '[]',
      tier_decision TEXT NOT NULL DEFAULT 'hold',
      status TEXT NOT NULL DEFAULT 'pending',
      perf_views INTEGER,
      perf_followers INTEGER,
      perf_diagnosis TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id INTEGER NOT NULL,
      presenter_mode TEXT NOT NULL,
      duration_tier TEXT NOT NULL,
      hook_type TEXT NOT NULL,
      title_options_json TEXT NOT NULL DEFAULT '[]',
      cover_text TEXT NOT NULL,
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      asr_keywords_json TEXT NOT NULL DEFAULT '[]',
      segments_json TEXT NOT NULL DEFAULT '[]',
      avatar_tts_text TEXT NOT NULL DEFAULT '',
      clean_spoken_text TEXT NOT NULL DEFAULT '',
      checklist_card TEXT NOT NULL DEFAULT '',
      comment_trigger TEXT NOT NULL DEFAULT '',
      bgm_mix_guide TEXT NOT NULL DEFAULT '',
      lint_report_json TEXT NOT NULL DEFAULT '{}',
      engine_used TEXT NOT NULL DEFAULT 'formula_engine',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scan_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_kind TEXT NOT NULL,
      fetched_count INTEGER NOT NULL DEFAULT 0,
      inserted_count INTEGER NOT NULL DEFAULT 0,
      scripted_ids_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);
  dbInstance = db;
  initDefaultSettings(db);
  return db;
}

function initDefaultSettings(db) {
  const existing = db.prepare('SELECT key, value FROM settings').all();
  if (existing.length === 0) {
    let fileConfig = {};
    if (fs.existsSync(CONFIG_JSON_PATH)) {
      try {
        fileConfig = JSON.parse(fs.readFileSync(CONFIG_JSON_PATH, 'utf8'));
      } catch {
        fileConfig = {};
      }
    }
    const merged = mergeSettings(DEFAULT_SETTINGS, fileConfig);
    saveSettingsInternal(db, merged);
  }
}

function mergeSettings(base, patch) {
  const next = {
    ...base,
    ...patch,
    llmProvider: {
      ...base.llmProvider,
      ...(patch?.llmProvider || {}),
    },
  };
  const quota = Number(next.dailyScriptQuota);
  next.dailyScriptQuota = Number.isFinite(quota) ? Math.min(5, Math.max(1, Math.round(quota))) : 1;
  const ep = Number(next.seriesNextEpisode);
  next.seriesNextEpisode = Number.isFinite(ep) && ep >= 1 ? Math.round(ep) : 1;
  if (!['avatar', 'real_person'].includes(next.defaultPresenterMode)) {
    next.defaultPresenterMode = 'avatar';
  }
  if (!['short_60s', 'mid_2_4m', 'long_5_10m'].includes(next.defaultDurationTier)) {
    next.defaultDurationTier = 'mid_2_4m';
  }
  return next;
}

function saveSettingsInternal(db, settings) {
  ensureDirs();
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(settings)) {
    stmt.run(k, JSON.stringify(v));
  }
  fs.writeFileSync(CONFIG_JSON_PATH, JSON.stringify(settings, null, 2), 'utf8');
}

const OLD_DEFAULT_CTA = '想拿这套现成工作流配置表的老板，看我主页置顶连载，同款落地方案直接照抄';

export function getRawSettings() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const row of rows) {
    try {
      obj[row.key] = JSON.parse(row.value);
    } catch {
      obj[row.key] = row.value;
    }
  }
  const merged = mergeSettings(DEFAULT_SETTINGS, obj);
  if (merged.conversionCta === OLD_DEFAULT_CTA) {
    merged.conversionCta = DEFAULT_SETTINGS.conversionCta;
  }
  return merged;
}

export function maskApiKey(key) {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '****';
  const prefix = trimmed.startsWith('sk-') ? 'sk-' : trimmed.slice(0, 2);
  const tail = trimmed.slice(-4);
  return `${prefix}****${tail}`;
}

export function getPublicSettings() {
  const raw = getRawSettings();
  return {
    ...raw,
    llmProvider: {
      ...raw.llmProvider,
      hasApiKey: Boolean(raw.llmProvider?.apiKey?.trim()),
      apiKey: maskApiKey(raw.llmProvider?.apiKey || ''),
    },
  };
}

export function updateSettings(patch) {
  const db = getDb();
  const current = getRawSettings();
  const nextPatch = { ...(patch || {}) };
  if (nextPatch.llmProvider) {
    const incomingKey = typeof nextPatch.llmProvider.apiKey === 'string'
      ? nextPatch.llmProvider.apiKey.trim()
      : undefined;
    nextPatch.llmProvider = {
      ...current.llmProvider,
      ...nextPatch.llmProvider,
    };
    if (incomingKey === undefined || incomingKey.includes('****')) {
      nextPatch.llmProvider.apiKey = current.llmProvider.apiKey || '';
    } else {
      nextPatch.llmProvider.apiKey = incomingKey;
    }
  }
  const merged = mergeSettings(current, nextPatch);
  saveSettingsInternal(db, merged);
  return getPublicSettings();
}

export function nowIso() {
  return new Date().toISOString();
}

function parseJsonSafe(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function hydrateTopic(row) {
  if (!row) return null;
  const base = {
    id: row.id,
    rawSignal: row.raw_signal,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    title: row.title,
    coverText: row.cover_text,
    formulaCode: row.formula_code,
    formulaName: row.formula_name,
    legType: row.leg_type,
    audienceTag: row.audience_tag,
    seoKeywords: parseJsonSafe(row.seo_keywords, []),
    coreAngle: row.core_angle,
    scores: parseJsonSafe(row.scores_json, {}),
    totalScore: Number(row.total_score),
    vetoFlags: parseJsonSafe(row.veto_flags, []),
    tierDecision: row.tier_decision,
    status: row.status,
    perfViews: row.perf_views,
    perfFollowers: row.perf_followers,
    perfDiagnosis: row.perf_diagnosis || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const contentType = classifyContentType(base);
  const contentTypeName = CONTENT_TYPES[contentType]?.name || '老板落地案例';
  const recommendedStructureCode = pickStructure(contentType);
  return {
    ...base,
    contentType,
    contentTypeName,
    recommendedStructureCode,
  };
}

export function insertTopic(topic) {
  const db = getDb();
  const ts = nowIso();
  const stmt = db.prepare(`
    INSERT INTO topics (
      raw_signal, source_type, source_url, title, cover_text,
      formula_code, formula_name, leg_type, audience_tag,
      seo_keywords, core_angle, scores_json, total_score,
      veto_flags, tier_decision, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    topic.rawSignal,
    topic.sourceType,
    topic.sourceUrl || '',
    topic.title,
    topic.coverText,
    topic.formulaCode,
    topic.formulaName,
    topic.legType,
    topic.audienceTag,
    JSON.stringify(topic.seoKeywords || []),
    topic.coreAngle || '',
    JSON.stringify(topic.scores || {}),
    topic.totalScore,
    JSON.stringify(topic.vetoFlags || []),
    topic.tierDecision,
    topic.status || 'pending',
    ts,
    ts
  );
  return getTopicById(Number(res.lastInsertRowid));
}

export function getTopicById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM topics WHERE id = ?').get(id);
  return hydrateTopic(row);
}

export function listTopics({ status = 'all', leg = 'all', tier = 'all', contentType = 'all', q = '' } = {}) {
  const db = getDb();
  const clauses = [];
  const params = [];
  if (status && status !== 'all') {
    clauses.push('status = ?');
    params.push(status);
  }
  if (leg && leg !== 'all') {
    clauses.push('leg_type = ?');
    params.push(leg);
  }
  if (tier && tier !== 'all') {
    clauses.push('tier_decision = ?');
    params.push(tier);
  }
  if (q && q.trim()) {
    clauses.push('(title LIKE ? OR raw_signal LIKE ? OR core_angle LIKE ?)');
    const like = `%${q.trim()}%`;
    params.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM topics ${where} ORDER BY total_score DESC, id DESC`).all(...params);
  const hydrated = rows.map(hydrateTopic);
  if (contentType && contentType !== 'all') {
    return hydrated.filter((t) => t.contentType === contentType);
  }
  return hydrated;
}

export function updateTopicStatus(id, status) {
  const db = getDb();
  db.prepare('UPDATE topics SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
  return getTopicById(id);
}

export function updateTopicFeedback(id, { views, followers, diagnosis }) {
  const db = getDb();
  db.prepare(`
    UPDATE topics
    SET perf_views = ?, perf_followers = ?, perf_diagnosis = ?, status = 'published', updated_at = ?
    WHERE id = ?
  `).run(views, followers, diagnosis, nowIso(), id);
  return getTopicById(id);
}

export function deleteTopic(id) {
  const db = getDb();
  db.prepare('DELETE FROM topics WHERE id = ?').run(id);
}

export function hydrateScript(row) {
  if (!row) return null;
  const rawHook = String(row.hook_type || '');
  let structureCode = null;
  let structureName = rawHook;
  let contentType = null;
  if (rawHook.includes('|')) {
    const parts = rawHook.split('|');
    structureCode = parts[0] || null;
    structureName = parts[1] || rawHook;
    contentType = parts[2] || null;
  }
  return {
    id: row.id,
    topicId: row.topic_id,
    topicTitle: row.topic_title || undefined,
    topicScore: row.topic_score !== undefined ? Number(row.topic_score) : undefined,
    legType: row.leg_type || undefined,
    audienceTag: row.audience_tag || undefined,
    presenterMode: row.presenter_mode,
    durationTier: row.duration_tier,
    hookType: rawHook,
    structureCode,
    structureName,
    contentType,
    titleOptions: parseJsonSafe(row.title_options_json, []),
    coverText: row.cover_text,
    hashtags: parseJsonSafe(row.hashtags_json, []),
    asrKeywords: parseJsonSafe(row.asr_keywords_json, []),
    segments: parseJsonSafe(row.segments_json, []),
    avatarTtsText: row.avatar_tts_text,
    cleanSpokenText: row.clean_spoken_text,
    checklistCard: row.checklist_card,
    commentTrigger: row.comment_trigger,
    bgmMixGuide: row.bgm_mix_guide,
    lintReport: parseJsonSafe(row.lint_report_json, {}),
    engineUsed: row.engine_used,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertScript(script) {
  const db = getDb();
  const ts = nowIso();
  const stmt = db.prepare(`
    INSERT INTO scripts (
      topic_id, presenter_mode, duration_tier, hook_type,
      title_options_json, cover_text, hashtags_json, asr_keywords_json,
      segments_json, avatar_tts_text, clean_spoken_text, checklist_card,
      comment_trigger, bgm_mix_guide, lint_report_json, engine_used,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    script.topicId,
    script.presenterMode,
    script.durationTier,
    script.hookType,
    JSON.stringify(script.titleOptions || []),
    script.coverText,
    JSON.stringify(script.hashtags || []),
    JSON.stringify(script.asrKeywords || []),
    JSON.stringify(script.segments || []),
    script.avatarTtsText || '',
    script.cleanSpokenText || '',
    script.checklistCard || '',
    script.commentTrigger || '',
    script.bgmMixGuide || '',
    JSON.stringify(script.lintReport || {}),
    script.engineUsed || 'formula_engine',
    ts,
    ts
  );
  updateTopicStatus(script.topicId, 'scripted');
  return getScriptById(Number(res.lastInsertRowid));
}

export function getScriptById(id) {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.*, t.title AS topic_title, t.total_score AS topic_score, t.leg_type, t.audience_tag
    FROM scripts s
    LEFT JOIN topics t ON s.topic_id = t.id
    WHERE s.id = ?
  `).get(id);
  return hydrateScript(row);
}

export function listScripts(limit = 50) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT s.*, t.title AS topic_title, t.total_score AS topic_score, t.leg_type, t.audience_tag
    FROM scripts s
    LEFT JOIN topics t ON s.topic_id = t.id
    ORDER BY s.id DESC
    LIMIT ?
  `).all(limit);
  return rows.map(hydrateScript);
}

export function updateScriptContent(id, patch) {
  const db = getDb();
  const ts = nowIso();
  db.prepare(`
    UPDATE scripts
    SET segments_json = ?, avatar_tts_text = ?, clean_spoken_text = ?,
        lint_report_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    JSON.stringify(patch.segments || []),
    patch.avatarTtsText || '',
    patch.cleanSpokenText || '',
    JSON.stringify(patch.lintReport || {}),
    ts,
    id
  );
  return getScriptById(id);
}

export function insertScanRun({ runKind, fetchedCount, insertedCount, scriptedIds = [], notes = '' }) {
  const db = getDb();
  const ts = nowIso();
  const res = db.prepare(`
    INSERT INTO scan_runs (run_kind, fetched_count, inserted_count, scripted_ids_json, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(runKind, fetchedCount, insertedCount, JSON.stringify(scriptedIds), notes, ts);
  return db.prepare('SELECT * FROM scan_runs WHERE id = ?').get(Number(res.lastInsertRowid));
}

export function listScanRuns(limit = 15) {
  const db = getDb();
  return db.prepare('SELECT * FROM scan_runs ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({
    id: r.id,
    runKind: r.run_kind,
    fetchedCount: r.fetched_count,
    insertedCount: r.inserted_count,
    scriptedIds: parseJsonSafe(r.scripted_ids_json, []),
    notes: r.notes,
    createdAt: r.created_at,
  }));
}

export function getLatestAutoRunDate() {
  const db = getDb();
  const row = db.prepare(`
    SELECT created_at FROM scan_runs
    WHERE run_kind IN ('scheduled_daily', 'manual_pipeline', 'cli_daily')
    ORDER BY id DESC LIMIT 1
  `).get();
  return row ? row.created_at : null;
}

export function getDashboardStats() {
  const db = getDb();
  const totalTopics = db.prepare('SELECT COUNT(*) AS c FROM topics').get().c;
  const doNowCount = db.prepare("SELECT COUNT(*) AS c FROM topics WHERE tier_decision = 'do_now' AND status = 'pending'").get().c;
  const vetoedCount = db.prepare("SELECT COUNT(*) AS c FROM topics WHERE veto_flags != '[]'").get().c;
  const totalScripts = db.prepare('SELECT COUNT(*) AS c FROM scripts').get().c;

  const legCounts = db.prepare(`
    SELECT t.leg_type, COUNT(*) AS c
    FROM scripts s
    JOIN topics t ON s.topic_id = t.id
    GROUP BY t.leg_type
  `).all();
  let trafficScripts = 0;
  let trustScripts = 0;
  for (const row of legCounts) {
    if (row.leg_type === 'traffic') trafficScripts = row.c;
    if (row.leg_type === 'trust') trustScripts = row.c;
  }
  const legTotal = trafficScripts + trustScripts;
  const trafficRatio = legTotal > 0 ? Math.round((trafficScripts / legTotal) * 100) : 70;
  const trustRatio = legTotal > 0 ? 100 - trafficRatio : 30;

  return {
    totalTopics,
    doNowPendingCount: doNowCount,
    vetoedCount,
    totalScripts,
    legBalance: {
      trafficScripts,
      trustScripts,
      trafficRatio,
      trustRatio,
      targetTrafficRatio: 70,
      targetTrustRatio: 30,
      needsMoreTrust: legTotal >= 3 && trustRatio < 25,
    },
  };
}
