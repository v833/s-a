/**
 * Treg Mastra Tools 工具集
 * 包含：
 * 1. tregSearchCatalogTool: 检索 Treg 2,800+ 外部端点目录
 * 2. tregGetEndpointTool: 获取指定端点参数规范与单价
 * 3. tregCallTool: 调用目录端点或团队私有工具
 * 4. tregBalanceTool: 查询 Treg 账户余额与消费记录
 * 5. tregListToolsTool: 列出团队已注册的工具与已授权服务
 */

import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { tregClient } from './client.js';

/**
 * 1. 搜索 Treg 工具目录
 */
export const tregSearchCatalogTool = createTool({
  id: 'treg_search_catalog',
  description:
    '在 Treg 全球工具目录中检索 2,800+ 外部数据/API 端点。适用于根据任务需求（如 YouTube 数据/频道分析、Reddit 帖子/热榜、TikTok 用户画像、X/Twitter 讨论、Google Search Console/GA4 指标、SEO 反链/关键词、Exa 语义搜索等）寻找适合调用的端点。',
  inputSchema: z.object({
    query: z.string().describe('检索关键词或任务意图，例如: "youtube channel", "reddit posts", "backlinks", "google search console"'),
    limit: z.number().optional().default(8).describe('返回的最大端点数量，默认 8 条，最大 20 条'),
  }),
  outputSchema: z.string().describe('Treg 目录检索结果 Markdown 格式'),
  execute: async ({ query, limit = 8 }) => {
    try {
      const data = await tregClient.searchCatalog(query, { limit: Math.min(20, Math.max(1, limit)) });
      if (!data.results || data.results.length === 0) {
        return `🔍 Treg 工具目录中未找到与【${query}】相关的端点。\n> 提示：可以尝试更通用的英文关键词搜索（如 "youtube", "reddit", "seo", "backlinks", "serp"）。`;
      }

      const lines = [
        `### 🛠️ Treg 工具目录检索结果：【${query}】 (共匹配 ${data.total} 个端点，展示前 ${data.results.length} 个)`,
        '',
      ];

      for (let i = 0; i < data.results.length; i++) {
        const item = data.results[i];
        const costStr = item.cost?.usd !== undefined
          ? `$${item.cost.usd.toFixed(4)} / 次`
          : (item.cost?.value !== undefined ? `${item.cost.value} ${item.cost.currency || 'USD'} / 次` : '计费待查');
        const platform = item.platform_label || item.platform || item.provider_display || item.provider || 'API';
        const method = item.method || 'GET';

        lines.push(`#### ${i + 1}. \`${item.id}\``);
        lines.push(`- **名称/功能**: ${item.name}`);
        if (item.summary) {
          lines.push(`- **简要说明**: ${item.summary}`);
        }
        lines.push(`- **平台/来源**: \`${platform}\` | **请求方式**: \`${method}\` | **单价**: \`${costStr}\``);
        if (item.call_template) {
          lines.push(`- **调用示例**: \`${item.call_template}\``);
        }
        lines.push('');
      }

      if (data.hints && data.hints.length > 0) {
        lines.push('> 💡 **使用建议**:');
        for (const hint of data.hints.slice(0, 3)) {
          lines.push(`> - ${hint}`);
        }
      }

      lines.push('\n> 📖 提示：可以使用 `treg_get_endpoint` 查看具体端点的入参字段与完整规范，或直接使用 `treg_call` 发起调用。');
      return lines.join('\n');
    } catch (err: any) {
      return `[Treg 目录搜索失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 2. 获取指定端点详情与计费规范
 */
export const tregGetEndpointTool = createTool({
  id: 'treg_get_endpoint',
  description:
    '获取指定 Treg 目录端点的详细规格、输入参数规范 (Query/Body)、计费单价 (USD) 与调用模板。在调用收费端点前建议先查验单价与参数格式。',
  inputSchema: z.object({
    endpoint_id: z.string().describe('端点唯一 ID，例如: "scrapecreators.reddit.search.posts" 或 "treg.youtube.search.videos"'),
  }),
  outputSchema: z.string().describe('端点详细规格与计费说明 Markdown 格式'),
  execute: async ({ endpoint_id }) => {
    try {
      const data = await tregClient.getEndpoint(endpoint_id);
      const ep = data.endpoint || data;

      const lines = [
        `### 📋 Treg 端点详情｜\`${ep.id || endpoint_id}\``,
        '',
        `- **功能名称**: ${ep.name || '未命名'}`,
        `- **功能描述**: ${ep.summary || ep.capability_description || '无'}`,
        `- **请求方法**: \`${ep.method || 'GET'}\``,
        `- **接口路径**: \`${ep.path || '/'}\``,
        `- **提供商**: \`${ep.provider_display || ep.provider || 'treg'}\``,
      ];

      if (ep.cost) {
        const costUsd = ep.cost.usd !== undefined ? `$${ep.cost.usd.toFixed(4)}` : `${ep.cost.value} ${ep.cost.currency}`;
        lines.push(`- **调用单价**: \`${costUsd} / ${ep.cost.unit || 'call'}\`${ep.cost.note ? ` (${ep.cost.note})` : ''}`);
      }

      if (ep.observed) {
        const okRate = ep.observed.ok_rate !== undefined ? `${(ep.observed.ok_rate * 100).toFixed(1)}%` : '暂无统计';
        const p50 = ep.observed.p50_ms ? `${ep.observed.p50_ms}ms` : '未知';
        lines.push(`- **历史可靠性**: 成功率 \`${okRate}\` | 响应耗时中位数 P50 \`${p50}\` (样本数: ${ep.observed.samples || 0})`);
      }

      if (ep.input?.queryParams && Object.keys(ep.input.queryParams).length > 0) {
        lines.push('', '#### 🔍 Query 参数列表:');
        lines.push('| 参数名 | 类型 | 必填 | 说明 | 示例 |');
        lines.push('| :--- | :--- | :--- | :--- | :--- |');
        for (const [name, meta] of Object.entries(ep.input.queryParams)) {
          const req = meta.required ? '✅ 必填' : '可选';
          const example = meta.example !== undefined ? `\`${meta.example}\`` : '-';
          lines.push(`| \`${name}\` | \`${meta.type || 'string'}\` | ${req} | ${meta.note || '-'} | ${example} |`);
        }
      }

      if (ep.input?.body && Object.keys(ep.input.body).length > 0) {
        lines.push('', '#### 📦 Body 参数列表:');
        lines.push('| 字段名 | 类型 | 必填 | 说明 | 示例 |');
        lines.push('| :--- | :--- | :--- | :--- | :--- |');
        for (const [name, meta] of Object.entries(ep.input.body)) {
          const req = meta.required ? '✅ 必填' : '可选';
          const example = meta.example !== undefined ? `\`${meta.example}\`` : '-';
          lines.push(`| \`${name}\` | \`${meta.type || 'string'}\` | ${req} | ${meta.note || '-'} | ${example} |`);
        }
      }

      if (ep.call_template || data.call_template) {
        lines.push('', '#### 💻 CLI 调用模板:', `\`\`\`bash\n${ep.call_template || data.call_template}\n\`\`\``);
      }

      if (data.related_capabilities && data.related_capabilities.length > 0) {
        lines.push('', '#### 🔗 相关推荐端点:');
        for (const rel of data.related_capabilities) {
          lines.push(`- \`${rel.endpoint_id}\`: ${rel.does} (${rel.capability})`);
        }
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[获取 Treg 端点规格失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 3. 调用 Treg 目录端点或团队私有工具
 */
export const tregCallTool = createTool({
  id: 'treg_call',
  description:
    '调用 Treg 目录端点或团队已绑定的私有工具（如 google-search-console、youtube、google-analytics、x、v2ex 等）。系统将在服务端自动注入对应凭证并代理转发请求。',
  inputSchema: z.object({
    target: z
      .string()
      .describe('端点 ID 或团队工具名称，例如: "scrapecreators.reddit.search.posts" 或 "youtube" 或 "google-search-console"'),
    path: z
      .string()
      .optional()
      .describe('接口子路径（主要针对团队私有工具，如 "/webmasters/v3/sites" 或 "/youtube/v3/channels"）'),
    method: z
      .enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH'])
      .optional()
      .default('GET')
      .describe('HTTP 请求方法，默认 GET'),
    query_params: z
      .record(z.string(), z.any())
      .optional()
      .describe('URL Query 查询参数对象，如 { "query": "ai", "sort": "relevance" }'),
    data: z
      .union([z.string(), z.record(z.string(), z.any())])
      .optional()
      .describe('POST/PUT 请求 Body 内容（对象或 JSON 字符串）'),
    headers: z
      .record(z.string(), z.string())
      .optional()
      .describe('自定义附加 HTTP 请求头'),
  }),
  outputSchema: z.string().describe('调用返回结果数据'),
  execute: async ({ target, path, method = 'GET', query_params, data, headers }) => {
    try {
      const res = await tregClient.call(target, {
        path,
        method,
        queryParams: query_params,
        data,
        headers,
      });

      if (res === null || res === undefined) {
        return '调用成功，上游接口返回空数据。';
      }

      if (typeof res === 'string') {
        return res.length > 5000 ? `${res.slice(0, 5000)}\n\n...(内容过长已截断)` : res;
      }

      const str = JSON.stringify(res, null, 2);
      if (str.length > 8000) {
        return `${str.slice(0, 8000)}\n\n...(数据量较大已截断，请按需指定具体字段或参数过滤)`;
      }

      return str;
    } catch (err: any) {
      return `[Treg 调用失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 4. 查询 Treg 账户余额与消费记录
 */
export const tregBalanceTool = createTool({
  id: 'treg_balance',
  description: '查询 Treg 组织账户余额 (USD)、赠送可用额度以及近期 API 调用的扣费明细流水。',
  inputSchema: z.object({
    limit: z.number().optional().default(6).describe('展示近期扣费记录条数，默认 6 条'),
  }),
  outputSchema: z.string().describe('Treg 账户余额与账单流水 Markdown 格式'),
  execute: async ({ limit = 6 }) => {
    try {
      const bal = await tregClient.getBalance();
      const usd = bal.balance_usd !== undefined ? `$${bal.balance_usd.toFixed(4)}` : '未知';
      const micro = bal.balance_micro !== undefined ? `${bal.balance_micro} micro-USD` : '';
      const promo = bal.promo_grant_micro ? `$${(bal.promo_grant_micro / 1000000).toFixed(2)}` : '无';

      const lines = [
        `### 💳 Treg 组织账户资产与余额`,
        '',
        `- **可用余额**: **${usd}** ${micro ? `(${micro})` : ''}`,
        `- **赠送额度**: ${promo}`,
        `- **活跃组织 ID**: \`${bal.org_id || '当前默认组织'}\``,
        '',
      ];

      if (bal.entries && bal.entries.length > 0) {
        const displayEntries = bal.entries.slice(0, Math.min(20, Math.max(1, limit)));
        lines.push(`#### 🧾 近期消费明细 (最近 ${displayEntries.length} 条):`);
        lines.push('| 时间 | 类型 | 金额 (USD) | 调用端点 / 说明 |');
        lines.push('| :--- | :--- | :--- | :--- |');

        for (const entry of displayEntries) {
          const time = entry.created_at ? entry.created_at.replace('T', ' ').slice(0, 19) : '-';
          const amt = entry.amount_usd !== undefined ? (entry.amount_usd >= 0 ? `+$${entry.amount_usd.toFixed(4)}` : `-$${Math.abs(entry.amount_usd).toFixed(4)}`) : `${entry.amount_micro} micro`;
          const target = entry.endpoint_id || entry.meta?.endpoint_id || entry.kind || '-';
          lines.push(`| ${time} | \`${entry.kind}\` | \`${amt}\` | \`${target}\` |`);
        }
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[查询 Treg 余额失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 5. 列出团队已绑定的私有工具与授权凭证
 */
export const tregListToolsTool = createTool({
  id: 'treg_list_tools',
  description: '列出当前团队在 Treg 组织中已注册/已绑定的私有工具列表（如 YouTube、Google Search Console、Google Analytics、X/Twitter、V2EX 等）及绑定的凭证类型。',
  inputSchema: z.object({}),
  outputSchema: z.string().describe('团队已绑定工具与凭证列表 Markdown 格式'),
  execute: async () => {
    try {
      const [tools, secrets] = await Promise.all([
        tregClient.listTools().catch(() => []),
        tregClient.listSecrets().catch(() => []),
      ]);

      const lines = [
        `### 🧰 当前团队已绑定的 Treg 专属工具 (${tools.length} 个)`,
        '',
      ];

      if (tools.length === 0) {
        lines.push('当前组织暂未注册私有工具。');
      } else {
        lines.push('| 工具标识 | 服务基础地址 (Base URL) | 凭证绑定方式 | 可调用示例 |');
        lines.push('| :--- | :--- | :--- | :--- |');
        for (const tool of tools) {
          const bindingType = tool.bindings?.map((b) => `${b.injector || 'env'}(${b.name || 'Auth'})`).join(', ') || '未绑定';
          const example = tool.examples && tool.examples[0]
            ? `\`${tool.examples[0].method || 'GET'} ${tool.examples[0].path || '/'}\``
            : `\`treg call ${tool.name}\``;
          lines.push(`| **${tool.name}** | \`${tool.base_url}\` | \`${bindingType}\` | ${example} |`);
        }
      }

      if (secrets.length > 0) {
        lines.push('', `#### 🔑 已配置的团队密钥凭证 (${secrets.length} 个):`);
        for (const sec of secrets) {
          lines.push(`- **${sec.name}** (类型: \`${sec.kind}\` | 所有者: \`${sec.owner || '组织成员'}\`)`);
        }
      }

      lines.push('\n> 💡 提示：对于上述已授权绑定的团队私有工具，可通过 `treg_call` 直接调用，凭证由 Treg 服务端安全注入且不计目录调用费。');
      return lines.join('\n');
    } catch (err: any) {
      return `[获取 Treg 团队工具列表失败]: ${err?.message || err}`;
    }
  },
});

export const tregTools = {
  tregSearchCatalogTool,
  tregGetEndpointTool,
  tregCallTool,
  tregBalanceTool,
  tregListToolsTool,
};
