/**
 * 选题区域、10 类内容识别、14 种研究衍生视频结构库与“克制叙述”去营销腔规则
 * 研究依据：主手册 C1（具体缺口）、C8（严肃新闻限定词）、01（Sokolov 习惯化/Schultz RPE）、02（双腿承接/起风借势）、03（全套留存结构）
 */

export const TOPIC_ZONES = {
  tech_trend: { code: 'tech_trend', name: '科技与趋势' },
  biz_insight: { code: 'biz_insight', name: '商业与行业' },
  work_growth: { code: 'work_growth', name: '职场与效率' },
  tool_eval: { code: 'tool_eval', name: '工具与测评' },
  life_society: { code: 'life_society', name: '生活与社会' },
};

export function classifyTopicZone({ rawSignal = '', title = '' } = {}) {
  const text = `${String(rawSignal || '')} ${String(title || '')}`.trim();
  if (/(生活|消费|日常|心理|社会|通勤|租房|家电|饮食|育儿|养老|习惯|城市|咖啡店|门店)/.test(text)) {
    return /(门店|商业|利润|复购|公司|生意)/.test(text) ? 'biz_insight' : 'life_society';
  }
  if (/(工作|汇报|写作|复盘|职场|学习|文档|报告|资料|笔记|面试|简历|会议|团队)/.test(text)) {
    return 'work_growth';
  }
  if (/(实测|横评|软件|插件|命令行|CLI|开源|app|浏览器|桌面端|工具对比|对比大厂)/i.test(text)) {
    return 'tool_eval';
  }
  if (/(发布|上线|融资|收购|模型|芯片|算法|平台|监管|下线|撤回|AI|大模型|智能体|Agent|GPT|Claude|DeepSeek|Gemini|release|launch)/i.test(text)) {
    return 'tech_trend';
  }
  if (/(商业|市场|门店|定价|公司|行业|复购|利润|品牌|创业|供应链|生意|客户|消费品|创作者)/.test(text)) {
    return 'biz_insight';
  }
  return 'tech_trend';
}

export const CONTENT_TYPES = {
  ai_news: { code: 'ai_news', name: '科技与行业实事', primary: 'S12', alts: ['S10', 'S02'] },
  tool_review: { code: 'tool_review', name: '单工具实测', primary: 'S07', alts: ['S06', 'S08'] },
  tool_compare: { code: 'tool_compare', name: '多工具横评', primary: 'S01', alts: ['S04', 'S05'] },
  case_study: { code: 'case_study', name: '真实案例拆解', primary: 'S09', alts: ['S11', 'S08'] },
  tutorial: { code: 'tutorial', name: '方法与步骤', primary: 'S03', alts: ['S04'] },
  myth_bust: { code: 'myth_bust', name: '辟谣避坑', primary: 'S06', alts: ['S10', 'S07'] },
  opinion: { code: 'opinion', name: '行业观点', primary: 'S02', alts: ['S10'] },
  comment_qa: { code: 'comment_qa', name: '评论区答疑', primary: 'S13', alts: ['S03'] },
  series: { code: 'series', name: '连载复盘', primary: 'S14', alts: ['S09'] },
  story: { code: 'story', name: '个人体验', primary: 'S08', alts: ['S09'] },
};

