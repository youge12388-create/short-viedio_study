/**
 * 8 维 100 分选题过筛引擎、去扭曲宽切口提炼器、AI 结合度评估器与发后数据诊断器
 * 严格对齐 viral_video_master_guide.md 第三章模块一与模块五
 */

import { AI_NEWS_SIGNAL_RE, TOPIC_ZONES, classifyTopicZone } from './structures.mjs';

export const DIMENSION_WEIGHTS = {
  A: { label: '受众基数 A', weight: 20 },
  B: { label: '理解门槛 B（反向）', weight: 15 },
  I: { label: '关联强度 I', weight: 15 },
  M: { label: '风口势能 M', weight: 10 },
  diff: { label: '判断与差异化', weight: 15 },
  utility: { label: '收藏/实用价值', weight: 10 },
  fit: { label: '延展与连载潜力', weight: 10 },
  pack: { label: '包装可达性', weight: 5 },
};

export const FORMULAS = {
  F1_IDENTITY: { code: 'F1_IDENTITY', name: '身份对号入座' },
  F2_DRAWER: { code: 'F2_DRAWER', name: '清单抽屉对比' },
  F3_TREND: { code: 'F3_TREND', name: '起风借势实测' },
  F4_COUNTER: { code: 'F4_COUNTER', name: '反例打脸拆解' },
  F5_FRAMEWORK: { code: 'F5_FRAMEWORK', name: '升维框架连载' },
  F6_CROSS: { code: 'F6_CROSS', name: '跨界场景嫁接' },
  F7_COMMENT: { code: 'F7_COMMENT', name: '高频痛点直取' },
  F8_NEWS: { code: 'F8_NEWS', name: '行业实事解读' },
};

const HARD_JARGON_TERMS = [
  'MCP', 'RAG', 'Transformer', 'LoRA', 'MoE', 'KV Cache', 'RoPE',
  'Kubernetes', 'LangGraph', '多智能体编排', '微调', '向量数据库', '底层架构',
  'Agentic', 'Embedding', 'Tokenomics', 'Fine-tuning',
];

const HYPE_SCAM_TERMS = [
  '躺赚', '日入过万', '暴富', '稳赚不赔', '再不学就失业', '100%替代人工', '包赚',
];

export function computeWeightedScore(scores) {
  const keys = Object.keys(DIMENSION_WEIGHTS);
  let weightedSum = 0;
  for (const k of keys) {
    const val = Math.min(5, Math.max(1, Number(scores?.[k]?.score ?? 3)));
    weightedSum += val * DIMENSION_WEIGHTS[k].weight;
  }
  return Math.round((weightedSum / 5) * 10) / 10;
}

export function evaluateVetoAndTier({ title, coverText, scores, coreAngle = '', rawSignal = '' }) {
  const vetoFlags = [];
  const bScore = Number(scores?.B?.score ?? 3);
  const diffScore = Number(scores?.diff?.score ?? 3);
  const fitScore = Number(scores?.fit?.score ?? 3);

  // 红线 1：理解门槛 B <= 2（圈外观众 2 秒看不懂标题）
  const jargonHits = HARD_JARGON_TERMS.filter((term) =>
    title.toLowerCase().includes(term.toLowerCase())
  );
  if (bScore <= 2 || jargonHits.length > 0) {
    vetoFlags.push(
      jargonHits.length > 0
        ? `理解门槛红线：标题残留晦涩黑话（${jargonHits.join('、')}），圈外读者 2 秒难以抓住重点`
        : '理解门槛红线（B≤2）：标题缺乏普通人的关联感，首屏易划走'
    );
  }

  // 红线 2：差异化 <= 1
  if (diffScore <= 1) {
    vetoFlags.push('差异化红线（≤1分）：缺乏个人实测或反常识判断，同质洗稿风险高');
  }

  // 红线 3：延展价值 <= 1
  if (fitScore <= 1) {
    vetoFlags.push('延展价值红线（≤1分）：话题过于封闭琐碎，缺少公共共鸣或后续深挖空间');
  }

  // 红线 4：贩卖焦虑或虚假承诺
  const combined = `${title} ${coverText} ${coreAngle} ${rawSignal}`;
  const hypeHits = HYPE_SCAM_TERMS.filter((t) => combined.includes(t));
  if (hypeHits.length > 0) {
    vetoFlags.push(`合规与负反馈红线：含夸大/焦虑词（${hypeHits.join('、')}），易触发高举报`);
  }

  const totalScore = computeWeightedScore(scores);
  let tierDecision = 'hold';
  if (vetoFlags.length > 0 || totalScore < 50) {
    tierDecision = 'drop';
  } else if (totalScore >= 80) {
    tierDecision = 'do_now';
  } else if (totalScore >= 65) {
    tierDecision = 'optimize';
  }

  return { totalScore, vetoFlags, tierDecision };
}

