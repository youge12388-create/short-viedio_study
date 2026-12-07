/**
 * 代码级“去 AI 味 & 克制叙述”9 项静态质检器（Linter）
 * 对齐 viral_video_master_guide.md 第三章模块三、C8 严肃新闻边界及克制叙述规范
 */
import { MARKETING_TONE_BLACKLIST } from './structures.mjs';

export { MARKETING_TONE_BLACKLIST };

const OPENING_GREETING_RE = /^(大家好|哈喽|各位老板好|我是.{1,10}[，,。]|今天我们来|今天聊聊|最近很多人问|欢迎来到)/;

export const AI_FLAVOR_BLACKLIST = [
  '可能', '一般来说', '在一定程度上', '见仁见智', '各有千秋', '各有优劣',
  '综上所述', '值得注意的是', '总而言之', '不可否认', '由此可见',
  '赋能', '生态', '抓手', '范式', '全链路', '多维度', '底层逻辑是这样的',
];

const NEWS_EMPTY_BUZZWORDS = ['赋能', '生态', '抓手', '范式', '全链路', '多维度', '底层逻辑是这样的'];

const EXIT_CUE_BLACKLIST = [
  '好了总结一下', '总结一下', '以上就是今天', '今天就聊到这',
  '今天就分享到这里', '感谢大家的观看', '记得点赞关注', '求个一键三连',
];

const CAUSAL_WORDS = ['但是', '结果', '偏偏', '没想到', '因此', '所以', '反过来'];
const FLAT_WORDS = ['然后', '其次', '另外', '此外', '再者'];
const TWOSIDED_WORDS = [
  '缺点', '毛病', '不适合', '踩坑', '局限', '前提是', '老实说', '别指望', '实话实说', '硬伤',
  '还不确定', '未确认', '边界', '目前看', '不适用', '不足',
];

