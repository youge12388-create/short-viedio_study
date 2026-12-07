import fs from 'node:fs';
import path from 'node:path';
import {
  EXPORTS_DIR,
  getDashboardStats,
  getRawSettings,
  getTopicById,
  insertScanRun,
  insertScript,
  listScripts,
  listTopics,
  updateSettings,
} from './db.mjs';
import { lintScript, purifySegments, stripTtsTags } from './linter.mjs';
import { callOpenAiCompatible, extractJsonBlock, isLiveLlmReady } from './llm_client.mjs';
import { runTopicScan } from './scanner.mjs';
import { matchDomainProfile } from './scorer.mjs';
import { sendFeishuCard } from './feishu.mjs';
import {
  CONTENT_TYPES,
  MARKETING_TONE_BLACKLIST,
  STRUCTURES,
  TONE_RULES,
  classifyContentType,
  formatTimeRange,
  getStructure,
  pickStructure,
} from './structures.mjs';

const DURATION_META = {
  short_60s: { totalSec: 60, label: '45–60 秒短片', bgm: '纯人声，不铺底乐或仅极轻无词铺底' },
  mid_2_4m: { totalSec: 180, label: '2–4 分钟实测', bgm: '纯人声为主，不加歌词与重鼓点' },
  long_5_10m: { totalSec: 420, label: '5–10 分钟深度', bgm: '纯干声无背景乐（高密教程降认知负荷）' },
};

function buildVisualCue(presenterMode, visualKey) {
  if (presenterMode === 'avatar') {
    const map = {
      hook: '首帧直接给实操画面或结果截图，数字人在右下角小窗，不加特效贴纸',
      drawer: '左侧列出要点，讲到哪个高亮哪个',
      proof: '切全屏录屏，只用细框标出正在操作的位置',
      midpoint: '画面停在关键结果上约 1 秒，数字人小窗略放大',
      defect: '白底文字列出不适用的情况',
      source: '展示原始公告/页面截图，标注日期与来源',
      close: '清单页停 1.5 秒后直接结束',
    };
    return map[visualKey] || map.proof;
  }
  const map = {
    hook: '中近景，直接开口，不寒暄',
    drawer: '侧边出现要点卡（单行 ≤14 字）',
    proof: '切全屏录屏，人像缩到角落画中画',
    midpoint: '切回近景，语速放慢',
    defect: '保持近景，平静说明局限',
    source: '插入原始来源截图 2 秒',
    close: '清单页停 1.5 秒后结束',
  };
  return map[visualKey] || map.proof;
}

function buildAudioCue(visualKey) {
  if (visualKey === 'hook') return '人声直接开始，不加音效';
  if (visualKey === 'midpoint') return '前面留 0.5 秒停顿，不加音效';
  if (visualKey === 'close') return '停在清单页，自然结束';
  return '纯人声或极低音量无词铺底';
}

function extractContext(topic, settings) {
  const rawSignal = String(topic.rawSignal || '').trim();
  const title = String(topic.title || '').trim();
  const profile = matchDomainProfile(`${rawSignal} ${title}`);

  const coreAngle = String(topic.coreAngle || '');
  const painMatch = coreAngle.match(/切入痛点：([^；;\n]+)/);
  const defectMatch = coreAngle.match(/实测必曝缺点：([^\n]+)/);

  const pain = (painMatch ? painMatch[1] : profile.pain).trim();
  const painFirst = pain.split(/[、，,]/)[0].trim();
  const defect = (defectMatch ? defectMatch[1] : profile.defect).trim();

  const event = rawSignal
    .replace(/^\[(GitHub开源起风|HN海外前哨)[^\]]*\]\s*/i, '')
    .replace(/https?:\/\/\S+/g, '')
    .trim();
  const eventShort = event.slice(0, 26).replace(/[，,、：:。]$/, '') || '近期一个AI工具更新';

  let sourceHost = '';
  if (topic.sourceUrl) {
    try {
      sourceHost = new URL(topic.sourceUrl).hostname;
    } catch {
      sourceHost = '';
    }
  }

  const seoList = Array.isArray(topic.seoKeywords) && topic.seoKeywords.length > 0
    ? topic.seoKeywords
    : profile.seo;
  const kw1 = seoList[0] || 'AI自动获客';
  const kw2 = seoList[1] || '小公司AI降本';

  const resultShort = profile.result.split('，')[0].trim();
  const judgement = `${profile.role}用 ${kw1}，可以${resultShort}`;

  return {
    topic,
    profile,
    role: profile.role,
    pain,
    painFirst,
    defect,
    event,
    eventShort,
    sourceHost: sourceHost || '公开官方渠道',
    kw1,
    kw2,
    seoList,
    result: profile.result,
    resultShort,
    judgement,
    cta: settings.conversionCta || '这套流程我整理在主页置顶那一期里，需要的可以去看。',
    seriesTitle: settings.seriesTitle || '《老板的AI降本获客实录》',
    ep: settings.seriesNextEpisode || 1,
  };
}

