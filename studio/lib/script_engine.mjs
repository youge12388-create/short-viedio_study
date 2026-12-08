import fs from 'node:fs';
import path from 'node:path';
import {
  EXPORTS_DIR,
  getRawSettings,
  getTopicById,
  insertScanRun,
  listScripts,
  listTopics,
  updateSettings,
  upsertScriptForTopic,
} from './db.mjs';
import { lintScript, purifyCopyText } from './linter.mjs';
import { callOpenAiCompatible, extractJsonBlock, isLiveLlmReady } from './llm_client.mjs';
import { runTopicScan } from './scanner.mjs';
import { sendFeishuCard } from './feishu.mjs';
import {
  CONTENT_TYPES,
  MARKETING_TONE_BLACKLIST,
  STRUCTURES,
  TOPIC_ZONES,
  TONE_RULES,
  classifyContentType,
  getStructure,
  pickStructure,
} from './structures.mjs';

const LENGTH_META = {
  short_60s: { label: '精炼短篇（约 260–380 字）', targetDesc: '260-380字，4个自然段' },
  mid_2_4m: { label: '标准中篇（约 550–780 字）', targetDesc: '550-780字，5-6个自然段' },
  long_5_10m: { label: '深度长篇（约 900–1200 字）', targetDesc: '900-1200字，6-8个自然段' },
};

function containsBlacklist(str) {
  const s = String(str || '');
  return MARKETING_TONE_BLACKLIST.some((w) => s.includes(w));
}

function cleanSnippet(str, maxLen = 40) {
  return String(str || '')
    .replace(/^\[(GitHub开源起风|HN海外前哨)[^\]]*\]\s*/i, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[。！!]+$/, '')
    .trim()
    .slice(0, maxLen);
}

function resolveAngleMode(angleMode, topic) {
  if (angleMode === 'ai_combine' || angleMode === 'original') return angleMode;
  return Number(topic?.aiFitScore || 0) >= 75 ? 'ai_combine' : 'original';
}

function extractTopicContext(topic, settings, angleMode) {
  const title = String(topic.title || '').trim();
  const rawClean = cleanSnippet(topic.rawSignal || title, 120);
  const subject = rawClean.split(/[：:，,。]/)[0].trim().slice(0, 24) || title.slice(0, 24);
  const zoneName = topic.topicZoneName || TOPIC_ZONES[topic.topicZone]?.name || '综合观察';
  const seoList = Array.isArray(topic.seoKeywords) && topic.seoKeywords.length > 0
    ? topic.seoKeywords
    : [zoneName, subject.slice(0, 6)];
  const kw1 = seoList[0] || subject.slice(0, 8);
  const kw2 = seoList[1] || zoneName;

  const coreAngle = String(topic.coreAngle || '');
  const angleBody = coreAngle
    .replace(/^核心切口：/, '')
    .replace(/；思考边界：/, '。需要说明的前提是：')
    .trim();

  let sourceHost = '公开渠道';
  if (topic.sourceUrl) {
    try {
      sourceHost = new URL(topic.sourceUrl).hostname;
    } catch {
      sourceHost = '公开渠道';
    }
  }

  const aiAngleClean = String(topic.aiCombineAngle || '')
    .replace(/^[^：:]+[：:]/, '')
    .trim();

  const cta = String(settings.conversionCta || '').trim();

  return {
    topic,
    title,
    rawClean,
    subject,
    zoneName,
    kw1,
    kw2,
    seoList,
    angleBody: angleBody || `把「${subject}」背后的真实变化和适用边界讲清楚。`,
    sourceHost,
    aiAngleClean,
    angleMode,
    cta,
    seriesTitle: settings.seriesTitle || '《深度拆解专栏》',
    ep: settings.seriesNextEpisode || 1,
  };
}

/**
 * 基于调研报告结构（0-3s具体事实缺口 / 先行组织者 / 因果链 / 双面论证边界 / 硬收尾）生成纯净视频文案段落
 */