export function stripTtsTags(text) {
  return String(text || '')
    .replace(/\[停顿[^\]]*\]/g, ' ')
    .replace(/\[重音[:：]?\s*([^\]]+)\]/g, '$1')
    .replace(/\[语速[^\]]*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function countOccurrences(text, wordList) {
  const hits = [];
  for (const w of wordList) {
    const matches = text.match(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'));
    if (matches && matches.length > 0) {
      hits.push({ word: w, count: matches.length });
    }
  }
  return hits;
}

export function lintScript(script, { contentType } = {}) {
  const resolvedType = contentType || script?.contentType || '';
  const isAiNews = resolvedType === 'ai_news';

  const segments = Array.isArray(script?.segments) ? script.segments : [];
  const rawJoined = segments.map((s) => s.spokenText || '').join('\n');
  const cleanText = stripTtsTags(script?.cleanSpokenText || rawJoined);

  const firstSpoken = stripTtsTags(segments[0]?.spokenText || cleanText.slice(0, 60));
  const lastSpoken = stripTtsTags(segments[segments.length - 1]?.spokenText || cleanText.slice(-80));

  // 1. 0-3秒零寒暄
  const greetingMatch = firstSpoken.match(OPENING_GREETING_RE);
  const check1 = {
    id: 'no_greeting',
    name: '0-3秒零寒暄直入事实',
    passed: !greetingMatch,
    detail: greetingMatch
      ? `开头命中寒暄/报幕词“${greetingMatch[0]}”，极易在2秒内被划走`
      : '首句零寒暄，直接从具体事实或动作切入',
  };

  // 2. 去AI端水词与空洞黑话（AI实事类保留“可能/一般来说”等必要限定词，仅查空洞黑话）
  const flavorList = isAiNews ? NEWS_EMPTY_BUZZWORDS : AI_FLAVOR_BLACKLIST;
  const aiHits = countOccurrences(cleanText, flavorList);
  const check2 = {
    id: 'no_ai_flavor',
    name: '清零AI端水词与黑话',
    passed: aiHits.length === 0,
    hits: aiHits.map((h) => h.word),
    detail: aiHits.length > 0
      ? `检出 ${aiHits.length} 类词汇：${aiHits.map((h) => `${h.word}(${h.count})`).join('、')}`
      : isAiNews
        ? '实事类保留必要限定词（C8），0 个空洞黑话'
        : '0 个端水词与空洞黑话，口吻自然平实',
  };

  // 3. 听觉短句呼吸拍（≤24字）
  const clauses = cleanText
    .split(/[。！？!?\n；;，,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const longClauses = clauses.filter((c) => c.length > 24);
  const shortRatio = clauses.length > 0
    ? Math.round(((clauses.length - longClauses.length) / clauses.length) * 100)
    : 100;
  const check3 = {
    id: 'short_breath_clauses',
    name: '听觉短句呼吸拍（≤24字）',
    passed: shortRatio >= 75,
    detail: longClauses.length > 0
      ? `短句达标率 ${shortRatio}%，存在 ${longClauses.length} 句超长句（例：“${longClauses[0].slice(0, 22)}…”）`
      : `短句达标率 ${shortRatio}%，一口气顺畅念完`,
  };

  // 4. 小说因果链密度（但是/因此 vs 然后/其次）
  const causalCount = countOccurrences(cleanText, CAUSAL_WORDS).reduce((a, b) => a + b.count, 0);
  const flatCount = countOccurrences(cleanText, FLAT_WORDS).reduce((a, b) => a + b.count, 0);
  const check4 = {
    id: 'causal_chain',
    name: '因果链推进（但是/因此）',
    passed: causalCount >= Math.max(1, flatCount),
    detail: `因果转折词 ${causalCount} 处 vs 流水账连接词 ${flatCount} 处`,
  };

  // 5. 自然频率替代复杂小数
  const decimalPctMatches = cleanText.match(/\d+\.\d+%/g) || [];
  const check5 = {
    id: 'natural_frequency',
    name: '自然频率替代复杂小数',
    passed: decimalPctMatches.length === 0,
    detail: decimalPctMatches.length > 0
      ? `发现小数百分比 ${decimalPctMatches.join('、')}，建议改为“10个里成8个 / 省下2/3”`
      : '数字采用自然频率或整数对比，听觉无负担',
  };

  // 6. 双面论证（主动曝缺点/边界）
  const twoSidedHits = countOccurrences(cleanText, TWOSIDED_WORDS);
  const check6 = {
    id: 'two_sided_honesty',
    name: '双面论证主动说边界',
    passed: twoSidedHits.length > 0,
    detail: twoSidedHits.length > 0
      ? `已包含诚实边界表达（${twoSidedHits.map((h) => h.word).join('、')}）`
      : '缺少适用边界或不足说明，建议补 1 句真实限制',
  };

  // 7. 防早退硬收尾
  const exitHits = countOccurrences(lastSpoken, EXIT_CUE_BLACKLIST);
  const check7 = {
    id: 'hard_close',
    name: '防早退硬收尾（无退场信号）',
    passed: exitHits.length === 0,
    hits: exitHits.map((h) => h.word),
    detail: exitHits.length > 0
      ? `尾段出现退场信号“${exitHits.map((h) => h.word).join('、')}”`
      : '尾段交付清单或提问后自然停住',
  };

  // 8. 搜推四位一体对齐
  const firstTitle = String((script?.titleOptions && script.titleOptions[0]) || '');
  const coverText = String(script?.coverText || '');
  const asrKeywords = Array.isArray(script?.asrKeywords) ? script.asrKeywords : [];
  const earlySpoken = stripTtsTags(segments.slice(0, 2).map((s) => s.spokenText || '').join(' '));
  const coverOk = coverText.length > 0 && coverText.length <= 12;
  const kwInEarly = asrKeywords.length === 0 || asrKeywords.some((kw) => earlySpoken.includes(kw.replace(/^#/, '')));
  const check8 = {
    id: 'seo_four_in_one',
    name: '搜推四位一体 & ≤12字封面',
    passed: coverOk && firstTitle.length >= 8 && kwInEarly,
    detail: !coverOk
      ? `封面大字“${coverText}”为 ${coverText.length} 字（须 1-12 字）`
      : !kwInEarly
        ? '前两拍口播未自然带出核心检索词'
        : `封面大字 ${coverText.length} 字达标，前两拍已覆盖检索词`,
  };

  // 9. 无营销号腔（克制叙述）
  const toneTarget = `${cleanText}\n${firstTitle}\n${coverText}`;
  const marketingHits = countOccurrences(toneTarget, MARKETING_TONE_BLACKLIST);
  const exclCount = (cleanText.match(/[！!]/g) || []).length;
  const check9 = {
    id: 'no_marketing_tone',
    name: '无营销号腔（克制叙述）',
    passed: marketingHits.length === 0 && exclCount <= 2,
    hits: marketingHits.map((h) => h.word),
    detail: marketingHits.length === 0 && exclCount <= 2
      ? `0 个营销腔词汇，全稿感叹号 ${exclCount} 个（≤2），叙述克制平实`
      : `检出营销腔词：${marketingHits.map((h) => h.word).join('、') || '无'}；感叹号 ${exclCount} 个`,
  };

  const checks = [check1, check2, check3, check4, check5, check6, check7, check8, check9];
  const passedCount = checks.filter((c) => c.passed).length;
  const overallScore = Math.round((passedCount / checks.length) * 100);

  return {
    overallScore,
    passedCount,
    totalChecks: checks.length,
    checks,
    wordCount: cleanText.replace(/\s+/g, '').length,
  };
}

/**
 * 一键净化口播稿中的营销号腔、AI端水词与退场信号
 */
export function purifySegments(segments, { contentType } = {}) {
  const isAiNews = contentType === 'ai_news';
  const replacements = [
    [/^(大家好[，,！!]?|各位老板好[，,！!]?|今天我们来聊聊|今天聊聊)/, ''],
    // 营销号腔清洗
    [/(赶紧停一下|停一下|别划走|先别划)[，,！!]?/g, ''],
    [/千万别|千万不要/g, '不建议'],
    [/(一定要看完|看到最后|建议收藏|赶紧收藏)[，,。！!]?/g, ''],
    [/泼盆冷水/g, '说一个问题'],
    [/天花乱坠/g, '很好'],
    [/全网吹爆的|全网吹爆|全网都在/g, '很多人在'],
    [/连夜/g, ''],
    [/白花钱/g, '多花冤枉钱'],
    [/智商税/g, '不划算的做法'],
    [/割韭菜/g, '过度包装'],
    // 端水词清洗（ai_news 保留必要概率限定）
    ...(isAiNews ? [] : [[/可能|一般来说|在一定程度上/g, '']]),
    [/见仁见智|各有千秋|各有优劣/g, '看具体场景'],
    [/综上所述|总而言之|由此可见|值得注意的是|不可否认/g, '说白了'],
    [/赋能/g, '帮上忙'],
    [/闭环/g, '跑通全流程'],
    [/抓手/g, '切入点'],
    [/范式/g, '打法'],
    [/生态/g, '配套'],
    [/好了[，,]?总结一下[，,]?|以上就是今天的全部内容[，,。]?|今天就聊到这里[，,。]?|记得点赞关注[！!]?/g, ''],
  ];

  // 控制全稿感叹号数量（保留第1个，后续转句号）
  let seenExcl = 0;

  return (segments || []).map((seg) => {
    let txt = String(seg.spokenText || '');
    for (const [pattern, rep] of replacements) {
      txt = txt.replace(pattern, rep);
    }
    txt = txt.replace(/[！!]/g, (m) => {
      seenExcl += 1;
      return seenExcl <= 1 ? m : '。';
    });
    txt = txt
      .replace(/[，,]{2,}/g, '，')
      .replace(/^[，,。！？!\s]+/, '')
      .replace(/([。！？!])\s*[，,]+/g, '$1')
      .trim();
    return { ...seg, spokenText: txt };
  });
}
