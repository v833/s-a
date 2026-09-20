import { startXMonitorScheduler, stopXMonitorScheduler } from './scheduler.js';

console.log('✨ 独立启动 X (Twitter) 名人动态监听进程...');
startXMonitorScheduler();

const shutdown = () => {
  console.log('\n🛑 正在停止 X 监听守护进程...');
  stopXMonitorScheduler();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
