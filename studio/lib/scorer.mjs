/**
 * 8 维 100 分选题过筛引擎、宽切口改造器与发后数据诊断器
 * 严格对齐 viral_video_master_guide.md 第三章模块一与模块五
 */

import { AI_NEWS_SIGNAL_RE } from './structures.mjs';

export const DIMENSION_WEIGHTS = {
  A: { label: '受众基数 A', weight: 20 },
  B: { label: '理解门槛 B（反向）', weight: 15 },
  I: { label: '关联强度 I', weight: 15 },
  M: { label: '风口势能 M', weight: 10 },
  diff: { label: '判断与差异化', weight: 15 },
  utility: { label: '收藏/实用价值', weight: 10 },
  fit: { label: '账号契合与连载', weight: 10 },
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
  F8_NEWS: { code: 'F8_NEWS', name: 'AI实事解读' },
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

  // 红线 1：理解门槛 B <= 2（外行 2 秒看不懂标题）
  const jargonHits = HARD_JARGON_TERMS.filter((term) =>
    title.toLowerCase().includes(term.toLowerCase())
  );
  if (bScore <= 2 || jargonHits.length > 0) {
    vetoFlags.push(
      jargonHits.length > 0
        ? `理解门槛红线：标题残留圈内黑话（${jargonHits.join('、')}），外行老板2秒看不懂`
        : '理解门槛红线（B≤2）：标题缺少普通人/老板代入感，首屏易划走'
    );
  }

  // 红线 2：差异化 <= 1
  if (diffScore <= 1) {
    vetoFlags.push('差异化红线（≤1分）：缺乏个人实测或反常识站队判断，高同质洗稿风险');
  }

  // 红线 3：账号契合 <= 1
  if (fitScore <= 1) {
    vetoFlags.push('账号契合红线（≤1分）：偏离中小企业AI降本获客主线，会稀释垂直商单与客户画像');
  }

  // 红线 4：贩卖焦虑或虚假暴富承诺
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

export function matchDomainProfile(text) {
  const input = String(text || '');
  const profiles = [
    {
      match: /(douyin|抖音|cli|命令行|评论|自媒体|获客|拓客|线索|leads|crm|sales|销售|客服|wechat|私域)/i,
      role: '小微企业老板',
      pain: '招不到好销售、线索跟不过来',
      result: '搭了个24小时自动筛客户的AI助理，省下1个客服工资',
      cover: 'AI自动筛客户省1人',
      seo: ['AI自动获客', '企业AI客服', '小公司AI降本'],
      formula: 'F1_IDENTITY',
      leg: 'traffic',
      audience: '老板降本获客',
      defect: '遇到复杂议价和定制需求仍需人工接管，不能完全无人值守',
      baseScores: { A: 5, B: 5, I: 5, M: 4, diff: 4, utility: 5, fit: 5, pack: 5 },
    },
    {
      match: /(excel|表格|报价|合同|pdf|ocr|发票|财务|报销|文档|rag|知识库|report)/i,
      role: '10人小公司老板',
      pain: '新人报价总出错、老员工天天加班对表格',
      result: '把200份历史报价单喂给AI，10秒报准价还不漏项',
      cover: '200份报价10秒算准',
      seo: ['AI报价单', 'AI读合同', '老板AI办公'],
      formula: 'F5_FRAMEWORK',
      leg: 'trust',
      audience: '老板降本获客',
      defect: '模糊扫描件和手写批注识别率只有七成，上传前得先转清晰PDF',
      baseScores: { A: 4, B: 5, I: 5, M: 3, diff: 4, utility: 5, fit: 5, pack: 4 },
    },
    {
      match: /(browser|自动化|workflow|n8n|dify|coze|agent|bot|scraper|crawl|脚本|定时|邮件|email)/i,
      role: '不想养大团队的创业老板',
      pain: '每天盯竞品动态、整理日报白耗2小时',
      result: '用免费AI工作流每天早上自动抓情报写好发我，零代码照抄',
      cover: '免费AI替你跑腿2小时',
      seo: ['AI自动化工作流', 'AI提效工具', '一人公司AI'],
      formula: 'F1_IDENTITY',
      leg: 'traffic',
      audience: '老板+C端双通吃',
      defect: '网页改版后抓取规则会失效，每两周得花5分钟检查一次节点',
      baseScores: { A: 5, B: 4, I: 4, M: 4, diff: 4, utility: 5, fit: 5, pack: 5 },
    },
    {
      match: /(video|视频|数字人|剪辑|口播|tts|voice|配音|ppt|文案|营销|小红书|矩阵)/i,
      role: '没时间拍视频的实体老板',
      pain: '自己出镜忘词卡壳、找代运营每月费用高',
      result: '用AI写稿加数字人小窗实操录屏，1条成本不到5块钱',
      cover: '1条获客视频不到5块',
      seo: ['AI数字人获客', 'AI写短视频脚本', '老板拍抖音'],
      formula: 'F4_COUNTER',
      leg: 'traffic',
      audience: '老板+C端双通吃',
      defect: '数字人纯站桩口播观众容易划走，需要每5秒切真实电脑画面或账本卡',
      baseScores: { A: 5, B: 5, I: 5, M: 4, diff: 5, utility: 4, fit: 5, pack: 5 },
    },
  ];

  return (
    profiles.find((p) => p.match.test(input)) || {
      role: '普通打工人和中小老板',
      pain: '试了一堆AI还是只会拿来聊天',
      result: '换成这套实战工作流后，每天准时下班还省出半个人工',
      cover: 'AI不只是聊天框',
      seo: ['AI应用落地', 'AI工作流', '普通人用AI'],
      formula: 'F4_COUNTER',
      leg: 'traffic',
      audience: '老板+C端双通吃',
      defect: '免费额度高峰期偶尔排队，真正跑业务还是得配合本地规则兜底',
      baseScores: { A: 4, B: 4, I: 4, M: 3, diff: 4, utility: 4, fit: 4, pack: 4 },
    }
  );
}

/**
 * 本地规则引擎：将任意原始技术信号/痛点通过“宽切口三步改造 + 动态 8 维打分”转为入库选题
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
  const cleanSignal = String(rawSignal || '').trim();
  const lower = cleanSignal.toLowerCase();

  // 如果明确要求保留原样（如反面教材演示）
  if (preserveOriginalTitle) {
    const scores = {
      A: { score: 2, reason: '仅面向技术开发者与架构师，泛老板群体不感知' },
      B: { score: 1, reason: '标题含多个未翻译技术术语，外行2秒直接划走' },
      I: { score: 2, reason: '未说明能省多少钱或多接多少单，痛感弱' },
      M: { score: 3, reason: '概念有圈内讨论但大众搜索意图低' },
      diff: { score: 2, reason: '偏技术说明书口吻，缺乏实战对比判断' },
      utility: { score: 3, reason: '有理论参考但无法今晚照抄落地' },
      fit: { score: 3, reason: '虽属AI领域但入口过窄，不利于老板获客' },
      pack: { score: 2, reason: '难压缩为≤12字开屏大字' },
    };
    const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
      title: cleanSignal,
      coverText: 'MCP多Agent架构',
      scores,
      rawSignal: cleanSignal,
    });
    return {
      rawSignal: cleanSignal,
      sourceType,
      sourceUrl,
      title: cleanSignal,
      coverText: 'MCP多Agent架构',
      formulaCode: 'F5_FRAMEWORK',
      formulaName: FORMULAS.F5_FRAMEWORK.name,
      legType: 'trust',
      audienceTag: '老板降本获客',
      seoKeywords: ['AI Agent', '企业AI落地'],
      coreAngle: '（反面教材示例）若不进行宽切口改造直接发专业黑话标题，将被系统一票否决拦截。',
      scores,
      totalScore,
      vetoFlags,
      tierDecision,
    };
  }

  const matched = matchDomainProfile(cleanSignal);
  const isNewsSignal =
    !cleanSignal.startsWith('[GitHub开源起风') &&
    !/Show HN/i.test(cleanSignal) &&
    AI_NEWS_SIGNAL_RE.test(cleanSignal);

  const formulaCode =
    preferredFormula && FORMULAS[preferredFormula]
      ? preferredFormula
      : isNewsSignal
        ? 'F8_NEWS'
        : matched.formula;
  const legType = ['traffic', 'trust'].includes(preferredLeg) ? preferredLeg : matched.leg;

  // 提取简短中文业务主题词（剥离 [GitHub开源起风] / [HN海外前哨] 前缀与生硬英文代码名，确保宽切口零门槛）
  const strippedSignal = cleanSignal
    .replace(/^\[(GitHub开源起风|HN海外前哨)[^\]]*\]\s*/i, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\b(MCP|RAG|API|CLI|LLM|Agentic)\b/gi, 'AI工具')
    .replace(/[【】\[\]()（）]/g, '')
    .trim();

  const chineseChars = (strippedSignal.match(/[\u4e00-\u9fa5]/g) || []).length;
  const topicSnippet = chineseChars >= 6
    ? strippedSignal.slice(0, 18).replace(/[，,、：:]$/, '')
    : `海外开发者在用的一个${matched.seo[0]}工具`;
  const eventShort = chineseChars >= 6
    ? strippedSignal.slice(0, 22).replace(/[，,、：:。]$/, '')
    : '海外AI圈的一条新消息，和小公司有什么关系';

  const painFirst = matched.pain.split('、')[0];
  const hasOverseasHot = sourceType === 'overseas_radar' || trendBoost > 0;
  let title = '';
  if (/douyin-open-cli/i.test(cleanSignal)) {
    title = '抖音官方AI命令行上线4天，大部分功能已经下线';
  } else if (formulaCode === 'F8_NEWS' || (isNewsSignal && !preferredFormula)) {
    title = chineseChars >= 6 ? `${eventShort}：对小公司意味着什么` : eventShort;
  } else if (formulaCode === 'F2_DRAWER') {
    title = `4 个免费的${matched.seo[0]}工具，我在 10 人公司里各用了一周`;
  } else if (formulaCode === 'F3_TREND') {
    title = `${topicSnippet}，我拿公司的真实业务跑了一周`;
  } else if (formulaCode === 'F4_COUNTER') {
    title = `${matched.seo[0]}用了一个月，有 3 个地方和宣传的不一样`;
  } else if (formulaCode === 'F5_FRAMEWORK') {
    title = `老板的AI降本账本：把“${painFirst}”交给AI，${matched.result}`;
  } else if (formulaCode === 'F6_CROSS') {
    title = `${matched.role}用${matched.seo[0]}处理“${painFirst}”的一个做法`;
  } else {
    title = `${matched.role}遇到${painFirst}，我${matched.result}`;
  }

  // 动态打分（随信号特征微调，不写死）
  const hasNumbers = /\d/.test(cleanSignal) || /\d/.test(title);
  const scores = {
    A: { score: matched.baseScores.A, reason: '同时覆盖中小企业老板与C端效率人群，基数够大' },
    B: { score: matched.baseScores.B, reason: '已剥离技术黑话，用身份+结果表达，外行2秒能懂' },
    I: { score: matched.baseScores.I, reason: `直击“${matched.pain}”刚性算账痛点` },
    M: {
      score: Math.min(5, Math.max(3, (hasOverseasHot ? 4 : 3) + (trendBoost >= 2 ? 1 : 0))),
      reason: hasOverseasHot ? '踩中海外前哨或近期热议起风期（M加成）' : '属于高频刚需常青痛点（基准3分）',
    },
    diff: {
      score: formulaCode === 'F4_COUNTER' || hasNumbers ? 5 : matched.baseScores.diff,
      reason: '带具体场景对比与主动曝毛病双面判断，避开同质洗稿',
    },
    utility: { score: matched.baseScores.utility, reason: '含具体流程与免费替代动作，收藏后今晚可用' },
    fit: { score: matched.baseScores.fit, reason: `精准服务“${matched.audience}”账号定位` },
    pack: { score: matched.baseScores.pack, reason: `开屏大字“${matched.cover}”控制在12字内` },
  };

  // 若输入包含太长难以消化的晦涩词且没转换干净，降 B 分
  if (lower.includes('kubernetes') || lower.includes('embedding')) {
    scores.B.score = 2;
    scores.B.reason = '原始概念偏底层工程，需要进一步改为具体业务结果';
  }

  const coreAngle = `切入痛点：${matched.pain}；核心反常识判断：不花冤枉钱买重系统，直接用轻量化AI闭环；实测必曝缺点：${matched.defect}`;
  const { totalScore, vetoFlags, tierDecision } = evaluateVetoAndTier({
    title,
    coverText: matched.cover,
    scores,
    coreAngle,
    rawSignal: cleanSignal,
  });

  return {
    rawSignal: cleanSignal,
    sourceType,
    sourceUrl,
    title,
    coverText: matched.cover,
    formulaCode,
    formulaName: FORMULAS[formulaCode]?.name || '身份对号入座',
    legType,
    audienceTag: matched.audience,
    seoKeywords: matched.seo,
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
    findings.push('【曝光卡在500以下 · 内容理解/开头层】检查标题前15字、开屏大字与前10秒口播是否缺失搜索关键词，或前3秒存在寒暄/术语导致首屏划走率过高。');
  } else if (v >= 500 && v < 5000) {
    findings.push('【破冷启但未破万 · 中段结构层】前3秒过了初筛，但中段40%-60%可能缺少反常识吐槽/再钩子，或数字人画面站桩过久引发疲劳退出。');
  } else {
    findings.push(`【大流量表现正常】播放量达 ${v} 次，推荐流拉新有效。`);
  }

  if (v >= 1000 && convRate < baseline * 0.6) {
    findings.push(
      `【转粉率偏低警告】当前播放转粉率约 ${convRate.toFixed(2)}%（参考基线 ${baseline}%）。说明路人看完即走：请立刻检查主页置顶是否有带编号深度连载承接，并在下期结尾补“下期预告钩子”。`
    );
  } else if (v >= 500) {
    findings.push(`【转粉效率健康】当前转粉率约 ${convRate.toFixed(2)}%（新增 ${f} 粉），可沿用本条人设与双面论证结构，优先从本条评论区提取高频提问做下期续集。`);
  }

  if (notes && notes.includes('太吵')) {
    findings.push('【视听掩蔽警报】收到音画负反馈：下期立刻将口播期BGM压低至比人声低22dB或切纯干声，并把1-4kHz挖槽 -3dB。');
  }

  return {
    conversionRatePercent: Number(convRate.toFixed(3)),
    baselinePercent: baseline,
    summary: findings.join('\n'),
  };
}
