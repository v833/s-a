/**
 * 企业本地知识库 Mastra 标准工具集
 * 提供本地知识库的语义检索与主动沉淀能力
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { knowledgeManager } from './knowledge-manager.js';

export const knowledgeSearchTool = createTool({
  id: 'knowledge_search',
  description:
    '搜索企业本地知识库中沉淀的历史问答与解决方案。当用户咨询企业内部系统、历史业务问题、技术沉淀或曾经解答过的问题时调用本工具检索参考',
  inputSchema: z.object({
    query: z.string().describe('检索关键词或用户问题描述，例如: "Phoenix 网关鉴权方案"、"CAD 缩略图生成"、"杭州西湖打车"'),
    limit: z.number().optional().default(3).describe('最多返回的相关问答条数，默认 3 条'),
  }),
  outputSchema: z.string().describe('匹配到的历史问答摘要列表 Markdown'),
  execute: async ({ query, limit = 3 }) => {
    const results = await knowledgeManager.search(query, limit);
    if (results.length === 0) {
      return `[企业本地知识库] 未检索到与 "${query}" 相关的历史问答记录。`;
    }

    const lines: string[] = [`### 📚 企业本地知识库检索结果 ("${query}")\n`];
    for (let i = 0; i < results.length; i++) {
      const item = results[i];
      lines.push(`**${i + 1}. ${item.title}**`);
      lines.push(`- **问答索引**: \`${item.relativeLink}\``);
      lines.push(`- **历史提问**: ${item.question}`);
      lines.push(`- **核心解答摘要**: ${item.answerSnippet}`);
      lines.push('');
    }

    return lines.join('\n');
  },
});

export const knowledgeRecordTool = createTool({
  id: 'knowledge_record',
  description:
    '显式将一条有价值的技术方案、业务规则或典型问答保存到企业本地 Markdown 知识库中',
  inputSchema: z.object({
    question: z.string().describe('问题或主题标题'),
    answer: z.string().describe('详细的解答正文或技术方案内容 Markdown'),
  }),
  outputSchema: z.string().describe('知识库保存结果提示'),
  execute: async ({ question, answer }) => {
    const record = await knowledgeManager.recordQA(question, answer);
    if (!record) {
      return `[企业本地知识库] 知识沉淀未执行（内容过短或属于临时指令）。`;
    }
    return `[企业本地知识库] 成功保存问答至本地文件: \`${record.relativeLink}\`，并已更新 INDEX.md 索引。`;
  },
});

export const knowledgeTools = {
  knowledgeSearchTool,
  knowledgeRecordTool,
};
