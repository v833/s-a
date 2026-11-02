import dotenv from 'dotenv';
import { resolveModelConfig } from './runtime/model.js';

// 确保加载环境变量
dotenv.config();

/**
 * 默认模型采样参数
 * 运行时统一写入 pi models.json 的 samplingParams，透传给 OpenAI 兼容网关
 */
export const defaultTemperature: number = process.env.DEFAULT_MODEL_TEMPERATURE
  ? parseFloat(process.env.DEFAULT_MODEL_TEMPERATURE)
  : 0.8;

export const defaultTopP: number = process.env.DEFAULT_MODEL_TOP_P
  ? parseFloat(process.env.DEFAULT_MODEL_TOP_P)
  : 0.9;

export const defaultRepetitionPenalty: number = process.env.DEFAULT_MODEL_REPETITION_PENALTY
  ? parseFloat(process.env.DEFAULT_MODEL_REPETITION_PENALTY)
  : 1.1;

// 映射为 OpenAI 官方标准参数 (frequency_penalty / presence_penalty: 1.1 对应 0.1)
export const defaultFrequencyPenalty: number = defaultRepetitionPenalty > 1.0
  ? Number((defaultRepetitionPenalty - 1.0).toFixed(2))
  : 0.0;

export const defaultPresencePenalty: number = defaultRepetitionPenalty > 1.0
  ? Number((defaultRepetitionPenalty - 1.0).toFixed(2))
  : 0.0;

/**
 * 获取当前运行时生效的模型名称与提供商信息
 */
export function getCurrentModelInfo(): { provider: string; modelName: string } {
  return {
    provider: process.env.DEFAULT_MODEL_PROVIDER || 'openai',
    modelName: resolveModelConfig().modelName,
  };
}

export const currentModelInfo = getCurrentModelInfo();
export const currentModelName = currentModelInfo.modelName;