/**
 * 客观评估选题与 AI 自然结合的契合度（不适合硬套 AI 的选题诚实给低分）
 */
export function evaluateAiFit({ rawSignal = '', title = '', topicZone = '' } = {}) {
  const combined = `${String(rawSignal || '')} ${String(title || '')}`.trim();
  const zone = topicZone || classifyTopicZone({ rawSignal, title });

  const coreAiRe = /(AI|大模型|智能体|Agent|GPT|Claude|DeepSeek|Gemini|命令行|自动化|开源|算力|提示词|模型|算法)/i;
  const infoHeavyRe = /(对比|资料|报告|数据|效率|写作|调研|检索|流程|筛选|复盘|翻译|方案|账单|决策|表格|文档|工具|软件|信息|内容|创作者|选题|框架)/i;
  const offlinePureRe = /(饮食|睡眠|装修|运动|线下|恋爱|家庭关系|邻里|情绪|租房|通勤|旅游|宠物|美食)/i;

  if (coreAiRe.test(combined)) {
    let score = 88;
    if (/(实测|对比|下线|开源|版本|工作流|检索|文档)/.test(combined)) score += 5;
    if (zone === 'tech_trend' || zone === 'tool_eval') score += 2;
    score = Math.min(96, score);
    return {
      aiFitScore: score,
      aiFitLevel: 'high',
      aiCombineAngle: '原生科技/AI命题：可从真实使用边界切入，拆解宣传能力与普通人实际可用部分之间的落差，并给出可验证的实操方法。',
    };
  }

  if (infoHeavyRe.test(combined) && !offlinePureRe.test(combined)) {
    let score = 78;
    if (/(检索|资料|文档|对比|效率|复盘|筛选|信息)/.test(combined)) score += 5;
    if (zone === 'work_growth' || zone === 'tool_eval') score += 2;
    score = Math.min(85, score);
    return {
      aiFitScore: score,
      aiFitLevel: 'high',
      aiCombineAngle: '可自然结合 AI 做对照视角：保留原问题的核心思考框架，用 AI 辅助完成信息整理、方案对比或盲测，讲清机器与人各自盲区。',
    };
  }

  const baseLow = offlinePureRe.test(combined) ? 40 : 54;
  return {
    aiFitScore: baseLow,
    aiFitLevel: 'low',
    aiCombineAngle: '建议保持原题独立视角深挖现象与商业/生活本质，无需强行嫁接 AI。',
  };
}

