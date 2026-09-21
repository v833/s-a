/**
 * 联网搜索与网页抓取工具（Tavily/Serper 自动选择 + web_fetch）。
 * 参照 q-code 实现，适配 Mastra 框架标准工具规范。
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import TurndownService from 'turndown';
import { safeFetchUrl } from './safe-fetch.js';
import { rerankCandidates, RERANK_CONFIG } from '../typesafe/index.js';

// ── 搜索配置与时效性辅助 ──────────────────────────────

export interface SearchOptions {
  query: string;
  maxResults?: number;
  timeRange?: 'day' | 'week' | 'month' | 'year';
  topic?: 'general' | 'news';
  searchDepth?: 'basic' | 'advanced';
  days?: number;
}

/** 智能推断搜索时效性与主题类型（纯基于相对时间词汇，绝不硬编码年份） */
function inferSearchTimeAndTopic(
  query: string,
  userTimeRange?: 'day' | 'week' | 'month' | 'year',
  userTopic?: 'general' | 'news',
  userDays?: number
): { timeRange?: 'day' | 'week' | 'month' | 'year'; topic: 'general' | 'news'; days?: number } {
  if (userTimeRange || userTopic || userDays) {
    return { timeRange: userTimeRange, topic: userTopic || 'general', days: userDays };
  }

  const q = query.toLowerCase();
  let timeRange: 'day' | 'week' | 'month' | 'year' | undefined;
  let topic: 'general' | 'news' = 'general';
  let days: number | undefined;

  // 1. 24~48 小时极速时效词（今日、昨天、实时、突发等）
  if (/(今天|今日|明天|昨日|昨天|刚刚|实时|最新消息|突发|今日热点|几点|today|yesterday|breaking)/i.test(q)) {
    timeRange = 'day';
    topic = 'news';
    days = 2;
  }
  // 2. 7 天级周度时效词（本周、最近几天、降价、官宣、发布会等）
  else if (/(本周|这周|最近几天|近几日|近一周|近七天|this week|recent days|降价|发布会|官宣|大降价|调价)/i.test(q)) {
    timeRange = 'week';
    topic = 'news';
    days = 7;
  }
  // 3. 30 天级月度时效词（最新、近期、近况、当前现状、最新版本、更新等）
  else if (
    /(最新|近期|近况|最近|这个月|本月|当前|现状|更新|最新版本|升级|发布|上线|财报|价格|收费|最新进展|latest|recent|new|release|pricing|changelog)/i.test(
      q
    )
  ) {
    timeRange = 'month';
    days = 30;
  }
  // 4. 年度级时效词（今年、今年度、趋势、排行榜、评测、对比等）
  else if (/(今年|今年度|趋势|排行榜|评测|对比|调研)/i.test(q)) {
    timeRange = 'year';
    days = 365;
  }

  // 5. 新闻与资讯类词汇自动定向到 news 主题
  if (/(新闻|资讯|快讯|通报|报道|news|announcement)/i.test(q)) {
    topic = 'news';
  }

  return { timeRange, topic, days };
}

/** 格式化网页发布日期标签 */
function formatPublishDateTag(dateStr?: string): string {
  if (!dateStr) return '*(发布时间未在摘要中显式标注，请结合 web_fetch 正文核实)*';
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) {
    return `发布日期: ${dateStr}`;
  }
  const now = new Date();
  const diffMs = now.getTime() - parsed.getTime();
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);
  const formattedDate = parsed.toISOString().split('T')[0];

  if (diffHours < 0) {
    return `发布日期: ${formattedDate} (${dateStr})`;
  } else if (diffHours <= 24) {
    return `发布日期: ${formattedDate} 🔥 [今日最新 / 约 ${diffHours} 小时前]`;
  } else if (diffDays <= 7) {
    return `发布日期: ${formattedDate} ⚡ [本周最新 / 约 ${diffDays} 天前]`;
  } else if (diffDays <= 30) {
    return `发布日期: ${formattedDate} 🕒 [本月近期 / 约 ${diffDays} 天前]`;
  } else if (diffDays <= 365) {
    return `发布日期: ${formattedDate} [一年内发布]`;
  } else {
    const yearsAgo = (diffDays / 365).toFixed(1);
    return `发布日期: ${formattedDate} ⚠️ [历史旧文 / 约 ${yearsAgo} 年前，注意信息可能已过时/已变更]`;
  }
}

// ── 搜索执行实现 ──────────────────────────────