function buildRuleParagraphs(ctx, contentType, structureCode, durationTier) {
  const {
    title,
    rawClean,
    subject,
    zoneName,
    kw1,
    sourceHost,
    aiAngleClean,
    angleMode,
    cta,
  } = ctx;

  const isAiCombine = angleMode === 'ai_combine';
  const aiPara = isAiCombine
    ? `放到现在常见的 AI 工具对照来看，${aiAngleClean || `可以用工具辅助先做一轮信息筛选，但关键判断依然不能省掉人脑复核`}。工具能压掉的是重复整理的时间，替代不了对具体前提的把关，因此真正拉开差距的，还是你知不知道边界在哪。`
    : `这件事如果拆开来看，本质上是一个${zoneName}里的取舍问题。很多人只盯着表面的参数或热闹说法，但是忽略了落地时的隐性成本，因此实际结果往往和最初预期不一样。`;

  let paras = [];

  if (contentType === 'ai_news' || structureCode === 'S12') {
    paras = [
      `${title}。这条变化刚出来时讨论很多，但大多数人只看了一句转述，没核对真正被改掉的是哪几项能力。`,
      `从 ${sourceHost} 目前公开的信息能确认核心调整已经发生，不过后续是否还会放宽或补充细则，目前还不确定，还要看官方接下来的更新。`,
      `真正受影响的是依赖原有接口或旧习惯的一线使用者。但是这次调整也反过来提醒一件事：任何把流程完全绑死在单一外部入口上的做法，抗风险能力都很弱，因此现在更稳的思路是留出可替代方案。`,
      isAiCombine
        ? `拿 AI 工具结合来看，${aiAngleClean || '更适合把 AI 放在信息梳理与初筛环节，而不是直接无人值守接管关键动作'}。有明确边界，才不会在规则一变时整条线卡死。`
        : `从长期来看，工具和平台规则都会继续迭代。对于普通参与者来说，它的局限很明显：红利窗口往往很短，提前想清楚替代路径比追着新口号跑更实在。`,
      `接下来值得盯住两点：一是官方后续补充说明，二是低依赖替代流程的稳定性。${cta ? cta + ' ' : ''}这件事对你的日常工作有直接影响吗？`,
    ];
  } else if (contentType === 'tool_compare' || structureCode === 'S01' || structureCode === 'S04' || structureCode === 'S05') {
    paras = [
      `${rawClean}。把几个主流选项放在同一批真实任务里跑完一遍，结论先放这：没有哪一个能把所有场景全包下来。`,
      `为了不把脑子绕晕，直接按日常需求分成三类看：第一类负责重度信息处理，第二类看重上手速度，第三类适合零门槛先试错。`,
      `先看重度场景的表现。拿 10 份格式偏杂的真实资料测下来，主流方案大概能稳过 8 份，但是遇到细节歧义时还是会偷懒漏项，因此不能拿来直接交差。`,
      isAiCombine
        ? `再看和 AI 结合的对照体验：${aiAngleClean || '把初筛和归类交给 AI 跑第一遍，人只盯最后 2 成关键核对，耗时能压掉一半以上'}。不过它的短板也摆在这：输入前提如果没写清，输出就会一本正经地偏题。`
        : `再看日常高频轻场景。很多人追着热门款买，结果真用起来发现多出来的配置平时根本碰不到，因此选工具最先砍掉的其实是“用不上的复杂功能”。`,
      `如果只挑第一天就能用起来的稳妥组合，建议先用免费轻量方案跑通前两步，确认真省了时间再考虑加码。${cta ? cta + ' ' : ''}你平时用得最顺手的是哪一类，主要卡在哪个环节？`,
    ];
  } else if (contentType === 'myth_bust' || structureCode === 'S06' || structureCode === 'S10') {
    paras = [
      `关于「${subject}」，市面上流传的说法大多只讲了上半句。实际对照真实现象复盘一遍，你会发现最容易踩坑的地方往往被刻意跳过了。`,
      `常见的应对方式无非两种：一种是硬靠经验人工兜底，另一种是花钱追全套流行方案。但是单量或复杂度一上来，前一种累得要命，后一种又因为不贴合实际最后被闲置，因此很多团队绕了一圈又退回原点。`,
      `换个角度拆开算笔账就明白了。表面看起来最省事的那一步，反而是后续返工和隐性损耗的大头，但是只要把最关键的判定条件提前写死，十件事里至少有七八件不会再走偏。`,
      isAiCombine
        ? `把 AI 放进来做对照实验也很清楚：${aiAngleClean || 'AI 擅长把杂乱信息迅速摆上桌面，但是对真实场景里的隐性前提没有体感'}。因此千万别指望它一步到位，它更像一面帮你照出盲区的镜子。`
        : `说到底，这件事的边界很明确：所有脱离具体前提谈“一劳永逸”的做法，最后都会在细节里翻车。把门槛降下来，先验证最小闭环，比盲目跟风靠谱得多。`,
      `如果你也在琢磨「${kw1}」这件事，现在最拿不准的到底是哪一步？`,
    ];
  } else if (contentType === 'tool_review' || structureCode === 'S07') {
    paras = [
      `${rawClean}。为了弄清它到底是真好用还是噱头大，我直接拿日常真实任务和老办法做了一次对照验证。`,
      `规则定得很简单：一边用原来的习惯做法，一边按这个新思路跑完全程，看同样一组任务下，两边谁更稳、谁更省心。`,
      `前半程进度差别不大，但是到了中后段需要反复核对细节时，分水岭就出来了。新做法把机械重复那部分压掉了大半，但是遇到非标例外情况时，它也会卡住等人工决定，因此并不能完全脱手。`,
      aiPara,
      `对照下来的结论很直接：适合拿它做前期铺垫和初筛，不适合当成免复核的黑盒。${cta ? cta + ' ' : ''}换作你来测，最想先拿哪一类日常任务做第一轮试水？`,
    ];
  } else {
    // 行业观点 / 真实案例 / 方法拆解 / 商业与生活观察
    paras = [
      `${rawClean}。这件事在「${zoneName}」里每天都在发生，但真正把底层账算明白的人并不多。`,
      `大多数人的第一反应是去补表面最缺的那一块，比如信息不够就多看资料，效率不够就多装工具。但是跑过一轮之后往往发现，动作加得越多，中间协调和试错的损耗反而越高，因此问题根本不在“数量不够”。`,
      `把整个过程按因果拆成三段来看会清楚很多：先确认核心瓶颈到底卡在信息输入、判断标准还是执行反馈；再砍掉那七成看着热闹但不产生结果的动作；最后只留一条可复核、可重复的路径。`,
      aiPara,
      `当然任何方法都有适用前提，纯靠直觉拍板的非标场景并不适用这套拆解。${cta ? cta + ' ' : ''}看到这，你觉得这件事里最容易被忽略的其实是哪一环？`,
    ];
  }

  // 根据篇幅档位自然增减段落密度，保持阅读流畅
  if (durationTier === 'short_60s') {
    return [paras[0], paras[2], paras[3], paras[4]].filter(Boolean);
  }
  if (durationTier === 'long_5_10m') {
    const extraPara = `展开看一个常被跳过的细节：很多人以为只要照抄别人的结论就行，但是不同场景下的容错率完全不同。在容错率低的事情上，每省一步前置核对，后面就得花三倍力气返工，因此“先跑通最小样本、再慢慢放大”才是降低试错成本的稳妥节奏。`;
    return [paras[0], paras[1], paras[2], extraPara, paras[3], paras[4]].filter(Boolean);
  }
  return paras;
}

