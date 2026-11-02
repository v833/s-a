import { createTool } from '../runtime/tools.js';
import { z } from 'zod';

/**
 * 获取 Jira 连接配置
 */
function getJiraConfig() {
  const baseUrl = (process.env.JIRA_BASE_URL || 'http://121.37.46.140:8080').replace(/\/+$/, '');
  const token = process.env.JIRA_TOKEN || 'NDI0MTA5NTk1NTUzOqNRc/L6PL1j/AUXO5m3O4T5L9Br';
  return { baseUrl, token };
}

/**
 * 清理 Jira Wiki 格式与 HTML 标记
 */
function cleanJiraText(text: string | null | undefined): string {
  if (!text) return '无描述';
  return text
    .replace(/!\[^!\n]+!/g, '') // 移除附件图片标记
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{code[^}]*\}([\s\S]*?)\{code\}/gi, '```\n$1\n```')
    .replace(/\{quote\}([\s\S]*?)\{quote\}/gi, '> $1')
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '[$1]($2)')
    .replace(/h[1-6]\.\s+/gi, '### ')
    .trim();
}

/**
 * 1. 查询指定 Jira 工单详情工具
 */
export const jiraGetIssueTool = createTool({
  id: 'jira-get-issue-tool',
  description: '根据 Jira Issue Key (工单编号，如 CAD3D-12169, DC-6099 等) 获取工单详细信息、状态、经办人、优先级、详细描述及最近讨论记录',
  inputSchema: z.object({
    issueKey: z.string().describe('Jira 工单编号，例如: "CAD3D-12169" 或 "DC-6099"'),
  }),
  outputSchema: z.object({
    key: z.string(),
    summary: z.string(),
    status: z.string(),
    priority: z.string(),
    issueType: z.string(),
    assignee: z.string(),
    reporter: z.string(),
    created: z.string(),
    updated: z.string(),
    url: z.string(),
    description: z.string(),
    comments: z.array(
      z.object({
        author: z.string(),
        body: z.string(),
        created: z.string(),
      })
    ),
  }),
  execute: async (inputData) => {
    const { baseUrl, token } = getJiraConfig();
    const rawKey = inputData.issueKey.trim().toUpperCase();
    const match = rawKey.match(/[A-Z0-9]+-\d+/);
    const issueKey = match ? match[0] : rawKey;

    try {
      const response = await fetch(`${baseUrl}/rest/api/2/issue/${issueKey}?expand=renderedFields`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error(`未找到工单 ${issueKey}，请确认工单编号是否正确。`);
        }
        throw new Error(`Jira API 请求失败: HTTP ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as any;
      const fields = data.fields || {};
      const renderedFields = data.renderedFields || {};

      const commentsList = (fields.comment?.comments || []).slice(-3).map((c: any) => ({
        author: c.author?.displayName || c.author?.name || '未知用户',
        body: cleanJiraText(c.body),
        created: c.created ? new Date(c.created).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '',
      }));

      const descText =
        cleanJiraText(renderedFields.description) ||
        cleanJiraText(fields.description) ||
        '无描述';

      return {
        key: data.key || issueKey,
        summary: fields.summary || '无标题',
        status: fields.status?.name || '未定义',
        priority: fields.priority?.name || '未设置',
        issueType: fields.issuetype?.name || '任务',
        assignee: fields.assignee?.displayName || fields.assignee?.name || '未指派',
        reporter: fields.reporter?.displayName || fields.reporter?.name || '未知',
        created: fields.created ? new Date(fields.created).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '',
        updated: fields.updated ? new Date(fields.updated).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '',
        url: `${baseUrl}/browse/${data.key || issueKey}`,
        description: descText,
        comments: commentsList,
      };
    } catch (err: any) {
      throw new Error(`查询 Jira 工单 [${issueKey}] 失败: ${err?.message || err}`);
    }
  },
});

/**
 * 2. 搜索 Jira 工单列表工具 (支持关键词 / 经办人 / JQL 搜索)
 */
export const jiraSearchIssuesTool = createTool({
  id: 'jira-search-issues-tool',
  description: '搜索 Jira 工单列表，支持按关键词、模块、经办人或高级 JQL 条件进行检索',
  inputSchema: z.object({
    keyword: z.string().optional().describe('工单标题或内容包含的关键词，例如: "拉伸", "WebGPU", "崩溃" 等'),
    assignee: z.string().optional().describe('按经办人名称过滤，例如: "李家乐", "高朵花", "currentUser()"'),
    status: z.string().optional().describe('按状态过滤，例如: "待处理", "处理中", "已解决" 等'),
    jql: z.string().optional().describe('可选的原始 JQL 查询语句 (如果提供则优先执行)'),
    limit: z.number().optional().default(5).describe('返回的最大工单数量 (默认 5，最多 15)'),
  }),
  outputSchema: z.object({
    total: z.number(),
    searchJql: z.string(),
    issues: z.array(
      z.object({
        key: z.string(),
        summary: z.string(),
        status: z.string(),
        priority: z.string(),
        assignee: z.string(),
        updated: z.string(),
        url: z.string(),
      })
    ),
  }),
  execute: async (inputData) => {
    const { baseUrl, token } = getJiraConfig();
    const { keyword, assignee, status, jql, limit = 5 } = inputData;
    const maxResults = Math.min(Math.max(1, limit), 15);

    let finalJql = jql?.trim() || '';

    if (!finalJql) {
      const conditions: string[] = [];
      if (keyword) {
        conditions.push(`text ~ "${keyword.replace(/"/g, '\\"')}"`);
      }
      if (assignee) {
        conditions.push(`assignee = "${assignee.replace(/"/g, '\\"')}"`);
      }
      if (status) {
        conditions.push(`status = "${status.replace(/"/g, '\\"')}"`);
      }

      if (conditions.length === 0) {
        finalJql = 'order by updated desc';
      } else {
        finalJql = `${conditions.join(' AND ')} order by updated desc`;
      }
    }

    try {
      const url = `${baseUrl}/rest/api/2/search?jql=${encodeURIComponent(finalJql)}&maxResults=${maxResults}`;
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!response.ok) {
        throw new Error(`Jira 搜索 API 异常: HTTP ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as any;
      const issues = (data.issues || []).map((i: any) => ({
        key: i.key,
        summary: i.fields?.summary || '',
        status: i.fields?.status?.name || '未知',
        priority: i.fields?.priority?.name || '无',
        assignee: i.fields?.assignee?.displayName || i.fields?.assignee?.name || '未指派',
        updated: i.fields?.updated ? new Date(i.fields.updated).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '',
        url: `${baseUrl}/browse/${i.key}`,
      }));

      return {
        total: Number(data.total) || issues.length,
        searchJql: finalJql,
        issues,
      };
    } catch (err: any) {
      throw new Error(`搜索 Jira 工单失败: ${err?.message || err}`);
    }
  },
});

/**
 * 3. 给指定 Jira 工单添加评论工具
 */
export const jiraAddCommentTool = createTool({
  id: 'jira-add-comment-tool',
  description: '向指定的 Jira 工单追加一条讨论记录或处理进展评论',
  inputSchema: z.object({
    issueKey: z.string().describe('目标 Jira 工单编号，例如 "CAD3D-12169"'),
    comment: z.string().describe('评论内容正文'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    issueKey: z.string(),
    commentId: z.string(),
    message: z.string(),
  }),
  execute: async (inputData) => {
    const { baseUrl, token } = getJiraConfig();
    const { issueKey, comment } = inputData;

    try {
      const response = await fetch(`${baseUrl}/rest/api/2/issue/${issueKey.trim().toUpperCase()}/comment`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ body: comment }),
        signal: AbortSignal.timeout(6000),
      });

      if (!response.ok) {
        throw new Error(`添加评论失败: HTTP ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as any;
      return {
        success: true,
        issueKey,
        commentId: String(data.id || ''),
        message: `已成功为工单 [${issueKey}] 添加评论。`,
      };
    } catch (err: any) {
      throw new Error(`向 Jira [${issueKey}] 添加评论失败: ${err?.message || err}`);
    }
  },
});
