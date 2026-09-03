import dotenv from 'dotenv';
import { sendDingTalkMessage } from './client.js';
import type { DingTalkMarkdownMessage } from './types.js';

dotenv.config();

/**
 * 向钉钉群推送自定义消息
 */
export async function pushCustomMessage(title: string, text: string) {
  const webhookUrl = process.env.DINGTALK_WEBHOOK_URL;
  const secret = process.env.DINGTALK_WEBHOOK_SECRET || process.env.DINGTALK_APP_SECRET;

  if (!webhookUrl) {
    console.error('❌ 未在 .env 中找到 DINGTALK_WEBHOOK_URL 配置');
    process.exit(1);
  }

  const message: DingTalkMarkdownMessage = {
    msgtype: 'markdown',
    markdown: {
      title,
      text,
    },
  };

  const res = await sendDingTalkMessage(webhookUrl, message, secret);
  return res;
}

// 推送 Jira 专属能力介绍卡片
const jiraIntroCard = [
  '### 🚀 Mastra AI 智能助手已全新升级 Jira 联动能力！',
  '',
  '> **当前状态**: 🟢 服务已重启，实时监听中',
  `> **对接系统**: Jira (${process.env.JIRA_BASE_URL || 'http://121.37.46.140:8080'})`,
  '',
  '---',
  '',
  '#### 🛠️ 新增 Jira 核心能力支持：',
  '1. 🔍 **精准工单直查**',
  '   - 发送工单号，如 `@AI 查一下 DC-6099` 或 `@AI CAD3D-12169 当前状态`',
  '   - 秒级返回：**标题、状态、经办人、优先级、详细描述、最近讨论** 及网页直达链接。',
  '',
  '2. 🔎 **模糊搜索与关键词检索**',
  '   - 如 `@AI 搜一下关于【拉伸】相关的工单` 或 `@AI 查一下 WebGPU 缺陷`',
  '   - 快速列出匹配问题列表及当前进度。',
  '',
  '3. 👤 **经办人任务排查**',
  '   - 如 `@AI 查一下李家乐名下待处理的任务`',
  '',
  '4. 💬 **工单跟进与追加评论**',
  '   - 如 `@AI 给工单 CAD3D-12169 追加评论：已完成本地复现`',
  '',
  '---',
  '💡 **现在即可在群内 `@我` 发送任意工单号体验！**',
  '',
  '*Powered by Mastra TypeScript AI & Jira Integration*',
].join('\n');

pushCustomMessage('🚀 Jira 能力上线通知', jiraIntroCard)
  .then(res => {
    console.log('✅ Jira 能力介绍消息推送成功:', res);
  })
  .catch(err => {
    console.error('❌ 消息推送失败:', err?.message || err);
  });