function shortenClause(str, maxLen = 22) {
  return String(str || '').trim().slice(0, maxLen);
}

const BEAT_TEMPLATES = {
  S01: (c) => ({
    conclusion: `这几个 ${c.kw1} 工具，我在公司各用了一周。结论先放这：没有哪个能全包。`,
    drawer_map: `我按平时干活分成三类：处理文字、${c.kw2}，还有免费日常打杂。`,
    head_hardcore: `先说处理 ${c.painFirst} 的主力方案。我拿 20 份真实业务资料测过，10 份里能稳过 8 份。但是它对格式要求偏高，乱表格要先整理。`,
    mid_hot: `中间这个热门选项争议比较大。因此我专门拿来跑了一遍真实流程，结果发现在 ${c.kw1} 上速度确实快，省了约一半时间。`,
    low_barrier: `如果你只是小团队刚起步，不想买贵系统，用最后两个国内免费版本就能跑通第一步。不过它也有不足：${shortenClause(c.defect, 20)}。`,
    close: `三类工具的对照我放在这页，可以截屏。${c.cta}你现在最常用哪个，平时用来干哪件具体工作？`,
  }),
  S02: (c) => ({
    claim: `我现在的看法是：${shortenClause(c.judgement, 22)}。这个判断有前提，后面会说。`,
    conflict: `很多小公司遇到 ${c.painFirst}，第一反应是再招人，或者买一套重型软件。但是人员成本高，软件买回来员工又不爱用。`,
    context: `我们只有 10 个人，预算有限。过去一个月，我把 ${c.kw1} 接进了日常流程里。`,
    verify: `实际跑下来，原先要花半天对一遍的活，现在 15 分钟就能出初稿。10 条业务线里，有 7 条都能用这套 ${c.kw2} 接住。`,
    boundary: `但是这个方法也有局限：${shortenClause(c.defect, 22)}。前提是业务流程本身有规律，纯非标定制就不适用。`,
    close: `具体怎么搭的第一步，我整理在这张清单里。${c.cta}你公司目前卡在哪个环节？`,
  }),
  S03: (c) => ({
    scene: `${c.painFirst}，这在很多小公司里每天都在发生。`,
    question: `人手就这么几个，不加人怎么把 ${c.kw1} 这块效率提上来？`,
    answer: `答案不是买大系统，而是把重复动作拆出来，让 ${c.kw2} 先跑第一遍，人工只做最后确认。`,
    steps: `具体分三步：先把历史资料整理成统一模板；再定一条固定提示规则；最后把输出直接填回表格。因此每天能省下约 1 小时。`,
    pitfall: `但是有两处容易出错，前提是规则要写死。${shortenClause(c.defect, 22)}，这一步目前看还是不能省略人工。`,
    close: `三步顺序都在这页上了。${c.cta}如果你也在试这套做法，卡在哪一步？`,
  }),
  S04: (c) => ({
    scope: `这期说 4 个和 ${c.kw1} 有关的做法，按我实际用下来的顺序排。`,
    map: `先用 1 个硬核主力打底，再说 1 个争议大的，最后留 2 个零门槛方案给你今晚试。`,
    hardest: `第一个最稳，适合用来解决 ${c.painFirst}。拿公司最近 30 天记录测，准确度在八成左右，能直接省出半个人工。`,
    debate: `第二个很多人夸，但我在 ${c.kw2} 场景里用下来，发现它偏慢，因此我只拿它当备用方案。`,
    easiest: `最后两个不需要写代码，打开就能用，适合小老板自己先试。当然也有不足：${shortenClause(c.defect, 20)}。`,
    close: `四个做法的适用场景都在这张图里。${c.cta}你会先试哪一个？`,
  }),
  S05: (c) => ({
    criteria: `按第一天就能用上这个标准，我给 ${c.kw1} 相关的工具排了个顺序。`,
    third: `排第三的是常见老方案。功能全，但是配置步骤偏多，小团队上手通常要拖两周。`,
    second: `排第二的在 ${c.kw2} 上表现很稳，${shortenClause(c.resultShort, 20)}。只是免费额度有限。`,
    dropped: `原本呼声很高的一个海外工具这次落选了，结果测下来发现它对中文业务支持一般，遇到复杂情况不适用。`,
    first: `排第一的是轻量化组合方案。10 分钟能搭完雏形，针对 ${c.painFirst} 很直接。缺点是 ${shortenClause(c.defect, 20)}。`,
    close: `排序标准和清单我留在最后这页。${c.cta}你心里排第一的是哪款？`,
  }),
  S06: (c) => ({
    common: `处理 ${c.painFirst}，常见的有两种做法。这两种我都试过，后来都换掉了。`,
    flaw1: `第一种是全靠人工盯。前期确实灵活，但是单量一上来，漏单和报错率会直接翻倍，老板每天都在救火。`,
    flaw2: `第二种是买一套全自动软件。广告写得好听，但是真拿到 ${c.kw1} 场景里跑，局限很大：员工懒得学，最后系统闲置。`,
    alt3: `因此我们换成了第三种做法：用免费 ${c.kw2} 接管前段初筛，人工只处理后段确认。`,
    verify: `跑了两周看结果，报错少了三分之二。前提是 ${shortenClause(c.defect, 22)}，这点要提前留出人工口子。`,
    close: `三种做法的对比表在这，需要的可以截屏。${c.cta}你们现在用的哪一种？`,
  }),
  S07: (c) => ({
    claim: `我想验证一件事：${c.kw1} 到底能不能替掉一部分人工。`,
    setup: `对照设置很简单：左边按老办法全人工处理 ${c.painFirst}，右边用 ${c.kw2} 跑一遍，看同样 20 份资料谁快、谁准。`,
    process: `前 5 份两边速度差不多，但是从第 6 份开始，人工开始疲劳出错，AI 这边基本保持同一节奏。`,
    result: `最终结果是：右边一共花了 18 分钟，左边花了一个半小时。20 份里 AI 一次做对 17 份，另外 3 份需要人工微调。`,
    takeaway: `可抄的结论很清楚：它适合当初筛助手，不适合直接无人值守。${shortenClause(c.defect, 22)}，这是它的边界。`,
    close: `对照数据和模板都在这页。${c.cta}换作你，会把哪块工作拿来做第一批测试？`,
  }),
  S08: (c) => ({
    start: `上周我把 ${c.painFirst} 这件事交给了 AI，想看 ${c.kw1} 到底省不省事。`,
    but1: `但是刚跑第一天就出问题了，输出格式乱七八糟，没法直接交给业务员用。`,
    therefore1: `因此我停下来，把历史 10 份标准案例喂给它当参考，重新定了一套 ${c.kw2} 模板。`,
    but2: `但是跑到第 3 天，遇到一批手写和模糊资料，识别率又掉了一半，差点想放弃。`,
    therefore2: `因此我加了一道人工预处理规则，现在 10 份里能稳过 8 份。不足之处是 ${shortenClause(c.defect, 20)}，所以得留复核。`,
    close: `踩过的坑和最终版流程都在这。${c.cta}你最近试新工具遇到过类似状况吗？`,
  }),
  S09: (c) => ({
    gap: `这家公司 10 个人，${c.painFirst}，几乎每天都有人在加班整理 ${c.kw1}。`,
    struggle: `老板试过找外包，也买过现成工具，但是贴合度都不够。员工改模板改到烦，最后还是退回手工表格。`,
    breakthrough: `转折点是把需求砍掉七成，只拿 ${c.kw2} 做最烦的那一个环节。代价是前期花了两天把历史资料清洗干净。`,
    contrast: `前后对比很明显：以前处理一轮要两小时，现在 15 分钟出结果。不过前提是 ${shortenClause(c.defect, 20)}，不能指望零维护。`,
    close: `整个拆解步骤我压成了一张图。${c.cta}你们团队现在最耗时间的是哪一件事？`,
  }),
  S10: (c) => ({
    norm: `大多数人对 ${c.kw1} 的理解，是装上就能自己跑，省掉整个人力。`,
    clue: `我刚开始在公司推 ${c.kw2} 时也是这么想的，只是顺手记了一笔每天人工修正的次数。`,
    twist: `结果两周后翻账本发现，AI 生成只占 3 成时间，剩下 7 成反而是大家在核对 ${c.painFirst} 的异常项。`,
    reframe: `因此我们要换个理解方式：它的价值不是完全替代人，而是把新手拉到熟手的及格线。明确这个边界，才不会觉得难用。`,
    close: `把核对清单留在最后这一页。${c.cta}你用下来，最花时间的是生成还是核对？`,
  }),
  S11: (c) => ({
    problem: `${c.painFirst}。这件事每个月实际要花多少钱，很少有小公司算过。`,
    math: `按一个员工每月 6000 块算，每天花两小时在 ${c.kw1} 上，一年就是两万多块的人力成本。`,
    demo: `看屏幕里的实际演示：把资料丢进这套 ${c.kw2} 流程，3 分钟输出可用草稿，人只需要花 5 分钟复核。`,
    limitation: `说清楚不足之处：${shortenClause(c.defect, 24)}。遇到非标大单，仍然需要老员工亲自把关。`,
    first_step: `不需要一步到位。你第一步只需要拿最近 5 份旧资料跑通测试，看看准确率能不能过八成。`,
    close: `第一步的核对清单就在这页。${c.cta}你最想先用 AI 减掉哪一笔隐形成本？`,
  }),
  S12: (c) => ({
    what: `${c.eventShort}，这件事和做 ${c.kw1} 的小公司直接相关。`,
    source: `消息来自 ${c.sourceHost}。目前能确认的是核心能力已经调整，但是否还有后续细则，目前还不确定，还要看官方更新。`,
    impact: `落到中小老板的实际业务里，影响主要在两块：一是原先依赖外部脚本做 ${c.kw2} 的路子会更不稳定；二是合规获取线索变得更重要。`,
    boundary: `我的判断是，现阶段工具红利还在，但不能把业务全押在单个接口上。对于刚起步的团队，这套方案也有局限：${shortenClause(c.defect, 20)}。`,
    watch_next: `接下来可以重点盯两条线：官方后续会不会补开放标准接口，以及本地低成本替代流程能不能稳定跑通。`,
    close: `这期实事的要点和应对清单放在最后。${c.cta}这件事对你的业务有影响吗？`,
  }),
  S13: (c) => ({
    restatement: `上期有人问：${c.kw1} 适不适合 10 人以内的小公司用。`,
    direct: `直接说回答：适合，但只适合用来处理重复度高的 ${c.painFirst}，不要拿它解决全部管理问题。`,
    evidence: `我在公司实测过两周，把 ${c.kw2} 接进去之后，日常整理耗时从每天 1 小时降到了 15 分钟。`,
    boundary: `不过有明确适用边界：${shortenClause(c.defect, 24)}。如果你们业务每天都在变，反而不建议折腾。`,
    close: `判断适不适合的 3 个条件写在这页了。${c.cta}还有什么具体问题，可以在下面接着问。`,
  }),
  S14: (c) => ({
    recap: `${c.seriesTitle}第 ${c.ep} 期。上期把 ${c.kw1} 的基础框架搭好了，这期接着往下跑真数据。`,
    goal: `本期目标很具体：用 ${c.kw2} 把 ${c.painFirst} 跑通一周，看实际省了多少工时。`,
    process: `周一到周三主要是补历史模板，过程不算顺，调了三次提示词。因此周四开始才算进入稳定期。`,
    outcome: `一周算下来，总共处理了 40 份单子，平均每份省下 12 分钟，错漏降到了 2 份。不足之处是 ${shortenClause(c.defect, 20)}。`,
    next: `第 ${c.ep + 1} 期我会直接拆复核这一步的模板。${c.cta}你想看我接下来先测哪类业务？`,
  }),
};

