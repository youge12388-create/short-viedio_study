import { insertScanRun, insertTopic, listTopics } from './db.mjs';
import { transformSignalByRule } from './scorer.mjs';

export async function ensureSeedData() {
  const existing = listTopics();
  if (existing.length > 0) return false;

  const seeds = [
    {
      rawSignal: '抖音开放平台上线 douyin-open-cli 后，v1.0.12 版本紧急下线评论自动回复、投稿与全站搜索等38项接口',
      sourceType: 'trend_hot',
      sourceUrl: 'https://open.douyin.com/api/douyin/v1/cli/version/',
      preferredFormula: 'F8_NEWS',
      preferredLeg: 'traffic',
      trendBoost: 2,
    },
    {
      rawSignal: '长文档与跨渠道行业资料快速交叉核验：对比人工通读与用大模型辅助提炼关键分歧点的真实准确率落差',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F2_DRAWER',
      preferredLeg: 'traffic',
      trendBoost: 1,
    },
    {
      rawSignal: '工具越装越多反而效率下降的悖论：为什么团队买了十几个提效软件后，每天沟通和切换的时间反而翻倍',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F4_COUNTER',
      preferredLeg: 'traffic',
      trendBoost: 1,
    },
    {
      rawSignal: '开源轻量小工具对比大厂全家桶的真实取舍：哪些场景用轻工具一周省下大量时间，哪些场景反而踩进维护坑',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F3_TREND',
      preferredLeg: 'traffic',
      trendBoost: 1,
    },
    {
      rawSignal: '内容平台算法从单纯追求完播率转向长期观看满意度后，标题党和纯快节奏剪辑为什么越来越难持续跑量',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F5_FRAMEWORK',
      preferredLeg: 'trust',
      trendBoost: 1,
    },
    {
      rawSignal: '为什么很多看着很热闹的新商业模式算不过来复购账：拆解表面热闹背后被忽略的三项隐性履约成本',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F4_COUNTER',
      preferredLeg: 'trust',
      trendBoost: 0,
    },
    {
      rawSignal: '日常高频消费决策里的参数陷阱：同价位家电与数码产品宣传页上写得最满的指标，哪几项在真实使用里感知极弱',
      sourceType: 'evergreen_pool',
      preferredFormula: 'F2_DRAWER',
      preferredLeg: 'traffic',
      trendBoost: 0,
    },
    {
      rawSignal: '基于MCP协议与RAG向量数据库的多Agent编排底层架构范式探讨',
      sourceType: 'manual_idea',
      preserveOriginalTitle: true,
    },
  ];

  const inserted = [];
  for (const s of seeds) {
    const t = transformSignalByRule(s);
    inserted.push(insertTopic(t));
  }

  insertScanRun({
    runKind: 'initial_seed',
    fetchedCount: inserted.length,
    insertedCount: inserted.length,
    scriptedIds: [],
    notes: '系统初始化：已载入 8 条跨领域示范选题（含 AI 结合精选排序与 1 条黑话拦截示范），待您挑选后生成文案',
  });

  return true;
}
