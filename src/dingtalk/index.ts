import dotenv from 'dotenv';
import { startDingTalkStreamClient } from './stream.js';
import { startDingTalkServer } from './server.js';

dotenv.config();

/**
 * 启动钉钉机器人服务
 * 优先检查 Stream 模式配置 (无需公网 IP / 零配置穿透)，否则启动 HTTP Webhook 服务
 */
export async function startDingTalkBot() {
  const hasStreamConfig = Boolean(
    (process.env.DINGTALK_CLIENT_ID || process.env.DINGTALK_APP_KEY) &&
    (process.env.DINGTALK_CLIENT_SECRET || process.env.DINGTALK_APP_SECRET)
  );

  if (hasStreamConfig) {
    console.log('⚡ [DingTalk Bot] 检测到 Stream 凭证，正在启动 WebSocket 长连接模式...');
    return await startDingTalkStreamClient();
  }

  console.log('🌐 [DingTalk Bot] 正在启动 HTTP Webhook 服务端模式...');
  return startDingTalkServer();
}

export * from './client.js';
export * from './server.js';
export * from './stream.js';
export * from './streaming.js';
export * from './types.js';
export * from './session.js';
export * from './media.js';
export * from './vision.js';


