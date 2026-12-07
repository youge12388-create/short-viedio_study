import { getRawSettings, insertScanRun, insertTopic, listTopics } from './db.mjs';
import { FORMULAS, evaluateVetoAndTier, transformSignalByRule } from './scorer.mjs';
import { callOpenAiCompatible, extractJsonBlock, isLiveLlmReady } from './llm_client.mjs';
import { syncOwnVideoTitles } from './douyin_cli.mjs';
import { AI_NEWS_SIGNAL_RE, MARKETING_TONE_BLACKLIST, TONE_RULES } from './structures.mjs';

const EVERGREEN_BOSS_POOL = [
  {
    rawSignal: '中小企业招不到熟练报价员，新人把200份历史Excel报价单和材料价格核对半天才敢报给客户',
    sourceType: 'evergreen_boss',
    formula: 'F5_FRAMEWORK',
    leg: 'trust',
    trendBoost: 0,
  },
  {
    rawSignal: '实体店和B2B老板晚上9点后微信/私信没人回，白白丢掉三成咨询客户，请夜班客服每月多花6000块',
    sourceType: 'evergreen_boss',
    formula: 'F1_IDENTITY',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '销售每天拜访完客户懒得填CRM，老板永远不知道哪个单子卡在哪一步，用语音转结构化客户跟进表',
    sourceType: 'evergreen_boss',
    formula: 'F1_IDENTITY',
    leg: 'traffic',
    trendBoost: 0,
  },
  {
    rawSignal: '小公司法务外包太贵，老板自己签采购合同看不懂违约坑，用AI逐条标红高风险条款对比模板',
    sourceType: 'evergreen_boss',
    formula: 'F4_COUNTER',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '一人公司与C端自媒体每天翻几十个网站盯同行动态，用免费AI定时摘要把2小时压缩到5分钟',
    sourceType: 'evergreen_boss',
    formula: 'F1_IDENTITY',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '老板自己不敢面对镜头拍短视频又怕请代运营割韭菜，用数字人小窗+电脑真实实操录屏低成本获客',
    sourceType: 'evergreen_boss',
    formula: 'F4_COUNTER',
    leg: 'traffic',
    trendBoost: 2,
  },
  {
    rawSignal: '电商与外贸小团队批量处理英文询盘和发票对账，对比5个免费国产AI谁最不瞎编数字',
    sourceType: 'evergreen_boss',
    formula: 'F2_DRAWER',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '老板花几万块买的传统ERP和企服没人用，用轻量化AI工作流+飞书/表格7天搭出能落地的跟单看板',
    sourceType: 'evergreen_boss',
    formula: 'F5_FRAMEWORK',
    leg: 'trust',
    trendBoost: 1,
  },
];

async function fetchHackerNewsSignals() {
  const url = 'https://hn.algolia.com/api/v1/search_by_date?query=AI%20agent%20OR%20workflow%20OR%20automation&tags=story&hitsPerPage=6';
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(5500) });
    if (!resp.ok) return [];
    const json = await resp.json();
    const hits = Array.isArray(json?.hits) ? json.hits : [];
    return hits
      .filter((h) => h?.title && h.title.length >= 12)
      .slice(0, 3)
      .map((h) => {
        const isNews = !/Show HN/i.test(h.title) && AI_NEWS_SIGNAL_RE.test(h.title);
        return {
          rawSignal: `[HN海外前哨] ${h.title}`,
          sourceType: 'overseas_radar',
          sourceUrl: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
          formula: isNews ? 'F8_NEWS' : 'F3_TREND',
          leg: 'traffic',
          trendBoost: (h.points || 0) >= 50 ? 2 : 1,
        };
      });
  } catch {
    return [];
  }
}