/** 执行 Tavily 搜索请求（支持高级时效性过滤与参数控制） */
async function executeTavilySearch(options: any): Promise<string> {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return '[web_search] 未配置 TAVILY_API_KEY，请在 .env 中设置';

  const query = options.query;
  const maxResults = options.max_results ?? options.maxResults ?? 5;
  const searchDepth = options.search_depth ?? options.searchDepth ?? 'advanced';
  const rawTimeRange = options.time_range ?? options.timeRange;
  const rawTopic = options.topic;
  const rawDays = options.days;

  const { timeRange, topic, days } = inferSearchTimeAndTopic(query, rawTimeRange, rawTopic, rawDays);

  const requestBody: any = {
    api_key: apiKey,
    query,
    max_results: maxResults,
    include_answer: true,
    search_depth: searchDepth,
    topic: topic === 'news' ? 'news' : 'general',
  };

  if (timeRange) {
    requestBody.time_range = timeRange;
  }
  if (days && days > 0) {
    requestBody.days = days;
  }

  console.log(
    `🌐 [Tavily Search] Query: "${query}" | Topic: ${requestBody.topic} | TimeRange: ${timeRange || 'none'} | Days: ${days || 'auto'} | Depth: ${searchDepth}`
  );

  try {
    let res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });

    let data = res.ok ? ((await res.json()) as any) : null;

    // 容错与时效退火策略：如果严格时间范围 (day/week) 或 news 检索结果为 0，自动降级为 month/general 重新检索一次，防止零结果
    if (!data || !data.results || data.results.length === 0) {
      if (timeRange === 'day' || timeRange === 'week' || topic === 'news') {
        console.log(`🔄 [Tavily Search] 严格时效/新闻无结果，自动扩大检索窗口为 month 重试...`);
        const fallbackBody = {
          ...requestBody,
          topic: 'general',
          time_range: 'month',
          days: 30,
        };
        const fallbackRes = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackBody),
          signal: AbortSignal.timeout(15000),
        });
        if (fallbackRes.ok) {
          data = (await fallbackRes.json()) as any;
        }
      }
    }

    if (!data || !data.results || data.results.length === 0) {
      return `[web_search] 未找到与 "${query}" 相关的网页结果。建议精简搜索词或放宽时间限制。`;
    }

    const lines: string[] = [];

    if (data.answer) {
      lines.push(
        `## 💡 快速聚合摘要 (注意：摘要可能包含历史快照，请务必以正文一手查验为准)\n${data.answer}\n`
      );
    }

    lines.push(`## 🔍 检索结果列表 (按相关性重排)\n`);

    // 排序：有明确近期发布日期的优先靠前 (作为 TypeSafe 评分候选池的初始顺序)
    const sortedResults = [...(data.results || [])].sort((a: any, b: any) => {
      const dateA = a.published_date ? new Date(a.published_date).getTime() : 0;
      const dateB = b.published_date ? new Date(b.published_date).getTime() : 0;
      return dateB - dateA;
    });

    // TypeSafe 相关性重排 (失败保持原顺序, 不阻塞搜索)
    const rerankInput = sortedResults.map((r: any) => ({
      title: r.title || '无标题',
      url: r.url,
      snippet: r.content || r.snippet || '',
      publishedDate: r.published_date,
    }));
    const reranked = await rerankCandidates(query, rerankInput, {
      minScore: RERANK_CONFIG.MIN_SCORE,
      keepFloor: 3,
    });
    const rankedResults = reranked.items;

    for (let i = 0; i < rankedResults.length; i++) {
      const r = rankedResults[i];
      const dateTag = formatPublishDateTag(r.publishedDate);
      lines.push(`### [${i + 1}] ${r.title}`);
      lines.push(`- **链接**: ${r.url}`);
      lines.push(`- **${dateTag}**`);
      lines.push(`- **摘要**: ${r.snippet || '无摘要'}`);
      lines.push('');
    }

    lines.push('---');
    lines.push('💡【时效性与可靠性核验指引】:');
    lines.push('1. **审查发布日期**：优先采信最新近期的官方公告与权威报道。');
    lines.push('2. **严防历史旧文误导**：若结果带有 `⚠️ [历史旧文]` 标识或发布于数年前，切勿将其当作最新动态。若近期未搜到官方信息，应如实告知。');
    lines.push('3. **权威一手查验 [web_fetch]**：对于最新版本、API 改动、官方定价或政策，可调用 [web_fetch] 抓取上方权威链接正文核验。');
    lines.push('4. **必须附带参考出处**：最终回复用户时，文末附上【参考出处】模块及可点击的 Markdown 链接。');

    return lines.join('\n');
  } catch (err: any) {
    return `[web_search] 搜索异常: ${err?.message || err}`;
  }
}

