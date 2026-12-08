import { getDb } from './lib/db.mjs';
import { ensureSeedData } from './lib/seed.mjs';
import { runDailyPipeline } from './lib/script_engine.mjs';

async function main() {
  getDb();
  await ensureSeedData();

  console.log('[选题与文案工作台] 开始执行每日选题扫描与 AI 结合排序...');
  const result = await runDailyPipeline({ runKind: 'cli_daily' });

  console.log(`[扫描完成] 抓取线索 ${result.scanRes.fetchedCount} 条，新入库 ${result.scanRes.insertedCount} 条`);
  console.log(`[AI 结合精选排序] 共挑出 ${result.aiRecommendedTopics.length} 条可自然结合 AI 的待选选题：`);
  result.aiRecommendedTopics.forEach((t, idx) => {
    console.log(`  #${idx + 1} [契合 ${t.aiFitScore} · ${t.topicZoneName}] ${t.title}`);
  });
  console.log(`[选题清单导出] ${result.exportFilePath}`);
}

main().catch((err) => {
  console.error('[执行失败]', err);
  process.exit(1);
});