async function fetchGitHubSignals() {
  const since = new Date(Date.now() - 21 * 86400 * 1000).toISOString().slice(0, 10);
  const url = `https://api.github.com/search/repositories?q=ai+agent+automation+created:>${since}&sort=stars&order=desc&per_page=5`;
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: {
        'User-Agent': 'Douyin-AI-Growth-Studio/1.0',
        Accept: 'application/vnd.github+json',
      },
    });
    if (!resp.ok) return [];
    const json = await resp.json();
    const items = Array.isArray(json?.items) ? json.items : [];
    return items.slice(0, 3).map((repo) => ({
      rawSignal: `[GitHub开源起风 ★${repo.stargazers_count}] ${repo.name}: ${(repo.description || 'AI automation workflow tool').slice(0, 100)}`,
      sourceType: 'overseas_radar',
      sourceUrl: repo.html_url || '',
      formula: 'F3_TREND',
      leg: 'traffic',
      trendBoost: (repo.stargazers_count || 0) >= 200 ? 2 : 1,
    }));
  } catch {
    return [];
  }
}

function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]/g, '')
    .slice(0, 22);
}

async function transformWithLlmIfEnabled(candidate, settings) {
  if (!isLiveLlmReady(settings)) {
    return transformSignalByRule({
      rawSignal: candidate.rawSignal,
      sourceType: candidate.sourceType,
      sourceUrl: candidate.sourceUrl || '',
      preferredFormula: candidate.formula || '',
      preferredLeg: candidate.leg || '',
      trendBoost: candidate.trendBoost || 0,
    });
  }

  const prompt = `你是短视频内容编辑，请把下面的【原始技术/痛点信号】按“宽切口、具体老板/C端案例、零术语门槛”改造成1条抖音选题，并按8维100分模型打分（1-5分）。
目标客群：${settings.targetAudience}
原始信号：${candidate.rawSignal}
要求：
1. 标题前15字必须包含核心搜索词，外行老板2秒看懂“跟我有什么关系”，绝不出现未翻译的英文黑话（如MCP/RAG/Agentic等）。
2. coverText 控制在 12 个汉字以内，有具体数字或事实对比。
3. formulaCode 从 F1_IDENTITY, F2_DRAWER, F3_TREND, F4_COUNTER, F5_FRAMEWORK, F6_CROSS, F7_COMMENT, F8_NEWS（AI实事解读）中选一个。
4. legType 为 traffic（70%拉新引流腿）或 trust（30%主页连载承接腿）。
5. 必须给出一句实测必曝的“真实次要缺点/边界”。
6. 标题与封面必须遵守克制叙述规则，严禁使用营销号腔（如：${MARKETING_TONE_BLACKLIST.slice(0, 14).join('、')} 等）：
${TONE_RULES}

请只输出严格JSON（不要Markdown以外的多余文字）：
{
  "title": "宽切口主标题",
  "coverText": "12字内开屏大字",
  "formulaCode": "F1_IDENTITY",
  "legType": "traffic",
  "audienceTag": "老板降本获客 或 老板+C端双通吃 或 C端个体提效",
  "seoKeywords": ["关键词1", "关键词2", "关键词3"],
  "coreAngle": "核心判断 + 主动自曝的次要缺点",
  "scores": {
    "A": {"score": 4, "reason": "..."},
    "B": {"score": 5, "reason": "..."},
    "I": {"score": 5, "reason": "..."},
    "M": {"score": 4, "reason": "..."},
    "diff": {"score": 4, "reason": "..."},
    "utility": {"score": 5, "reason": "..."},
    "fit": {"score": 5, "reason": "..."},
    "pack": {"score": 4, "reason": "..."}
  }
}`;

  try {
    const raw = await callOpenAiCompatible({
      llmProvider: settings.llmProvider,
      messages: [
        { role: 'system', content: '你只输出严格合法的 JSON 对象，禁止端水套话与黑话。' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.55,
      timeoutMs: 25000,
    });
    const parsed = extractJsonBlock(raw);
    const fCode = FORMULAS[parsed.formulaCode] ? parsed.formulaCode : (candidate.formula || 'F1_IDENTITY');
    const coverText = String(parsed.coverText || '').trim().slice(0, 12) || 'AI帮你省1个人工';
    const scores = parsed.scores || {};
    const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
      title: String(parsed.title || candidate.rawSignal),
      coverText,
      scores,
      coreAngle: parsed.coreAngle || '',
      rawSignal: candidate.rawSignal,
    });

    return {
      rawSignal: candidate.rawSignal,
      sourceType: candidate.sourceType,
      sourceUrl: candidate.sourceUrl || '',
      title: String(parsed.title || '').trim(),
      coverText,
      formulaCode: fCode,
      formulaName: FORMULAS[fCode].name,
      legType: ['traffic', 'trust'].includes(parsed.legType) ? parsed.legType : (candidate.leg || 'traffic'),
      audienceTag: parsed.audienceTag || '老板降本获客',
      seoKeywords: Array.isArray(parsed.seoKeywords) ? parsed.seoKeywords.slice(0, 4) : ['AI自动获客', 'AI降本增效'],
      coreAngle: parsed.coreAngle || '',
      scores,
      totalScore,
      vetoFlags,
      tierDecision,
    };
  } catch {
    return transformSignalByRule({
      rawSignal: candidate.rawSignal,
      sourceType: candidate.sourceType,
      sourceUrl: candidate.sourceUrl || '',
      preferredFormula: candidate.formula || '',
      preferredLeg: candidate.leg || '',
      trendBoost: candidate.trendBoost || 0,
    });
  }
}

