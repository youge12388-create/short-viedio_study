import { getRawSettings, insertScanRun, insertTopic, listTopics } from './db.mjs';
import {
  FORMULAS,
  evaluateAiFit,
  evaluateVetoAndTier,
  transformSignalByRule,
} from './scorer.mjs';
import { callOpenAiCompatible, extractJsonBlock, isLiveLlmReady } from './llm_client.mjs';
import { syncOwnVideoTitles } from './douyin_cli.mjs';
import {
  AI_NEWS_SIGNAL_RE,
  MARKETING_TONE_BLACKLIST,
  TOPIC_ZONES,
  TONE_RULES,
  classifyTopicZone,
} from './structures.mjs';

const EVERGREEN_TOPIC_POOL = [
  {
    rawSignal: '工具越装越多反而效率下降的悖论：为什么团队买了十几个提效软件后，每天沟通和切换的时间反而翻倍',
    sourceType: 'evergreen_pool',
    formula: 'F4_COUNTER',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '长文档与跨渠道行业资料快速交叉核验：对比人工通读与用大模型辅助提炼关键分歧点的真实准确率落差',
    sourceType: 'evergreen_pool',
    formula: 'F2_DRAWER',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '内容平台算法从单纯追求完播率转向长期观看满意度后，标题党和纯快节奏剪辑为什么越来越难持续跑量',
    sourceType: 'evergreen_pool',
    formula: 'F5_FRAMEWORK',
    leg: 'trust',
    trendBoost: 1,
  },
  {
    rawSignal: '为什么很多看着很热闹的新商业模式算不过来复购账：拆解获客热闹背后被忽略的三项隐性履约成本',
    sourceType: 'evergreen_pool',
    formula: 'F4_COUNTER',
    leg: 'trust',
    trendBoost: 0,
  },
  {
    rawSignal: '日常高频消费决策里的参数陷阱：同价位家电与数码产品宣传页上写得最满的指标，哪几项在真实使用里感知极弱',
    sourceType: 'evergreen_pool',
    formula: 'F2_DRAWER',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '个体创作者如何建立不被同质化洗稿稀释的判断框架：从收集信息到形成独家立场的四步筛选习惯',
    sourceType: 'evergreen_pool',
    formula: 'F5_FRAMEWORK',
    leg: 'trust',
    trendBoost: 0,
  },
  {
    rawSignal: '开源轻量小工具对比大厂全家桶的真实取舍：哪些场景用轻工具一周省下大量时间，哪些场景反而踩进维护坑',
    sourceType: 'evergreen_pool',
    formula: 'F3_TREND',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '信息检索方式变了之后，怎么快速识别网络结论里的二手搬运噪音，把调研时间缩到原来三分之一',
    sourceType: 'evergreen_pool',
    formula: 'F1_IDENTITY',
    leg: 'traffic',
    trendBoost: 1,
  },
  {
    rawSignal: '线下服务业门店口碑两极分化的底层原因：标准化流程与人情体验之间那条容易踩空的边界',
    sourceType: 'evergreen_pool',
    formula: 'F6_CROSS',
    leg: 'traffic',
    trendBoost: 0,
  },
  {
    rawSignal: '职场新人做项目复盘最容易犯的错误：把流水账当成果展示，用因果链拆解一件事到底做对了哪一步',
    sourceType: 'evergreen_pool',
    formula: 'F5_FRAMEWORK',
    leg: 'trust',
    trendBoost: 0,
  },
];

async function fetchHackerNewsSignals() {
  const url = 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8';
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
          trendBoost: (h.points || 0) >= 80 ? 2 : 1,
        };
      });
  } catch {
    return [];
  }
}