function cleanRawSignalText(rawSignal) {
  return String(rawSignal || '')
    .replace(/^\[(GitHub开源起风|HN海外前哨)[^\]]*\]\s*/i, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\b(MCP|RAG|LLM|Agentic)\b/gi, '智能工具')
    .replace(/[【】\[\]]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractSubjectName(cleanSignal) {
  const colonIdx = cleanSignal.indexOf(':');
  if (colonIdx > 1 && colonIdx < 28) {
    return cleanSignal.slice(0, colonIdx).trim();
  }
  const firstClause = cleanSignal.split(/[，,。！？；;：:]/)[0].trim();
  return firstClause.slice(0, 22);
}

function inferAudienceTag(zone, cleanSignal) {
  if (zone === 'tech_trend') return '关注技术变化的大众用户';
  if (zone === 'tool_eval') return '日常效率工具使用者';
  if (zone === 'work_growth') return '职场与信息工作者';
  if (zone === 'life_society') return '泛大众日常消费人群';
  if (/(创作者|博主|内容|账号)/.test(cleanSignal)) return '内容创作者与个体观察者';
  return '商业观察与经营人群';
}

function extractKeywords(cleanSignal, zoneName) {
  const words = [];
  const candidatePatterns = [
    /(抖音[^\s，,。：:]{1,8})/,
    /(算法推荐|信息筛选|开源工具|商业模式|复购率|参数陷阱|长文档|效率工具|平台规则|消费决策|职场效率|工作流)/g,
  ];
  for (const pat of candidatePatterns) {
    const matches = cleanSignal.match(pat);
    if (matches) {
      for (const m of matches) {
        if (!words.includes(m) && m.length >= 2) words.push(m);
      }
    }
  }
  const cnChunks = cleanSignal
    .replace(/[a-zA-Z0-9_.\-:：/]+/g, ' ')
    .split(/[\s，,。！？、；;（）()]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 8);
  for (const c of cnChunks) {
    if (!words.includes(c)) words.push(c);
    if (words.length >= 3) break;
  }
  if (words.length === 0) words.push(zoneName, '深度拆解');
  return words.slice(0, 3);
}

function buildCoverPhrase(cleanSignal, topicZone) {
  const firstPart = cleanSignal
    .split(/[，,。！？；;（(]/)[0]
    .replace(/^(为什么|很多人|不少人|市面上|观察|实测)/, '')
    .trim();
  if (firstPart.length >= 4 && firstPart.length <= 12) return firstPart;
  if (firstPart.length > 12) return firstPart.slice(0, 12);
  const fallbackMap = {
    tech_trend: '技术变化真影响',
    biz_insight: '看清背后的真账本',
    work_growth: '少走弯路的做法',
    tool_eval: '实测到底值不值得',
    life_society: '日常里的真实落差',
  };
  return fallbackMap[topicZone] || '值得深挖的真问题';
}

/**
 * 本地规则引擎：100% 忠于原始命题进行宽切口提炼、区域归类、AI 契合评估与 8 维打分
 */
export function transformSignalByRule({
  rawSignal,
  sourceType = 'manual_idea',
  sourceUrl = '',
  preferredFormula = '',
  preferredLeg = '',
  trendBoost = 0,
  preserveOriginalTitle = false,
}) {
  const originalSignal = String(rawSignal || '').trim();
  const cleanSignal = cleanRawSignalText(originalSignal);
  const lower = originalSignal.toLowerCase();
  const topicZone = classifyTopicZone({ rawSignal: originalSignal, title: cleanSignal });
  const zoneName = TOPIC_ZONES[topicZone]?.name || '综合观察';

  // 若明确保留原样（如反面黑话拦截示范）
  if (preserveOriginalTitle) {
    const scores = {
      A: { score: 2, reason: '仅面向少数工程技术人群，大众读者无感知' },
      B: { score: 1, reason: '标题堆积未翻译专业术语，圈外人 2 秒直接划走' },
      I: { score: 2, reason: '未说明与普通人决策或日常问题的具体关联' },
      M: { score: 3, reason: '概念有局部讨论但大众检索意图偏低' },
      diff: { score: 2, reason: '偏技术说明书口吻，缺乏独立判断视角' },
      utility: { score: 3, reason: '缺少可直接参照的判断框架' },
      fit: { score: 3, reason: '有专业方向但切口过窄，不利于公共讨论' },
      pack: { score: 2, reason: '难以提炼成 12 字以内的直观封面短句' },
    };
    const aiFit = evaluateAiFit({ rawSignal: originalSignal, title: originalSignal, topicZone });
    const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
      title: originalSignal,
      coverText: '专业黑话堆砌示例',
      scores,
      rawSignal: originalSignal,
    });
    return {
      rawSignal: originalSignal,
      sourceType,
      sourceUrl,
      topicZone,
      aiFitScore: aiFit.aiFitScore,
      aiCombineAngle: aiFit.aiCombineAngle,
      title: originalSignal,
      coverText: '专业黑话堆砌示例',
      formulaCode: 'F5_FRAMEWORK',
      formulaName: FORMULAS.F5_FRAMEWORK.name,
      legType: 'trust',
      audienceTag: '技术专业人群',
      seoKeywords: ['架构拆解', '技术对比'],
      coreAngle: '（拦截反例示范）未做宽切口翻译的黑话标题，系统自动识别理解门槛红线并拦截。',
      scores,
      totalScore,
      vetoFlags,
      tierDecision,
    };
  }

  const isNewsSignal =
    !originalSignal.startsWith('[GitHub开源起风') &&
    !/Show HN/i.test(originalSignal) &&
    AI_NEWS_SIGNAL_RE.test(originalSignal);

  let autoFormula = 'F1_IDENTITY';
  if (isNewsSignal) autoFormula = 'F8_NEWS';
  else if (/(对比|横评|\d+款|\d+个|排行|榜单)/.test(cleanSignal)) autoFormula = 'F2_DRAWER';
  else if (/(反常识|陷阱|误区|为什么.*反而|其实|泡沫|假象|算不过)/.test(cleanSignal)) autoFormula = 'F4_COUNTER';
  else if (originalSignal.startsWith('[GitHub') || originalSignal.startsWith('[HN')) autoFormula = 'F3_TREND';
  else if (/(框架|机制|规律|连载|拆解|底层)/.test(cleanSignal)) autoFormula = 'F5_FRAMEWORK';

  const formulaCode =
    preferredFormula && FORMULAS[preferredFormula] ? preferredFormula : autoFormula;
  const legType = ['traffic', 'trust'].includes(preferredLeg)
    ? preferredLeg
    : formulaCode === 'F5_FRAMEWORK'
      ? 'trust'
      : 'traffic';

  const chineseChars = (cleanSignal.match(/[\u4e00-\u9fa5]/g) || []).length;
  const subject = extractSubjectName(cleanSignal);

  let title = '';
  if (/douyin-open-cli/i.test(originalSignal)) {
    title = '抖音官方命令行上线几天后撤回 38 项接口：平台信号怎么读';
  } else if (chineseChars >= 10) {
    // 充分保留中文原题主体与真实冲突，不强行改写歪曲
    const coreSentence = cleanSignal.replace(/[。！!]+$/, '');
    if (coreSentence.length <= 28) {
      title = coreSentence;
    } else if (formulaCode === 'F8_NEWS') {
      title = `${coreSentence.slice(0, 22)}：背后变化怎么看`;
    } else if (formulaCode === 'F2_DRAWER') {
      title = `${coreSentence.slice(0, 24)}：实测对比拆解`;
    } else if (formulaCode === 'F4_COUNTER') {
      title = `${coreSentence.slice(0, 23)}：真实边界在哪`;
    } else {
      title = coreSentence.slice(0, 28);
    }
  } else if (originalSignal.startsWith('[GitHub开源起风')) {
    title = `海外近期关注度很高的开源项目 ${subject}：实际解决了什么问题`;
  } else if (originalSignal.startsWith('[HN海外前哨')) {
    title = `海外社区热议的「${subject}」：普通人能看懂的真实变化`;
  } else {
    title = `${subject}：拆解这背后的真实利害与适用边界`;
  }

  const coverText = /douyin-open-cli/i.test(originalSignal)
    ? '官方接口连夜缩水'
    : buildCoverPhrase(cleanSignal, topicZone);

  const seoKeywords = extractKeywords(cleanSignal, zoneName);
  const audienceTag = inferAudienceTag(topicZone, cleanSignal);
  const aiFit = evaluateAiFit({ rawSignal: originalSignal, title, topicZone });

  const hasNumbers = /\d/.test(cleanSignal) || /\d/.test(title);
  const hasOverseasHot = sourceType === 'overseas_radar' || trendBoost > 0;
  const hasRichContext = cleanSignal.length >= 18;

  const scores = {
    A: {
      score: topicZone === 'life_society' || topicZone === 'work_growth' || topicZone === 'tech_trend' ? 5 : 4,
      reason: `属于「${zoneName}」高频关注区域，潜在大众受众基数广`,
    },
    B: {
      score: chineseChars >= 8 ? 5 : 4,
      reason: '保持原题真实语境且无生硬黑话，圈外人 2 秒能抓到核心问题',
    },
    I: {
      score: /(反而|陷阱|变化|亏损|缩水|成本|差异|淘汰|痛点|难|卡|错)/.test(cleanSignal) ? 5 : 4,
      reason: '围绕具体利害或反常识落差展开，具备明确切身关联',
    },
    M: {
      score: Math.min(5, Math.max(3, (hasOverseasHot ? 4 : 3) + (trendBoost >= 2 ? 1 : 0))),
      reason: hasOverseasHot ? '踩中近期热点或海外高讨论周期（势能加成）' : '属于耐讨论的常青议题（基准 3 分）',
    },
    diff: {
      score: formulaCode === 'F4_COUNTER' || hasNumbers || hasRichContext ? 4 : 3,
      reason: '保留独立观察角度与边界对比，避免同质洗稿',
    },
    utility: {
      score: /(对比|方法|规则|判断|核验|选择|步骤|清单|账)/.test(cleanSignal) ? 5 : 4,
      reason: '有明确思考框架或可对照落地的参考结论',
    },
    fit: {
      score: 4,
      reason: `自然归属「${zoneName}」选题区域，可延展同系列深挖`,
    },
    pack: {
      score: coverText.length <= 12 ? 5 : 4,
      reason: `封面短句“${coverText}”控制在 12 字内，直观好认`,
    },
  };

  if (lower.includes('kubernetes') || lower.includes('embedding')) {
    scores.B.score = 2;
    scores.B.reason = '原始概念偏底层工程，需要转译为大众能感知的具体问题';
  }

  const coreAngle = `核心切口：围绕「${subject}」的真实落差与利害展开；思考边界：交代适用前提与容易被高估的局限`;
  const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
    title,
    coverText,
    scores,
    coreAngle,
    rawSignal: originalSignal,
  });

  return {
    rawSignal: originalSignal,
    sourceType,
    sourceUrl,
    topicZone,
    aiFitScore: aiFit.aiFitScore,
    aiCombineAngle: aiFit.aiCombineAngle,
    title,
    coverText,
    formulaCode,
    formulaName: FORMULAS[formulaCode]?.name || '身份对号入座',
    legType,
    audienceTag,
    seoKeywords,
    coreAngle,
    scores,
    totalScore,
    vetoFlags,
    tierDecision,
  };
}