/** 执行 Serper (Google) 搜索请求（支持 Google News 与 TBS 时效过滤） */
async function executeSerperSearch(options: any): Promise<string> {
  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) return '[web_search] 未配置 SERPER_API_KEY，请在 .env 中设置';

  const query = options.query;
  const maxResults = options.max_results ?? options.maxResults ?? 5;
  const rawTimeRange = options.time_range ?? options.timeRange;
  const rawTopic = options.topic;
  const rawDays = options.days;
  const { timeRange, topic } = inferSearchTimeAndTopic(query, rawTimeRange, rawTopic, rawDays);

  const isChinese = /[\u4e00-\u9fa5]/.test(query);
  const gl = isChinese ? 'cn' : 'us';
  const hl = isChinese ? 'zh-cn' : 'en';

  // 映射 timeRange 到 Google tbs 参数
  let tbs: string | undefined;
  if (timeRange === 'day') tbs = 'qdr:d';
  else if (timeRange === 'week') tbs = 'qdr:w';
  else if (timeRange === 'month') tbs = 'qdr:m';
  else if (timeRange === 'year') tbs = 'qdr:y';

  const endpoint = topic === 'news' ? 'https://google.serper.dev/news' : 'https://google.serper.dev/search';

  const requestBody: any = {
    q: query,
    num: maxResults,
    gl,
    hl,
  };
  if (tbs && topic !== 'news') {
    requestBody.tbs = tbs;
  }

  console.log(
    `🌐 [Serper Search] Endpoint: ${endpoint} | Query: "${query}" | TBS: ${tbs || 'none'} | Lang: ${hl}`
  );

  try {
    let res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });

    let data = res.ok ? ((await res.json()) as any) : null;

    // 宽泛重试退火：若严格过滤无结果，退回通用搜索
    if (!data || ((!data.organic || data.organic.length === 0) && (!data.news || data.news.length === 0))) {
      if (tbs || topic === 'news') {
        console.log(`🔄 [Serper Search] 严格检索无结果，尝试放宽为通用搜索重试...`);
        const fallbackRes = await fetch('https://google.serper.dev/search', {
          method: 'POST',
          headers: {
            'X-API-KEY': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ q: query, num: maxResults, gl, hl }),
          signal: AbortSignal.timeout(15000),
        });
        if (fallbackRes.ok) {
          data = (await fallbackRes.json()) as any;
        }
      }
    }

    if (!data) return `[web_search] 请求失败: HTTP ${res.status}`;

    const lines: string[] = [];

    // Knowledge Graph（如果有）
    if (data.knowledgeGraph) {
      const kg = data.knowledgeGraph;
      lines.push(`## 📌 ${kg.title}`);
      if (kg.description) lines.push(kg.description);
      lines.push('');
    }

    const items = data.news || data.organic || [];
    if (items.length === 0) {
      return `[web_search] 未找到与 "${query}" 相关的 Google 搜索结果。`;
    }

    lines.push(`## 🔍 Google 检索结果列表 (按时效性与关联度排序)\n`);

    for (let i = 0; i < items.length; i++) {
      const r = items[i];
      const link = r.link;
      const title = r.title || '无标题';
      const dateStr = r.date;
      const dateTag = formatPublishDateTag(dateStr);

      lines.push(`### [${i + 1}] ${title}`);
      lines.push(`- **链接**: ${link}`);
      lines.push(`- **${dateTag}**`);
      if (r.source) lines.push(`- **来源**: ${r.source}`);
      lines.push(`- **摘要**: ${r.snippet || '无摘要'}`);
      lines.push('');
    }

    lines.push('---');
    lines.push('💡【时效性与可靠性核验指引】:');
    lines.push('1. **审查发布日期**：优先采信最新近期的官方公告与权威报道。');
    lines.push(
      '2. **严防历史旧文误导**：若结果带有 `⚠️ [历史旧文]` 标识或发布于数年前，切勿将其当作最新动态。若近期未搜到官方信息，应如实告知。'
    );
    lines.push('3. **权威一手查验 [web_fetch]**：对于最新版本、API 改动、官方定价或政策，可调用 [web_fetch] 抓取上方权威链接正文核验。');
    lines.push('4. **必须附带参考出处**：最终回复用户时，文末附上【参考出处】模块及可点击的 Markdown 链接。');

    return lines.join('\n');
  } catch (err: any) {
    return `[web_search] 搜索异常: ${err?.message || err}`;
  }
}

