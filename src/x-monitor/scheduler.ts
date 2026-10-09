import dotenv from 'dotenv';
import { accountManager } from './account-manager.js';
import { xMonitorService } from './monitor-service.js';

dotenv.config();

let timer: NodeJS.Timeout | null = null;
let isRunning = false;

export async function runPollCycle(): Promise<void> {
  if (isRunning) {
    console.log('⚠️ [X Monitor] 上一轮监听任务仍在进行中，跳过本次触发。');
    return;
  }

  isRunning = true;
  const startTime = Date.now();
  console.log(`\n======================================================`);
  console.log(`🚀 [X Monitor] [${new Date().toLocaleString()}] 开始执行 X 博主动态同步与推送轮询`);
  console.log(`======================================================`);

  try {
    const results = await xMonitorService.checkAllEnabledAccounts();
    const totalNew = results.reduce((acc, r) => acc + (r.newTweets?.length || 0), 0);
    const totalPushed = results.reduce((acc, r) => acc + r.pushedCount, 0);
    const totalCost = results.reduce((acc, r) => acc + (r.costUsd || 0), 0);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`------------------------------------------------------`);
    console.log(`✅ [X Monitor] 本轮轮询完成（耗时 ${elapsed}s）`);
    console.log(`📊 [X Monitor] 统计: 检查博主 ${results.length} 位 | 新动态 ${totalNew} 条 | 已推送钉钉 ${totalPushed} 条 | 预估花费: $${totalCost.toFixed(5)}`);
    console.log(`======================================================\n`);
  } catch (err) {
    console.error('❌ [X Monitor] 本轮监听任务执行异常:', err);
  } finally {
    isRunning = false;
  }
}

/**
 * 启动 X 博主动态后台定时监听调度器
 */
export function startXMonitorScheduler(intervalMinutes?: number, skipInitialCheck = false): void {
  if (timer) {
    console.log('⚠️ [X Monitor] 监听调度器已经在运行中。');
    return;
  }

  const interval = intervalMinutes || Math.max(1, Number(process.env.X_MONITOR_INTERVAL_MINUTES) || 60);
  const intervalMs = interval * 60 * 1000;

  const accounts = accountManager.getAccounts();
  const enabledCount = accounts.filter((a) => a.enabled).length;

  console.log(`📡 [X Monitor] 正在启动博主动态监听调度器 (已启用 ${enabledCount}/${accounts.length} 位博主，轮询间隔: ${interval} 分钟)...`);

  // 延迟 3 秒执行首次检查，避免与主服务启动时的日志争抢 (skipInitialCheck 时跳过，只按定时器轮询)
  if (!skipInitialCheck) {
    setTimeout(() => {
      runPollCycle().catch((err) => {
        console.error('❌ [X Monitor] 初始检查执行失败:', err);
      });
    }, 3000);
  }

  // 定时器周期轮询
  timer = setInterval(runPollCycle, intervalMs);
}

/**
 * 停止监听调度器
 */
export function stopXMonitorScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    console.log('🛑 [X Monitor] 监听调度器已停止。');
  }
}