async function fetchGitHubSignals() {
  const since = new Date(Date.now() - 21 * 86400 * 1000).toISOString().slice(0, 10);
  const url = `https://api.github.com/search/repositories?q=stars:>120+created:>${since}&sort=stars&order=desc&per_page=6`;
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: {
        'User-Agent': 'Topic-Copy-Studio/2.0',
        Accept: 'application/vnd.github+json',
      },
    });
    if (!resp.ok) return [];
    const json = await resp.json();
    const items = Array.isArray(json?.items) ? json.items : [];
    return items.slice(0, 3).map((repo) => ({
      rawSignal: `[GitHub开源起风 ★${repo.stargazers_count}] ${repo.name}: ${(repo.description || 'Open source utility project').slice(0, 100)}`,
      sourceType: 'overseas_radar',
      sourceUrl: repo.html_url || '',
      formula: 'F3_TREND',
      leg: 'traffic',
      trendBoost: (repo.stargazers_count || 0) >= 300 ? 2 : 1,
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

  const zoneListStr = Object.values(TOPIC_ZONES)
    .map((z) => `${z.code}(${z.name})`)
    .join('、');

  const prompt = `你是专业视频选题编辑，请把下面的【原始选题线索】提炼为 1 条结构清晰、宽切口、零黑话的优质视频选题，并客观评估它属于哪个选题区域、以及是否适合自然结合 AI 视角。
【核心铁律】
1. 100% 尊重原始线索的话题本质与主体！严禁把无关话题强行扭曲成“AI获客”、“AI落地”、“小老板省客服工资”等固定套话！
2. 标题要让圈外人 2 秒看懂“和我有什么关系”，严禁出现未解释的专业术语（如 MCP/RAG/Agentic/Embedding 等）。
3. coverText 控制在 12 个汉字以内，简洁有力。
4. topicZone 必须从以下 5 个选题区域选 1 个：${zoneListStr}。
5. aiFitScore（0-100整数）：客观打分这个选题与 AI 自然结合的契合度。如果话题本身是科技/AI/信息处理/效率测评，可给 75-96 分并写清自然的切入角度 aiCombineAngle；如果话题是纯线下生活、情绪、独立商业现象，请诚实给 35-65 分并在 aiCombineAngle 写“建议保持原题独立视角，无需强行嫁接 AI”。
6. 标题与封面必须遵守克制叙述规范，严禁使用营销号腔（如：${MARKETING_TONE_BLACKLIST.slice(0, 14).join('、')} 等）：
${TONE_RULES}

原始线索：${candidate.rawSignal}

请只输出严格 JSON（不要多余解释）：
{
  "title": "忠于原题的宽切口主标题",
  "coverText": "12字内封面短句",
  "topicZone": "tech_trend",
  "aiFitScore": 85,
  "aiCombineAngle": "客观说明如何自然结合 AI，或说明建议保持原题视角",
  "formulaCode": "F1_IDENTITY",
  "legType": "traffic",
  "audienceTag": "目标读者群描述",
  "seoKeywords": ["核心词1", "核心词2", "核心词3"],
  "coreAngle": "核心思考切口 + 主动交代的局限或反常识边界",
  "scores": {
    "A": {"score": 4, "reason": "..."},
    "B": {"score": 5, "reason": "..."},
    "I": {"score": 4, "reason": "..."},
    "M": {"score": 4, "reason": "..."},
    "diff": {"score": 4, "reason": "..."},
    "utility": {"score": 4, "reason": "..."},
    "fit": {"score": 4, "reason": "..."},
    "pack": {"score": 4, "reason": "..."}
  }
}`;

  try {
    const raw = await callOpenAiCompatible({
      llmProvider: settings.llmProvider,
      messages: [
        { role: 'system', content: '你只输出严格合法的 JSON 对象，严禁强行套用固定套话或营销号腔。' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.45,
      timeoutMs: 25000,
    });
    const parsed = extractJsonBlock(raw);
    const fCode = FORMULAS[parsed.formulaCode] ? parsed.formulaCode : (candidate.formula || 'F1_IDENTITY');
    const title = String(parsed.title || '').trim() || candidate.rawSignal.slice(0, 28);
    const coverText = String(parsed.coverText || '').trim().slice(0, 12) || '看清真实边界';
    const topicZone = TOPIC_ZONES[parsed.topicZone]
      ? parsed.topicZone
      : classifyTopicZone({ rawSignal: candidate.rawSignal, title });

    const ruleAiFit = evaluateAiFit({ rawSignal: candidate.rawSignal, title, topicZone });
    const parsedAiScore = Number(parsed.aiFitScore);
    const aiFitScore = Number.isFinite(parsedAiScore)
      ? Math.min(100, Math.max(0, Math.round(parsedAiScore)))
      : ruleAiFit.aiFitScore;
    const aiCombineAngle = String(parsed.aiCombineAngle || '').trim() || ruleAiFit.aiCombineAngle;

    const scores = parsed.scores || {};
    const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
      title,
      coverText,
      scores,
      coreAngle: parsed.coreAngle || '',
      rawSignal: candidate.rawSignal,
    });

    return {
      rawSignal: candidate.rawSignal,
      sourceType: candidate.sourceType,
      sourceUrl: candidate.sourceUrl || '',
      topicZone,
      aiFitScore,
      aiCombineAngle,
      title,
      coverText,
      formulaCode: fCode,
      formulaName: FORMULAS[fCode].name,
      legType: ['traffic', 'trust'].includes(parsed.legType) ? parsed.legType : (candidate.leg || 'traffic'),
      audienceTag: parsed.audienceTag || '大众深度内容受众',
      seoKeywords: Array.isArray(parsed.seoKeywords) ? parsed.seoKeywords.slice(0, 4) : [TOPIC_ZONES[topicZone].name],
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

  // 从常青多领域题库中挑选尚未入库的 3 条做补充
  const freshEvergreen = EVERGREEN_TOPIC_POOL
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

  const notes = `外部前哨 ${hnSignals.length + ghSignals.length} 条，多领域常青池 ${freshEvergreen.length} 条，新入库 ${inserted.length} 条`;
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