const searchInputSchema = z.object({
  query: z.string().describe('搜索关键词'),
  time_range: z
    .enum(['day', 'week', 'month', 'year'])
    .optional()
    .describe('可选：时间范围过滤（day=最近24小时，week=最近一周，month=最近一月，year=最近一年）。时效性提问建议指定。'),
  topic: z
    .enum(['general', 'news'])
    .optional()
    .describe('可选：搜索主题类型（news=强时效新闻与时事资讯；general=通用综合网页）'),
  search_depth: z
    .enum(['basic', 'advanced'])
    .optional()
    .default('advanced')
    .describe('搜索深度：advanced=深度检索（推荐），basic=轻量检索'),
  days: z.number().optional().describe('可选：限定最近 N 天内的结果（如 1, 3, 7, 30, 90, 365）'),
  max_results: z.number().optional().default(5).describe('返回结果数量，默认 5'),
});

// ── Tavily 工具 ──────────────────────────────

/** Tavily 实现的 web_search 工具。 */
export const tavilySearchTool = createTool({
  id: 'web_search_tavily',
  description: '搜索互联网获取最新信息。支持时间范围过滤（day/week/month/year）与新闻主题定向（基于 Tavily 引擎）',
  inputSchema: searchInputSchema,
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    return await executeTavilySearch(inputData as any);
  },
});

// ── Serper 工具 ──────────────────────────────

/** Serper 实现的 web_search 工具（基于 Google 搜索）。 */
export const serperSearchTool = createTool({
  id: 'web_search_serper',
  description: '搜索互联网获取最新信息。支持 Google News 与 TBS 时效过滤（基于 Serper 引擎）',
  inputSchema: searchInputSchema,
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    return await executeSerperSearch(inputData as any);
  },
});

// ── 智能动态选择搜索工具 ──────────────────────────────

/**
 * 默认推荐的 web_search 工具：
 * 根据环境变量优先选用已配置的后端（Tavily 或 Serper），支持动态热切换与智能时效性过滤。
 */