function buildCalmTitles(ctx, contentType, angleMode) {
  const { title, subject, zoneName, kw1 } = ctx;
  const candidates = [];
  if (title && !containsBlacklist(title)) {
    candidates.push(title);
  }
  if (angleMode === 'ai_combine') {
    candidates.push(`${subject}：结合 AI 做一轮对照验证，真实边界在哪`);
    candidates.push(`拆解「${kw1}」：哪些环节真能提效，哪些依然得靠人`);
  } else {
    candidates.push(`看清「${subject}」：${zoneName}里最容易算错的一笔账`);
    candidates.push(`关于${kw1}，大多数人忽略的三个前提与边界`);
  }
  return [...new Set(candidates.filter(Boolean))].slice(0, 3);
}

/**
 * 纯函数：根据选题与配置构建完整纯净视频文案草稿（零口播标记/零分镜）
 */
export function buildCopyDraft({
  topic,
  settings = {},
  durationTier,
  structureCode,
  angleMode = 'auto',
  recentStructureCodes = [],
}) {
  const tier = ['short_60s', 'mid_2_4m', 'long_5_10m'].includes(durationTier)
    ? durationTier
    : settings.defaultDurationTier || 'mid_2_4m';

  const resolvedAngleMode = resolveAngleMode(angleMode, topic);
  const contentType = topic.contentType || classifyContentType(topic);
  const chosenCode = structureCode && STRUCTURES[structureCode]
    ? structureCode
    : pickStructure(contentType, { recentStructureCodes });
  const structure = getStructure(chosenCode) || STRUCTURES.S09;

  const ctx = extractTopicContext(topic, settings, resolvedAngleMode);
  const rawParagraphs = buildRuleParagraphs(ctx, contentType, structure.code, tier);
  const fullText = purifyCopyText(rawParagraphs.join('\n\n'), { contentType });
  const paragraphs = fullText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  const titleOptions = buildCalmTitles(ctx, contentType, resolvedAngleMode);
  let coverText = String(topic.coverText || '看清真实边界').slice(0, 12);
  if (containsBlacklist(coverText)) {
    coverText = '看清真实边界';
  }

  const hashtags = ctx.seoList.slice(0, 3).map((k) => `#${k.replace(/^#/, '')}`);
  const zoneTag = `#${ctx.zoneName}`;
  if (!hashtags.includes(zoneTag)) hashtags.push(zoneTag);

  const draft = {
    topicId: topic.id,
    durationTier: tier,
    hookType: `${structure.code}|${structure.name}|${contentType}`,
    structureCode: structure.code,
    structureName: structure.name,
    contentType,
    aiAngleMode: resolvedAngleMode,
    titleOptions,
    coverText,
    hashtags: hashtags.slice(0, 4),
    asrKeywords: ctx.seoList.slice(0, 3),
    fullText,
    paragraphs,
    engineUsed: 'formula_engine',
  };

  draft.lintReport = lintScript(draft, { contentType });
  return draft;
}

