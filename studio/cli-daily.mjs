import { getDb, getRawSettings } from './lib/db.mjs';
import { ensureSeedData } from './lib/seed.mjs';
import { runDailyPipeline } from './lib/script_engine.mjs';

function parseQuotaArg(argv) {
  const idx = argv.indexOf('--quota');
  if (idx !== -1 && argv[idx + 1]) {
    const n = Number(argv[idx + 1]);
    if (Number.isFinite(n) && n >= 1 && n <= 5) return Math.round(n);
  }
  return undefined;
}

async function main() {
  getDb();
  await ensureSeedData();
  const settings = getRawSettings();
  const quota = parseQuotaArg(process.argv.slice(2)) || settings.dailyScriptQuota || 1;

  console.log(`[抖音AI获客工坊] 开始执行每日流水线（精选写稿配额：${quota} 篇）...`);
  const result = await runDailyPipeline({ quota, runKind: 'cli_daily' });

  console.log(`[扫描完成] 抓取候选 ${result.scanRes.fetchedCount} 条，新入库 ${result.scanRes.insertedCount} 条`);
  console.log(`[脚本生成] 本轮共生成 ${result.generatedScripts.length} 篇高质量脚本：`);
  for (const s of result.generatedScripts) {
    console.log(
      `  - #${s.id} [${s.presenterMode === 'avatar' ? '虚拟数字人' : '真人出镜'}] ${s.titleOptions?.[0]} (质检 ${s.lintReport?.overallScore}分)`
    );
  }
  console.log(`[日报导出] ${result.exportFilePath}`);
}

main().catch((err) => {
  console.error('[执行失败]', err);
  process.exit(1);
});
