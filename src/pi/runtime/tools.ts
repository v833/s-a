/**
 * pi 工具运行时：兼容原有 Mastra createTool 写法
 *
 * 业务工具仍然以 { id, description, inputSchema(zod), execute(input) } 声明，
 * 运行时统一转换为 pi 的 ToolDefinition（TypeBox/JSON Schema + execute）。
 */
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

export interface AgentTool<TInput extends z.ZodType = z.ZodType, TResult = unknown> {
  id: string;
  description: string;
  inputSchema: TInput;
  outputSchema?: z.ZodType;
  execute: (input: z.output<TInput>) => TResult | Promise<TResult>;
}

/**
 * 声明一个工具。返回值与 pi 无关，仅做类型推断；
 * 真正注册到 pi 时由 toPiTool() 转换。
 */
export function createTool<TInput extends z.ZodType, TResult>(tool: AgentTool<TInput, TResult>): AgentTool<TInput, TResult> {
  return tool;
}

/** 任意工具声明（用于工具字典、别名等宽类型场景） */
export type AnyAgentTool = AgentTool<z.ZodType, unknown>;

/**
 * 将 zod schema 转为普通 JSON Schema：
 * - io: 'input' 让带 .default() 的字段保持可选，由执行函数自身兜底默认值
 * - reused: 'inline' 避免 $defs/$ref，TypeBox 校验器可直接编译
 */
function toJsonSchema(schema: z.ZodType | undefined): Record<string, unknown> {
  if (!schema) {
    return { type: 'object', properties: {} };
  }
  return z.toJSONSchema(schema, {
    io: 'input',
    target: 'draft-7',
    reused: 'inline',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
}

/** 工具返回值统一转成模型可读文本 */
function toResultText(result: unknown): string {
  if (result === null || result === undefined) return '';
  if (typeof result === 'string') return result;
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

/** 把业务工具声明转换为 pi 的工具定义 */
export function toPiTool(tool: AnyAgentTool): ToolDefinition {
  return {
    name: tool.id,
    label: tool.id,
    description: tool.description,
    parameters: toJsonSchema(tool.inputSchema) as any,
    execute: async (_toolCallId, params) => {
      const result = await tool.execute(params as any);
      return {
        content: [{ type: 'text', text: toResultText(result) }],
        details: undefined,
      };
    },
  };
}

/** 批量转换工具字典，按 id 去重 */
export function toPiTools(tools: Record<string, AnyAgentTool> | undefined): ToolDefinition[] {
  const list: ToolDefinition[] = [];
  const seen = new Set<string>();
  for (const tool of Object.values(tools ?? {})) {
    if (!tool || typeof tool.id !== 'string' || seen.has(tool.id)) continue;
    seen.add(tool.id);
    list.push(toPiTool(tool));
  }
  return list;
}
