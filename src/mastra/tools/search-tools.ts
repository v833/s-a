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
      lines.push(`## 快速摘要 (注意：摘要可能滞后，请核实源网页)\n${data.answer}\n`);
    }

    for (const r of data.results || []) {
      lines.push(`### ${r.title}`);
      lines.push(`链接: ${r.url}`);
      if (r.published_date) {
        lines.push(`发布日期: ${r.published_date}`);
      }
      lines.push(`摘要: ${r.content || r.snippet || '无摘要'}`);
      lines.push('');
    }

    if (lines.length > 0) {
      lines.push('---');
      lines.push('💡【时效性与可靠性核验指引】:');
      lines.push('1. 上方搜索摘要来自网络快照或第三方收录，可能存在过时或滞后信息。');
      lines.push('2. 若问题涉及最新技术版本、API变动、官方文档、政策法规或即时动态，【切勿仅凭摘要草率回答】！必须调用 [web_fetch] 抓取上方最权威的 1~2 个官方/源头链接核查实际最新正文与更新时间。');
      lines.push('3. 最终回复用户时，必须在回复最下方附上【参考出处】，列出引用的源网页完整可点击链接与标题。');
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
      lines.push(`链接: ${r.link}`);
      if (r.date) {
        lines.push(`发布日期: ${r.date}`);
      }
      lines.push(`摘要: ${r.snippet || '无摘要'}`);
      lines.push('');
    }

    if (lines.length > 0) {
      lines.push('---');
      lines.push('💡【时效性与可靠性核验指引】:');
      lines.push('1. 上方搜索摘要来自 Google 历史快照或第三方收录，可能存在过时信息。');
      lines.push('2. 若问题涉及最新技术版本、API变动、官方文档、政策法规或即时动态，【切勿仅凭摘要草率回答】！必须调用 [web_fetch] 抓取上方最权威的 1~2 个官方/源头链接核查实际最新正文与更新时间。');
      lines.push('3. 最终回复用户时，必须在回复最下方附上【参考出处】，列出引用的源网页完整可点击链接与标题。');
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
  description:
    '搜索互联网获取信息线索与网页链接。注意：搜索返回的摘要可能滞后或包含历史过时信息，仅作为线索发现；涉及最新技术版本、API变动、时效性事实等问题时，必须结合 web_fetch 抓取权威官方链接查验数据可靠性与最新状态。',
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

/** 提取网页标题与发布/修改时间元数据，供模型判断时效性与数据可靠性 */
function extractPageMetadata(html: string, res: Response, targetUrl: string): string {
  let title = '';
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    title = titleMatch[1].trim().replace(/\s+/g, ' ');
  }

  // 匹配常见 meta/time 标签中的发布时间与更新时间
  const dateMetaPatterns = [
    /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:published_time["']/i,
    /<meta[^>]+property=["']article:modified_time["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:modified_time["']/i,
    /<meta[^>]+name=["']publishdate["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']pubdate["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+name=["']date["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+itemprop=["']datePublished["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+itemprop=["']dateModified["'][^>]+content=["']([^"']+)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
  ];

  let publishedDate = '';
  for (const pattern of dateMetaPatterns) {
    const match = html.match(pattern);
    if (match && match[1]?.trim()) {
      publishedDate = match[1].trim();
      break;
    }
  }

  const lastModified = res.headers.get('last-modified');

  const metaLines: string[] = ['## 📋 网页时效与可靠性查验报告'];
  if (title) metaLines.push(`- **网页标题**: ${title}`);
  metaLines.push(`- **目标网址**: ${targetUrl}`);
  metaLines.push(`- **HTTP 状态**: ${res.status} OK`);
  if (publishedDate) {
    metaLines.push(`- **页面标注日期**: ${publishedDate} (⚠️ 请据此核对数据是否过时)`);
  } else if (lastModified) {
    metaLines.push(`- **服务器 Last-Modified**: ${lastModified}`);
  } else {
    metaLines.push(`- **页面标注日期**: 未在常见元标签中显式标注 (请直接从下方正文内容中核验时效信息与版本号)`);
  }
  metaLines.push('\n---\n');

  return metaLines.join('\n');
}

const MAX_CONTENT_LENGTH = 12000;

/** 抓取公网 URL 原文并转为 Markdown，提供时效性与真实性查验。 */
export const webFetchTool = createTool({
  id: 'web_fetch',
  description:
    '【权威查验工具】抓取指定公网 URL 的网页原文并生成时效性报告（提取发布日期/修改时间/正文 Markdown）。搭配 web_search 使用：在搜索到链接后，必须调用本工具抓取 1~2 个权威官网或官方文档正文，查验数据是否可靠、是否过时，获取真实一手信息。',
  inputSchema: z.object({
    url: z.string().describe('完整 URL，必须为 http 或 https 开头的公网地址'),
  }),
  outputSchema: z.string().describe('网页时效性查验报告与抓取转换后的 Markdown 正文'),
  execute: async ({ url }) => {
    try {
      const res = await safeFetchUrl(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) return `抓取失败: HTTP ${res.status} ${res.statusText || ''}`.trim();

      const html = await res.text();
      const metaReport = extractPageMetadata(html, res, url);
      let markdown = htmlToMarkdown(html).trim();

      if (markdown.length > MAX_CONTENT_LENGTH) {
        markdown =
          markdown.slice(0, MAX_CONTENT_LENGTH) +
          `\n\n*(正文内容较长，已自动截取前 ${MAX_CONTENT_LENGTH} 字符供时效性核验)*`;
      }

      return `${metaReport}\n${markdown}`;
    } catch (err: any) {
      return `抓取失败: ${err?.message || err}`;
    }
  },
});

// ── DeepSearch 深度研究引擎实现 ──────────────────────────────

interface RawSearchItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

/** 内部基础检索调用，统一返回结构化条目 */
async function rawSearch(query: string, maxResults = 5): Promise<RawSearchItem[]> {
  if (process.env.TAVILY_API_KEY) {
    try {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: process.env.TAVILY_API_KEY,
          query,
          max_results: maxResults,
          include_answer: false,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as any;
      return (data.results || []).map((r: any) => ({
        title: r.title || '无标题',
        url: r.url,
        snippet: r.content || r.snippet || '',
        publishedDate: r.published_date,
      }));
    } catch {
      return [];
    }
  }

  if (process.env.SERPER_API_KEY) {
    try {
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': process.env.SERPER_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: query, num: maxResults }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as any;
      return (data.organic || []).map((r: any) => ({
        title: r.title || '无标题',
        url: r.link,
        snippet: r.snippet || '',
        publishedDate: r.date,
      }));
    } catch {
      return [];
    }
  }

  return [];
}

/** 深度抓取单个目标网页正文并截取关键段落 */
async function deepFetchUrl(url: string, maxLength = 5000): Promise<{ title: string; url: string; date: string; content: string } | null> {
  try {
    const res = await safeFetchUrl(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;

    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim().replace(/\s+/g, ' ') : url;

    // 提取时间信息
    const dateMatch =
      html.match(/<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+property=["']article:modified_time["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
    const date = dateMatch ? dateMatch[1].trim() : res.headers.get('last-modified') || '未标明具体日期';

    let content = htmlToMarkdown(html).trim();
    if (content.length > maxLength) {
      content = content.slice(0, maxLength) + `\n\n*(正文较长，已提取前 ${maxLength} 字符)*`;
    }

    return { title, url, date, content };
  } catch {
    return null;
  }
}

/**
 * 深度搜索与研究工具 (DeepSearch)
 * 自动拆解多维子查询、并发跨源搜索、深度抓取权威页面正文并汇总研报素材。
 */
export const deepSearchTool = createTool({
  id: 'deep_search',
  description:
    '【深度研究工具 (DeepSearch)】面向复杂议题、前沿技术、行业动态或综合方案的高级调研工具。自动拆解多维度子检索、并发多源搜索、智能挑选最权威的源网页全文抓取研读并提取发布时间，返回结构化、时效可靠的深度研究素材，便于输出高质量研报。',
  inputSchema: z.object({
    topic: z.string().describe('需要深度搜索与调研的核心主题或复杂问题'),
    subQueries: z
      .array(z.string())
      .optional()
      .describe('可选：指定需要深入调研的 2~3 个具体子查询/方向。若不提供将自动多角度推演'),
    maxDeepFetch: z
      .number()
      .optional()
      .default(3)
      .describe('最多深度抓取并研读的权威网页数量，默认 3 篇'),
  }),
  outputSchema: z.string().describe('DeepSearch 汇编生成的多维度深度研究素材与权威抓取正文'),
  execute: async ({ topic, subQueries, maxDeepFetch = 3 }) => {
    const currentYear = new Date().getFullYear();

    // 1. 确定多角度子查询
    const queries = (subQueries && subQueries.length > 0)
      ? subQueries.slice(0, 3)
      : [
          `${topic} 最新进展 官方文档 ${currentYear}`,
          `${topic} 核心原理 架构实现`,
          `${topic} 优缺点 最佳实践 方案对比`,
        ];

    console.log(`🔍 [DeepSearch] 正在针对 "${topic}" 展开多维研究，子查询:`, queries);

    // 2. 并发执行多源检索
    const searchResults = await Promise.all(
      queries.map((q) => rawSearch(q, 4))
    );

    // 3. 聚合检索结果并按 URL 去重
    const allItems: RawSearchItem[] = [];
    const seenUrls = new Set<string>();

    for (const resList of searchResults) {
      for (const item of resList) {
        if (!item.url || seenUrls.has(item.url)) continue;
        // 过滤不可读的纯静态资源或登录页
        if (item.url.endsWith('.pdf') || item.url.includes('login') || item.url.includes('signin')) continue;
        seenUrls.add(item.url);
        allItems.push(item);
      }
    }

    if (allItems.length === 0) {
      return `[DeepSearch] 未能通过子查询获取到与 "${topic}" 相关的有效网页线索，请尝试更换关键词。`;
    }

    // 4. 挑选最具价值的前 N 个网页进行深度全文抓取 (Deep Fetch)
    const targetUrls = allItems.slice(0, maxDeepFetch).map((item) => item.url);
    console.log(`📖 [DeepSearch] 正在深度抓取并研读 ${targetUrls.length} 个核心权威网页...`);

    const fetchedPages = await Promise.all(
      targetUrls.map((url) => deepFetchUrl(url))
    );
    const validPages = fetchedPages.filter((p): p is NonNullable<typeof p> => p !== null);

    // 5. 组装结构化深度研报素材
    const reportParts: string[] = [
      `# 🔬 DeepSearch 深度研究素材: "${topic}"`,
      `> 调研发起时间: ${new Date().toLocaleString('zh-CN')} | 综合检索维度数: ${queries.length} | 深度研读页面: ${validPages.length} 篇\n`,
      `## 📑 一、各维度检索线索概览`,
    ];

    queries.forEach((q, idx) => {
      reportParts.push(`### 维度 ${idx + 1}: ${q}`);
      const items = searchResults[idx] || [];
      if (items.length === 0) {
        reportParts.push('- *(此维度未搜出有效条目)*');
      } else {
        items.forEach((it) => {
          const dateTag = it.publishedDate ? ` *(发布: ${it.publishedDate})*` : '';
          reportParts.push(`- **[${it.title}](${it.url})**${dateTag}`);
          if (it.snippet) reportParts.push(`  > ${it.snippet.slice(0, 150)}...`);
        });
      }
      reportParts.push('');
    });

    reportParts.push('## 📖 二、核心权威网页深度研读 (全文提取与时效核验)');
    if (validPages.length === 0) {
      reportParts.push('*(候选网页由于防抓取保护或超时未能完整获取正文，请以上方各维度摘要为参考)*\n');
    } else {
      validPages.forEach((p, idx) => {
        reportParts.push(`### [来源 ${idx + 1}] ${p.title}`);
        reportParts.push(`- **URL**: ${p.url}`);
        reportParts.push(`- **标注发布/修改日期**: ${p.date}`);
        reportParts.push(`- **正文摘录**:\n\n${p.content}\n`);
        reportParts.push('---\n');
      });
    }

    reportParts.push('## 🎯 三、分析与撰写指引');
    reportParts.push('请基于上方多维度的线索与核心网页抓取的真实正文，为用户撰写一份专业、全面、结构严谨的深度研究报告。');
    reportParts.push('要求：');
    reportParts.push('1. **明确结论先行**：给出清晰的 Executive Summary 核心定论。');
    reportParts.push('2. **技术细节与机制剖析**：拆解原理与具体实践，严禁空话套话。');
    reportParts.push('3. **时效性与版本对比**：结合上面核验的发布日期，指出历史方案与最新做法的演进。');
    reportParts.push('4. **权威出处标注**：文末统一附上【参考出处】清单，包含所有参考的权威来源标题、完整可点击 URL 链接与发布时间。');

    return reportParts.join('\n');
  },
});


