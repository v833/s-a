/**
 * Treg 集成功能自动化测试脚本
 */
import {
  tregClient,
  tregBalanceTool,
  tregListToolsTool,
  tregSearchCatalogTool,
  tregGetEndpointTool,
  tregCallTool,
} from '../src/mastra/treg/index.js';

async function runTests() {
  console.log('========================================');
  console.log('🚀 开始验证 Treg 工具网关集成能力');
  console.log('========================================\n');

  console.log('1. 测试获取 Treg 可执行文件路径与客户端配置...');
  const bin = tregClient.getBinaryPath();
  console.log(`✅ Treg 可执行文件路径: ${bin}\n`);

  console.log('2. 测试 tregBalanceTool (查询账户余额与近期消费流水)...');
  const balResult = await tregBalanceTool.execute({ limit: 3 } as any);
  console.log(balResult);
  console.log('\n----------------------------------------\n');

  console.log('3. 测试 tregListToolsTool (列出团队已绑定的专属工具)...');
  const listToolsResult = await tregListToolsTool.execute({} as any);
  console.log(listToolsResult);
  console.log('\n----------------------------------------\n');

  console.log('4. 测试 tregSearchCatalogTool (检索 "youtube")...');
  const searchResult = await tregSearchCatalogTool.execute({ query: 'youtube', limit: 3 } as any);
  console.log(searchResult);
  console.log('\n----------------------------------------\n');

  console.log('5. 测试 tregGetEndpointTool (获取 "treg.youtube.search.videos" 规格与单价)...');
  const epResult = await tregGetEndpointTool.execute({ endpoint_id: 'treg.youtube.search.videos' } as any);
  console.log(epResult);
  console.log('\n----------------------------------------\n');

  console.log('6. 测试 tregCallTool (调用已授权的 v2ex 团队私有工具 token 接口)...');
  const callResult = await tregCallTool.execute({
    target: 'v2ex',
    path: 'token',
  } as any);
  console.log('调用结果:', callResult);
  console.log('\n========================================');
  console.log('🎉 所有 Treg 工具测试完成！');
  console.log('========================================');
}

runTests().catch((err) => {
  console.error('❌ 测试执行失败:', err);
  process.exit(1);
});