function applyAvatarTtsTags(text, kw1, isFirstBeat) {
  let out = String(text || '').trim();
  const sentences = out.split(/(?<=[。！？?])/);
  if (sentences.length >= 2) {
    out = `${sentences[0].trim()}[停顿0.4s] ${sentences.slice(1).join('').trim()}`;
  }
  if (isFirstBeat && kw1 && out.includes(kw1)) {
    out = out.replace(kw1, `[重音: ${kw1}]`);
  }
  return out;
}

function containsBlacklist(str) {
  const s = String(str || '');
  return MARKETING_TONE_BLACKLIST.some((w) => s.includes(w));
}

function buildCalmTitles(ctx, contentType) {
  const { role, painFirst, kw1, resultShort, eventShort, topic } = ctx;
  let t1 = '';
  let t2 = '';

  if (contentType === 'ai_news') {
    t1 = `${eventShort}：对小公司意味着什么`;
    t2 = `刚出的这条 ${kw1} 消息，我梳理了小老板需要知道的 3 件事`;
  } else if (contentType === 'tool_compare') {
    t1 = `4 个免费的 ${kw1} 工具，我在 10 人公司里各用了一周`;
    t2 = `${kw1} 怎么选？按小公司实际场景测完，各有边界`;
  } else if (contentType === 'myth_bust') {
    t1 = `${kw1} 用了一个月，有 3 个地方和宣传的不一样`;
    t2 = `遇到 ${painFirst} 先别急着买系统，先看清这 2 个限制`;
  } else if (contentType === 'tool_review') {
    t1 = `实测这个 ${kw1} 工具：我在真实业务里跑了一周`;
    t2 = `${kw1} 到底能不能省人工？用 20 份真实资料测完的结果`;
  } else if (contentType === 'tutorial') {
    t1 = `小公司处理 ${painFirst}：用 ${kw1} 跑通的 3 个步骤`;
    t2 = `不用写代码，我用 ${kw1} 搭了一套日常流程`;
  } else if (contentType === 'series') {
    t1 = `${ctx.seriesTitle}第 ${ctx.ep} 期：用 ${kw1} 跑通 ${painFirst}`;
    t2 = `连续实测 ${kw1} 一周，真实省下多少工时`;
  } else if (contentType === 'comment_qa') {
    t1 = `小公司用得上 ${kw1} 吗？用两周真实数据回答`;
    t2 = `关于 ${painFirst} 的常见疑问，一次讲清楚适用边界`;
  } else {
    t1 = `${role}遇到 ${painFirst}，我${resultShort}`;
    t2 = `把 ${painFirst} 交给 ${kw1} 试了一周，真实账本在这`;
  }

  const candidates = [t1, t2];
  if (topic.title && !containsBlacklist(topic.title) && !candidates.includes(topic.title)) {
    candidates.push(topic.title);
  } else {
    candidates.push(`${kw1} 实战记录：从小公司最耗时的那一步开始改`);
  }
  return candidates.slice(0, 3);
}

