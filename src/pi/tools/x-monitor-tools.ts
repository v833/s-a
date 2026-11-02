import { createTool } from '../runtime/tools.js';
import { z } from 'zod';
import { accountManager } from '../../x-monitor/account-manager.js';
import { xMonitorService } from '../../x-monitor/monitor-service.js';

/**
 * 1. 查询当前已配置的 X 监听博主列表工具
 */
export const xListMonitoredAccountsTool = createTool({
  id: 'x_list_monitored_accounts',
  description:
    '获取当前系统已配置监听的 X (Twitter) 名人/博主列表，包括博主昵称、X Handle、启用状态、领域标签和简介。当用户询问“当前监听了哪些博主”、“查一下X博主清单”、“推特监控名单”等意图时调用。',
  inputSchema: z.object({}),
  outputSchema: z.string().describe('博主配置清单 Markdown 表格'),
  execute: async () => {
    try {
      const accounts = accountManager.getAccounts();
      if (accounts.length === 0) {
        return '目前尚未配置任何 X 监听博主。可通过 `x_manage_monitored_account` 工具添加博主。';
      }

      const lines = [
        `### 📋 X (Twitter) 动态监听博主清单 (${accounts.length} 位)`,
        '',
        '| 状态 | 博主名称 | X 账号 (@handle) | 监听范围 | 领域标签 | 简介/备注 |',
        '| :---: | :--- | :--- | :---: | :--- | :--- |',
      ];

      for (const a of accounts) {
        const status = a.enabled ? '🟢 **启用中**' : '⚪ 已暂停';
        const range = a.includeReplies ? '推文 + 回复' : '仅原创推文';
        const tags = a.tags && a.tags.length > 0 ? a.tags.map((t) => `\`${t}\``).join(' ') : '-';
        lines.push(`| ${status} | **${a.name}** | [@${a.handle}](https://x.com/${a.handle}) | ${range} | ${tags} | ${a.description || '-'} |`);
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[获取 X 监听博主列表失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 2. 管理 X 监听博主配置工具 (添加、更新、删除、启用/暂停)
 */
export const xManageMonitoredAccountTool = createTool({
  id: 'x_manage_monitored_account',
  description:
    '对 X (Twitter) 监听博主进行管理操作：添加新博主、删除已有博主、切换开启/暂停状态、修改博主简介或标签。当用户提出“添加监听博主 @sama”、“把博主 Tibo 从监控里删除”、“暂停监听宝玉”、“监听埃隆马斯克”等需求时调用。',
  inputSchema: z.object({
    action: z
      .enum(['add', 'update', 'remove', 'toggle'])
      .describe('操作类型：add(添加或更新), update(更新), remove(删除/移除), toggle(开启/暂停切换)'),
    handle: z.string().describe('博主的 X 用户名 (可带或不带 @，如 "sama" 或 "@elonmusk")'),
    name: z.string().optional().describe('博主展示昵称 (如 "Sam Altman", "埃隆·马斯克")'),
    description: z.string().optional().describe('博主背景说明或备注'),
    tags: z.array(z.string()).optional().describe('领域分类标签，如 ["AI", "OpenAI", "CEO"]'),
    enabled: z.boolean().optional().describe('是否启用监听，默认 true'),
    includeReplies: z.boolean().optional().describe('是否监听互动回复，默认 true'),
    includeOriginal: z.boolean().optional().describe('是否监听原创推文，默认 true'),
  }),
  outputSchema: z.string().describe('操作结果 Markdown 说明'),
  execute: async ({ action, handle, name, description, tags, enabled, includeReplies, includeOriginal }) => {
    const cleanHandle = handle.replace(/^@/, '').trim();

    try {
      if (action === 'remove') {
        const ok = accountManager.removeAccount(cleanHandle);
        if (ok) {
          return `✅ 已成功从监听列表中移除博主 \`@${cleanHandle}\`，系统将停止同步推送其动态。`;
        } else {
          return `⚠️ 未在监听清单中找到博主 \`@${cleanHandle}\`。`;
        }
      }

      if (action === 'toggle') {
        const account = accountManager.getAccount(cleanHandle);
        if (!account) {
          return `⚠️ 未在监听清单中找到博主 \`@${cleanHandle}\`。`;
        }
        const newState = enabled !== undefined ? enabled : !account.enabled;
        accountManager.toggleAccount(cleanHandle, newState);
        return `✅ 博主 **${account.name}** (@${account.handle}) 的监听状态已切换为：**${newState ? '🟢 已启用' : '⚪ 已暂停'}**。`;
      }

      // add 或 update
      const account = accountManager.addOrUpdateAccount({
        handle: cleanHandle,
        name: name || cleanHandle,
        description: description || '',
        tags: tags || [],
        enabled: enabled ?? true,
        includeReplies: includeReplies ?? true,
        includeOriginal: includeOriginal ?? true,
      });

      return [
        `### ✅ 成功保存 X 监听博主配置`,
        `- **博主名称**: **${account.name}**`,
        `- **X 账号**: [@${account.handle}](https://x.com/${account.handle})`,
        `- **监听范围**: ${account.includeReplies ? '📝 原创推文 + 💬 互动回复' : '仅原创推文'}`,
        `- **领域标签**: ${account.tags && account.tags.length > 0 ? account.tags.map((t) => `\`${t}\``).join(' ') : '无'}`,
        `- **博主简介**: ${account.description || '无'}`,
        `- **当前状态**: ${account.enabled ? '🟢 启用中 (自动参与定时轮询)' : '⚪ 已暂停'}`,
      ].join('\n');
    } catch (err: any) {
      return `[管理 X 监听博主失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 3. 即时检查博主最新动态并推送工具
 */
export const xCheckCreatorUpdatesTool = createTool({
  id: 'x_check_creator_updates',
  description:
    '手动即时检查指定或全部 X 博主的最新动态（推文与回复），并自动格式化翻译后推送到钉钉群。当用户说“立刻查一下博主动态”、“检查一下宝玉有没有发新推文”、“同步推特更新”时调用。',
  inputSchema: z.object({
    handle: z.string().optional().describe('可选，指定检查的 X 账号 handle（如 "dotey"），若不传则全量检查所有启用的博主'),
    limit: z.number().optional().default(5).describe('拉取的推文数量，默认 5 条'),
  }),
  outputSchema: z.string().describe('即时同步结果 Markdown 说明'),
  execute: async ({ handle, limit = 5 }) => {
    try {
      if (handle) {
        const cleanHandle = handle.replace(/^@/, '').trim();
        const account = accountManager.getAccount(cleanHandle);
        if (!account) {
          return `⚠️ 未在配置中找到博主 \`@${cleanHandle}\`，建议先调用 \`x_manage_monitored_account\` 添加博主。`;
        }
        const result = await xMonitorService.checkAccount(account, { limit, forcePushAll: true });
        return `✅ **即时同步完成**：已拉取 **${account.name}** (@${account.handle}) 最新 ${result.totalFetched} 条推文与回复，已成功推送到钉钉群！`;
      } else {
        const results = await xMonitorService.checkAllEnabledAccounts({ limit });
        const total = results.reduce((acc, r) => acc + r.pushedCount, 0);
        return `✅ **全量同步完成**：已对 ${results.length} 位已启用的博主进行动态检查，共推送 **${total}** 条新动态到钉钉群！`;
      }
    } catch (err: any) {
      return `[即时同步博主动态失败]: ${err?.message || err}`;
    }
  },
});

export const xMonitorTools = {
  xListMonitoredAccountsTool,
  xManageMonitoredAccountTool,
  xCheckCreatorUpdatesTool,
};
