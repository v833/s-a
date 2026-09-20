import { accountManager } from './account-manager.js';
import { xMonitorService } from './monitor-service.js';

/**
 * 处理 /x 或 /twitter 快捷 Slash 指令
 */
export async function handleXSlashCommand(userQuery: string): Promise<string | null> {
  const trimmed = userQuery.trim();
  if (!trimmed.startsWith('/x') && !trimmed.startsWith('/twitter')) {
    return null;
  }

  // 分解参数: /x add sama "Sam Altman" "OpenAI CEO"
  const rawParts = trimmed.replace(/^\/(x|twitter)\s*/i, '').trim();
  if (!rawParts || rawParts === 'list' || rawParts === 'ls') {
    const accounts = accountManager.getAccounts();
    const lines = [
      `### 📋 X (Twitter) 名人动态监听博主清单 (${accounts.length} 位)`,
      '',
      '| 状态 | 博主名称 | X 账号 (@handle) | 监听范围 | 领域标签 |',
      '| :---: | :--- | :--- | :---: | :--- |',
    ];

    for (const a of accounts) {
      const status = a.enabled ? '🟢 **启用中**' : '⚪ 已暂停';
      const range = a.includeReplies ? '推文 + 回复' : '仅原创推文';
      const tags = a.tags && a.tags.length > 0 ? a.tags.map((t) => `\`${t}\``).join(' ') : '-';
      lines.push(`| ${status} | **${a.name}** | [@${a.handle}](https://x.com/${a.handle}) | ${range} | ${tags} |`);
    }

    lines.push(
      '',
      '> 💡 **快捷指令指引**:',
      '> - **添加博主**: `/x add <handle> <昵称> [简介]` (如 `/x add sama "Sam Altman" "OpenAI CEO"`)',
      '> - **删除博主**: `/x remove <handle>` (如 `/x remove sama`)',
      '> - **启停切换**: `/x toggle <handle>` (如 `/x toggle vista8`)',
      '> - **即时同步**: `/x check [handle]` (如 `/x check dotey`)'
    );

    return lines.join('\n');
  }

  // 匹配子命令
  const match = rawParts.match(/^(\w+)(?:\s+(.*))?$/s);
  if (!match) {
    return getHelpMessage();
  }

  const subCmd = match[1].toLowerCase();
  const rest = (match[2] || '').trim();

  switch (subCmd) {
    case 'add': {
      // 解析 handle 和 昵称/简介 (支持引号或空格分割)
      const tokenRegex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
      const tokens: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = tokenRegex.exec(rest)) !== null) {
        tokens.push(m[1] || m[2] || m[0]);
      }

      if (tokens.length === 0) {
        return '❌ **参数缺失**：请指定 X 用户名 (handle)，例如：`/x add sama "Sam Altman" "OpenAI CEO"`';
      }

      const handle = tokens[0].replace(/^@/, '').trim();
      const name = tokens[1] || handle;
      const description = tokens.slice(2).join(' ') || '';

      const account = accountManager.addOrUpdateAccount({
        handle,
        name,
        description,
        enabled: true,
        includeReplies: true,
        includeOriginal: true,
      });

      return [
        `### ✅ 成功添加/更新 X 监听博主`,
        `- **博主名称**: **${account.name}**`,
        `- **X 平台主页**: [@${account.handle}](https://x.com/${account.handle})`,
        `- **监听范围**: 📝 原创推文 + 💬 互动回复 (已开启自动中英翻译与引用背景提炼)`,
        `- **简介说明**: ${account.description || '无'}`,
        `- **运行状态**: 🟢 已自动加入后台定时轮询任务`,
      ].join('\n');
    }

    case 'rm':
    case 'remove':
    case 'del':
    case 'delete': {
      const handle = rest.replace(/^@/, '').trim();
      if (!handle) {
        return '❌ **参数缺失**：请指定要删除的 X 用户名，例如：`/x remove sama`';
      }

      const account = accountManager.getAccount(handle);
      const ok = accountManager.removeAccount(handle);
      if (ok) {
        return `### 🗑️ 已成功移除博主\n\n已从监听清单中删除博主 **${account ? account.name : handle}** (@${handle})，后续将停止同步该账号动态。`;
      } else {
        return `⚠️ **未找到博主**：监听列表中不存在账号 \`@${handle}\`。可发送 \`/x list\` 查看当前清单。`;
      }
    }

    case 'toggle':
    case 'switch': {
      const handle = rest.replace(/^@/, '').trim();
      if (!handle) {
        return '❌ **参数缺失**：请指定要切换状态的 X 用户名，例如：`/x toggle vista8`';
      }

      const account = accountManager.getAccount(handle);
      if (!account) {
        return `⚠️ **未找到博主**：监听列表中不存在账号 \`@${handle}\`。`;
      }

      const newState = !account.enabled;
      accountManager.toggleAccount(handle, newState);

      return `### 🔄 博主监听状态已变更\n\n博主 **${account.name}** (@${account.handle}) 的监听状态已切换为：**${newState ? '🟢 已启用 (参与定时轮询)' : '⚪ 已暂停 (停止推送)'}**`;
    }

    case 'check':
    case 'sync': {
      const handle = rest.replace(/^@/, '').trim();
      if (handle) {
        const account = accountManager.getAccount(handle);
        if (!account) {
          return `⚠️ **未找到博主**：监听列表中不存在账号 \`@${handle}\`。`;
        }
        const result = await xMonitorService.checkAccount(account, { limit: 5, forcePushAll: true });
        return `### ⚡ 即时检查完成\n\n- **博主**: ${account.name} (@${account.handle})\n- **最新拉取**: ${result.totalFetched} 条动态\n- **推送至钉钉**: ${result.pushedCount} 条`;
      } else {
        const results = await xMonitorService.checkAllEnabledAccounts({ limit: 5 });
        const total = results.reduce((acc, r) => acc + r.pushedCount, 0);
        return `### ⚡ 全量即时同步完成\n\n已对全部启用的 ${results.length} 位博主进行了动态扫描，本次已推送 **${total}** 条新动态至钉钉群。`;
      }
    }

    case 'help':
    default:
      return getHelpMessage();
  }
}

function getHelpMessage(): string {
  return [
    '### 🛠️ X (Twitter) 名人动态监听 Slash 指令说明',
    '',
    '- `/x` 或 `/x list`：查看当前配置的所有博主清单与状态',
    '- `/x add <handle> <昵称> [简介]`：添加或更新监听博主 (如 `/x add sama "Sam Altman" "OpenAI CEO"`)',
    '- `/x remove <handle>`：从监听清单中移除博主 (如 `/x remove sama`)',
    '- `/x toggle <handle>`：开启或暂停指定博主的监听 (如 `/x toggle vista8`)',
    '- `/x check [handle]`：立即触发一次动态检查并推送 (如 `/x check dotey`)',
    '',
    '> 💡 **自然语言支持**：您也可以直接在群里 @机器人 发送自然语言，例如：“*帮我添加监听博主 @sama*” 或 “*查一下现在监听了哪些推特博主*”。',
  ].join('\n');
}
