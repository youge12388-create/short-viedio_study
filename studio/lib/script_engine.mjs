import fs from 'node:fs';
import path from 'node:path';
import {
  EXPORTS_DIR,
  getDashboardStats,
  getRawSettings,
  getTopicById,
  insertScanRun,
  insertScript,
  listTopics,
  updateSettings,
} from './db.mjs';
import { lintScript, purifySegments, stripTtsTags } from './linter.mjs';
import { callOpenAiCompatible, extractJsonBlock, isLiveLlmReady } from './llm_client.mjs';
import { runTopicScan } from './scanner.mjs';
import { sendFeishuCard } from './feishu.mjs';

const HOOK_BY_FORMULA = {
  F1_IDENTITY: '宽身份 + 低门槛反差',
  F2_DRAWER: '颠覆共识 + 抽屉先行',
  F3_TREND: '对照实测证伪',
  F4_COUNTER: '隐性损失 + 场景纠错',
  F5_FRAMEWORK: '反常识数字 + 悬念归因',
  F6_CROSS: '结果倒置 + 高能首帧',
  F7_COMMENT: '强立场同路人吐槽',
};

const DURATION_META = {
  short_60s: { label: '45–60 秒快节奏拉新', bgm: '纯干声（或 95 BPM 极简无词 Lo-fi 比人声低 24 dB，1–4kHz 挖槽 -3dB）' },
  mid_2_4m: { label: '2–4 分钟抽屉实测', bgm: '前 10s 极轻无词电钢 -24dB，正文转纯干声或 -26dB 铺底，中段吐槽切静音 0.8s' },
  long_5_10m: { label: '5–10 分钟镇店深度篇', bgm: '强烈建议纯干声无 BGM（遵循 Moreno & Mayer 高密教学去干扰原则），仅在转幕用 -15dB Whoosh/Pop' },
};

function buildVisualCue(presenterMode, kind) {
  if (presenterMode === 'avatar') {
    const map = {
      hook: '【首帧高能】全屏先出“前后对比账本/实操界面”+ 12字冲突大字；数字人缩至右下角 20% 小窗（严禁全屏站桩）',
      drawer: '屏幕弹出“1-2-3-4 抽屉导航卡”（9 CPS 同步高亮），数字人小窗保持口型，每 5 秒切换一个抽屉卡片',
      proof: '全屏切入电脑真实操作录屏 + 红框/荧光箭头高亮核心按钮，数字人隐藏或缩至角落 15%',
      midpoint: '画面突然停顿 0.8s + 弹出高反差吐槽大字贴纸（如“真实踩坑警告”），数字人微放大至半屏增强情绪',
      defect: '切出“实话实说局限卡”，白底黑字标出不适用边界，建立专业老实人信任',
      close: '全屏定格《今晚就能照做的截屏检查表》+ 1.5s 静止留给观众截图，随即硬切结束',
    };
    return map[kind] || map.proof;
  }
  const map = {
    hook: '【真人中近景】直视镜头零空拍开讲 + 顶部压入 12 字开屏大字，第 2 秒切 1.15x Punch-in 推镜',
    drawer: '真人出镜手势报出抽屉编号，屏幕侧边弹出清晰 3-4 格导航卡片（单行≤14字）',
    proof: '切全屏电脑/手机真实录屏演示，真人缩至左上角圆形画中画边操作边解说',
    midpoint: '切回真人近景吐槽，配合语气加重与 0.8s 静音停顿拉回走神观众',
    defect: '真人微微前倾坦诚自曝缺点（双面论证），画面右上角打上“避坑提醒”标签',
    close: '真人口播落定后，全屏弹出《一屏实操检查表》停留 1.5 秒供截屏，直接硬收尾',
  };
  return map[kind] || map.proof;
}