export async function generateScriptForTopic({
  topicId,
  durationTier,
  structureCode,
  angleMode = 'auto',
}) {
  const topic = getTopicById(topicId);
  if (!topic) throw new Error(`未找到选题 #${topicId}`);

  const settings = getRawSettings();
  const recentScripts = listScripts(5);
  const recentStructureCodes = recentScripts.map((s) => s.structureCode).filter(Boolean);

  const draft = buildCopyDraft({
    topic,
    settings,
    durationTier,
    structureCode,
    angleMode,
    recentStructureCodes,
  });

  if (isLiveLlmReady(settings)) {
    const structure = getStructure(draft.structureCode);
    const ctName = CONTENT_TYPES[draft.contentType]?.name || '真实案例拆解';
    const lengthDesc = LENGTH_META[draft.durationTier]?.targetDesc || LENGTH_META.mid_2_4m.targetDesc;
    const angleDirective =
      draft.aiAngleMode === 'ai_combine'
        ? `【写作视角：自然结合 AI】围绕原选题核心命题，按以下结合建议自然融入 AI 对照或工具实测视角（但严禁生硬套用“AI获客/AI落地/小老板省客服”等固定套话）：${topic.aiCombineAngle}`
        : '【写作视角：保持原题独立视角】严禁强行嫁接 AI 或人工智能词汇，100% 忠于原选题所在的领域、现象与独立思考脉络展开！';

    const prompt = `你是一位深谙传播规律与调研方法的资深内容创作者。请严格基于【选题区域背景】和我们的【调研报告原则】，直接撰写一篇可直接使用的纯净视频文案（纯正文，不要任何时间轴、拍子标签、画面指令、字幕提示或 [停顿]/[重音] 标记）。

【选题区域背景】
- 所属选题区域：${topic.topicZoneName}
- 原始选题命题：${topic.rawSignal}
- 提炼主标题参考：${topic.title}
- 核心思考切口：${topic.coreAngle}
- ${angleDirective}

【调研报告结构与篇幅要求】
- 内容类型：${ctName}
- 叙事结构：${structure.code} ${structure.name}（依据：${structure.basis}）
- 建议字数与分段：${lengthDesc}
${settings.conversionCta ? `- 文末可选温和收尾引导（如有必要可自然带上）：${settings.conversionCta}` : ''}

【调研报告核心写作准则】
1. 0-3秒零寒暄：第一段第一句直接从具体事实、动作、数据或反差冲突开始，不喊话、不报幕（禁“大家好/今天聊聊”）。
2. 先行组织者与短句呼吸：多要点提前点出清晰框架，短句为主（单分句 ≤ 24 字），用“但是/因此”做因果推进，避免“然后/其次”流水账。
3. 自然频率数字：用“10份里过8份”“一半时间”替代生硬小数百分比。
4. 双面论证（O'Keefe 诚实边界）：必须主动交代适用前提、局限或容易踩的坑，不能一味吹捧；若属实事资讯请保留“目前/据公开信息”等限定。
5. 干脆收尾：结尾给出核心判断或自然提问后直接停住，严禁出现“好了总结一下/以上就是/记得点赞关注”。
6. 克制平实语气：禁止以下营销号腔词汇：${MARKETING_TONE_BLACKLIST.join('、')}。

请只输出严格 JSON（paragraphs 为纯净正文自然段数组，不要任何括号标记或序号前缀）：
{
  "titleOptions": ["首选克制主标题", "备选标题2", "备选标题3"],
  "coverText": "≤12字封面短句",
  "hashtags": ["#标签1", "#标签2", "#标签3"],
  "paragraphs": [
    "第一段正文...",
    "第二段正文...",
    "第三段正文..."
  ]
}`;

    try {
      const raw = await callOpenAiCompatible({
        llmProvider: settings.llmProvider,
        messages: [
          {
            role: 'system',
            content: '你只输出严格合法的 JSON。只输出干净连贯、克制有深度的纯正文段落，绝不输出分镜表、时间轴或口播配音标签。',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.55,
        timeoutMs: 40000,
      });
      const parsed = extractJsonBlock(raw);
      if (Array.isArray(parsed?.paragraphs) && parsed.paragraphs.length >= 3) {
        const cleanedFullText = purifyCopyText(
          parsed.paragraphs.map((p) => String(p || '').trim()).filter(Boolean).join('\n\n'),
          { contentType: draft.contentType }
        );
        const cleanedParas = cleanedFullText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
        if (cleanedParas.length >= 2) {
          draft.fullText = cleanedFullText;
          draft.paragraphs = cleanedParas;
          if (Array.isArray(parsed.titleOptions) && parsed.titleOptions.length > 0) {
            draft.titleOptions = parsed.titleOptions.map((t) => String(t).trim()).filter(Boolean).slice(0, 3);
          }
          if (parsed.coverText) {
            draft.coverText = String(parsed.coverText).trim().slice(0, 12);
          }
          if (Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0) {
            draft.hashtags = parsed.hashtags.map((h) => `#${String(h).replace(/^#/, '').trim()}`).slice(0, 4);
          }
          draft.engineUsed = 'live_llm';
          draft.lintReport = lintScript(draft, { contentType: draft.contentType });
        }
      }
    } catch {
      // 调用失败自动保留内置调研引擎版本
    }
  }

  const saved = upsertScriptForTopic(draft);

  if (topic.legType === 'trust') {
    updateSettings({ seriesNextEpisode: (settings.seriesNextEpisode || 1) + 1 });
  }

  return saved;
}

export function scriptToMarkdown(script, topic) {
  const ctName = CONTENT_TYPES[script.contentType]?.name || topic?.contentTypeName || '内容拆解';
  const angleLabel = script.aiAngleMode === 'ai_combine' ? '结合 AI 视角' : '保持原题视角';
  const lines = [
    `# ${script.titleOptions?.[0] || topic?.title || '视频文案'}`,
    '',
    '## 一、选题区域',
    `- **所属区域**：${script.topicZoneName || topic?.topicZoneName || '综合观察'}`,
    `- **原始命题**：${script.topicRawSignal || topic?.rawSignal || ''}`,
    `- **思考切口**：${script.topicCoreAngle || topic?.coreAngle || ''}`,
    `- **写作视角**：${angleLabel}（内容类型：${ctName} · 结构：${script.structureName || script.hookType}）`,
    `- **封面短句（≤12字）**：${script.coverText}`,
    `- **话题标签**：${(script.hashtags || []).join(' ')}`,
    `- **备选标题**：${(script.titleOptions || []).slice(1).join(' ｜ ') || '无'}`,
    '',
    '## 二、视频文案正文',
    '',
    script.fullText || '',
    '',
  ];
  return lines.join('\n');
}

/**
 * 每日批处理：只执行选题扫描与 AI 结合精选排序并导出清单，绝不越权自动写文案
 */
export async function runDailyPipeline({ runKind = 'manual_pipeline' } = {}) {
  const settings = getRawSettings();
  const scanRes = await runTopicScan({ runKind: `${runKind}_scan` });

  const aiTop = listTopics({ status: 'pending', aiFit: 'high', sort: 'ai_recommend' }).slice(0, 10);
  const allTop = listTopics({ status: 'pending', sort: 'score' })
    .filter((t) => t.vetoFlags.length === 0)
    .slice(0, 12);

  const today = new Date().toISOString().slice(0, 10);
  const exportDayDir = path.join(EXPORTS_DIR, today);
  fs.mkdirSync(exportDayDir, { recursive: true });
  const exportFilePath = path.join(exportDayDir, 'daily_topics.md');

  const mdParts = [
    `# 每日优质选题精选与 AI 结合排序（${today}）`,
    '',
    `- **本轮扫描线索**：${scanRes.fetchedCount} 条（新入库 ${scanRes.insertedCount} 条）`,
    `- **AI 高契合待选**：${aiTop.length} 条`,
    '',
    '## 一、AI 结合精选排序（供挑选撰写文案）',
    '',
    '| 排序 | 区域 | AI契合 | 总分 | 选题标题 | AI 结合切入建议 |',
    '| :---: | :---: | :---: | :---: | :--- | :--- |',
    ...aiTop.map(
      (t, i) =>
        `| #${i + 1} | ${t.topicZoneName} | ${t.aiFitScore} | ${t.totalScore} | ${t.title} | ${t.aiCombineAngle} |`
    ),
    '',
    '## 二、全区域高分选题池',
    '',
    '| 总分 | 区域 | AI契合 | 选题标题 | 封面短句 |',
    '| :---: | :---: | :---: | :--- | :--- |',
    ...allTop.map(
      (t) => `| **${t.totalScore}** | ${t.topicZoneName} | ${t.aiFitScore} | ${t.title} | ${t.coverText} |`
    ),
    '',
  ];

  fs.writeFileSync(exportFilePath, mdParts.join('\n'), 'utf8');

  const runLog = insertScanRun({
    runKind,
    fetchedCount: scanRes.fetchedCount,
    insertedCount: scanRes.insertedCount,
    scriptedIds: [],
    notes: `扫描完成：新入库 ${scanRes.insertedCount} 条选题，AI 高契合精选 ${aiTop.length} 条已排序（等待人工挑选）`,
  });

  let feishuResult = null;
  if (settings.feishuWebhookUrl) {
    const first = aiTop[0];
    const summaryMd = [
      `**本轮扫描**：抓取 ${scanRes.fetchedCount} 条，新入库 ${scanRes.insertedCount} 条`,
      first
        ? `**AI 结合首选 #1（契合 ${first.aiFitScore} · ${first.topicZoneName}）**：${first.title}\n**切入建议**：${first.aiCombineAngle}`
        : '今日暂无新增 AI 高契合待选选题',
    ].join('\n\n');
    feishuResult = await sendFeishuCard({
      webhookUrl: settings.feishuWebhookUrl,
      title: `每日优质选题精选 (${today})`,
      markdownContent: summaryMd,
    });
  }

  return {
    scanRes,
    aiRecommendedTopics: aiTop,
    generatedScripts: [],
    exportFilePath,
    runLog,
    feishuResult,
  };
}
