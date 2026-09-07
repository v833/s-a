/**
 * V2EX Mastra Tools 工具集
 * 包含：
 * 1. v2exHotTopicsTool: 获取 V2EX 今日最热主题
 * 2. v2exLatestTopicsTool: 获取 V2EX 最新主题列表
 * 3. v2exNodeTopicsTool: 获取指定节点的主题 (如 python, create, share, devops 等)
 * 4. v2exTopicDetailsTool: 获取帖子详情与评论回复
 * 5. v2exTokenInfoTool: 查询当前令牌使用与权限配额
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { v2exClient } from './client.js';

/**
 * 1. 获取 V2EX 今日热门主题
 */
export const v2exHotTopicsTool = createTool({
  id: 'v2ex_hot_topics',
  description:
    '获取 V2EX 社区当前最热门的主题讨论列表（今日最热）。当用户想看 V2EX 热门、热帖、讨论趋势或输入 /v2ex hot 时调用。',
  inputSchema: z.object({
    limit: z.number().optional().default(10).describe('返回的热帖数量，默认 10 篇，最大 20'),
  }),
  outputSchema: z.string().describe('热门主题列表 Markdown 格式'),
  execute: async ({ limit = 10 }) => {
    try {
      const topics = await v2exClient.getHotTopics();
      const list = topics.slice(0, Math.min(20, Math.max(1, limit)));
      if (list.length === 0) {
        return '暂未获取到 V2EX 热门主题。';
      }

      const lines = [
        `### 🔥 V2EX 今日热门主题 (Top ${list.length})`,
        '',
      ];

      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const author = item.member?.username ? `@${item.member.username}` : '';
        const nodeName = item.node?.title || item.node?.name || '';
        const replies = item.replies ? `💬 ${item.replies}` : '💬 0';
        lines.push(`${i + 1}. [${item.title}](${item.url})`);
        lines.push(`   - 节点: \`${nodeName || 'V2EX'}\` | 作者: ${author} | 回复: ${replies} | ID: \`${item.id}\``);
      }

      lines.push('\n> 提示: 输入具体帖子 ID 或使用 `v2ex_topic_details` 可进一步阅读帖子正文与回帖。');
      return lines.join('\n');
    } catch (err: any) {
      return `[获取 V2EX 热门主题失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 2. 获取 V2EX 最新主题
 */
export const v2exLatestTopicsTool = createTool({
  id: 'v2ex_latest_topics',
  description:
    '获取 V2EX 社区刚刚发布的最新主题讨论列表。当用户想看 V2EX 最新帖子、新鲜事或输入 /v2ex latest 时调用。',
  inputSchema: z.object({
    limit: z.number().optional().default(10).describe('返回的最新主题数量，默认 10 篇'),
  }),
  outputSchema: z.string().describe('最新主题列表 Markdown 格式'),
  execute: async ({ limit = 10 }) => {
    try {
      const topics = await v2exClient.getLatestTopics();
      const list = topics.slice(0, Math.min(20, Math.max(1, limit)));
      if (list.length === 0) {
        return '暂未获取到 V2EX 最新主题。';
      }

      const lines = [
        `### ⏱️ V2EX 最新主题 (Top ${list.length})`,
        '',
      ];

      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const author = item.member?.username ? `@${item.member.username}` : '';
        const nodeName = item.node?.title || item.node?.name || '';
        const replies = item.replies ? `💬 ${item.replies}` : '💬 0';
        lines.push(`${i + 1}. [${item.title}](${item.url})`);
        lines.push(`   - 节点: \`${nodeName || 'V2EX'}\` | 作者: ${author} | 回复: ${replies} | ID: \`${item.id}\``);
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[获取 V2EX 最新主题失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 3. 获取指定节点的主题
 */
export const v2exNodeTopicsTool = createTool({
  id: 'v2ex_node_topics',
  description:
    '获取 V2EX 指定节点（板块）的主题讨论列表。例如：python, share, create, devops, programmer, remote 等节点。',
  inputSchema: z.object({
    nodeName: z.string().describe('节点英文名称，例如: python, share, create, devops, programmer, jobs 等'),
    page: z.number().optional().default(1).describe('页码，默认第 1 页'),
  }),
  outputSchema: z.string().describe('节点主题列表 Markdown 格式'),
  execute: async ({ nodeName, page = 1 }) => {
    try {
      const { topics, total } = await v2exClient.getNodeTopics(nodeName, page);
      if (topics.length === 0) {
        return `节点 [${nodeName}] 暂无主题或该节点不存在。`;
      }

      const lines = [
        `### 📌 V2EX 节点 [${nodeName}] 主题列表 (共 ${total} 篇, 第 ${page} 页)`,
        '',
      ];

      for (let i = 0; i < Math.min(15, topics.length); i++) {
        const item = topics[i];
        const author = item.member?.username ? `@${item.member.username}` : '';
        const replies = item.replies ? `💬 ${item.replies}` : '💬 0';
        lines.push(`${i + 1}. [${item.title}](${item.url})`);
        lines.push(`   - 作者: ${author} | 回复: ${replies} | ID: \`${item.id}\``);
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[获取节点 ${nodeName} 主题失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 4. 获取指定帖子详情与回帖讨论
 */
export const v2exTopicDetailsTool = createTool({
  id: 'v2ex_topic_details',
  description:
    '根据帖子 ID 查询 V2EX 主题的详细正文与楼层回帖讨论。当用户询问具体某个 V2EX 帖子的内容、楼主说了什么、网友评论时调用。',
  inputSchema: z.object({
    topicId: z.union([z.number(), z.string()]).describe('V2EX 主题 ID（数字），如 1239387'),
    replyLimit: z.number().optional().default(8).describe('最多展示的回帖数量，默认前 8 条'),
  }),
  outputSchema: z.string().describe('帖子详情与回帖 Markdown 格式'),
  execute: async ({ topicId, replyLimit = 8 }) => {
    try {
      const { topic, replies } = await v2exClient.getTopicDetails(topicId);

      const lines = [
        `### 📖 [${topic.title}](${topic.url})`,
        `- **作者**: @${topic.member?.username || '匿名'} | **节点**: \`${topic.node?.title || topic.node?.name || 'V2EX'}\` | **总回复**: ${topic.replies}`,
        '',
        `#### 📝 主楼正文:`,
        topic.content ? topic.content.trim() : '（主楼无文本内容）',
        '',
      ];

      if (replies.length > 0) {
        lines.push(`#### 💬 精选回复 (共 ${topic.replies} 条，显示前 ${Math.min(replyLimit, replies.length)} 条):`);
        const displayReplies = replies.slice(0, replyLimit);
        for (let i = 0; i < displayReplies.length; i++) {
          const r = displayReplies[i];
          lines.push(`- **#${i + 1} @${r.member.username}**: ${r.content.replace(/\r?\n/g, ' ')}`);
        }
      } else {
        lines.push('（暂无回复）');
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[获取 V2EX 帖子详情失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 5. 查询 V2EX 令牌信息与额度
 */
export const v2exTokenInfoTool = createTool({
  id: 'v2ex_token_info',
  description: '查询当前配置的 V2EX 个人令牌权限范围、有效天数及调用次数统计。',
  inputSchema: z.object({}),
  outputSchema: z.string().describe('Token 信息 Markdown 格式'),
  execute: async () => {
    try {
      const info = await v2exClient.checkToken();
      return [
        `### 🔑 V2EX API Token 状态`,
        `- **权限范围 (Scope)**: \`${info.scope}\``,
        `- **剩余有效天数**: ${info.good_for_days} 天`,
        `- **累计调用次数**: ${info.total_used} 次`,
        `- **Token 掩码**: \`${info.token.slice(0, 8)}...${info.token.slice(-4)}\``,
        `V2EX 社区接口运行正常。`,
      ].join('\n');
    } catch (err: any) {
      return `[V2EX Token 检查失败]: ${err?.message || err}`;
    }
  },
});

export const v2exTools = {
  v2exHotTopicsTool,
  v2exLatestTopicsTool,
  v2exNodeTopicsTool,
  v2exTopicDetailsTool,
  v2exTokenInfoTool,
};
