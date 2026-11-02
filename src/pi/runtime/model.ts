/**
 * pi 模型运行时：把 .env 中的模型网关配置转换为 pi 的 models.json，
 * 由 pi 的 ModelRuntime 统一负责鉴权、采样参数与多模态能力。
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';

dotenv.config();

export interface ResolvedModelConfig {
  providerId: string;
  api: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
}

interface ProviderPreset {
  api: string;
  baseUrl: string;
  apiKeyEnv: string[];
}

const PROVIDERS: Record<string, ProviderPreset> = {
  openai: {
    api: 'openai-completions',
    baseUrl: 'https://api.openai.com/v1',
    apiKeyEnv: ['OPENAI_API_KEY'],
  },
  deepseek: {
    api: 'openai-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKeyEnv: ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY'],
  },
  custom: {
    api: 'openai-completions',
    baseUrl: 'http://localhost:11434/v1',
    apiKeyEnv: ['CUSTOM_OPENAI_API_KEY', 'OPENAI_API_KEY'],
  },
  anthropic: {
    api: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    apiKeyEnv: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
  },
  google: {
    api: 'google-generative-ai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKeyEnv: ['GOOGLE_GENERATIVE_AI_API_KEY'],
  },
};

function firstEnv(names: string[]): string {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return '';
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** 解析当前生效的模型提供商、网关地址、Key 与模型名 */
export function resolveModelConfig(): ResolvedModelConfig {
  const rawProvider = (process.env.DEFAULT_MODEL_PROVIDER || 'openai').toLowerCase();
  const provider = rawProvider === 'claude' ? 'anthropic' : rawProvider;
  const preset = PROVIDERS[provider] || PROVIDERS.openai;

  let baseUrl = preset.baseUrl;
  let apiKey = firstEnv(preset.apiKeyEnv);

  if (provider === 'openai') {
    baseUrl = process.env.OPENAI_BASE_URL || baseUrl;
  } else if (provider === 'deepseek') {
    baseUrl = process.env.DEEPSEEK_BASE_URL || process.env.OPENAI_BASE_URL || baseUrl;
  } else if (provider === 'custom') {
    baseUrl = process.env.CUSTOM_OPENAI_BASE_URL || baseUrl;
  } else if (provider === 'anthropic') {
    baseUrl = process.env.ANTHROPIC_BASE_URL || process.env.OPENAI_BASE_URL || baseUrl;
    // pi 的 Anthropic SDK 会自行拼接 /v1，这里去掉网关地址末尾的 /v1 避免重复
    baseUrl = trimSlash(baseUrl).replace(/\/v1$/, '');
  }

  const modelName =
    process.env.DEFAULT_MODEL_NAME ||
    (provider === 'deepseek' ? process.env.DEEPSEEK_MODEL_NAME : undefined) ||
    (provider === 'custom' ? process.env.CUSTOM_OPENAI_MODEL_NAME : undefined) ||
    'glm-5.3-flash';

  return {
    providerId: 'pi-gateway',
    api: preset.api,
    baseUrl: trimSlash(baseUrl),
    apiKey: apiKey || 'sk-mock-key',
    modelName,
  };
}

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw ? Number.parseFloat(raw) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

const runtimeDir = path.join(process.cwd(), 'data', 'pi');
const modelsPath = path.join(runtimeDir, 'models.json');
const authPath = path.join(runtimeDir, 'auth.json');

/** 采样参数与 Mastra 时期保持一致（统一透传给 OpenAI 兼容网关） */
function buildSamplingParams(): Record<string, number> {
  const repetitionPenalty = numberEnv('DEFAULT_MODEL_REPETITION_PENALTY', 1.1);
  const penaltyOffset = repetitionPenalty > 1 ? Number((repetitionPenalty - 1).toFixed(2)) : 0;
  return {
    temperature: numberEnv('DEFAULT_MODEL_TEMPERATURE', 0.8),
    top_p: numberEnv('DEFAULT_MODEL_TOP_P', 0.9),
    repetition_penalty: repetitionPenalty,
    frequency_penalty: penaltyOffset,
    presence_penalty: penaltyOffset,
  };
}

function writeModelsJson(config: ResolvedModelConfig): void {
  fs.mkdirSync(runtimeDir, { recursive: true });
  // Key 通过环境变量插值注入，避免明文落盘
  process.env.PI_MODEL_API_KEY = config.apiKey;

  const models = {
    providers: {
      [config.providerId]: {
        name: 'PI Gateway',
        baseUrl: config.baseUrl,
        api: config.api,
        apiKey: '$PI_MODEL_API_KEY',
        models: [
          {
            id: config.modelName,
            name: config.modelName,
            input: ['text', 'image'],
            contextWindow: 128000,
            maxTokens: 8192,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            ...(config.api === 'openai-completions' ? { samplingParams: buildSamplingParams() } : {}),
          },
        ],
      },
    },
  };

  fs.writeFileSync(modelsPath, JSON.stringify(models, null, 2), 'utf-8');
}

let runtimePromise: Promise<ModelRuntime> | undefined;

/** 单例 ModelRuntime（同时写出一份当前环境对应的 models.json） */
export function getModelRuntime(): Promise<ModelRuntime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const config = resolveModelConfig();
      writeModelsJson(config);
      return ModelRuntime.create({ modelsPath, authPath });
    })();
  }
  return runtimePromise;
}

/** 获取当前配置对应的 pi 模型实例 */
export async function getPiModel(): Promise<any> {
  const config = resolveModelConfig();
  const runtime = await getModelRuntime();
  const model = runtime.getModel(config.providerId, config.modelName);
  if (!model) {
    throw new Error(`pi 模型未找到: ${config.providerId}/${config.modelName}`);
  }
  return model;
}
