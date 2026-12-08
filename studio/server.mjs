import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deleteTopic,
  getDashboardStats,
  getDb,
  getLatestAutoRunDate,
  getPublicSettings,
  getRawSettings,
  getScriptById,
  getTopicById,
  listScanRuns,
  listScripts,
  listTopics,
  updateScriptContent,
  updateSettings,
  updateTopicFeedback,
} from './lib/db.mjs';
import { detectDouyinCli, syncOwnVideoTitles } from './lib/douyin_cli.mjs';
import { sendFeishuCard } from './lib/feishu.mjs';
import { lintScript, purifyCopyText } from './lib/linter.mjs';
import { callOpenAiCompatible, isLiveLlmReady } from './lib/llm_client.mjs';
import { runTopicScan, transformManualIdea } from './lib/scanner.mjs';
import { diagnosePerformance } from './lib/scorer.mjs';
import { generateScriptForTopic, runDailyPipeline, scriptToMarkdown } from './lib/script_engine.mjs';
import { ensureSeedData } from './lib/seed.mjs';
import { CONTENT_TYPES, STRUCTURES, TOPIC_ZONES } from './lib/structures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3888);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) {
      throw new Error('请求体过大（超过 2MB）');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function serveStatic(reqPath, res) {
  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, rel);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(fullPath).pipe(res);
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method || 'GET';

  // Dashboard / Overview
  if (method === 'GET' && pathname === '/api/dashboard') {
    const settings = getPublicSettings();
    const rawSettings = getRawSettings();
    const stats = getDashboardStats();
    const scripts = listScripts(10);
    const aiRecommendedTopics = listTopics({
      status: 'pending',
      aiFit: 'high',
      sort: 'ai_recommend',
    }).slice(0, 8);
    const runs = listScanRuns(8);
    const douyinCli = detectDouyinCli();
    return sendJson(res, 200, {
      ok: true,
      stats,
      settings,
      llmReady: isLiveLlmReady(rawSettings),
      aiRecommendedTopics,
      recentScripts: scripts,
      recentRuns: runs,
      douyinCli,
    });
  }

  // Catalog: Topic Zones, Structures & Content Types
  if (method === 'GET' && pathname === '/api/structures') {
    const structures = Object.values(STRUCTURES).map(({ code, name, basis, fitTypes }) => ({
      code,
      name,
      basis,
      fitTypes,
    }));
    return sendJson(res, 200, {
      ok: true,
      structures,
      contentTypes: CONTENT_TYPES,
      topicZones: TOPIC_ZONES,
    });
  }

  // Daily scan pipeline (scans & ranks topics only, does not auto-write copy)
  if (method === 'POST' && pathname === '/api/pipeline/run') {
    const result = await runDailyPipeline({ runKind: 'manual_pipeline' });
    return sendJson(res, 200, { ok: true, ...result });
  }

  // Scan only
  if (method === 'POST' && pathname === '/api/scan') {
    const result = await runTopicScan({ runKind: 'manual_scan' });
    return sendJson(res, 200, { ok: true, ...result });
  }

  // Topics list
  if (method === 'GET' && pathname === '/api/topics') {
    const topics = listTopics({
      status: url.searchParams.get('status') || 'all',
      leg: url.searchParams.get('leg') || 'all',
      tier: url.searchParams.get('tier') || 'all',
      contentType: url.searchParams.get('contentType') || 'all',
      zone: url.searchParams.get('zone') || 'all',
      aiFit: url.searchParams.get('aiFit') || 'all',
      sort: url.searchParams.get('sort') || 'score',
      q: url.searchParams.get('q') || '',
    });
    return sendJson(res, 200, { ok: true, topics });
  }

  // Manual idea transformation (faithful to original intent)
  if (method === 'POST' && pathname === '/api/topics/manual') {
    const body = await readJsonBody(req);
    if (!body.rawIdea || !String(body.rawIdea).trim()) {
      return sendJson(res, 400, { ok: false, error: '请输入要评估的选题灵感、新闻线索或观察想法' });
    }
    const topic = await transformManualIdea({
      rawIdea: body.rawIdea,
      preferredFormula: body.preferredFormula || '',
      preferredLeg: body.preferredLeg || '',
    });
    return sendJson(res, 200, { ok: true, topic });
  }

  // Topic feedback diagnosis
  const feedbackMatch = pathname.match(/^\/api\/topics\/(\d+)\/feedback$/);
  if (method === 'POST' && feedbackMatch) {
    const id = Number(feedbackMatch[1]);
    const topic = getTopicById(id);
    if (!topic) return sendJson(res, 404, { ok: false, error: '选题不存在' });
    const body = await readJsonBody(req);
    const diag = diagnosePerformance({
      views: body.views,
      followers: body.followers,
      legType: topic.legType,
      notes: body.notes || '',
    });
    const updated = updateTopicFeedback(id, {
      views: Math.max(0, Number(body.views) || 0),
      followers: Math.max(0, Number(body.followers) || 0),
      diagnosis: diag.summary,
    });
    return sendJson(res, 200, { ok: true, topic: updated, diagnosis: diag });
  }

  // Delete topic
  const topicDeleteMatch = pathname.match(/^\/api\/topics\/(\d+)$/);
  if (method === 'DELETE' && topicDeleteMatch) {
    const id = Number(topicDeleteMatch[1]);
    deleteTopic(id);
    return sendJson(res, 200, { ok: true });
  }

  // Copywriting list (1 per topic)
  if (method === 'GET' && pathname === '/api/scripts') {
    const scripts = listScripts(60);
    return sendJson(res, 200, { ok: true, scripts });
  }

  // Generate clean video copy for selected topic
  if (method === 'POST' && pathname === '/api/scripts/generate') {
    const body = await readJsonBody(req);
    const topicId = Number(body.topicId);
    if (!topicId) return sendJson(res, 400, { ok: false, error: '缺少 topicId' });
    const script = await generateScriptForTopic({
      topicId,
      durationTier: body.durationTier,
      structureCode: body.structureCode || '',
      angleMode: body.angleMode || 'auto',
    });
    return sendJson(res, 200, { ok: true, script });
  }

  // Copy single / edit / purify / export
  const scriptMatch = pathname.match(/^\/api\/scripts\/(\d+)(?:\/(purify|export))?$/);
  if (scriptMatch) {
    const id = Number(scriptMatch[1]);
    const action = scriptMatch[2];
    const existing = getScriptById(id);
    if (!existing) return sendJson(res, 404, { ok: false, error: '文案不存在' });

    if (method === 'GET' && !action) {
      return sendJson(res, 200, { ok: true, script: existing });
    }

    if (method === 'GET' && action === 'export') {
      const topic = getTopicById(existing.topicId);
      const md = scriptToMarkdown(existing, topic);
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="copy-${id}.md"`,
      });
      return res.end(md);
    }

    if (method === 'PUT' && !action) {
      const body = await readJsonBody(req);
      const nextFullText = typeof body.fullText === 'string' ? body.fullText : existing.fullText;
      const nextTitleOptions = Array.isArray(body.titleOptions)
        ? body.titleOptions
        : typeof body.title === 'string' && body.title.trim()
          ? [body.title.trim(), ...(existing.titleOptions || []).slice(1)]
          : existing.titleOptions;
      const nextCoverText = typeof body.coverText === 'string' && body.coverText.trim()
        ? body.coverText.trim().slice(0, 12)
        : existing.coverText;

      const lintReport = lintScript(
        {
          ...existing,
          titleOptions: nextTitleOptions,
          coverText: nextCoverText,
          fullText: nextFullText,
        },
        { contentType: existing.contentType }
      );
      const updated = updateScriptContent(id, {
        titleOptions: nextTitleOptions,
        coverText: nextCoverText,
        fullText: nextFullText,
        lintReport,
      });
      return sendJson(res, 200, { ok: true, script: updated });
    }

    if (method === 'POST' && action === 'purify') {
      const purifiedText = purifyCopyText(existing.fullText, { contentType: existing.contentType });
      const lintReport = lintScript(
        {
          ...existing,
          fullText: purifiedText,
        },
        { contentType: existing.contentType }
      );
      const updated = updateScriptContent(id, {
        fullText: purifiedText,
        lintReport,
      });
      return sendJson(res, 200, { ok: true, script: updated });
    }
  }

  // Settings
  if (method === 'GET' && pathname === '/api/settings') {
    return sendJson(res, 200, {
      ok: true,
      settings: getPublicSettings(),
      douyinCli: detectDouyinCli(),
    });
  }

  if (method === 'PUT' && pathname === '/api/settings') {
    const body = await readJsonBody(req);
    const updated = updateSettings(body);
    return sendJson(res, 200, {
      ok: true,
      settings: updated,
      llmReady: isLiveLlmReady(getRawSettings()),
    });
  }

  if (method === 'POST' && pathname === '/api/settings/test-llm') {
    const body = await readJsonBody(req);
    const current = getRawSettings();
    const candidateProvider = {
      ...current.llmProvider,
      ...(body.llmProvider || {}),
    };
    if (candidateProvider.apiKey && candidateProvider.apiKey.includes('****')) {
      candidateProvider.apiKey = current.llmProvider.apiKey;
    }
    const reply = await callOpenAiCompatible({
      llmProvider: candidateProvider,
      messages: [{ role: 'user', content: '请只回复两个字：联通' }],
      temperature: 0,
      timeoutMs: 12000,
    });
    return sendJson(res, 200, { ok: true, reply });
  }

  if (method === 'POST' && pathname === '/api/settings/test-feishu') {
    const body = await readJsonBody(req);
    const current = getRawSettings();
    const webhookUrl = body.feishuWebhookUrl ?? current.feishuWebhookUrl;
    const result = await sendFeishuCard({
      webhookUrl,
      title: '选题与文案工作台 · 联通测试',
      markdownContent: '飞书推送通道已就绪。每日扫描并排序完优质选题后，将推送精选榜单到本群。',
    });
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (method === 'POST' && pathname === '/api/douyin-cli/sync') {
    const resSync = await syncOwnVideoTitles();
    return sendJson(res, 200, { ok: true, ...resSync });
  }

  return sendJson(res, 404, { ok: false, error: `未知接口: ${method} ${pathname}` });
}

let schedulerRunning = false;
function startLocalScheduler() {
  setInterval(async () => {
    if (schedulerRunning) return;
    try {
      const settings = getRawSettings();
      if (!settings.scheduleEnabled || !settings.scheduleTime) return;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (hhmm !== settings.scheduleTime) return;

      const latest = getLatestAutoRunDate();
      const todayPrefix = now.toISOString().slice(0, 10);
      if (latest && latest.startsWith(todayPrefix)) return;

      schedulerRunning = true;
      await runDailyPipeline({ runKind: 'scheduled_daily' });
    } catch {
      // 静默容错，不影响主服务
    } finally {
      schedulerRunning = false;
    }
  }, 60 * 1000).unref();
}

async function bootstrap() {
  getDb();
  await ensureSeedData();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    if (url.pathname.startsWith('/api/')) {
      try {
        await handleApi(req, res, url);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err?.message || '服务内部错误' });
      }
      return;
    }
    serveStatic(url.pathname, res);
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Topic & Copy Studio listening at http://127.0.0.1:${PORT}`);
    startLocalScheduler();
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start studio server:', err);
  process.exit(1);
});