function buildSegmentsByFormula(topic, settings, presenterMode, durationTier) {
  const kw1 = (topic.seoKeywords && topic.seoKeywords[0]) || 'AI自动获客';
  const kw2 = (topic.seoKeywords && topic.seoKeywords[1]) || '小公司AI降本';
  const isDouyinCliTopic = /douyin-open-cli|抖音.*命令行|38个功能/i.test(`${topic.rawSignal} ${topic.title}`);
  const isTrustLeg = topic.legType === 'trust';
  const epNum = settings.seriesNextEpisode || 1;
  const ctaLine = settings.conversionCta || '想拿现成配置表的老板看我主页置顶连载';

  let segs = [];

  if (isDouyinCliTopic) {
    segs = [
      {
        phase: '0–3s 黄金钩子（破预期）',
        timeRange: '0:00–0:03',
        spokenText: `[重音: 赶紧停一下]，刚准备用抖音官方命令行让AI自动回评论的老板赶紧停一下！[停顿0.4s] 我刚扒完官方线上最新版，38个功能已经连夜下线了。`,
        visualCue: buildVisualCue(presenterMode, 'hook'),
        subtitleCard: '38个功能连夜下线？',
        audioCue: '第0.0秒人声直接入画，加1声轻脆Pop提示音',
      },
      {
        phase: '3–20s 抽屉地图 + 验货锚定',
        timeRange: '0:03–0:20',
        spokenText: `但是这反倒逼出了一套更稳的 ${kw1} 打法。[停顿0.3s] 今天我直接拆成3个抽屉给你讲透：第一，官方CLI现在到底还能干嘛；第二，没了自动回评怎么靠 ${kw2} 接住老板客户；第三，10分钟就能跑起来的替代工作流。`,
        visualCue: buildVisualCue(presenterMode, 'drawer'),
        subtitleCard: '1.真实现状 2.获客暗道 3.替代方案',
        audioCue: '保持纯干声或 -24dB 轻电钢铺底',
      },
      {
        phase: '0:20–1:15 硬核拆解（因果推进 + 实证）',
        timeRange: '0:20–1:15',
        spokenText: `先看第一个抽屉，实测铁证摆在这。[停顿0.3s] 12月3号官方刚发布时确实能读写评论和全网搜，但是我刚查完线上 1.0.12 版本，投稿、搜索和自动回评全被收回，目前10项里只留了不到3成只读功能。[停顿0.4s] 因此千万别再去买那些号称“用官方CLI全自动群发获客”的割韭菜脚本，账号封了没人赔。`,
        visualCue: buildVisualCue(presenterMode, 'proof'),
        subtitleCard: '仅留只读功能，别买群发脚本',
        audioCue: '切实操对比图，Pop音标出“1.0.12”',
      },
      {
        phase: '40%–60% 中段引爆（反转吐槽）',
        timeRange: '1:15–1:55',
        spokenText: `[语速稍快] 但是重点来了！你以为没了自动回评，做 ${kw1} 就没戏了吗？[停顿0.5s] [重音: 恰恰相反]，我测了十几个老板账号发现，靠机器人机械回复100条，不如在视频前30秒埋准搜索词让精准客户主动找上门！每10个搜关键词点进主页的老板里，有7个会顺着置顶连载加联系。`,
        visualCue: buildVisualCue(presenterMode, 'midpoint'),
        subtitleCard: '搜关键词找上门的客户最值钱',
        audioCue: '金句前战略静音 0.8 秒（Silence Drop）后切重音',
      },
      {
        phase: '1:55–2:35 双面论证（主动曝缺点）',
        timeRange: '1:55–2:35',
        spokenText: `老实说，用数字人配合AI选题工作台也不是万能的，它有个明显毛病：[停顿0.3s] 数字人要是全屏干站着念稿，观众撑不过4秒就划走了，必须每5秒切一次真实电脑操作画面和算账对比卡，而且重大商业合作还得你真人出镜立信任。`,
        visualCue: buildVisualCue(presenterMode, 'defect'),
        subtitleCard: '毛病：数字人干站桩必被划走',
        audioCue: '平稳人声，无多余SFX干扰理解',
      },
      {
        phase: '2:35–3:00 降门槛清单 + 零乞讨硬收尾',
        timeRange: '2:35–3:00',
        spokenText: `所以我把整套“每日扫选题+去AI味改稿+双模式脚本”压成了这张3步检查表，你直接截屏照做。[停顿0.4s] ${ctaLine}。最后问一句：你拍获客视频，更愿意用数字人日更，还是真人硬磕？评论区打个1或2。`,
        visualCue: buildVisualCue(presenterMode, 'close'),
        subtitleCard: '1.数字人日更  2.真人硬磕',
        audioCue: '停留1.5秒给截屏，话音落立刻切停',
      },
    ];
  } else {
    const cleanAngle = String(topic.coreAngle || '').replace(/^切入痛点：/, '');
    const defectPart = cleanAngle.includes('实测必曝缺点：')
      ? cleanAngle.split('实测必曝缺点：')[1]
      : '遇到极度非标的复杂需求还得人工复核一遍，不能当甩手掌柜';
    const isLong = durationTier === 'long_5_10m';
    const isShort = durationTier === 'short_60s';

    segs = [
      {
        phase: '0–3s 黄金钩子（自我参照 + 反常识）',
        timeRange: '0:00–0:03',
        spokenText: `[重音: 别再白花钱]！还在为 ${kw1} 发愁的中小老板别划走，[停顿0.3s] 我把整套流程用AI重做了一遍，成本直接砍到原来的 1/5。`,
        visualCue: buildVisualCue(presenterMode, 'hook'),
        subtitleCard: String(topic.coverText || 'AI降本砍到1/5').slice(0, 14),
        audioCue: '第0.0秒无寒暄直入，Pop提示音标数字',
      },
      {
        phase: '3–18s 抽屉地图 + 验货证据',
        timeRange: '0:03–0:18',
        spokenText: `不讲虚的，今天讲透 ${kw2} 这3件事：[停顿0.3s] 第一，以前人工哪里最烧钱；第二，免费AI工作流怎么替你跑腿；第三，这套方案到底在哪会翻车。我用公司真实账本实测了一周。`,
        visualCue: buildVisualCue(presenterMode, 'drawer'),
        subtitleCard: '1.烧钱痛点 2.实操跑腿 3.避坑边界',
        audioCue: '字幕卡随数字1/2/3弹出',
      },
      {
        phase: isShort ? '18–38s 极速因果实测' : '0:18–1:20 痛点冲突 + 实操演示',
        timeRange: isShort ? '0:18–0:38' : '0:18–1:20',
        spokenText: `以前这类活得招1个熟手盯半天，但是小公司哪养得起闲人？[停顿0.3s] 因此我用“智能体”（说白了就是能自己动手打开文件干活的AI）接管了重复步骤。[停顿0.3s] 你看屏幕演示：把原始表格丢进去，10分钟搞定以前半天的筛选，100条线索里能准准捞出80条高意向。`,
        visualCue: buildVisualCue(presenterMode, 'proof'),
        subtitleCard: '100条线索准捞80条，10分钟搞定',
        audioCue: '切全屏演示录屏，1–4kHz保持清晰',
      },
      {
        phase: isShort ? '38–48s 反转与曝毛病' : '40%–60% 中段引爆 + 双面论证',
        timeRange: isShort ? '0:38–0:48' : '1:20–2:10',
        spokenText: `但是今天必须泼盆冷水！[停顿0.5s] [重音: 实话实说]，全网吹得天花乱坠，我实测下来它真有个硬伤：${defectPart}。[停顿0.3s] 因此你千万别花几万块买“全自动神话”，用免费版+人工卡关键节点才是最稳的打法。`,
        visualCue: buildVisualCue(presenterMode, 'midpoint'),
        subtitleCard: '泼冷水：关键节点必须人工卡住',
        audioCue: '吐槽前战略静音 0.6s 拉回注意力',
      },
      {
        phase: isShort ? '48–60s 降门槛收口 + 硬收尾' : '最后25s 截屏清单 + 连载承接硬收尾',
        timeRange: isShort ? '0:48–1:00' : '2:10–2:35',
        spokenText: `这3步落地清单我给你压成一屏了，直接截屏今晚就能试。[停顿0.4s] ${isTrustLeg ? `这是${settings.seriesTitle}第 ${epNum} 期，下期我直接带你看真实客户成交账单。` : ctaLine}。你公司目前最想用AI先省掉哪一块人工？选报价、客服还是剪辑，打在评论区。`,
        visualCue: buildVisualCue(presenterMode, 'close'),
        subtitleCard: '截屏照做 · 评论选最想省的环节',
        audioCue: '留1.5秒静止帧后硬收尾，禁加“总结一下”',
      },
    ];

    if (isLong) {
      segs.splice(
        3,
        0,
        {
          phase: '1:20–3:30 深度第2幕：同路人对比拆解',
          timeRange: '1:20–3:30',
          spokenText: `再给你看一组老板最容易算错的账。[停顿0.3s] 很多人花大价钱买传统SaaS系统，结果员工嫌麻烦根本不用，钱全打了水漂。[停顿0.3s] 但是换成今天这套轻量化流程，哪怕只有3个人的小团队，第1天就能跑出正反馈，省下至少2/3的试错成本。`,
          visualCue: buildVisualCue(presenterMode, 'proof'),
          subtitleCard: '省下 2/3 试错成本，第1天见效',
          audioCue: '第3分钟重置点：加1声低频Boom过渡',
        }
      );
    }
  }

  return segs;
}

