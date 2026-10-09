/**
 * TypeSafe System One API 客户端封装
 *
 * 功能特性:
 * 1. 支持将任意 state (文本/结构化数据) 与一组类型化问题一起提交给 Jev 等 System One 模型
 * 2. 支持三种问题原语: Noul (是非概率), Choice (单选分布), Score (有序等级评分)
 * 3. 支持一次调用并行提交多个独立问题 (speculative fan-out), 答案按问题 key 返回
 * 4. 自动从环境变量读取 TYPESAFE_API_KEY / TYPESAFE_MODEL / TYPESAFE_BASE_URL / TYPESAFE_PROXY_URL
 * 5. 透明集成 Windows 本机代理隧道 (自动降级与防 451 地区拦截)，确保稳定调用
 */

import dotenv from 'dotenv';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  JsonObject,
  JsonValue,
  Question,
  SystemOneRequest,
  SystemOneResponse,
} from './types.js';

const execFileAsync = promisify(execFile);

// 确保加载环境变量 (幂等)
dotenv.config();

const DEFAULT_BASE_URL = 'https://api.typesafe.ai/v1';
const DEFAULT_MODEL = 'jev-latest';
const DEFAULT_TIMEOUT_MS = 30_000;

export class TypeSafeClient {
  private static instance: TypeSafeClient;

  private constructor() {}

  public static getInstance(): TypeSafeClient {
    if (!TypeSafeClient.instance) {
      TypeSafeClient.instance = new TypeSafeClient();
    }
    return TypeSafeClient.instance;
  }

  private get baseUrl(): string {
    const rawUrl = process.env.TYPESAFE_BASE_URL || process.env.TYPESAFE_API_BASE_URL || DEFAULT_BASE_URL;
    return rawUrl.trim().replace(/\/+$/, '');
  }

  private get apiKey(): string | undefined {
    return process.env.TYPESAFE_API_KEY;
  }

  private get defaultModel(): string {
    return process.env.TYPESAFE_MODEL || DEFAULT_MODEL;
  }

  private get proxyUrl(): string | undefined {
    return process.env.TYPESAFE_PROXY_URL || process.env.V2EX_PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  }

  /**
   * 调用 System One 评估接口
   * @param state 待评估的内容: 普通文本或结构化数据
   * @param questions 问题映射, key 自定 (不参与模型推理), 答案按相同 key 返回
   * @param options 可选: model 覆盖, timeoutMs 超时
   */
  public async systemOne(
    state: string | JsonObject | JsonValue[],
    questions: Record<string, Question>,
    options: { model?: string; timeoutMs?: number } = {}
  ): Promise<SystemOneResponse> {
    const apiKey = this.apiKey;
    if (!apiKey) {
      throw new Error('未配置 TYPESAFE_API_KEY 环境变量, 无法调用 TypeSafe API');
    }

    const body: SystemOneRequest = {
      state,
      model: options.model || this.defaultModel,
      questions,
    };

    const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    const endpoint = this.baseUrl.endsWith('/systemone')
      ? this.baseUrl
      : `${this.baseUrl}/systemone`;

    const proxy = this.proxyUrl;

    // 优先模式 A: 如果配置了代理（如本机 127.0.0.1:10808），使用 curl 隧道安全请求（免疫 451 地区限制与网络重置）
    if (proxy) {
      const args: string[] = [
        '-s',
        '-X', 'POST',
        '-H', 'Content-Type: application/json',
        '-H', `Authorization: Bearer ${apiKey}`,
        '-x', proxy,
        '-d', JSON.stringify(body),
        endpoint,
      ];

      try {
        const { stdout } = await execFileAsync('curl.exe', args, {
          timeout: timeoutMs,
          maxBuffer: 10 * 1024 * 1024,
        });

        if (!stdout || stdout.trim().length === 0) {
          throw new Error('TypeSafe 接口未返回有效数据');
        }

        let parsed: SystemOneResponse;
        try {
          parsed = JSON.parse(stdout) as SystemOneResponse;
        } catch {
          throw new Error(`解析 TypeSafe 响应 JSON 失败: ${stdout.slice(0, 300)}`);
        }

        if ((parsed as any)?.status === 451 || (parsed as any)?.title?.includes('not available in your region')) {
          throw new Error(`TypeSafe 官方地区风控 (451): 请确保代理出口为支持区域`);
        }

        if (!parsed?.answers) {
          throw new Error(`TypeSafe 响应缺少 answers 字段: ${stdout.slice(0, 300)}`);
        }

        return parsed;
      } catch (err: any) {
        throw new Error(`TypeSafe API 代理调用失败: ${err?.message || err}`);
      }
    }

    // 模式 B: 原生 Fetch 直连
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const raw = await response.text();

      if (!response.ok) {
        let detail = '';
        try {
          const parsed = JSON.parse(raw);
          detail = parsed?.detail?.message || parsed?.detail || JSON.stringify(parsed);
        } catch {
          detail = raw.slice(0, 300);
        }
        throw new Error(`TypeSafe API 请求失败 (HTTP ${response.status}): ${detail}`);
      }

      let parsed: SystemOneResponse;
      try {
        parsed = JSON.parse(raw) as SystemOneResponse;
      } catch {
        throw new Error(`解析 TypeSafe API 响应失败: ${raw.slice(0, 300)}`);
      }

      if (!parsed?.answers) {
        throw new Error(`TypeSafe API 响应缺少 answers 字段: ${raw.slice(0, 300)}`);
      }
      return parsed;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(`TypeSafe API 请求超时 (${timeoutMs}ms)`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const typeSafeClient = TypeSafeClient.getInstance();