/**
 * 纯函数：根据选题与配置构建完整脚本草稿（含 9 项 Linter 报告），不触碰数据库
 */
export function buildScriptDraft({
  topic,
  settings = {},
  presenterMode,
  durationTier,
  structureCode,
  recentStructureCodes = [],
}) {
  const mode = ['avatar', 'real_person'].includes(presenterMode)
    ? presenterMode
    : settings.defaultPresenterMode || 'avatar';
  const tier = ['short_60s', 'mid_2_4m', 'long_5_10m'].includes(durationTier)
    ? durationTier
    : settings.defaultDurationTier || 'mid_2_4m';

  const contentType = topic.contentType || classifyContentType(topic);
  const chosenCode = structureCode && STRUCTURES[structureCode]
    ? structureCode
    : pickStructure(contentType, { recentStructureCodes });
  const structure = getStructure(chosenCode) || STRUCTURES.S09;

  const ctx = extractContext(topic, settings);
  const templateFn = BEAT_TEMPLATES[structure.code] || BEAT_TEMPLATES.S09;
  const rawBeatsText = templateFn(ctx);

  const totalSec = DURATION_META[tier].totalSec;
  let cursorSec = 0;

  let segments = structure.beats.map((beat, idx) => {
    const startSec = Math.round(cursorSec);
    cursorSec += beat.ratio * totalSec;
    const endSec = idx === structure.beats.length - 1 ? totalSec : Math.round(cursorSec);

    const baseSpoken = rawBeatsText[beat.key] || `${ctx.kw1} 在实际场景中的具体边界。`;
    const spokenText = mode === 'avatar'
      ? applyAvatarTtsTags(baseSpoken, ctx.kw1, idx === 0)
      : baseSpoken;

    const subtitleText = stripTtsTags(baseSpoken)
      .split(/[。！？，,]/)[0]
      .trim()
      .slice(0, 14);

    return {
      phase: `${idx + 1}. ${beat.label}`,
      timeRange: formatTimeRange(startSec, endSec),
      spokenText,
      visualCue: buildVisualCue(mode, beat.visual),
      subtitleCard: subtitleText || beat.label,
      audioCue: buildAudioCue(beat.visual),
    };
  });

  segments = purifySegments(segments, { contentType });

  const titleOptions = buildCalmTitles(ctx, contentType);
  let coverText = String(topic.coverText || ctx.profile.cover || '小公司AI降本').slice(0, 12);
  if (containsBlacklist(coverText)) {
    coverText = String(ctx.profile.cover || '小公司AI降本').slice(0, 12);
  }

  const hashtags = ctx.seoList.slice(0, 3).map((k) => `#${k.replace(/^#/, '')}`);
  if (!hashtags.includes('#AI应用')) hashtags.push('#AI应用');

  const checklistCard = [
    `1. 关键词对齐：标题前 15 字与前两拍口播带上“${ctx.kw1}”`,
    '2. 算清一笔账：讲清楚省下几小时或几分之几人力',
    '3. 说清边界：提前说明不适用的情况与人工复核点',
  ].join('\n');

  const commentTrigger = '如果你也在做类似的事，可以说说目前卡在哪一步。';

  const avatarTtsText = segments.map((s) => s.spokenText).join('\n\n');
  const cleanSpokenText = segments.map((s) => stripTtsTags(s.spokenText)).join('\n\n');

  const draft = {
    topicId: topic.id,
    presenterMode: mode,
    durationTier: tier,
    hookType: `${structure.code}|${structure.name}|${contentType}`,
    structureCode: structure.code,
    structureName: structure.name,
    contentType,
    titleOptions,
    coverText,
    hashtags: hashtags.slice(0, 4),
    asrKeywords: ctx.seoList.slice(0, 3),
    segments,
    avatarTtsText,
    cleanSpokenText,
    checklistCard,
    commentTrigger,
    bgmMixGuide: DURATION_META[tier].bgm,
    engineUsed: 'formula_engine',
  };

  draft.lintReport = lintScript(draft, { contentType });
  return draft;
}

