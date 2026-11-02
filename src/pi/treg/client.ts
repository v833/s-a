/**
 * Treg API & CLI 客户端封装
 * 
 * 功能特性:
 * 1. 支持检索 Treg 全球 2,800+ 外部数据与 API 工具目录 (treg catalog search / get)
 * 2. 支持调用各类目录端点与团队私有工具 (treg call)，自动由 Treg 服务端注入鉴权
 * 3. 支持查询当前组织余额与扣费明细 (treg balance)
 * 4. 支持查询团队在 Treg 组织绑定的工具 (treg tool ls) 与密钥凭证 (treg secret ls)
 * 5. 自动适配 Windows 运行环境，支持自定义代理与执行路径
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type {
  TregBalance,
  TregCallOptions,
  TregEndpointDetail,
  TregSearchResult,
  TregSecret,
  TregTool,
} from './types.js';

const execFileAsync = promisify(execFile);

export class TregClient {
  private static instance: TregClient;
  private binaryPath: string | null = null;

  private constructor() {}

  public static getInstance(): TregClient {
    if (!TregClient.instance) {
      TregClient.instance = new TregClient();
    }
    return TregClient.instance;
  }

  /**
   * 探测并解析 treg CLI 可执行文件路径
   */
  public getBinaryPath(): string {
    if (this.binaryPath) {
      return this.binaryPath;
    }

    if (process.env.TREG_CLI_PATH && existsSync(process.env.TREG_CLI_PATH)) {
      this.binaryPath = process.env.TREG_CLI_PATH;
      return this.binaryPath;
    }

    const home = homedir();
    const candidates = [
      join(home, '.local', 'bin', 'treg.exe'),
      join(home, '.local', 'bin', 'treg'),
      join(home, 'AppData', 'Local', 'bin', 'treg.exe'),
      'C:\\Users\\25073\\.local\\bin\\treg.exe',
    ];

    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        this.binaryPath = candidate;
        return this.binaryPath;
      }
    }

    this.binaryPath = 'treg';
    return this.binaryPath;
  }

  /**
   * 底层执行 treg CLI 命令调度
   */
  private async execTreg(
    args: string[],
    options: { timeoutMs?: number; customEnv?: Record<string, string> } = {}
  ): Promise<string> {
    const bin = this.getBinaryPath();
    const timeoutMs = options.timeoutMs || 30000;

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...(options.customEnv || {}),
    };

    try {
      const { stdout, stderr } = await execFileAsync(bin, args, {
        timeout: timeoutMs,
        maxBuffer: 20 * 1024 * 1024,
        env,
        windowsHide: true,
      });

      if (!stdout && stderr) {
        throw new Error(stderr.trim());
      }

      return stdout ? stdout.trim() : '';
    } catch (err: any) {
      const errMsg = err?.stderr?.toString()?.trim() || err?.stdout?.toString()?.trim() || err?.message || String(err);
      throw new Error(`执行 Treg 命令 [${args.join(' ')}] 失败: ${errMsg}`);
    }
  }

  /**
   * 1. 搜索 Treg 工具目录
   */
  public async searchCatalog(
    query: string,
    options: { limit?: number; org?: string } = {}
  ): Promise<TregSearchResult> {
    const args = ['catalog', 'search', query, '--json'];
    if (options.org) {
      args.push('--org', options.org);
    }

    const raw = await this.execTreg(args, { timeoutMs: 20000 });
    try {
      const parsed = JSON.parse(raw);
      if (options.limit && parsed.results && Array.isArray(parsed.results)) {
        parsed.results = parsed.results.slice(0, options.limit);
      }
      return parsed;
    } catch {
      throw new Error(`解析 Treg 目录搜索结果失败: ${raw.slice(0, 200)}`);
    }
  }

  /**
   * 2. 获取指定端点的详细信息与计费单价
   */
  public async getEndpoint(
    endpointId: string,
    options: { org?: string } = {}
  ): Promise<TregEndpointDetail> {
    const args = ['catalog', 'get', endpointId, '--json'];
    if (options.org) {
      args.push('--org', options.org);
    }

    const raw = await this.execTreg(args, { timeoutMs: 20000 });
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`解析 Treg 端点详情 [${endpointId}] 失败: ${raw.slice(0, 200)}`);
    }
  }

  /**
   * 3. 调用指定端点或团队私有工具
   */
  public async call(
    target: string,
    options: TregCallOptions = {}
  ): Promise<any> {
    const args = ['call'];
    if (options.org) {
      args.push('--org', options.org);
    }

    if (options.method) {
      args.push('--method', options.method.toUpperCase());
    }

    if (options.queryParams) {
      for (const [k, v] of Object.entries(options.queryParams)) {
        if (v !== undefined && v !== null && v !== '') {
          args.push('--query', `${k}=${String(v)}`);
        }
      }
    }

    if (options.data !== undefined && options.data !== null) {
      const dataStr = typeof options.data === 'string' ? options.data : JSON.stringify(options.data);
      args.push('--data', dataStr);
    }

    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        args.push('--header', `${k}: ${v}`);
      }
    }

    args.push(target);

    if (options.path) {
      args.push(options.path);
    }

    const raw = await this.execTreg(args, { timeoutMs: options.timeoutMs || 45000 });
    if (!raw) {
      return { success: true, result: null };
    }

    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }

  /**
   * 4. 查询当前账户余额与近期消费流水
   */
  public async getBalance(options: { org?: string } = {}): Promise<TregBalance> {
    const args = ['balance', '--json'];
    if (options.org) {
      args.push('--org', options.org);
    }

    const raw = await this.execTreg(args, { timeoutMs: 20000 });
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`解析 Treg 余额信息失败: ${raw.slice(0, 200)}`);
    }
  }

  /**
   * 5. 列出当前组织已注册的工具列表
   */
  public async listTools(options: { org?: string } = {}): Promise<TregTool[]> {
    const args = ['tool', 'ls', '--json'];
    if (options.org) {
      args.push('--org', options.org);
    }

    const raw = await this.execTreg(args, { timeoutMs: 20000 });
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      throw new Error(`解析 Treg 团队工具列表失败: ${raw.slice(0, 200)}`);
    }
  }

  /**
   * 6. 列出当前组织已配置的密钥列表
   */
  public async listSecrets(options: { org?: string } = {}): Promise<TregSecret[]> {
    const args = ['secret', 'ls', '--json'];
    if (options.org) {
      args.push('--org', options.org);
    }

    const raw = await this.execTreg(args, { timeoutMs: 20000 });
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      throw new Error(`解析 Treg 凭证列表失败: ${raw.slice(0, 200)}`);
    }
  }
}

export const tregClient = TregClient.getInstance();
