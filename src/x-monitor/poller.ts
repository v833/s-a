import { startXMonitorScheduler, stopXMonitorScheduler } from './scheduler.js';

// --no-init 或环境变量 X_MONITOR_SKIP_INITIAL=1: 跳过启动时的初始化拉取, 只按定时器轮询
const skipInitialCheck = process.argv.includes('--no-init') || process.env.X_MONITOR_SKIP_INITIAL === '1';

console.log(`✨ 独立启动 X (Twitter) 名人动态监听进程...${skipInitialCheck ? ' (跳过初始化拉取, 仅定时轮询)' : ''}`);
startXMonitorScheduler(undefined, skipInitialCheck);

const shutdown = () => {
  console.log('\n🛑 正在停止 X 监听守护进程...');
  stopXMonitorScheduler();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