export const STRUCTURES = {
  S01: {
    code: 'S01',
    name: '抽屉地图横评',
    basis: '03 §2.1 模型1 · Ausubel 先行组织者 + O\'Keefe 双面论证',
    fitTypes: ['tool_compare'],
    beats: [
      { key: 'conclusion', label: '结论先放', ratio: 0.04, visual: 'hook' },
      { key: 'drawer_map', label: '抽屉地图', ratio: 0.10, visual: 'drawer' },
      { key: 'head_hardcore', label: '头部硬核三拍', ratio: 0.30, visual: 'proof' },
      { key: 'mid_hot', label: '中段热点项', ratio: 0.20, visual: 'midpoint' },
      { key: 'low_barrier', label: '低门槛收口', ratio: 0.24, visual: 'proof' },
      { key: 'close', label: '清单收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S02: {
    code: 'S02',
    name: '结论先行',
    basis: '03 §2.1 模型2 变体A（A→C→微S→验证）',
    fitTypes: ['opinion', 'ai_news'],
    beats: [
      { key: 'claim', label: '我的看法', ratio: 0.05, visual: 'hook' },
      { key: 'conflict', label: '冲突', ratio: 0.15, visual: 'proof' },
      { key: 'context', label: '背景一句', ratio: 0.10, visual: 'drawer' },
      { key: 'verify', label: '验证', ratio: 0.35, visual: 'proof' },
      { key: 'boundary', label: '边界', ratio: 0.20, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.15, visual: 'close' },
    ],
  },
  S03: {
    code: 'S03',
    name: '冲突提问',
    basis: '03 §2.1 模型2 变体B · Loewenstein 信息缺口',
    fitTypes: ['tutorial', 'comment_qa'],
    beats: [
      { key: 'scene', label: '场景冲突', ratio: 0.06, visual: 'hook' },
      { key: 'question', label: '问题', ratio: 0.09, visual: 'drawer' },
      { key: 'answer', label: '答案', ratio: 0.20, visual: 'proof' },
      { key: 'steps', label: '步骤', ratio: 0.35, visual: 'proof' },
      { key: 'pitfall', label: '易错点', ratio: 0.18, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S04: {
    code: 'S04',
    name: '非线性清单',
    basis: '03 §2.1 模型3① 强头+爆中+易尾',
    fitTypes: ['tool_compare', 'tutorial'],
    beats: [
      { key: 'scope', label: '范围说明', ratio: 0.05, visual: 'hook' },
      { key: 'map', label: '清单地图', ratio: 0.10, visual: 'drawer' },
      { key: 'hardest', label: '最硬一项', ratio: 0.28, visual: 'proof' },
      { key: 'debate', label: '争议一项', ratio: 0.22, visual: 'midpoint' },
      { key: 'easiest', label: '零门槛一项', ratio: 0.23, visual: 'proof' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S05: {
    code: 'S05',
    name: '倒数榜单',
    basis: '03 §2.1 模型3② 倒数悬念递进',
    fitTypes: ['tool_compare'],
    beats: [
      { key: 'criteria', label: '排序标准', ratio: 0.06, visual: 'hook' },
      { key: 'third', label: '第三', ratio: 0.22, visual: 'proof' },
      { key: 'second', label: '第二', ratio: 0.22, visual: 'proof' },
      { key: 'dropped', label: '意外落选', ratio: 0.15, visual: 'midpoint' },
      { key: 'first', label: '第一', ratio: 0.23, visual: 'proof' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S06: {
    code: 'S06',
    name: '避坑反转',
    basis: '03 §2.1 模型3③ · Rozin 负面偏差',
    fitTypes: ['myth_bust', 'tool_review'],
    beats: [
      { key: 'common', label: '常见做法', ratio: 0.06, visual: 'hook' },
      { key: 'flaw1', label: '做法一的问题', ratio: 0.22, visual: 'proof' },
      { key: 'flaw2', label: '做法二的问题', ratio: 0.20, visual: 'defect' },
      { key: 'alt3', label: '第三种做法', ratio: 0.25, visual: 'midpoint' },
      { key: 'verify', label: '验证', ratio: 0.15, visual: 'proof' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S07: {
    code: 'S07',
    name: '对照实验',
    basis: '03 §2.1 模型4 五拍 · 01 公式5 实测高精确度',
    fitTypes: ['tool_review', 'myth_bust'],
    beats: [
      { key: 'claim', label: '要验证的说法', ratio: 0.06, visual: 'hook' },
      { key: 'setup', label: '对照设置', ratio: 0.14, visual: 'drawer' },
      { key: 'process', label: '过程与意外', ratio: 0.30, visual: 'proof' },
      { key: 'result', label: '结果', ratio: 0.25, visual: 'midpoint' },
      { key: 'takeaway', label: '可抄结论', ratio: 0.13, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S08: {
    code: 'S08',
    name: '因果链故事',
    basis: '03 §2.2 引擎1 · Trabasso 因果网络 But/Therefore',
    fitTypes: ['story', 'tool_review', 'case_study'],
    beats: [
      { key: 'start', label: '起点', ratio: 0.08, visual: 'hook' },
      { key: 'but1', label: '但是①', ratio: 0.20, visual: 'proof' },
      { key: 'therefore1', label: '因此①', ratio: 0.18, visual: 'proof' },
      { key: 'but2', label: '但是②', ratio: 0.20, visual: 'midpoint' },
      { key: 'therefore2', label: '因此②', ratio: 0.22, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S09: {
    code: 'S09',
    name: '四幕蜕变',
    basis: '03 §2.2 引擎2 · Dan Harmon Story Circle 压缩',
    fitTypes: ['case_study', 'series', 'story'],
    beats: [
      { key: 'gap', label: '现状与裂口', ratio: 0.12, visual: 'hook' },
      { key: 'struggle', label: '试错碰壁', ratio: 0.28, visual: 'proof' },
      { key: 'breakthrough', label: '破局与代价', ratio: 0.25, visual: 'midpoint' },
      { key: 'contrast', label: '前后对比', ratio: 0.23, visual: 'proof' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S10: {
    code: 'S10',
    name: '伏笔反转',
    basis: '03 §2.2 引擎3 · 预测编码（顺势→伏笔→掀桌）',
    fitTypes: ['ai_news', 'myth_bust', 'opinion'],
    beats: [
      { key: 'norm', label: '常见理解', ratio: 0.10, visual: 'hook' },
      { key: 'clue', label: '埋一个细节', ratio: 0.22, visual: 'proof' },
      { key: 'twist', label: '60–80% 反转', ratio: 0.28, visual: 'midpoint' },
      { key: 'reframe', label: '重新理解', ratio: 0.25, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.15, visual: 'close' },
    ],
  },
  S11: {
    code: 'S11',
    name: '产品化说服',
    basis: '03 §2.3 PAS→实证→自曝→低摩擦 · Hovland/O\'Keefe/Fogg',
    fitTypes: ['case_study'],
    beats: [
      { key: 'problem', label: '问题', ratio: 0.08, visual: 'hook' },
      { key: 'math', label: '算一笔账', ratio: 0.17, visual: 'drawer' },
      { key: 'demo', label: '实际演示', ratio: 0.30, visual: 'proof' },
      { key: 'limitation', label: '不足之处', ratio: 0.20, visual: 'defect' },
      { key: 'first_step', label: '第一步', ratio: 0.13, visual: 'proof' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S12: {
    code: 'S12',
    name: '实事三问',
    basis: '02 §3.2 起风借势 + 主手册 C8 严肃新闻保留限定 + C1 具体缺口',
    fitTypes: ['ai_news'],
    beats: [
      { key: 'what', label: '发生了什么', ratio: 0.10, visual: 'hook' },
      { key: 'source', label: '来源与确定程度', ratio: 0.12, visual: 'source' },
      { key: 'impact', label: '和你有什么关系', ratio: 0.30, visual: 'proof' },
      { key: 'boundary', label: '我的判断与边界', ratio: 0.25, visual: 'defect' },
      { key: 'watch_next', label: '接下来看什么', ratio: 0.11, visual: 'midpoint' },
      { key: 'close', label: '收尾', ratio: 0.12, visual: 'close' },
    ],
  },
  S13: {
    code: 'S13',
    name: '评论区答疑',
    basis: '02 §3.3 评论区挖题 · 主手册评论区直取法',
    fitTypes: ['comment_qa'],
    beats: [
      { key: 'restatement', label: '复述提问', ratio: 0.08, visual: 'hook' },
      { key: 'direct', label: '直接回答', ratio: 0.20, visual: 'drawer' },
      { key: 'evidence', label: '证据', ratio: 0.32, visual: 'proof' },
      { key: 'boundary', label: '适用边界', ratio: 0.22, visual: 'defect' },
      { key: 'close', label: '收尾', ratio: 0.18, visual: 'close' },
    ],
  },
  S14: {
    code: 'S14',
    name: '连载复盘',
    basis: '02 §4.1 奥夫西安基娜效应 · 双腿承接',
    fitTypes: ['series'],
    beats: [
      { key: 'recap', label: '上期一句话', ratio: 0.08, visual: 'hook' },
      { key: 'goal', label: '本期目标', ratio: 0.12, visual: 'drawer' },
      { key: 'process', label: '过程', ratio: 0.35, visual: 'proof' },
      { key: 'outcome', label: '结果数据', ratio: 0.25, visual: 'midpoint' },
      { key: 'next', label: '下期', ratio: 0.20, visual: 'close' },
    ],
  },
};

export const MARKETING_TONE_BLACKLIST = [
  '赶紧停一下', '停一下', '别划走', '先别划', '别再', '千万别', '千万不要',
  '一定要看完', '看到最后', '建议收藏', '赶紧收藏', '99%的人', '90%的人',
  '震惊', '炸裂', '王炸', '封神', '吊打', '秒杀', '碾压', '绝了', '太强了',
  '天花乱坠', '泼盆冷水', '割韭菜', '家人们', '老铁们', '听我一句劝',
  '后悔没早知道', '血赚', '智商税', '全网吹爆', '全网都在', '连夜',
  '速看', '必看', '狠狠', '颠覆认知', '直接起飞', '白花钱',
];

export const TONE_RULES = [
  '1. 开头从一个具体事实、动作、时间或数字开始，像跟同行讲一件刚发生的事；不喊话、不命令观众、不预告“看完你就会…”。',
  '2. 陈述句为主，全稿感叹号 ≤ 2 个。',
  '3. 判断可以明确，但带具体前提与适用范围（如“在高频信息整理场景下”“我的实际体验是”）。',
  '4. 数字真实具体，用自然频率；不夸大。',
  '5. 结尾给清单或下一步后自然停住；互动用平常问题（“你那边卡在哪一步”），不乞讨、不喊口号。',
  '6. AI 实事类：先事实后判断，写清时间、主体、来源与确定程度，保留“目前”“据…”等必要限定，事实与个人看法分开说。',
].join('\n');

export const AI_NEWS_SIGNAL_RE =
  /(发布|上线|开源了|融资|收购|宣布|官宣|更新|下线|撤回|禁用|监管|release|launch|announce|funding|acquir|raises|v\d+\.\d+)/i;

export function classifyContentType({ rawSignal = '', title = '', formulaCode = '', legType = '', sourceType = '' } = {}) {
  const raw = String(rawSignal || '');
  const text = `${raw} ${String(title || '')}`.trim();

  // 1. AI实事
  if (
    formulaCode === 'F8_NEWS' ||
    (!raw.startsWith('[GitHub开源起风') && !/Show HN/i.test(text) && AI_NEWS_SIGNAL_RE.test(text))
  ) {
    return 'ai_news';
  }
  // 2. 评论区答疑
  if (formulaCode === 'F7_COMMENT' || /(评论区|有人问|粉丝问|网友问)/.test(text)) {
    return 'comment_qa';
  }
  // 3. 连载复盘
  if (legType === 'trust' && (formulaCode === 'F5_FRAMEWORK' || /(连载|第\s*\d+\s*期|账本)/.test(text))) {
    return 'series';
  }
  // 4. 多工具横评
  if (formulaCode === 'F2_DRAWER' || /\d+\s*(个|款|种)[^，,。]{0,8}(AI|工具|软件)/.test(text)) {
    return 'tool_compare';
  }
  // 5. 辟谣避坑
  if (formulaCode === 'F4_COUNTER' || /(坑|智商税|真相|辟谣|翻车|不一样)/.test(text)) {
    return 'myth_bust';
  }
  // 6. 教程步骤
  if (/(教程|步骤|手把手|怎么搭|如何|搭建)/.test(text)) {
    return 'tutorial';
  }
  // 7. 个人体验
  if (formulaCode === 'F6_CROSS') {
    return 'story';
  }
  // 8. 真实案例拆解（显式 F1 公式）
  if (formulaCode === 'F1_IDENTITY') {
    return 'case_study';
  }
  // 9. 单工具实测
  if (formulaCode === 'F3_TREND' || sourceType === 'overseas_radar') {
    return 'tool_review';
  }
  // 10. 行业观点
  if (/(看法|观点|趋势|会不会|该不该|算法|模式|机制)/.test(text)) {
    return 'opinion';
  }
  return 'case_study';
}

export function pickStructure(contentType, { recentStructureCodes = [] } = {}) {
  const normalizedType = contentType === 'boss_case' ? 'case_study' : contentType;
  const ct = CONTENT_TYPES[normalizedType] || CONTENT_TYPES.case_study;
  const primary = ct.primary;
  const lastThree = (recentStructureCodes || []).slice(0, 3);
  if (lastThree.length >= 3 && lastThree.every((c) => c === primary) && ct.alts.length > 0) {
    return ct.alts[0];
  }
  return primary;
}

export function getStructure(code) {
  return STRUCTURES[code] || null;
}

function padSec(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatTimeRange(startSec, endSec) {
  return `${padSec(startSec)}–${padSec(endSec)}`;
}