export async function generateScriptForTopic({ topicId, presenterMode, durationTier, structureCode }) {
  const topic = getTopicById(topicId);
  if (!topic) throw new Error(`未找到选题 #${topicId}`);

  const settings = getRawSettings();
  const recentScripts = listScripts(5);
  const recentStructureCodes = recentScripts.map((s) => s.structureCode).filter(Boolean);

  const draft = buildScriptDraft({
    topic,
    settings,
    presenterMode,
    durationTier,
    structureCode,
    recentStructureCodes,
  });

  if (isLiveLlmReady(settings)) {
    const structure = getStructure(draft.structureCode);
    const ctName = CONTENT_TYPES[draft.contentType]?.name || '老板落地案例';
    const beatListDesc = structure.beats
      .map((b, i) => `${i + 1}. ${b.label}（${draft.segments[i]?.timeRange || ''}）`)
      .join('\n');

    const prompt = `你是一位实战派短视频编剧，请按以下【内容类型】【视频结构】和【克制叙述规范】生成高留存口播脚本。

【选题信息】
- 内容类型：${ctName}
- 选用结构：${structure.code} ${structure.name}（研究依据：${structure.basis}）
- 必须严格按以下拍子顺序输出 segments（数量和顺序不可改变）：
${beatListDesc}
- 主标题参考：${draft.titleOptions[0]}
- 封面大字（≤12字）：${draft.coverText}
- 核心切入与局限：${topic.coreAngle}
- 前两拍口播必须自然带出的搜索词：${draft.asrKeywords.join('、')}
- 出镜模式：${draft.presenterMode === 'avatar' ? '数字人右下角小窗 + 全屏电脑实操（可加少量[停顿0.3s]与≤2处事实性[重音: xxx]）' : '真人出镜 + 实操画中画（自然陈述口语）'}
- 主页连载/引导：${settings.seriesTitle} 第 ${settings.seriesNextEpisode} 期；${settings.conversionCta}

【克制叙述规范（TONE_RULES）】
${TONE_RULES}

【禁用营销号腔词汇】
${MARKETING_TONE_BLACKLIST.join('、')}

【硬性底线】
1. 0-3秒零寒暄，直接从具体事实/动作/数字开始，不喊话命令观众。
2. 单句 ≤ 22 字；因果用“但是/因此”，不用“然后/其次”；数字用自然频率，不用带小数点百分比。
3. 必须主动说明适用边界或不足；结尾不准说“总结一下/以上就是”。

请只输出严格 JSON：
{
  "segments": [
    {
      "phase": "1. 拍子名",
      "timeRange": "0:00–0:06",
      "spokenText": "口播逐字稿",
      "visualCue": "画面指令",
      "subtitleCard": "≤14字字幕",
      "audioCue": "声音提示"
    }
  ],
  "checklistCard": "3条克制平实的截屏清单",
  "commentTrigger": "平常的互动问题"
}`;

    try {
      const raw = await callOpenAiCompatible({
        llmProvider: settings.llmProvider,
        messages: [
          { role: 'system', content: '你只输出合法JSON，语言克制平实，像跟同行聊一件刚发生的事，严禁营销号腔与端水词。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.55,
        timeoutMs: 40000,
      });
      const parsed = extractJsonBlock(raw);
      if (Array.isArray(parsed?.segments) && parsed.segments.length === structure.beats.length) {
        const cleanedSegs = purifySegments(parsed.segments, { contentType: draft.contentType });
        draft.segments = cleanedSegs;
        draft.checklistCard = parsed.checklistCard || draft.checklistCard;
        draft.commentTrigger = parsed.commentTrigger || draft.commentTrigger;
        draft.avatarTtsText = cleanedSegs.map((s) => s.spokenText).join('\n\n');
        draft.cleanSpokenText = cleanedSegs.map((s) => stripTtsTags(s.spokenText)).join('\n\n');
        draft.engineUsed = 'live_llm';
        draft.lintReport = lintScript(draft, { contentType: draft.contentType });
      }
    } catch {
      // 调用失败自动保留内置研究公式引擎版本
    }
  }

  const saved = insertScript(draft);

  if (topic.legType === 'trust') {
    updateSettings({ seriesNextEpisode: (settings.seriesNextEpisode || 1) + 1 });
  }

  return saved;
}

export function scriptToMarkdown(script, topic) {
  const st = script.structureCode ? getStructure(script.structureCode) : null;
  const ctName = CONTENT_TYPES[script.contentType]?.name || topic?.contentTypeName || '常规落地';
  const lines = [
    `# ${script.titleOptions?.[0] || topic?.title || '精选脚本'}`,
    '',
    `- **内容类型**：${ctName}`,
    `- **视频结构**：${script.structureCode ? `${script.structureCode} ${script.structureName}` : script.hookType}`,
    ...(st ? [`- **研究依据**：${st.basis}`] : []),
    `- **出镜模式**：${script.presenterMode === 'avatar' ? '虚拟形象数字人 + 实操录屏' : '真人出镜 + 实操画中画'}`,
    `- **时长档位**：${DURATION_META[script.durationTier]?.label || script.durationTier}`,
    `- **生成引擎**：${script.engineUsed === 'live_llm' ? '外部大模型深度生成' : '内置研究公式引擎'}`,
    `- **质检得分**：${script.lintReport?.overallScore ?? 100} 分（${script.lintReport?.passedCount ?? 9}/${script.lintReport?.totalChecks ?? 9} 项通过）`,
    '',
    '## 一、搜推四位一体包装',
    '- **候选标题**：',
    ...(script.titleOptions || []).map((t, i) => `  ${i + 1}. ${t}`),
    `- **封面大字（≤12字）**：${script.coverText}`,
    `- **前两拍口播检索词（ASR）**：${(script.asrKeywords || []).join('、')}`,
    `- **精准话题标签**：${(script.hashtags || []).join(' ')}`,
    `- **声音标准**：${script.bgmMixGuide}`,
    '',
    '## 二、分拍时间轴导演表',
    '',
    '| 时间段 | 拍子 | 口播台词 | 画面指令 | 屏幕字幕卡 | 声音提示 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
  ];

  for (const seg of script.segments || []) {
    const esc = (v) => String(v || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    lines.push(
      `| ${esc(seg.timeRange)} | ${esc(seg.phase)} | ${esc(seg.spokenText)} | ${esc(seg.visualCue)} | ${esc(seg.subtitleCard)} | ${esc(seg.audioCue)} |`
    );
  }

  lines.push(
    '',
    '## 三、数字人 TTS 配音稿',
    '```text',
    script.avatarTtsText || '',
    '```',
    '',
    '## 四、真人提词器纯享稿',
    '```text',
    script.cleanSpokenText || '',
    '```',
    '',
    '## 五、尾段截屏清单 & 互动问题',
    script.checklistCard || '',
    '',
    `> **互动问题**：${script.commentTrigger || ''}`,
    ''
  );
  return lines.join('\n');
}

export async function runDailyPipeline({ quota, runKind = 'manual_pipeline' } = {}) {
  const settings = getRawSettings();
  const targetQuota = Math.min(5, Math.max(1, Number(quota || settings.dailyScriptQuota || 1)));

  const scanRes = await runTopicScan({ runKind: `${runKind}_scan` });

  const allPending = listTopics({ status: 'pending' }).filter(
    (t) => Array.isArray(t.vetoFlags) && t.vetoFlags.length === 0 && t.totalScore >= 65
  );

  const stats = getDashboardStats();
  const selectedTopics = [];
  const usedIds = new Set();

  if (stats.legBalance.needsMoreTrust) {
    const bestTrust = allPending.find((t) => t.legType === 'trust' && t.totalScore >= 75);
    if (bestTrust) {
      selectedTopics.push(bestTrust);
      usedIds.add(bestTrust.id);
    }
  }

  for (const t of allPending) {
    if (selectedTopics.length >= targetQuota) break;
    if (!usedIds.has(t.id)) {
      selectedTopics.push(t);
      usedIds.add(t.id);
    }
  }

  const generatedScripts = [];
  for (const topic of selectedTopics) {
    const mode = topic.legType === 'trust' ? 'real_person' : settings.defaultPresenterMode;
    const tier = topic.legType === 'trust' ? 'long_5_10m' : settings.defaultDurationTier;
    const script = await generateScriptForTopic({
      topicId: topic.id,
      presenterMode: mode,
      durationTier: tier,
    });
    generatedScripts.push({ topic, script });
  }

  const today = new Date().toISOString().slice(0, 10);
  const exportDayDir = path.join(EXPORTS_DIR, today);
  fs.mkdirSync(exportDayDir, { recursive: true });
  const exportFilePath = path.join(exportDayDir, 'daily_pack.md');

  const topBoard = listTopics()
    .filter((t) => t.vetoFlags.length === 0)
    .slice(0, 8);

  const mdParts = [
    `# 抖音 AI 应用获客每日作战包（${today}）`,
    '',
    `- **本轮扫描抓取**：${scanRes.fetchedCount} 条（新入库 ${scanRes.insertedCount} 条）`,
    `- **今日精选写稿配额**：${targetQuota} 篇（实际生成 ${generatedScripts.length} 篇）`,
    '',
    '## 今日高分选题榜（8维100分过筛）',
    '',
    '| 分数 | 类型 | 决策 | 双腿 | 标题 | 封面大字 |',
    '| :---: | :---: | :---: | :---: | :--- | :--- |',
    ...topBoard.map(
      (t) =>
        `| **${t.totalScore}** | ${t.contentTypeName} | ${t.tierDecision === 'do_now' ? '立刻做' : '改后做'} | ${t.legType === 'traffic' ? '引流腿' : '承接腿'} | ${t.title} | ${t.coverText} |`
    ),
    '',
    '---',
    '',
    ...generatedScripts.map(({ topic, script }) => scriptToMarkdown(script, topic)),
  ];

  fs.writeFileSync(exportFilePath, mdParts.join('\n'), 'utf8');

  const scriptedIds = generatedScripts.map((x) => x.script.id);
  const runLog = insertScanRun({
    runKind,
    fetchedCount: scanRes.fetchedCount,
    insertedCount: scanRes.insertedCount,
    scriptedIds,
    notes: `精选生成 ${generatedScripts.length} 篇脚本，已导出 ${today}/daily_pack.md`,
  });

  let feishuResult = null;
  if (settings.feishuWebhookUrl) {
    const first = generatedScripts[0];
    const summaryMd = [
      `**本轮扫描**：抓取 ${scanRes.fetchedCount} 条，新入库 ${scanRes.insertedCount} 条`,
      first
        ? `**今日精选 Top1（${first.topic.totalScore}分 · ${first.script.structureName}）**：${first.script.titleOptions?.[0]}\n**封面大字**：${first.script.coverText}\n**质检得分**：${first.script.lintReport?.overallScore} 分`
        : '今日暂无新增待写高分选题',
    ].join('\n\n');
    feishuResult = await sendFeishuCard({
      webhookUrl: settings.feishuWebhookUrl,
      title: `抖音AI获客日报 (${today})`,
      markdownContent: summaryMd,
    });
  }

  return {
    scanRes,
    generatedScripts: generatedScripts.map((x) => x.script),
    exportFilePath,
    runLog,
    feishuResult,
  };
}
