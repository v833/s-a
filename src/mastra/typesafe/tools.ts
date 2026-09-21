/**
 * TypeSafe Mastra Tools 工具集
 * 包含:
 * 1. typeSafeEvaluateTool: 通用结构化判断工具, 提交一段状态与一组类型化问题给 Jev
 *    返回每个问题的结构化答案 (含概率与置信度), 供 Agent 在代码逻辑中组合使用
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { typeSafeClient } from './client.js';

/**
 * 1. 通用 System One 结构化判断
 *
 * questions 为 JSON 字符串, 描述一个或多个问题, 结构示例:
 * {
 *   "is_urgent": { "type": "noul", "instructions": "Does this message convey urgency?" },
 *   "department": {
 *     "type": "choice",
 *     "instructions": "Which team should handle this?",
 *     "criteria": { "billing": "Payment issues", "technical": "Bugs", "sales": "Pricing" }
 *   },
 *   "frustration": {
 *     "type": "score",
 *     "instructions": "How frustrated is the customer?",
 *     "criteria": ["Calm", "Frustrated but civil", "Very angry"]
 *   }
 * }
 */
export const typeSafeEvaluateTool = createTool({
  id: 'typesafe_evaluate',
  description:
    '使用 TypeSafe System One 模型 (Jev) 对一段状态做结构化判断, 返回类型化答案与概率。' +
    '适合需要可编程的常识判断场景: 意图路由、内容分类、条件判断 (Noul)、单选 (Choice)、' +
    '等级评分 (Score)。' +
    '入参 state 为待评估的文本或结构化内容, questions 为 JSON 字符串, 可一次并行提交多个独立问题。' +
    '当需要把自由文本变成确定性分支逻辑、或对搜索结果/候选做排序评估时调用。',
  inputSchema: z.object({
    state: z.string().describe('待评估的内容: 一段文本或 JSON 序列化的结构化数据 (如聊天记录、工单、搜索结果)'),
    questions: z
      .string()
      .describe(
        'JSON 字符串, 描述一个或多个 TypeSafe 问题。' +
          'key 自定义 (如 "is_urgent"), 值为问题对象: ' +
          '{ "type": "noul" | "choice" | "score", "instructions": "...", "criteria": ... }。' +
          '可参考: noul={"type":"noul","instructions":"..."}; ' +
          'choice={"type":"choice","instructions":"...","criteria":{"选项A":"描述",...}}; ' +
          'score={"type":"score","instructions":"...","criteria":["等级1","等级2",...]}'
      ),
  }),
  outputSchema: z.string().describe('TypeSafe 结构化判断结果 (JSON 格式, 含 answers 概率/置信度)'),
  execute: async ({ state, questions }) => {
    try {
      let parsedQuestions: Record<string, any>;
      try {
        parsedQuestions = JSON.parse(questions);
      } catch {
        return `[TypeSafe 评估失败] questions 不是合法的 JSON 字符串: ${String(questions).slice(0, 200)}`;
      }

      if (!parsedQuestions || typeof parsedQuestions !== 'object' || Array.isArray(parsedQuestions)) {
        return '[TypeSafe 评估失败] questions 必须是 JSON 对象, 形如 {"qid": {"type": "noul", "instructions": "..."}}';
      }

      const hasInvalid = Object.entries(parsedQuestions).some(
        ([, q]: [string, any]) => !q || typeof q !== 'object' || !['noul', 'choice', 'score'].includes(q.type)
      );
      if (hasInvalid) {
        return '[TypeSafe 评估失败] 每个问题都必须包含有效的 type 字段 (noul | choice | score)';
      }

      const response = await typeSafeClient.systemOne(state, parsedQuestions);
      return JSON.stringify(response, null, 2);
    } catch (err: any) {
      return `[TypeSafe 评估失败]: ${err?.message || err}`;
    }
  },
});
