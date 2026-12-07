import { insertScanRun, insertTopic, listTopics } from './db.mjs';
import { transformSignalByRule } from './scorer.mjs';
import { generateScriptForTopic } from './script_engine.mjs';

export async function ensureSeedData() {
  const existing = listTopics();
  if (existing.length > 0) return false;

  const seeds = [
    {
      rawSignal: '抖音开放平台上线 douyin-open-cli 后，v1.0.12 版本紧急下线评论自动回复、投稿与全站搜索等38项接口',
      sourceType: 'trend_hot',
      sourceUrl: 'https://open.douyin.com/api/douyin/v1/cli/version/',
      preferredFormula: 'F3_TREND',
      preferredLeg: 'traffic',
      trendBoost: 2,
    },
    {
      rawSignal: '中小企业招不到好销售，客户咨询回复慢，搭建24小时AI智能线索初筛与跟进助理',
      sourceType: 'evergreen_boss',
      preferredFormula: 'F1_IDENTITY',
      preferredLeg: 'traffic',
      trendBoost: 1,
    },
    {
      rawSignal: '小公司不想花几万块买传统企服SaaS，实测5款免费国产AI处理Excel对账、写周报、做宣传图',
      sourceType: 'evergreen_boss',
      preferredFormula: 'F2_DRAWER',
      preferredLeg: 'traffic',
      trendBoost: 1,
    },
    {
      rawSignal: '老板把公司200份历史PDF报价单喂给AI，新员工10秒报准价不出错（主页置顶连载承接篇）',
      sourceType: 'evergreen_boss',
      preferredFormula: 'F5_FRAMEWORK',
      preferredLeg: 'trust',
      trendBoost: 0,
    },
    {
      rawSignal: '普通打工人用AI每天写日报和会议纪要，稍微改一下工作流省半小时',
      sourceType: 'evergreen_boss',
      preferredFormula: 'F6_CROSS',
      preferredLeg: 'traffic',
      trendBoost: 0,
      customScores: {
        A: { score: 4, reason: '泛职场人群大，但泛AI效率话题同质竞争较多' },
        B: { score: 4, reason: '外行能懂' },
        I: { score: 3, reason: '痛点偏轻，不如老板算账/获客紧迫' },
        M: { score: 3, reason: '常青基准分' },
        diff: { score: 3, reason: '需补充具体行业对比才有差异化（建议优化后再拍）' },
        utility: { score: 4, reason: '有一定实用性' },
        fit: { score: 3, reason: '偏C端，对B端老板获客转化较弱' },
        pack: { score: 4, reason: '开屏大字清晰' },
      },
    },
    {
      rawSignal: '基于MCP协议与RAG向量数据库的企业级多Agent编排底层架构范式探讨',
      sourceType: 'manual_idea',
      preserveOriginalTitle: true,
    },
  ];

  const inserted = [];
  for (const s of seeds) {
    const t = transformSignalByRule(s);
    if (s.customScores) {
      t.scores = s.customScores;
      t.totalScore = Math.round(
        (t.scores.A.score * 20 +
          t.scores.B.score * 15 +
          t.scores.I.score * 15 +
          t.scores.M.score * 10 +
          t.scores.diff.score * 15 +
          t.scores.utility.score * 10 +
          t.scores.fit.score * 10 +
          t.scores.pack.score * 5) /
          5
      );
      t.tierDecision = t.totalScore >= 80 ? 'do_now' : t.totalScore >= 65 ? 'optimize' : 'hold';
    }
    inserted.push(insertTopic(t));
  }

  // 为第 1 条风口热题自动生成好 1 篇虚拟数字人示范脚本，确保首屏打开即有完整可拍成品
  const firstTopic = inserted[0];
  if (firstTopic) {
    const script = await generateScriptForTopic({
      topicId: firstTopic.id,
      presenterMode: 'avatar',
      durationTier: 'mid_2_4m',
    });
    insertScanRun({
      runKind: 'initial_seed',
      fetchedCount: inserted.length,
      insertedCount: inserted.length,
      scriptedIds: [script.id],
      notes: '系统冷启动初始化：已载入6条示范选题（含1条黑话拦截反例）并生成首篇数字人开拍脚本',
    });
  }

  return true;
}