export const webSearchTool = createTool({
  id: 'web_search',
  description:
    '【全网即时检索工具】搜索互联网获取最新权威信息线索与网页链接。支持时间范围过滤 (time_range: day/week/month/year) 与主题定向 (topic: news/general)。注意：搜索返回的摘要仅作为线索发现，请务必核对【发布日期】；涉及最新技术版本、API变动、官方定价/降价、政策时效事实时，必须结合 web_fetch 抓取权威官方链接查验真实最新状态。',
  inputSchema: searchInputSchema,
  outputSchema: z.string().describe('搜索结果 Markdown 格式文本'),
  execute: async (inputData) => {
    if (process.env.TAVILY_API_KEY) {
      return await executeTavilySearch(inputData as any);
    }
    if (process.env.SERPER_API_KEY) {
      return await executeSerperSearch(inputData as any);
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

      if (!res.ok) {
        const isAntiBot = res.status === 403 || res.status === 429 || res.status === 503;
        const tip = isAntiBot
          ? `\n> 💡 提示：该页面可能启用了反爬虫防护或频控拦截 (HTTP ${res.status})。建议使用 Treg 工具网关 (如 treg_call 调用 diffbot.x.extract-analyze 或对应平台专有端点) 尝试突破反爬虫限制获取内容。`
          : '';
        return `抓取失败: HTTP ${res.status} ${res.statusText || ''}${tip}`.trim();
      }

      const html = await res.text();
      const isBlocked =
        html.includes('Just a moment...') ||
        (html.includes('Cloudflare') && html.includes('challenge')) ||
        html.includes('Access Denied') ||
        html.includes('Shield Blocked');
      const metaReport = extractPageMetadata(html, res, url);
      let markdown = htmlToMarkdown(html).trim();

      if (isBlocked && markdown.length < 300) {
        return `${metaReport}\n⚠️ 检测到目标网页包含反爬虫质询或盾牌拦截页面 (Cloudflare/Access Denied)。\n> 💡 建议方案：可调用 Treg 工具网关 (如 treg_call 配合 diffbot.x.extract-analyze 或对应平台专有端点) 绕过反爬虫防护获取正文。`;
      }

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

/** 内部基础检索调用，统一返回结构化条目（支持时效过滤与深度模式） */
async function rawSearch(
  query: string,
  maxResults = 5,
  timeRange: 'day' | 'week' | 'month' | 'year' | 'all' = 'year'
): Promise<RawSearchItem[]> {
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
          search_depth: 'advanced',
          time_range: timeRange === 'all' ? undefined : timeRange,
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
      const isChinese = /[\u4e00-\u9fa5]/.test(query);
      const tbs = timeRange === 'month' ? 'qdr:m' : timeRange === 'year' ? 'qdr:y' : undefined;
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': process.env.SERPER_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: query,
          num: maxResults,
          gl: isChinese ? 'cn' : 'us',
          hl: isChinese ? 'zh-cn' : 'en',
          ...(tbs ? { tbs } : {}),
        }),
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
async function deepFetchUrl(
  url: string,
  maxLength = 5000
): Promise<{ title: string; url: string; date: string; content: string } | null> {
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
    time_range: z
      .enum(['week', 'month', 'year', 'all'])
      .optional()
      .default('year')
      .describe('深度调研的时间跨度范围：week=近一周，month=近一月，year=近一年（默认），all=全量历史'),
    maxDeepFetch: z
      .number()
      .optional()
      .default(3)
      .describe('最多深度抓取并研读的权威网页数量，默认 3 篇'),
  }),
  outputSchema: z.string().describe('DeepSearch 汇编生成的多维度深度研究素材与权威抓取正文'),
  execute: async ({ topic, subQueries, time_range = 'year', maxDeepFetch = 3 }) => {
    const currentYear = new Date().getFullYear();

    // 1. 确定多角度子查询（主动嵌入当前年份与最新维度，防止搜到历史老方案）
    const queries =
      subQueries && subQueries.length > 0
        ? subQueries.slice(0, 3)
        : [
            `${topic} 最新进展 官方公告 ${currentYear}年`,
            `${topic} 核心原理 架构实现 最佳实践`,
            `${topic} 最新现状 方案对比 优缺点 ${currentYear}`,
          ];

    console.log(
      `🔍 [DeepSearch] 正在针对 "${topic}" 展开多维研究 (时间范围: ${time_range})，子查询:`,
      queries
    );

    // 2. 并发执行多源检索
    const searchResults = await Promise.all(queries.map((q) => rawSearch(q, 4, time_range)));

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

    // 4. 时效优先排序：有较新发布日期的页面优先 (作为 TypeSafe 评分候选池的初始顺序)
    const sortedItems = [...allItems].sort((a, b) => {
      const dateA = a.publishedDate ? new Date(a.publishedDate).getTime() : 0;
      const dateB = b.publishedDate ? new Date(b.publishedDate).getTime() : 0;
      return dateB - dateA;
    });

    // 4.5 TypeSafe 相关性重排 (失败保持时效顺序, 不阻塞), 再选 topN 深抓
    const reranked = await rerankCandidates(topic, sortedItems, {
      minScore: RERANK_CONFIG.MIN_SCORE,
      keepFloor: 1, // 深抓目标保底 1 条, 避免被过滤清空
    });
    const rankedItems = reranked.items;

    // 5. 挑选最具价值的前 N 个网页进行深度全文抓取 (Deep Fetch)
    const targetUrls = rankedItems.slice(0, maxDeepFetch).map((item) => item.url);
    console.log(`📖 [DeepSearch] 正在深度抓取并研读 ${targetUrls.length} 个核心权威网页...`);

    const fetchedPages = await Promise.all(targetUrls.map((url) => deepFetchUrl(url)));
    const validPages = fetchedPages.filter((p): p is NonNullable<typeof p> => p !== null);

    // 6. 组装结构化深度研报素材
    const reportParts: string[] = [
      `# 🔬 DeepSearch 深度研究素材: "${topic}"`,
      `> 调研发起时间: ${new Date().toLocaleString('zh-CN')} | 时效范围: ${time_range} | 综合检索维度数: ${queries.length} | 深度研读页面: ${validPages.length} 篇\n`,
      `## 📑 一、各维度检索线索概览`,
    ];

    queries.forEach((q, idx) => {
      reportParts.push(`### 维度 ${idx + 1}: ${q}`);
      const items = searchResults[idx] || [];
      if (items.length === 0) {
        reportParts.push('- *(此维度未搜出有效条目)*');
      } else {
        items.forEach((it) => {
          const dateTag = formatPublishDateTag(it.publishedDate);
          reportParts.push(`- **[${it.title}](${it.url})**`);
          reportParts.push(`  > ${dateTag}`);
          if (it.snippet) reportParts.push(`  > 摘要: ${it.snippet.slice(0, 150)}...`);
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