export async function generateScriptForTopic({ topicId, presenterMode, durationTier }) {
  const topic = getTopicById(topicId);
  if (!topic) throw new Error(`未找到选题 #${topicId}`);

  const settings = getRawSettings();
  const mode = ['avatar', 'real_person'].includes(presenterMode)
    ? presenterMode
    : settings.defaultPresenterMode;
  const tier = ['short_60s', 'mid_2_4m', 'long_5_10m'].includes(durationTier)
    ? durationTier
    : settings.defaultDurationTier;

  const hookType = HOOK_BY_FORMULA[topic.formulaCode] || '宽身份 + 低门槛反差';
  const seoList = Array.isArray(topic.seoKeywords) && topic.seoKeywords.length > 0
    ? topic.seoKeywords
    : ['AI自动获客', 'AI降本增效', '小公司用AI'];
  const hashtags = seoList.slice(0, 3).map((k) => `#${k.replace(/^#/, '')}`);
  if (!hashtags.includes('#AI应用')) hashtags.push('#AI应用');

  const titleOptions = [
    topic.title,
    `${seoList[0]}实战：${topic.coverText}，中小企业老板直接照抄`,
    `为什么我劝老板别瞎买AI软件？实测${seoList[0]}省下1个人工`,
  ];

  let segments = null;
  let checklistCard = '';
  let commentTrigger = '';
  let engineUsed = 'formula_engine';

  if (isLiveLlmReady(settings)) {
    const prompt = `你是一位精通认知神经科学、短视频留存曲线与B端获客的金牌总编剧。
请严格依据以下参数，生成一条去AI味、高留存的抖音口播脚本。

【选题信息】
- 主标题：${topic.title}
- 开屏大字（≤12字）：${topic.coverText}
- 核心切入与必曝缺点：${topic.coreAngle}
- 目标受众：${topic.audienceTag}（主攻中小企业老板降本获客 + 兼顾C端个体提效）
- 搜推必念关键词（前两拍口播必须自然念出）：${seoList.join('、')}
- 出镜模式：${mode === 'avatar' ? '虚拟形象数字人小窗 + 电脑实操录屏（口播带[停顿0.4s]、[重音: xxx]标记，每5-8秒切电脑演示）' : '真人出镜口播 + 实操画中画（口播为自然短句，标注1.15x推镜与画中画切换）'}
- 时长档位：${DURATION_META[tier].label}
- 主页连载承接：${settings.seriesTitle} 第 ${settings.seriesNextEpisode} 期；转化软引导：${settings.conversionCta}

【五条硬性红线】
1. 0-3秒零寒暄！严禁“大家好、我是XX、今天聊聊”！
2. 严禁出现任何AI端水词：可能、一般来说、在一定程度上、见仁见智、综上所述、值得注意的是、赋能、生态、抓手、范式。
3. 单句控制在10-18字左右，消灭“然后/其次”，强制用“但是/因此”因果链连接；数字全用自然频率（如“1/5、100单成80单”），严禁带小数点的百分比！
4. 中段（40%-60%处）必须有1次强吐槽或反转提醒，并主动自曝1个真实缺点（双面论证）。
5. 结尾严禁说“好了总结一下/以上就是全部内容”，直接给1张可截屏清单 + 1个低门槛二选一评论触发点后硬收尾。

请只输出严格JSON：
{
  "segments": [
    {
      "phase": "阶段名",
      "timeRange": "0:00–0:03",
      "spokenText": "口播逐字稿",
      "visualCue": "画面分镜与切镜指令",
      "subtitleCard": "≤14字屏幕高亮字幕卡",
      "audioCue": "BGM/静音/SFX提示"
    }
  ],
  "checklistCard": "供观众截屏保存的3条实操检查表",
  "commentTrigger": "零乞讨二选一或接梗评论触发句"
}`;

    try {
      const raw = await callOpenAiCompatible({
        llmProvider: settings.llmProvider,
        messages: [
          { role: 'system', content: '你只输出合法JSON，口播稿极度口语化、有老板算账感、绝不端水。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.65,
        timeoutMs: 40000,
      });
      const parsed = extractJsonBlock(raw);
      if (Array.isArray(parsed?.segments) && parsed.segments.length >= 4) {
        segments = parsed.segments;
        checklistCard = parsed.checklistCard || '';
        commentTrigger = parsed.commentTrigger || '';
        engineUsed = 'live_llm';
      }
    } catch {
      // 大模型调用超时或失败时自动回退本地研究公式引擎，保证 100% 稳定交付
    }
  }

  if (!segments) {
    segments = buildSegmentsByFormula(topic, settings, mode, tier);
    checklistCard = [
      `1. 先锁词：标题前15字 + 前30秒口播必含“${seoList[0]}”`,
      '2. 算清账：讲清楚省下几小时/几分之几人工，用真实演示不空吹',
      '3. 曝毛病：主动点出1个不适用边界，结尾放免费试错第一步',
    ].join('\n');
    commentTrigger = '二选一互动：你最想先用AI接管“自动筛客户 / 做报价表格 / 批量写视频”哪一项？评论区扣名字';
  }

  // 自动过一遍净化修正残留端水词，再做 8 项硬核质检
  segments = purifySegments(segments);
  const avatarTtsText = segments.map((s) => s.spokenText).join('\n\n');
  const cleanSpokenText = segments.map((s) => stripTtsTags(s.spokenText)).join('\n\n');

  const draftScript = {
    topicId: topic.id,
    presenterMode: mode,
    durationTier: tier,
    hookType,
    titleOptions,
    coverText: String(topic.coverText || '').slice(0, 12),
    hashtags: hashtags.slice(0, 4),
    asrKeywords: seoList.slice(0, 3),
    segments,
    avatarTtsText,
    cleanSpokenText,
    checklistCard,
    commentTrigger,
    bgmMixGuide: DURATION_META[tier].bgm,
    engineUsed,
  };

  draftScript.lintReport = lintScript(draftScript);
  const saved = insertScript(draftScript);

  if (topic.legType === 'trust') {
    updateSettings({ seriesNextEpisode: (settings.seriesNextEpisode || 1) + 1 });
  }

  return saved;
}

export function scriptToMarkdown(script, topic) {
  const lines = [
    `# ${script.titleOptions?.[0] || topic?.title || '精选脚本'}`,
    '',
    `- **出镜模式**：${script.presenterMode === 'avatar' ? '虚拟形象数字人 + 实操录屏' : '真人出镜 + 实操画中画'}`,
    `- **时长档位**：${DURATION_META[script.durationTier]?.label || script.durationTier}`,
    `- **钩子公式**：${script.hookType}`,
    `- **生成引擎**：${script.engineUsed === 'live_llm' ? '外部大模型深度生成' : '内置研究公式引擎'}`,
    `- **质检得分**：${script.lintReport?.overallScore ?? 100} 分（${script.lintReport?.passedCount ?? 8}/${script.lintReport?.totalChecks ?? 8} 项通过）`,
    '',
    '## 一、搜推四位一体包装',
    `- **候选标题**：`,
    ...(script.titleOptions || []).map((t, i) => `  ${i + 1}. ${t}`),
    `- **开屏大字（≤12字）**：${script.coverText}`,
    `- **前30秒口播必念词（ASR）**：${(script.asrKeywords || []).join('、')}`,
    `- **精准话题标签**：${(script.hashtags || []).join(' ')}`,
    `- **混音铁律**：${script.bgmMixGuide}`,
    '',
    '## 二、分拍时间轴导演表',
    '',
    '| 时间段 | 阶段 | 口播台词（带数字人韵律标记） | 画面与切镜指令 | 屏幕字幕卡 | 声效提示 |',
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
    '## 三、数字人 TTS 配音纯稿（含停顿重音控制符）',
    '```text',
    script.avatarTtsText || '',
    '```',
    '',
    '## 四、真人提词器纯享稿（已剥离控制符）',
    '```text',
    script.cleanSpokenText || '',
    '```',
    '',
    '## 五、尾段截屏清单 & 评论触发点',
    script.checklistCard || '',
    '',
    `> **评论触发**：${script.commentTrigger || ''}`,
    ''
  );
  return lines.join('\n');
}

export async function runDailyPipeline({ quota, runKind = 'manual_pipeline' } = {}) {
  const settings = getRawSettings();
  const targetQuota = Math.min(5, Math.max(1, Number(quota || settings.dailyScriptQuota || 1)));

  // 1. 执行多源选题扫描
  const scanRes = await runTopicScan({ runKind: `${runKind}_scan` });

  // 2. 挑出未写稿且未被一票否决的高分选题
  const allPending = listTopics({ status: 'pending' }).filter(
    (t) => Array.isArray(t.vetoFlags) && t.vetoFlags.length === 0 && t.totalScore >= 65
  );

  const stats = getDashboardStats();
  const selectedTopics = [];
  const usedIds = new Set();

  // 若承接腿占比低于25%，优先提拔1条高分承接腿补齐主页蓄水池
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
    // 承接腿若未强制指定，默认推荐真人出镜，引流腿使用默认模式（通常为虚拟数字人）
    const mode = topic.legType === 'trust' ? 'real_person' : settings.defaultPresenterMode;
    const tier = topic.legType === 'trust' ? 'long_5_10m' : settings.defaultDurationTier;
    const script = await generateScriptForTopic({
      topicId: topic.id,
      presenterMode: mode,
      durationTier: tier,
    });
    generatedScripts.push({ topic, script });
  }

  // 3. 导出当日日报文件
  const today = new Date().toISOString().slice(0, 10);
  const exportDayDir = path.join(EXPORTS_DIR, today);
  fs.mkdirSync(exportDayDir, { recursive: true });
  const exportFilePath = path.join(exportDayDir, 'daily_pack.md');

  const topBoard = listTopics()
    .filter((t) => t.vetoFlags.length === 0)
    .slice(0, 8);

  const mdParts = [
    `# 抖音 AI 应用爆款获客每日作战包（${today}）`,
    '',
    `- **本轮扫描抓取**：${scanRes.fetchedCount} 条（新入库 ${scanRes.insertedCount} 条）`,
    `- **今日精选写稿配额**：${targetQuota} 篇（实际生成 ${generatedScripts.length} 篇）`,
    '',
    '## 今日高分选题榜（8维100分过筛）',
    '',
    '| 分数 | 决策 | 双腿定位 | 宽切口标题 | 封面大字 |',
    '| :---: | :---: | :---: | :--- | :--- |',
    ...topBoard.map(
      (t) =>
        `| **${t.totalScore}** | ${t.tierDecision === 'do_now' ? '立刻做' : '改后做'} | ${t.legType === 'traffic' ? '引流腿' : '承接腿'} | ${t.title} | ${t.coverText} |`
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

  // 4. 若用户填了飞书 Webhook，自动推送精简日报卡片
  let feishuResult = null;
  if (settings.feishuWebhookUrl) {
    const first = generatedScripts[0];
    const summaryMd = [
      `**本轮扫描**：抓取 ${scanRes.fetchedCount} 条，新入库 ${scanRes.insertedCount} 条`,
      first
        ? `**今日精选 Top1（${first.topic.totalScore}分）**：${first.script.titleOptions?.[0]}\n**开屏大字**：${first.script.coverText}\n**质检得分**：${first.script.lintReport?.overallScore} 分`
        : '今日暂无新增待写高分选题',
    ].join('\n\n');
    feishuResult = await sendFeishuCard({
      webhookUrl: settings.feishuWebhookUrl,
      title: `抖音AI爆款获客日报 (${today})`,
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