export async function runTopicScan({ runKind = 'manual_scan' } = {}) {
  const settings = getRawSettings();
  const existingTopics = listTopics();
  const existingKeys = new Set(
    existingTopics.flatMap((t) => [normalizeKey(t.rawSignal), normalizeKey(t.title)])
  );

  // 可选同步本地 douyin-open-cli 自有作品做防撞车
  const cliSync = await syncOwnVideoTitles();
  if (cliSync.ok) {
    for (const t of cliSync.titles) {
      existingKeys.add(normalizeKey(t));
    }
  }

  const [hnSignals, ghSignals] = await Promise.all([
    fetchHackerNewsSignals(),
    fetchGitHubSignals(),
  ]);

  // 从常青老板获客池中挑选尚未入库的 3 条做配比补充
  const freshEvergreen = EVERGREEN_BOSS_POOL
    .filter((item) => !existingKeys.has(normalizeKey(item.rawSignal)))
    .slice(0, 3);

  const candidates = [...hnSignals, ...ghSignals, ...freshEvergreen];
  const inserted = [];

  for (const cand of candidates) {
    const sigKey = normalizeKey(cand.rawSignal);
    if (existingKeys.has(sigKey)) continue;

    const evaluated = await transformWithLlmIfEnabled(cand, settings);
    const titleKey = normalizeKey(evaluated.title);
    if (existingKeys.has(titleKey)) continue;

    const saved = insertTopic(evaluated);
    existingKeys.add(sigKey);
    existingKeys.add(titleKey);
    inserted.push(saved);
  }

  const notes = `海外前哨 ${hnSignals.length + ghSignals.length} 条，常青老板痛点 ${freshEvergreen.length} 条，新入库 ${inserted.length} 条`;
  const runLog = insertScanRun({
    runKind,
    fetchedCount: candidates.length,
    insertedCount: inserted.length,
    scriptedIds: [],
    notes,
  });

  return {
    fetchedCount: candidates.length,
    insertedCount: inserted.length,
    insertedTopics: inserted,
    overseasCount: hnSignals.length + ghSignals.length,
    runLog,
  };
}

export async function transformManualIdea({ rawIdea, preferredFormula = '', preferredLeg = '' }) {
  const settings = getRawSettings();
  const evaluated = await transformWithLlmIfEnabled(
    {
      rawSignal: String(rawIdea || '').trim(),
      sourceType: 'manual_idea',
      sourceUrl: '',
      formula: preferredFormula,
      leg: preferredLeg,
      trendBoost: 1,
    },
    settings
  );
  return insertTopic(evaluated);
}
