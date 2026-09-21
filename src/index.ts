import dotenv from 'dotenv';
import { startDingTalkBot } from './dingtalk/index.js';
import { assistantAgent } from './mastra/agents/index.js';
import { currentModelInfo } from './mastra/config.js';
import { startXMonitorScheduler, stopXMonitorScheduler } from './x-monitor/index.js';

dotenv.config();

async function main() {
  console.log('\n╔════════════════════════════════════════════════════════════════╗');
  console.log('║             Mastra AI 生产级智能体服务 (DingTalk Bot)           ║');
  console.log('║       架构原则: 单一专职 Agent + 确定性 Workflows (严禁 Sub-Agent) ║');
  console.log('╚════════════════════════════════════════════════════════════════╝\n');

  console.log('📦 【运行环境与模型状态】');
  console.log(`- 核心智能体 : ${assistantAgent.name} (${assistantAgent.id})`);
  console.log(`- 主身份定位 : 企业智能问答助手 (支持日常技术/业务问答)`);
  console.log(`- 会话记忆   : 启用多轮对话滑动窗口 (支持上下文追问与 /clear 重置)`);
  console.log(`- 扩展子模块 : 1) Jira 研发管理 (支持 /jira 指令与意图自动激活)`);
  console.log(`               2) 联网搜索与抓取 (Tavily/Serper + SSRF 防御)`);
  console.log(`               3) 高德地图 MCP (支持 /amap 指令、天气、地点搜索、路线规划)`);
  console.log(`               4) 本地 Markdown 知识库 (自动沉淀问答至 data/knowledge/，支持 /kb 指令与工具检索)`);
  console.log(`               5) AI 图像生成与钉钉展示 (支持 /draw 指令、本地归档与钉钉媒体库大图直推)`);
  console.log(`               6) V2EX 开发者社区 (支持 /v2ex 指令、热帖浏览、节点探索与回帖深度查看)`);
  console.log(`               7) 风鸟企业工商与尽调 (支持 /fn 指令、工商四维、6大司法风险排查与尽调报告)`);
  console.log(`               8) X (Twitter) 名人动态与回复监听 (支持定时轮询与钉钉群卡片推送)`);
  console.log(`- 模型提供商 : ${currentModelInfo.provider}`);
  console.log(`- 核心模型名 : ${currentModelInfo.modelName}`);
  console.log(`- 采样参数   : 温度 ${process.env.DEFAULT_MODEL_TEMPERATURE || '0.8'} | Top-p ${process.env.DEFAULT_MODEL_TOP_P || '0.9'} | 重复惩罚 ${process.env.DEFAULT_MODEL_REPETITION_PENALTY || '1.1'}`);
  console.log(`- 网关接口   : ${process.env.OPENAI_BASE_URL || '官方默认'}`);
  console.log('----------------------------------------------------\n');

  // 1. 启动 X 博主动态定时监听调度器 (可通过 ENABLE_X_MONITOR=false 关闭; --no-init 跳过初始化拉取, 仅定时轮询)
  if (process.env.ENABLE_X_MONITOR !== 'false') {
    const skipInitialCheck = process.argv.includes('--no-init') || process.env.X_MONITOR_SKIP_INITIAL === '1';
    if (skipInitialCheck) {
      console.log('⏸️ [X Monitor] X 博主动态监听已启动, 跳过初始化拉取 (仅定时轮询)');
    }
    startXMonitorScheduler(undefined, skipInitialCheck);
  } else {
    console.log('⏸️ [X Monitor] X 博主动态监听已通过 ENABLE_X_MONITOR=false 禁用');
  }

  // 2. 启动钉钉机器人服务
  await startDingTalkBot();

  // 监听进程退出信号，优雅停机
  const handleShutdown = (signal: string) => {
    console.log(`\n🛑 收到 ${signal} 信号，正在优雅停止 AI 服务...`);
    stopXMonitorScheduler();
    process.exit(0);
  };

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
}

main().catch(err => {
  console.error('❌ 服务启动失败:', err);
  process.exit(1);
});
