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
import { lintScript, purifySegments, stripTtsTags } from './lib/linter.mjs';
import { callOpenAiCompatible, isLiveLlmReady } from './lib/llm_client.mjs';
import { runTopicScan, transformManualIdea } from './lib/scanner.mjs';
import { diagnosePerformance } from './lib/scorer.mjs';
import { generateScriptForTopic, runDailyPipeline, scriptToMarkdown } from './lib/script_engine.mjs';
import { ensureSeedData } from './lib/seed.mjs';
import { CONTENT_TYPES, STRUCTURES } from './lib/structures.mjs';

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

  // Dashboard
  if (method === 'GET' && pathname === '/api/dashboard') {
    const settings = getPublicSettings();
    const rawSettings = getRawSettings();
    const stats = getDashboardStats();
    const scripts = listScripts(5);
    const topTopics = listTopics()
      .filter((t) => t.vetoFlags.length === 0)
      .slice(0, 6);
    const runs = listScanRuns(8);
    const douyinCli = detectDouyinCli();
    return sendJson(res, 200, {
      ok: true,
      stats,
      settings,
      llmReady: isLiveLlmReady(rawSettings),
      latestScript: scripts[0] || null,
      recentScripts: scripts,
      topTopics,
      recentRuns: runs,
      douyinCli,
    });
  }

  // Structures catalog
  if (method === 'GET' && pathname === '/api/structures') {
    const structures = Object.values(STRUCTURES).map(({ code, name, basis, fitTypes }) => ({
      code,
      name,
      basis,
      fitTypes,
    }));
    return sendJson(res, 200, { ok: true, structures, contentTypes: CONTENT_TYPES });
  }

  // Daily pipeline
  if (method === 'POST' && pathname === '/api/pipeline/run') {
    const body = await readJsonBody(req);
    const result = await runDailyPipeline({
      quota: body.quota,
      runKind: 'manual_pipeline',
    });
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
      q: url.searchParams.get('q') || '',
    });
    return sendJson(res, 200, { ok: true, topics });
  }

  // Manual idea transformation
  if (method === 'POST' && pathname === '/api/topics/manual') {
    const body = await readJsonBody(req);
    if (!body.rawIdea || !String(body.rawIdea).trim()) {
      return sendJson(res, 400, { ok: false, error: '请输入要改造的痛点、想法或同行标题' });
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

  // Scripts list
  if (method === 'GET' && pathname === '/api/scripts') {
    const scripts = listScripts(60);
    return sendJson(res, 200, { ok: true, scripts });
  }

  // Generate script
  if (method === 'POST' && pathname === '/api/scripts/generate') {
    const body = await readJsonBody(req);
    const topicId = Number(body.topicId);
    if (!topicId) return sendJson(res, 400, { ok: false, error: '缺少 topicId' });
    const script = await generateScriptForTopic({
      topicId,
      presenterMode: body.presenterMode,
      durationTier: body.durationTier,
      structureCode: body.structureCode || '',
    });
    return sendJson(res, 200, { ok: true, script });
  }

  // Script single / edit / purify / export
  const scriptMatch = pathname.match(/^\/api\/scripts\/(\d+)(?:\/(purify|export))?$/);
  if (scriptMatch) {
    const id = Number(scriptMatch[1]);
    const action = scriptMatch[2];
    const existing = getScriptById(id);
    if (!existing) return sendJson(res, 404, { ok: false, error: '脚本不存在' });

    if (method === 'GET' && !action) {
      return sendJson(res, 200, { ok: true, script: existing });
    }

    if (method === 'GET' && action === 'export') {
      const topic = getTopicById(existing.topicId);
      const md = scriptToMarkdown(existing, topic);
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="script-${id}.md"`,
      });
      return res.end(md);
    }

    if (method === 'PUT' && !action) {
      const body = await readJsonBody(req);
      const nextSegments = Array.isArray(body.segments) ? body.segments : existing.segments;
      const avatarTtsText = nextSegments.map((s) => s.spokenText || '').join('\n\n');
      const cleanSpokenText = nextSegments.map((s) => stripTtsTags(s.spokenText || '')).join('\n\n');
      const lintReport = lintScript(
        {
          ...existing,
          segments: nextSegments,
          cleanSpokenText,
        },
        { contentType: existing.contentType }
      );
      const updated = updateScriptContent(id, {
        segments: nextSegments,
        avatarTtsText,
        cleanSpokenText,
        lintReport,
      });
      return sendJson(res, 200, { ok: true, script: updated });
    }

    if (method === 'POST' && action === 'purify') {
      const purified = purifySegments(existing.segments, { contentType: existing.contentType });
      const avatarTtsText = purified.map((s) => s.spokenText || '').join('\n\n');
      const cleanSpokenText = purified.map((s) => stripTtsTags(s.spokenText || '')).join('\n\n');
      const lintReport = lintScript(
        {
          ...existing,
          segments: purified,
          cleanSpokenText,
        },
        { contentType: existing.contentType }
      );
      const updated = updateScriptContent(id, {
        segments: purified,
        avatarTtsText,
        cleanSpokenText,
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
      title: '抖音AI爆款获客工作台 · 联通测试',
      markdownContent: '飞书推送通道已就绪。每日定时扫选题并精选生成脚本后，将自动推至本群。',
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
      await runDailyPipeline({ quota: settings.dailyScriptQuota, runKind: 'scheduled_daily' });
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
    console.log(`Douyin AI Growth Studio listening at http://127.0.0.1:${PORT}`);
    startLocalScheduler();
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start studio server:', err);
  process.exit(1);
});
