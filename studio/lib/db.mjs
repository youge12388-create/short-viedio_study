import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  CONTENT_TYPES,
  TOPIC_ZONES,
  classifyContentType,
  classifyTopicZone,
  pickStructure,
} from './structures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(STUDIO_ROOT, 'data');
export const EXPORTS_DIR = path.join(STUDIO_ROOT, 'exports');
export const DB_PATH = path.join(DATA_DIR, 'studio.db');
export const CONFIG_JSON_PATH = path.join(DATA_DIR, 'config.json');

const SCHEMA_MIGRATION_VERSION = 'v2_topic_copy_studio_r2';

export const DEFAULT_SETTINGS = {
  accountName: '游sir',
  targetAudience: '泛大众与深度思考人群（宽切口共鸣 + 真实调研视角）',
  seriesTitle: '《深度拆解专栏》',
  seriesNextEpisode: 1,
  conversionCta: '',
  dailyScriptQuota: 1,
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

function getColumnNames(db, tableName) {
  return db.prepare(`PRAGMA table_info(${tableName})`).all().map((r) => r.name);
}

function ensureColumn(db, tableName, colName, colDef) {
  const cols = getColumnNames(db, tableName);
  if (!cols.includes(colName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDef};`);
  }
}

function runSchemaMigrations(db) {
  ensureColumn(db, 'topics', 'topic_zone', "TEXT NOT NULL DEFAULT 'tech_trend'");
  ensureColumn(db, 'topics', 'ai_fit_score', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'topics', 'ai_combine_angle', "TEXT NOT NULL DEFAULT ''");

  ensureColumn(db, 'scripts', 'full_text', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scripts', 'ai_angle_mode', "TEXT NOT NULL DEFAULT 'auto'");

  const verRow = db.prepare("SELECT value FROM settings WHERE key = 'schemaMigrationVersion'").get();
  let currentVer = '';
  if (verRow?.value) {
    try {
      currentVer = JSON.parse(verRow.value);
    } catch {
      currentVer = String(verRow.value);
    }
  }

  if (currentVer !== SCHEMA_MIGRATION_VERSION) {
    // 清理旧版残留字段中含旧定位字样的配置，同时完整保留用户的大模型与飞书、定时配置
    const rawSettings = readSettingsMapInternal(db);
    const hasOldBrand = (val) => /获客|AI落地|说AI落地|数字人|全网吹爆/.test(String(val || ''));
    const nextSettings = mergeSettings(DEFAULT_SETTINGS, {
      ...rawSettings,
      accountName: hasOldBrand(rawSettings.accountName) ? DEFAULT_SETTINGS.accountName : rawSettings.accountName,
      targetAudience: hasOldBrand(rawSettings.targetAudience) ? DEFAULT_SETTINGS.targetAudience : rawSettings.targetAudience,
      seriesTitle: hasOldBrand(rawSettings.seriesTitle) ? DEFAULT_SETTINGS.seriesTitle : rawSettings.seriesTitle,
      conversionCta:
        hasOldBrand(rawSettings.conversionCta) || /置顶那一期|置顶连载|工作流配置表|落地方案/.test(String(rawSettings.conversionCta || ''))
          ? ''
          : rawSettings.conversionCta,
    });
    saveSettingsInternal(db, nextSettings);

    // 清除旧版遗留的脏选题、脏脚本与旧启动日志，随后由 ensureSeedData 重新载入干净的多区域选题池
    db.exec('DELETE FROM scripts; DELETE FROM topics; DELETE FROM scan_runs;');
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'schemaMigrationVersion',
      JSON.stringify(SCHEMA_MIGRATION_VERSION)
    );
  }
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
      topic_zone TEXT NOT NULL DEFAULT 'tech_trend',
      ai_fit_score INTEGER NOT NULL DEFAULT 0,
      ai_combine_angle TEXT NOT NULL DEFAULT '',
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
      presenter_mode TEXT NOT NULL DEFAULT 'copy',
      duration_tier TEXT NOT NULL,
      hook_type TEXT NOT NULL,
      title_options_json TEXT NOT NULL DEFAULT '[]',
      cover_text TEXT NOT NULL,
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      asr_keywords_json TEXT NOT NULL DEFAULT '[]',
      segments_json TEXT NOT NULL DEFAULT '[]',
      avatar_tts_text TEXT NOT NULL DEFAULT '',
      clean_spoken_text TEXT NOT NULL DEFAULT '',
      full_text TEXT NOT NULL DEFAULT '',
      ai_angle_mode TEXT NOT NULL DEFAULT 'auto',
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
  runSchemaMigrations(db);
  return db;
}

function readSettingsMapInternal(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const row of rows) {
    if (row.key === 'schemaMigrationVersion') continue;
    try {
      obj[row.key] = JSON.parse(row.value);
    } catch {
      obj[row.key] = row.value;
    }
  }
  return obj;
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

export function getRawSettings() {
  const db = getDb();
  const obj = readSettingsMapInternal(db);
  return mergeSettings(DEFAULT_SETTINGS, obj);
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
  const resolvedZone = TOPIC_ZONES[row.topic_zone]
    ? row.topic_zone
    : classifyTopicZone({ rawSignal: row.raw_signal, title: row.title });

  const base = {
    id: row.id,
    rawSignal: row.raw_signal,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    topicZone: resolvedZone,
    topicZoneName: TOPIC_ZONES[resolvedZone]?.name || '科技与趋势',
    aiFitScore: Number(row.ai_fit_score || 0),
    aiCombineAngle: row.ai_combine_angle || '',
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
  const contentTypeName = CONTENT_TYPES[contentType]?.name || '真实案例拆解';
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
  const topicZone = TOPIC_ZONES[topic.topicZone]
    ? topic.topicZone
    : classifyTopicZone({ rawSignal: topic.rawSignal, title: topic.title });

  const stmt = db.prepare(`
    INSERT INTO topics (
      raw_signal, source_type, source_url, topic_zone, ai_fit_score, ai_combine_angle,
      title, cover_text, formula_code, formula_name, leg_type, audience_tag,
      seo_keywords, core_angle, scores_json, total_score,
      veto_flags, tier_decision, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    topic.rawSignal,
    topic.sourceType,
    topic.sourceUrl || '',
    topicZone,
    Math.round(Number(topic.aiFitScore || 0)),
    topic.aiCombineAngle || '',
    topic.title,
    topic.coverText,
    topic.formulaCode,
    topic.formulaName,
    topic.legType || 'traffic',
    topic.audienceTag || '大众深度内容受众',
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

export function listTopics({
  status = 'all',
  leg = 'all',
  tier = 'all',
  contentType = 'all',
  zone = 'all',
  aiFit = 'all',
  sort = 'score',
  q = '',
} = {}) {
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
  if (zone && zone !== 'all') {
    clauses.push('topic_zone = ?');
    params.push(zone);
  }
  if (aiFit === 'high') {
    clauses.push("ai_fit_score >= 75 AND veto_flags = '[]'");
  } else if (aiFit === 'original') {
    clauses.push('ai_fit_score < 75');
  }
  if (q && q.trim()) {
    clauses.push('(title LIKE ? OR raw_signal LIKE ? OR core_angle LIKE ? OR ai_combine_angle LIKE ?)');
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }

  let orderBy = 'total_score DESC, id DESC';
  if (sort === 'ai_recommend') {
    orderBy = 'ROUND(ai_fit_score * 0.6 + total_score * 0.4, 1) DESC, ai_fit_score DESC, total_score DESC';
  } else if (sort === 'ai_fit') {
    orderBy = 'ai_fit_score DESC, total_score DESC';
  } else if (sort === 'newest') {
    orderBy = 'id DESC';
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM topics ${where} ORDER BY ${orderBy}`).all(...params);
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

function cleanTextForCopy(txt) {
  return String(txt || '')
    .replace(/\[停顿[^\]]*\]/g, '')
    .replace(/\[重音[:：]?\s*([^\]]+)\]/g, '$1')
    .replace(/\[语速[^\]]*\]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

  const segments = parseJsonSafe(row.segments_json, []);
  const fallbackJoined = segments.length > 0
    ? segments.map((s) => cleanTextForCopy(s.spokenText || '')).filter(Boolean).join('\n\n')
    : cleanTextForCopy(row.clean_spoken_text || '');
  const fullText = cleanTextForCopy(row.full_text || fallbackJoined);
  const paragraphs = fullText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const topicZone = TOPIC_ZONES[row.topic_zone] ? row.topic_zone : 'tech_trend';

  return {
    id: row.id,
    topicId: row.topic_id,
    topicTitle: row.topic_title || undefined,
    topicRawSignal: row.topic_raw_signal || '',
    topicZone,
    topicZoneName: TOPIC_ZONES[topicZone]?.name || '科技与趋势',
    topicCoreAngle: row.topic_core_angle || '',
    topicAiFitScore: row.topic_ai_fit_score !== undefined ? Number(row.topic_ai_fit_score) : 0,
    topicAiCombineAngle: row.topic_ai_combine_angle || '',
    topicScore: row.topic_score !== undefined ? Number(row.topic_score) : undefined,
    legType: row.leg_type || undefined,
    audienceTag: row.audience_tag || undefined,
    durationTier: row.duration_tier,
    hookType: rawHook,
    structureCode,
    structureName,
    contentType,
    aiAngleMode: row.ai_angle_mode || 'auto',
    titleOptions: parseJsonSafe(row.title_options_json, []),
    coverText: row.cover_text,
    hashtags: parseJsonSafe(row.hashtags_json, []),
    asrKeywords: parseJsonSafe(row.asr_keywords_json, []),
    fullText,
    paragraphs,
    lintReport: parseJsonSafe(row.lint_report_json, {}),
    engineUsed: row.engine_used,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * 一个选题对应一篇最新精修文案：若该 topicId 已存在文案则直接覆盖更新，避免重复堆叠
 */
export function upsertScriptForTopic(script) {
  const db = getDb();
  const ts = nowIso();
  const existing = db.prepare('SELECT id FROM scripts WHERE topic_id = ? ORDER BY id DESC LIMIT 1').get(script.topicId);
  const fullText = cleanTextForCopy(script.fullText || '');

  if (existing?.id) {
    db.prepare(`
      UPDATE scripts
      SET presenter_mode = 'copy',
          duration_tier = ?,
          hook_type = ?,
          title_options_json = ?,
          cover_text = ?,
          hashtags_json = ?,
          asr_keywords_json = ?,
          segments_json = ?,
          avatar_tts_text = '',
          clean_spoken_text = ?,
          full_text = ?,
          ai_angle_mode = ?,
          checklist_card = '',
          comment_trigger = '',
          bgm_mix_guide = '',
          lint_report_json = ?,
          engine_used = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      script.durationTier,
      script.hookType,
      JSON.stringify(script.titleOptions || []),
      script.coverText,
      JSON.stringify(script.hashtags || []),
      JSON.stringify(script.asrKeywords || []),
      JSON.stringify(script.segments || []),
      fullText,
      fullText,
      script.aiAngleMode || 'auto',
      JSON.stringify(script.lintReport || {}),
      script.engineUsed || 'formula_engine',
      ts,
      existing.id
    );
    updateTopicStatus(script.topicId, 'scripted');
    return getScriptById(existing.id);
  }

  const stmt = db.prepare(`
    INSERT INTO scripts (
      topic_id, presenter_mode, duration_tier, hook_type,
      title_options_json, cover_text, hashtags_json, asr_keywords_json,
      segments_json, avatar_tts_text, clean_spoken_text, full_text, ai_angle_mode,
      checklist_card, comment_trigger, bgm_mix_guide, lint_report_json, engine_used,
      created_at, updated_at
    ) VALUES (?, 'copy', ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, '', '', '', ?, ?, ?, ?)
  `);
  const res = stmt.run(
    script.topicId,
    script.durationTier,
    script.hookType,
    JSON.stringify(script.titleOptions || []),
    script.coverText,
    JSON.stringify(script.hashtags || []),
    JSON.stringify(script.asrKeywords || []),
    JSON.stringify(script.segments || []),
    fullText,
    fullText,
    script.aiAngleMode || 'auto',
    JSON.stringify(script.lintReport || {}),
    script.engineUsed || 'formula_engine',
    ts,
    ts
  );
  updateTopicStatus(script.topicId, 'scripted');
  return getScriptById(Number(res.lastInsertRowid));
}

export function insertScript(script) {
  return upsertScriptForTopic(script);
}

export function getScriptById(id) {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.*,
           t.title AS topic_title,
           t.raw_signal AS topic_raw_signal,
           t.topic_zone AS topic_zone,
           t.core_angle AS topic_core_angle,
           t.ai_fit_score AS topic_ai_fit_score,
           t.ai_combine_angle AS topic_ai_combine_angle,
           t.total_score AS topic_score,
           t.leg_type,
           t.audience_tag
    FROM scripts s
    LEFT JOIN topics t ON s.topic_id = t.id
    WHERE s.id = ?
  `).get(id);
  return hydrateScript(row);
}

export function getScriptByTopicId(topicId) {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.*,
           t.title AS topic_title,
           t.raw_signal AS topic_raw_signal,
           t.topic_zone AS topic_zone,
           t.core_angle AS topic_core_angle,
           t.ai_fit_score AS topic_ai_fit_score,
           t.ai_combine_angle AS topic_ai_combine_angle,
           t.total_score AS topic_score,
           t.leg_type,
           t.audience_tag
    FROM scripts s
    LEFT JOIN topics t ON s.topic_id = t.id
    WHERE s.topic_id = ?
    ORDER BY s.id DESC
    LIMIT 1
  `).get(topicId);
  return hydrateScript(row);
}

export function listScripts(limit = 50) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT s.*,
           t.title AS topic_title,
           t.raw_signal AS topic_raw_signal,
           t.topic_zone AS topic_zone,
           t.core_angle AS topic_core_angle,
           t.ai_fit_score AS topic_ai_fit_score,
           t.ai_combine_angle AS topic_ai_combine_angle,
           t.total_score AS topic_score,
           t.leg_type,
           t.audience_tag
    FROM scripts s
    LEFT JOIN topics t ON s.topic_id = t.id
    ORDER BY s.updated_at DESC, s.id DESC
    LIMIT ?
  `).all(limit);
  return rows.map(hydrateScript);
}

export function updateScriptContent(id, patch) {
  const db = getDb();
  const ts = nowIso();
  const fullText = cleanTextForCopy(patch.fullText || '');
  const existing = getScriptById(id);
  const titleOptions = Array.isArray(patch.titleOptions)
    ? patch.titleOptions
    : existing?.titleOptions || [];
  const coverText = patch.coverText !== undefined ? String(patch.coverText).trim().slice(0, 12) : existing?.coverText || '';

  db.prepare(`
    UPDATE scripts
    SET title_options_json = ?,
        cover_text = ?,
        clean_spoken_text = ?,
        full_text = ?,
        lint_report_json = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    JSON.stringify(titleOptions),
    coverText,
    fullText,
    fullText,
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
  const doNowPendingCount = db.prepare(
    "SELECT COUNT(*) AS c FROM topics WHERE tier_decision = 'do_now' AND status = 'pending'"
  ).get().c;
  const aiHighFitPendingCount = db.prepare(
    "SELECT COUNT(*) AS c FROM topics WHERE ai_fit_score >= 75 AND veto_flags = '[]' AND status = 'pending'"
  ).get().c;
  const vetoedCount = db.prepare("SELECT COUNT(*) AS c FROM topics WHERE veto_flags != '[]'").get().c;
  const totalScripts = db.prepare('SELECT COUNT(*) AS c FROM scripts').get().c;

  return {
    totalTopics,
    doNowPendingCount,
    aiHighFitPendingCount,
    vetoedCount,
    totalScripts,
  };
}
