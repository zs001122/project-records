import { generateDimensionSnapshots, latestSnapshotDate } from './dimensions.js';

let running = false;

export async function runDailyDimensionSnapshots({ force = false, date } = {}) {
  const target = date || new Date().toISOString().slice(0, 10);
  if (!force && latestSnapshotDate() === target) return { skipped: true, date: target };
  if (running) return { skipped: true, running: true, date: target };
  running = true;
  try {
    return generateDimensionSnapshots(target);
  } finally {
    running = false;
  }
}

export function startDimensionSnapshotJob() {
  const run = () => runDailyDimensionSnapshots()
    .then(result => {
      if (!result.skipped) console.log(`[dimensions] ${result.date} 快照完成，共 ${result.count} 项`);
    })
    .catch(error => console.error('[dimensions] 快照生成失败（不影响主服务）:', error));
  run();
  // 每小时检查一次日期；每天首次发现新日期时生成，进程重启也会补齐当天快照。
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  return timer;
}
