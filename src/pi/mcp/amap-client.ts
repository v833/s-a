/**
 * 高德地图 (Amap) MCP 客户端管理器
 * 遵循 Model Context Protocol (MCP) 官方标准，基于 SSEClientTransport 连接高德官方全托管 MCP Server。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { CallToolResult, Tool as McpTool } from '@modelcontextprotocol/sdk/types.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

export interface AmapMcpConfig {
  apiKey?: string;
  serverUrl?: string;
  timeoutMs?: number;
}

export class AmapMcpClientManager {
  private static instance: AmapMcpClientManager;
  private client: Client | null = null;
  private transport: SSEClientTransport | null = null;
  private isConnecting = false;
  private connected = false;
  private toolsCache: McpTool[] = [];

  private constructor() {}

  public static getInstance(): AmapMcpClientManager {
    if (!AmapMcpClientManager.instance) {
      AmapMcpClientManager.instance = new AmapMcpClientManager();
    }
    return AmapMcpClientManager.instance;
  }

  /** 获取当前配置的高德 API Key */
  public getApiKey(): string {
    return (
      process.env.AMAP_KEY ||
      process.env.AMAP_API_KEY ||
      process.env.AMAP_MAPS_API_KEY ||
      ''
    ).trim();
  }

  /** 获取高德官方 MCP SSE 端点 URL */
  public getServerUrl(): string {
    const customUrl = process.env.AMAP_MCP_URL;
    if (customUrl) return customUrl;
    const key = this.getApiKey();
    return `https://mcp.amap.com/sse?key=${encodeURIComponent(key)}`;
  }

  /** 检查是否已连接或正在连接 */
  public isReady(): boolean {
    return this.connected && this.client !== null;
  }

  /**
   * 连接高德官方 MCP SSE 服务
   */
  public async connect(config: AmapMcpConfig = {}): Promise<Client | null> {
    const apiKey = config.apiKey || this.getApiKey();
    if (!apiKey) {
      return null;
    }

    if (this.isReady()) {
      return this.client;
    }

    if (this.isConnecting) {
      // 等待连接建立
      for (let i = 0; i < 30; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (this.isReady()) return this.client;
      }
    }

    this.isConnecting = true;

    try {
      const urlString = config.serverUrl || `https://mcp.amap.com/sse?key=${encodeURIComponent(apiKey)}`;
      const sseUrl = new URL(urlString);

      this.client = new Client(
        {
          name: 'enterprise-amap-mcp-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      this.transport = new SSEClientTransport(sseUrl);

      const timeoutMs = config.timeoutMs || 10000;
      const connectPromise = this.client.connect(this.transport);

      await Promise.race([
        connectPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`连接高德 MCP Server 超时 (${timeoutMs}ms)`)), timeoutMs)
        ),
      ]);

      this.connected = true;
      console.log('🗺️ [Amap MCP] 已成功连接至高德官方 MCP SSE Server');

      // 预热拉取工具列表
      try {
        const toolList = await this.client.listTools();
        this.toolsCache = toolList.tools || [];
        console.log(`🗺️ [Amap MCP] 成功拉取到 ${this.toolsCache.length} 个高德官方 MCP 工具:`, this.toolsCache.map((t) => t.name).join(', '));
      } catch (err: any) {
        console.warn('🗺️ [Amap MCP] 初始拉取工具列表提示:', err?.message || err);
      }

      return this.client;
    } catch (err: any) {
      this.connected = false;
      this.client = null;
      this.transport = null;
      console.warn(`🗺️ [Amap MCP] 官方 MCP SSE 连接未建立 (${err?.message || err})，将启用 REST API 极速兜底模式`);
      return null;
    } finally {
      this.isConnecting = false;
    }
  }

  /**
   * 调用 MCP 工具
   */
  public async callTool(toolName: string, args: Record<string, unknown> = {}): Promise<string | null> {
    if (!this.isReady()) {
      await this.connect();
    }

    if (!this.client || !this.connected) {
      return null;
    }

    try {
      const result = await this.client.callTool(
        {
          name: toolName,
          arguments: args,
        },
        CallToolResultSchema
      );

      const callResult = result as CallToolResult;
      const texts: string[] = [];

      for (const block of callResult.content || []) {
        if (block.type === 'text') {
          texts.push(block.text);
        }
      }

      if (callResult.isError) {
        return `[高德 MCP 错误]: ${texts.join('\n')}`;
      }

      return texts.join('\n') || JSON.stringify(callResult);
    } catch (err: any) {
      console.warn(`🗺️ [Amap MCP] 调用工具 ${toolName} 异常:`, err?.message || err);
      return null;
    }
  }

  /**
   * 获取已缓存的工具列表
   */
  public getCachedTools(): McpTool[] {
    return this.toolsCache;
  }

  /**
   * 断开连接与资源清理
   */
  public async disconnect(): Promise<void> {
    if (this.transport) {
      try {
        await this.transport.close();
      } catch {}
    }
    this.client = null;
    this.transport = null;
    this.connected = false;
  }
}

export const amapMcpManager = AmapMcpClientManager.getInstance();
