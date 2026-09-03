/**
 * 联网搜索与网页抓取工具（Tavily/Serper 自动选择 + web_fetch）。
 * 参照 q-code 实现，适配 Mastra 框架标准工具规范。
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import TurndownService from 'turndown';
import { safeFetchUrl } from './safe-fetch.js';

// ── 搜索执行实现 ──────────────────────────────

/** 执行 Tavily 搜索请求 */
async function executeTavilySearch(query: string, maxResults = 5): Promise<string> {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return '[web_search] 未配置 TAVILY_API_KEY，请在 .env 中设置';

  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: maxResults,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return `[web_search] 请求失败: HTTP ${res.status}`;

    const data = (await res.json()) as any;
    const lines: string[] = [];

    if (data.answer) {
      lines.push(`## AI 摘要\n${data.answer}\n`);
    }

    for (const r of data.results || []) {
      lines.push(`### ${r.title}`);
      lines.push(r.url);
      lines.push(r.content || r.snippet || '');
      lines.push('');
    }

    return lines.join('\n') || '没有找到相关结果';
  } catch (err: any) {
    return `[web_search] 搜索异常: ${err?.message || err}`;
  }
}

/** 执行 Serper (Google) 搜索请求 */
async function executeSerperSearch(query: string, maxResults = 5): Promise<string> {
  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) return '[web_search] 未配置 SERPER_API_KEY，请在 .env 中设置';

  try {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ q: query, num: maxResults }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return `[web_search] 请求失败: HTTP ${res.status}`;

    const data = (await res.json()) as any;
    const lines: string[] = [];

    // Knowledge Graph（如果有）
    if (data.knowledgeGraph) {
      const kg = data.knowledgeGraph;
      lines.push(`## ${kg.title}`);
      if (kg.description) lines.push(kg.description);
      lines.push('');
    }

    // Organic Results
    for (const r of (data.organic || []).slice(0, maxResults)) {
      lines.push(`### ${r.title}`);
      lines.push(r.link);
      lines.push(r.snippet || '');
      lines.push('');
    }

    return lines.join('\n') || '没有找到相关结果';
  } catch (err: any) {
    return `[web_search] 搜索异常: ${err?.message || err}`;
  }
}

// ── Tavily 工具 ──────────────────────────────

/** Tavily 实现的 web_search 工具。 */
export const tavilySearchTool = createTool({
  id: 'web_search_tavily',
  description: '搜索互联网获取最新信息。返回相关网页的标题、链接和内容摘要（基于 Tavily 引擎）',
  inputSchema: z.object({
    query: z.string().describe('搜索关键词'),
    max_results: z.number().optional().default(5).describe('返回结果数量，默认 5'),
  }),
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    return await executeTavilySearch(inputData.query, inputData.max_results);
  },
});

// ── Serper 工具 ──────────────────────────────

/** Serper 实现的 web_search 工具（基于 Google 搜索）。 */
export const serperSearchTool = createTool({
  id: 'web_search_serper',
  description: '搜索互联网获取最新信息。返回 Google 搜索结果的标题、链接和摘要（基于 Serper 引擎）',
  inputSchema: z.object({
    query: z.string().describe('搜索关键词'),
    max_results: z.number().optional().default(5).describe('返回结果数量，默认 5'),
  }),
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    return await executeSerperSearch(inputData.query, inputData.max_results);
  },
});

// ── 智能动态选择搜索工具 ──────────────────────────────

/**
 * 默认推荐的 web_search 工具：
 * 根据环境变量优先选用已配置的后端（Tavily 或 Serper），支持动态热切换。
 */
export const webSearchTool = createTool({
  id: 'web_search',
  description: '搜索互联网获取最新信息。返回相关网页的标题、链接和内容摘要（自动适配 Tavily / Serper 引擎）',
  inputSchema: z.object({
    query: z.string().describe('搜索关键词'),
    max_results: z.number().optional().default(5).describe('返回结果数量，默认 5'),
  }),
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    const { query, max_results = 5 } = inputData;
    if (process.env.TAVILY_API_KEY) {
      return await executeTavilySearch(query, max_results);
    }
    if (process.env.SERPER_API_KEY) {
      return await executeSerperSearch(query, max_results);
    }
    return '[web_search] 未配置 TAVILY_API_KEY 或 SERPER_API_KEY，请在 .env 中设置';
  },
});

/** 按环境变量选择可用的 web_search 工具实例。 */
export function pickSearchTool() {
  if (process.env.TAVILY_API_KEY) return tavilySearchTool;
  if (process.env.SERPER_API_KEY) return serperSearchTool;
  return webSearchTool;
}

// ── Web Fetch 工具 ──────────────────────────────

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
});
turndown.remove(['script', 'style', 'nav', 'footer', 'header', 'iframe']);

function htmlToMarkdown(html: string): string {
  return turndown.turndown(html);
}

/** 抓取 URL 并转为 Markdown（经 safe-fetch 校验防 SSRF）。 */
export const webFetchTool = createTool({
  id: 'web_fetch',
  description:
    '抓取指定 URL 的网页内容，转换为 Markdown 格式。搭配 web_search 使用——先搜索拿到链接，再用这个工具读取详细内容',
  inputSchema: z.object({
    url: z.string().describe('完整 URL，必须为 http 或 https 开头的公网地址'),
  }),
  outputSchema: z.string().describe('抓取并转换后的网页 Markdown 内容'),
  execute: async ({ url }) => {
    try {
      const res = await safeFetchUrl(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SuperAgent/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) return `抓取失败: HTTP ${res.status}`;

      const html = await res.text();
      return htmlToMarkdown(html);
    } catch (err: any) {
      return `抓取失败: ${err?.message || err}`;
    }
  },
});
