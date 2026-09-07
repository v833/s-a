import dotenv from 'dotenv';
import { sendDingTalkMessage } from './client.js';
import type { DingTalkMarkdownMessage } from './types.js';

dotenv.config();

/**
 * 向钉钉群推送自定义消息 (支持文本或 Markdown)
 */
export async function pushCustomMessage(content: string, title?: string) {
  const webhookUrl = process.env.DINGTALK_WEBHOOK_URL;
  const secret = process.env.DINGTALK_WEBHOOK_SECRET || process.env.DINGTALK_APP_SECRET;

  if (!webhookUrl) {
    console.error('❌ 未在 .env 中找到 DINGTALK_WEBHOOK_URL 配置');
    process.exit(1);
  }

  const message = title
    ? {
        msgtype: 'markdown' as const,
        markdown: {
          title,
          text: content,
        },
      }
    : {
        msgtype: 'text' as const,
        text: {
          content,
        },
      };

  const res = await sendDingTalkMessage(webhookUrl, message, secret);
  return res;
}

// 检查是否通过 CLI 传入自定义文本
const cliArg = process.argv.slice(2).join(' ').trim();
if (cliArg) {
  pushCustomMessage(cliArg)
    .then((res) => {
      console.log('✅ 自定义群消息推送成功:', res);
    })
    .catch((err) => {
      console.error('❌ 消息推送失败:', err?.message || err);
    });
} else if (process.argv[1]?.endsWith('send.ts') || process.argv[1]?.endsWith('send.js')) {
  // 无参数时默认推送功能卡片
  const defaultNotice = '买水吗？';
  pushCustomMessage(defaultNotice)
    .then((res) => {
      console.log('✅ 默认消息推送成功:', res);
    })
    .catch((err) => {
      console.error('❌ 消息推送失败:', err?.message || err);
    });
}
