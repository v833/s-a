/**
 * pi Agent 运行时：用 pi SDK 的 AgentSession 承接 Mastra Agent 的调用位。
 *
 * 兼容面仅保留项目实际用到的部分：id / name / generate(messages)。
 * 每次 generate 用应用层历史重建一个内存会话，保证与钉钉会话上下文一致。
 */
import path from 'node:path';
import {
  createAgentSession,
  createExtensionRuntime,
  SessionManager,
  SettingsManager,
  type ResourceLoader,
} from '@earendil-works/pi-coding-agent';
import { getModelRuntime, getPiModel, resolveModelConfig } from './model.js';
import { toPiTools, type AnyAgentTool } from './tools.js';

/** 应用层消息（钉钉会话历史 + 当前用户消息） */
export interface AgentInputMessage {
  role: 'system' | 'user' | 'assistant';
  content:
    | string
    | Array<{
        type: string;
        text?: string;
        image?: string;
      }>;
}

export interface AgentOptions {
  id: string;
  name: string;
  instructions: string;
  tools?: Record<string, AnyAgentTool>;
}

export interface AgentUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AgentToolResultRecord {
  toolCallId: string;
  toolName: string;
  args: unknown;
  result: string;
  isError: boolean;
  durationMs?: number;
}

export interface AgentGenerateResult {
  text: string;
  reasoningText: string;
  toolCalls: Array<{ toolCallId: string; toolName: string; args: unknown }>;
  toolResults: AgentToolResultRecord[];
  steps: Array<{
    text: string;
    reasoning: string;
    toolCalls: unknown[];
    toolResults: AgentToolResultRecord[];
    usage: AgentUsage;
  }>;
  usage: AgentUsage;
  provider: string;
  modelName: string;
}

const agentDir = path.join(process.cwd(), 'data', 'pi');

const DATA_URL_RE = /^data:([^;,]+);base64,(.+)$/;

/** 提取消息中的纯文本 */
function textOf(content: AgentInputMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text)
    .join('\n');
}

/** 提取消息中的 data URL 图片，转换为 pi 的 ImageContent */
function imagesOf(content: AgentInputMessage['content']) {
  if (typeof content === 'string') return [];
  const images: Array<{ type: 'image'; data: string; mimeType: string }> = [];
  for (const part of content) {
    if (part.type !== 'image' || !part.image) continue;
    const match = part.image.match(DATA_URL_RE);
    if (!match) continue;
    images.push({ type: 'image', data: match[2], mimeType: match[1] });
  }
  return images;
}

/** 把应用层历史写入 pi 的内存会话（保留 user / assistant / system 角色） */
function seedHistory(manager: SessionManager, messages: AgentInputMessage[], provider: string, modelName: string): void {
  for (const message of messages) {
    const timestamp = Date.now();
    const text = textOf(message.content);

    if (message.role === 'assistant') {
      manager.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text }],
        api: 'openai-completions',
        provider,
        model: modelName,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp,
      } as any);
      continue;
    }

    const images = imagesOf(message.content);
    manager.appendMessage({
      role: message.role,
      content: images.length > 0 ? [{ type: 'text', text }, ...images] : text,
      timestamp,
    } as any);
  }
}

/** 固定的系统提示词（完全替换 pi 默认编码助手提示词） */
function createResourceLoader(instructions: string): ResourceLoader {
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => instructions,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

/** 工具返回内容转文本，供引用核验与兜底回复使用 */
function toolResultText(result: any): string {
  const content = result?.content;
  if (Array.isArray(content)) {
    return content
      .filter((part: any) => part?.type === 'text')
      .map((part: any) => part.text)
      .join('\n');
  }
  if (typeof content === 'string') return content;
  return '';
}

export class Agent {
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  private readonly tools: Record<string, AnyAgentTool>;

  constructor(options: AgentOptions) {
    this.id = options.id;
    this.name = options.name;
    this.instructions = options.instructions;
    this.tools = options.tools ?? {};
  }

  /**
   * 执行一轮推理。messages 为「历史 + 当前用户消息」，返回结构对齐 Mastra generate 的常用字段。
   */
  async generate(messages: AgentInputMessage[]): Promise<AgentGenerateResult> {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error('Agent.generate 需要至少一条消息');
    }

    const history = messages.slice(0, -1);
    const current = messages[messages.length - 1];
    const promptText = textOf(current.content);
    const promptImages = imagesOf(current.content);

    const [model, modelRuntime] = await Promise.all([getPiModel(), getModelRuntime()]);
    const config = resolveModelConfig();

    const sessionManager = SessionManager.inMemory(process.cwd());
    seedHistory(sessionManager, history, config.providerId, config.modelName);

    const { session } = await createAgentSession({
      cwd: process.cwd(),
      agentDir,
      model,
      modelRuntime,
      thinkingLevel: 'off',
      resourceLoader: createResourceLoader(this.instructions),
      customTools: toPiTools(this.tools),
      noTools: 'builtin',
      sessionManager,
      settingsManager: SettingsManager.inMemory({
        compaction: { enabled: false },
        retry: { enabled: true, maxRetries: 2 },
      }),
    });

    const toolCalls: AgentGenerateResult['toolCalls'] = [];
    const toolResults: AgentToolResultRecord[] = [];

    const unsubscribe = session.subscribe((event: any) => {
      if (event.type === 'tool_execution_start') {
        toolCalls.push({ toolCallId: event.toolCallId, toolName: event.toolName, args: event.args });
      } else if (event.type === 'tool_execution_end') {
        toolResults.push({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          args: toolCalls.find((call) => call.toolCallId === event.toolCallId)?.args,
          result: toolResultText(event.result),
          isError: Boolean(event.isError),
          durationMs: event.durationMs,
        });
      }
    });

    try {
      await session.prompt(promptText, {
        images: promptImages.length > 0 ? (promptImages as any) : undefined,
        expandPromptTemplates: false,
      });

      const sessionMessages: any[] = session.messages;
      const assistantMessages = sessionMessages.filter((message) => message?.role === 'assistant');
      const lastAssistant = assistantMessages[assistantMessages.length - 1];

      const text = session.getLastAssistantText() ?? '';
      const reasoningText = assistantMessages
        .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
        .filter((part: any) => part?.type === 'thinking')
        .map((part: any) => part.thinking)
        .join('\n');

      const usage = assistantMessages.reduce<AgentUsage>(
        (total, message) => {
          total.promptTokens += Number(message.usage?.input ?? 0);
          total.completionTokens += Number(message.usage?.output ?? 0);
          return total;
        },
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
      );
      // 统一口径：total = 输入 + 输出，避免个别网关返回的 total_tokens 失真
      usage.totalTokens = usage.promptTokens + usage.completionTokens;

      return {
        text,
        reasoningText,
        toolCalls,
        toolResults,
        steps: [{ text, reasoning: reasoningText, toolCalls, toolResults, usage }],
        usage,
        provider: lastAssistant?.provider ?? config.providerId,
        modelName: lastAssistant?.model ?? config.modelName,
      };
    } finally {
      unsubscribe();
      session.dispose();
    }
  }
}
