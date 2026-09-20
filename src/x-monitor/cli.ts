import { accountManager } from './account-manager.js';
import { xMonitorService } from './monitor-service.js';

async function main() {
  const args = process.argv.slice(2);
  const command = args[0]?.toLowerCase() || 'list';

  switch (command) {
    case 'list':
    case 'ls': {
      const accounts = accountManager.getAccounts();
      console.log(`\n📋 当前已配置的 X 监听博主列表 (${accounts.length} 位):`);
      console.log('='.repeat(90));
      for (const a of accounts) {
        const status = a.enabled ? '🟢 [已启用]' : '⚪ [已停用]';
        const replies = a.includeReplies ? '包含回复' : '不含回复';
        const tags = a.tags && a.tags.length > 0 ? `[${a.tags.join(', ')}]` : '';
        console.log(`${status.padEnd(8)} @${a.handle.padEnd(16)} ${a.name.padEnd(16)} (${replies}) ${tags}`);
        if (a.description) {
          console.log(`         简介: ${a.description}`);
        }
        console.log('-'.repeat(90));
      }
      console.log('\n💡 提示：使用 `pnpm x:manage add <handle> <name>` 可以添加新博主。');
      break;
    }

    case 'add': {
      const handle = args[1];
      const name = args[2] || handle;
      const description = args.slice(3).join(' ');

      if (!handle) {
        console.error('❌ 请提供 X 账号 handle，例如: pnpm x:manage add sama "Sam Altman" "OpenAI CEO"');
        process.exit(1);
      }

      const added = accountManager.addOrUpdateAccount({
        handle,
        name,
        description,
        enabled: true,
        includeReplies: true,
        includeOriginal: true,
      });

      console.log(`✅ 成功添加/更新监听博主: ${added.name} (@${added.handle})`);
      break;
    }

    case 'remove':
    case 'rm': {
      const handle = args[1];
      if (!handle) {
        console.error('❌ 请提供要移除的 X 账号 handle，例如: pnpm x:manage remove vista8');
        process.exit(1);
      }

      const ok = accountManager.removeAccount(handle);
      if (ok) {
        console.log(`✅ 成功移除博主 @${handle}`);
      } else {
        console.log(`⚠️ 未找到博主 @${handle}`);
      }
      break;
    }

    case 'toggle': {
      const handle = args[1];
      if (!handle) {
        console.error('❌ 请提供要切换状态的 X 账号 handle，例如: pnpm x:manage toggle vista8');
        process.exit(1);
      }

      const target = accountManager.getAccount(handle);
      if (!target) {
        console.error(`❌ 未找到博主 @${handle}`);
        process.exit(1);
      }

      const newState = !target.enabled;
      accountManager.toggleAccount(handle, newState);
      console.log(`✅ 博主 ${target.name} (@${target.handle}) 状态已切换为: ${newState ? '🟢 启用' : '⚪ 停用'}`);
      break;
    }

    case 'check': {
      const targetHandle = args[1];
      if (targetHandle) {
        const account = accountManager.getAccount(targetHandle);
        if (!account) {
          console.error(`❌ 未在配置文件中找到博主 @${targetHandle}`);
          process.exit(1);
        }
        console.log(`🔍 正在即时检查博主 ${account.name} (@${account.handle}) 的最新动态...`);
        const result = await xMonitorService.checkAccount(account, { forcePushAll: true, limit: 5 });
        console.log(`✅ 检查完成: 共拉取 ${result.totalFetched} 条推文，已推送 ${result.pushedCount} 条到群。`);
      } else {
        console.log(`🔍 正在即时检查所有已启用的博主动态...`);
        const results = await xMonitorService.checkAllEnabledAccounts({ limit: 5 });
        const total = results.reduce((acc, r) => acc + r.pushedCount, 0);
        console.log(`\n🎉 全量检查完成，本次共推送 ${total} 条新动态到群。`);
      }
      break;
    }

    default:
      console.log(`
使用说明:
  pnpm x:manage list                 查看当前配置的所有博主
  pnpm x:manage add <handle> <name>  添加新博主
  pnpm x:manage remove <handle>      移除博主
  pnpm x:manage toggle <handle>      启用 / 禁用指定博主
  pnpm x:manage check [handle]       即时检查一次动态并推送
`);
  }
}

main().catch((err) => {
  console.error('CLI Error:', err);
  process.exit(1);
});
