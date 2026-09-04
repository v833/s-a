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
}

/**
 * 获取当前配置的模型实例
 * 支持动态切换: OpenAI, DeepSeek (OpenAI-compatible), Google Gemini, Anthropic Claude, 自定义模型等
 */
export function getModel(options: ModelConfigOptions = {}): any {
  const provider = options.provider || process.env.DEFAULT_MODEL_PROVIDER || 'openai'

  const defaultModelName = options.modelName || process.env.DEFAULT_MODEL_NAME || 'gpt-4o-mini'

  switch (provider.toLowerCase()) {
    case 'openai': {
      const apiKey = process.env.OPENAI_API_KEY || 'sk-mock-key'
      const baseURL = process.env.OPENAI_BASE_URL
      const isCustomBase = Boolean(baseURL && !baseURL.includes('api.openai.com'))
      const openaiProvider = createOpenAI({
        apiKey,
        ...(baseURL ? { baseURL } : {}),
        compatibility: isCustomBase ? 'compatible' : 'strict'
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
        compatibility: 'compatible'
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
        compatibility: 'compatible'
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
        compatibility: isCustomBase ? 'compatible' : 'strict'
      } as any)
      return isCustomBase ? openaiProvider.chat(defaultModelName) : openaiProvider(defaultModelName)
    }
  }
}

/**
 * 默认模型采样温度 (默认 0.8)
 */
export const defaultTemperature: number = process.env.DEFAULT_MODEL_TEMPERATURE
  ? parseFloat(process.env.DEFAULT_MODEL_TEMPERATURE)
  : 0.8

/**
 * 默认导出的模型实例
 */
export const defaultModel: any = getModel({ temperature: defaultTemperature })
