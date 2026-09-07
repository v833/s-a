/**
 * V2EX API 客户端封装
 * 
 * 功能特性:
 * 1. 支持基于个人令牌 (Personal Access Token) 的 /api/v2 接口认证与配额查询
 * 2. 支持获取 V2EX 今日最热主题 (/api/topics/hot.json)、最新主题 (/api/topics/latest.json)
 * 3. 支持按节点 (如 python, share, create, devops 等) 获取主题列表 (/api/v2/nodes/:name/topics)
 * 4. 支持查询指定主题详情与回复列表 (/api/v2/topics/:id, /api/v2/topics/:id/replies)
 * 5. 透明集成 Windows 本机代理 (V2EX_PROXY_URL)，确保网络请求稳定通畅
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface V2EXMember {
  id: number;
  username: string;
  avatar?: string;
}

export interface V2EXTopic {
  id: number;
  title: string;
  url: string;
  content?: string;
  content_rendered?: string;
  replies: number;
  created: number;
  member?: V2EXMember;
  node?: {
    id: number;
    name: string;
    title: string;
  };
}

export interface V2EXReply {
  id: number;
  content: string;
  created: number;
  member: V2EXMember;
}

export class V2EXClient {
  private static instance: V2EXClient;

  private constructor() {}

  public static getInstance(): V2EXClient {
    if (!V2EXClient.instance) {
      V2EXClient.instance = new V2EXClient();
    }
    return V2EXClient.instance;
  }

  private getToken(): string {
    return process.env.V2EX_API_TOKEN || '';
  }

  private getProxyUrl(): string {
    return process.env.V2EX_PROXY_URL || 'http://127.0.0.1:10808';
  }

  /**
   * 底层网络请求调度 (优先支持代理以防御网络不可达)
   */
  public async request<T = any>(endpoint: string, options: { method?: string; timeoutMs?: number } = {}): Promise<T> {
    const token = this.getToken();
    const proxy = this.getProxyUrl();
    const url = endpoint.startsWith('http') ? endpoint : `https://www.v2ex.com${endpoint}`;
    const timeoutMs = options.timeoutMs || 15000;

    const args: string[] = [
      '-s',
      '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) Mastra-V2EX-Agent/1.0',
    ];

    if (token) {
      args.push('-H', `Authorization: Bearer ${token}`);
    }

    if (proxy) {
      args.push('-x', proxy);
    }

    args.push(url);

    try {
      const { stdout } = await execFileAsync('curl.exe', args, {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
      });

      if (!stdout || stdout.trim().length === 0) {
        throw new Error('V2EX 接口未返回有效数据');
      }

      const parsed = JSON.parse(stdout);
      return parsed;
    } catch (err: any) {
      throw new Error(`请求 V2EX [${endpoint}] 失败: ${err?.message || err}`);
    }
  }

  /**
   * 1. 验证当前 Token 有效期与权限范围
   */
  public async checkToken(): Promise<{
    token: string;
    scope: string;
    expiration: number;
    good_for_days: number;
    total_used: number;
  }> {
    const res = await this.request<{
      success: boolean;
      message: string;
      result: {
        token: string;
        scope: string;
        expiration: number;
        good_for_days: number;
        total_used: number;
      };
    }>('/api/v2/token');

    if (!res.success) {
      throw new Error(`Token 验证失败: ${res.message}`);
    }
    return res.result;
  }

  /**
   * 2. 获取今日热门主题列表
   */
  public async getHotTopics(): Promise<V2EXTopic[]> {
    const res = await this.request<any[]>('/api/topics/hot.json');
    if (!Array.isArray(res)) {
      throw new Error('获取热门主题返回格式不正确');
    }
    return res.map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url,
      content: t.content,
      replies: t.replies || 0,
      created: t.created,
      member: t.member ? { id: t.member.id, username: t.member.username, avatar: t.member.avatar_normal } : undefined,
      node: t.node ? { id: t.node.id, name: t.node.name, title: t.node.title } : undefined,
    }));
  }

  /**
   * 3. 获取最新主题列表
   */
  public async getLatestTopics(): Promise<V2EXTopic[]> {
    const res = await this.request<any[]>('/api/topics/latest.json');
    if (!Array.isArray(res)) {
      throw new Error('获取最新主题返回格式不正确');
    }
    return res.map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url,
      content: t.content,
      replies: t.replies || 0,
      created: t.created,
      member: t.member ? { id: t.member.id, username: t.member.username, avatar: t.member.avatar_normal } : undefined,
      node: t.node ? { id: t.node.id, name: t.node.name, title: t.node.title } : undefined,
    }));
  }

  /**
   * 4. 获取指定节点的主题列表 (如 python, share, create, devops 等)
   */
  public async getNodeTopics(nodeName: string, page = 1): Promise<{ topics: V2EXTopic[]; total: number }> {
    const res = await this.request<{
      success: boolean;
      message: string;
      result: any[];
      pagination?: { total: number; pages: number };
    }>(`/api/v2/nodes/${encodeURIComponent(nodeName)}/topics?p=${page}`);

    if (!res.success) {
      throw new Error(`获取节点 [${nodeName}] 主题失败: ${res.message}`);
    }

    const topics: V2EXTopic[] = (res.result || []).map((t) => ({
      id: t.id,
      title: t.title,
      url: t.url,
      content: t.content,
      replies: t.replies || 0,
      created: t.created,
      member: t.member ? { id: t.member.id, username: t.member.username } : undefined,
    }));

    return {
      topics,
      total: res.pagination?.total || topics.length,
    };
  }

  /**
   * 5. 获取指定主题详情与回复
   */
  public async getTopicDetails(topicId: number | string): Promise<{ topic: V2EXTopic; replies: V2EXReply[] }> {
    const [topicRes, repliesRes] = await Promise.all([
      this.request<{
        success: boolean;
        message: string;
        result: any;
      }>(`/api/v2/topics/${topicId}`),
      this.request<{
        success: boolean;
        message: string;
        result: any[];
      }>(`/api/v2/topics/${topicId}/replies`).catch(() => ({ success: true, message: '', result: [] })),
    ]);

    if (!topicRes.success) {
      throw new Error(`获取帖子 [${topicId}] 详情失败: ${topicRes.message}`);
    }

    const t = topicRes.result;
    const topic: V2EXTopic = {
      id: t.id,
      title: t.title,
      url: t.url,
      content: t.content,
      content_rendered: t.content_rendered,
      replies: t.replies || 0,
      created: t.created,
      member: t.member ? { id: t.member.id, username: t.member.username } : undefined,
      node: t.node ? { id: t.node.id, name: t.node.name, title: t.node.title } : undefined,
    };

    const replies: V2EXReply[] = (repliesRes.result || []).map((r: any) => ({
      id: r.id,
      content: r.content,
      created: r.created,
      member: {
        id: r.member?.id || 0,
        username: r.member?.username || '匿名用户',
      },
    }));

    return { topic, replies };
  }
}

export const v2exClient = V2EXClient.getInstance();
