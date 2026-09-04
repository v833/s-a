import dotenv from 'dotenv'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createAnthropic } from '@ai-sdk/anthropic'

// 确保加载环境变量
dotenv.config()

export interface ModelConfigOptions {
  provider?: 'openai' | 'deepseek' | 'google' | 'anthropic' | 'custom' | string
  modelName?: string
  temperature?: number
  topP?: number
  repetitionPenalty?: number
}

/**
 * 创建针对 OpenAI 兼容网关 (如 Teamo/DeepSeek/vLLM) 的增强 Fetch 拦截器
 * 确保 repetition_penalty 和 top_p 在下发给三方网关时 100% 完整透传
 */
function createEnhancedFetch(repetitionPenalty?: number, topP?: number) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init && init.body && typeof init.body === 'string') {
      try {
        const bodyObj = JSON.parse(init.body)
        if (bodyObj && typeof bodyObj === 'object') {
          let modified = false
          if (repetitionPenalty !== undefined && bodyObj.repetition_penalty === undefined) {
            bodyObj.repetition_penalty = repetitionPenalty
            modified = true
          }
          if (topP !== undefined && bodyObj.top_p === undefined) {
            bodyObj.top_p = topP
            modified = true
          }
          if (modified) {
            init.body = JSON.stringify(bodyObj)
          }
        }
      } catch {
        // 忽略非 JSON 报文
      }
    }
    return fetch(input, init)
  }
}

/**
 * 获取当前配置的模型实例
 * 支持动态切换: OpenAI, DeepSeek (OpenAI-compatible), Google Gemini, Anthropic Claude, 自定义模型等
 */
export function getModel(options: ModelConfigOptions = {}): any {
  const provider = options.provider || process.env.DEFAULT_MODEL_PROVIDER || 'openai'
  const defaultModelName = options.modelName || process.env.DEFAULT_MODEL_NAME || 'gpt-4o-mini'
  const topP = options.topP ?? defaultTopP
  const repetitionPenalty = options.repetitionPenalty ?? defaultRepetitionPenalty
  const customFetch = createEnhancedFetch(repetitionPenalty, topP)

  switch (provider.toLowerCase()) {
    case 'openai': {
      const apiKey = process.env.OPENAI_API_KEY || 'sk-mock-key'
      const baseURL = process.env.OPENAI_BASE_URL
      const isCustomBase = Boolean(baseURL && !baseURL.includes('api.openai.com'))
      const openaiProvider = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
        compatibility: isCustomBase ? 'compatible' : 'strict',
        fetch: customFetch
      } as any)
      return isCustomBase ? openaiProvider.chat(defaultModelName) : openaiProvider(defaultModelName)
    }

    case 'deepseek': {
      const apiKey = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || 'sk-mock-key'
      const baseURL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1'
      const modelName = options.modelName || process.env.DEEPSEEK_MODEL_NAME || 'deepseek-chat'
      const deepseekProvider = createOpenAI({
        apiKey,
        baseURL,
        compatibility: 'compatible',
        fetch: customFetch
      } as any)
      return deepseekProvider.chat(modelName)
    }

    case 'google': {
      const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || 'mock-key'
      const googleProvider = createGoogleGenerativeAI({
        apiKey
      })
      const modelName = options.modelName || 'gemini-3.7-flash'
      return googleProvider(modelName)
    }

    case 'anthropic': {
      const apiKey = process.env.ANTHROPIC_API_KEY || 'mock-key'
      const anthropicProvider = createAnthropic({
        apiKey
      })
      const modelName = options.modelName || 'claude-3-5-sonnet-20241022'
      return anthropicProvider(modelName)
    }

    case 'custom': {
      const apiKey = process.env.CUSTOM_OPENAI_API_KEY || 'custom-key'
      const baseURL = process.env.CUSTOM_OPENAI_BASE_URL || 'http://localhost:11434/v1'
      const modelName = options.modelName || process.env.CUSTOM_OPENAI_MODEL_NAME || 'llama3.3'
      const customProvider = createOpenAI({
        apiKey,
        baseURL,
        compatibility: 'compatible',
        fetch: customFetch
      } as any)
      return customProvider.chat(modelName)
    }

    default: {
      const apiKey = process.env.OPENAI_API_KEY || 'sk-mock-key'
      const baseURL = process.env.OPENAI_BASE_URL
      const isCustomBase = Boolean(baseURL && !baseURL.includes('api.openai.com'))
      const openaiProvider = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
        compatibility: isCustomBase ? 'compatible' : 'strict',
        fetch: customFetch
      } as any)
      return isCustomBase ? openaiProvider.chat(defaultModelName) : openaiProvider(defaultModelName)
    }
  }
}

/**
 * 默认模型采样参数
 */
export const defaultTemperature: number = process.env.DEFAULT_MODEL_TEMPERATURE
  ? parseFloat(process.env.DEFAULT_MODEL_TEMPERATURE)
  : 0.8

export const defaultTopP: number = process.env.DEFAULT_MODEL_TOP_P
  ? parseFloat(process.env.DEFAULT_MODEL_TOP_P)
  : 0.9

export const defaultRepetitionPenalty: number = process.env.DEFAULT_MODEL_REPETITION_PENALTY
  ? parseFloat(process.env.DEFAULT_MODEL_REPETITION_PENALTY)
  : 1.1

// 映射为 OpenAI 官方标准参数 (frequency_penalty / presence_penalty: 1.1 对应 0.1)
export const defaultFrequencyPenalty: number = defaultRepetitionPenalty > 1.0
  ? Number((defaultRepetitionPenalty - 1.0).toFixed(2))
  : 0.0

export const defaultPresencePenalty: number = defaultRepetitionPenalty > 1.0
  ? Number((defaultRepetitionPenalty - 1.0).toFixed(2))
  : 0.0

/**
 * 默认导出的模型实例
 */
export const defaultModel: any = getModel({
  temperature: defaultTemperature,
  topP: defaultTopP,
  repetitionPenalty: defaultRepetitionPenalty,
})