/**
 * 发布后数据异常诊断（严格对齐手册第三章模块五）
 */
export function diagnosePerformance({ views, followers, legType = 'traffic', notes = '' }) {
  const v = Math.max(0, Number(views) || 0);
  const f = Math.max(0, Number(followers) || 0);
  const convRate = v > 0 ? (f / v) * 100 : 0;
  const baseline = legType === 'trust' ? 0.7 : 0.19;
  const findings = [];

  if (v < 500) {
    findings.push('【曝光卡在500以下 · 选题与开头层】检查标题前 15 字、封面短句与开头第一句是否交代清楚了“这跟我有什么关系”，或前两秒过于平淡导致划走。');
  } else if (v >= 500 && v < 5000) {
    findings.push('【破冷启但未破万 · 中段结构层】开头留住了第一波观众，但中段 40%–60% 可能缺少转折、真实反差或具体例证，导致中段滑落。');
  } else {
    findings.push(`【推荐流表现正常】播放量达 ${v} 次，说明选题切口对泛大众有足够吸引力。`);
  }

  if (v >= 1000 && convRate < baseline * 0.6) {
    findings.push(
      `【转粉率偏低】当前播放转粉率约 ${convRate.toFixed(2)}%（参考基线 ${baseline}%）。路人看完即走，建议用同选题区域的系列专栏承接，并在结尾留自然延续钩子。`
    );
  } else if (v >= 500) {
    findings.push(`【转粉效率正常】当前转粉率约 ${convRate.toFixed(2)}%（新增 ${f} 粉），可从评论区高频共性提问中提炼下一篇衍生选题。`);
  }

  if (notes && notes.includes('太吵')) {
    findings.push('【视听干扰提醒】收到声音反馈：下期建议采用纯干声或把背景音压到比人声低 22dB 以上。');
  }

  return {
    conversionRatePercent: Number(convRate.toFixed(3)),
    baselinePercent: baseline,
    summary: findings.join('\n'),
  };
}
