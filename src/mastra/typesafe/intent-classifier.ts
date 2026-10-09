/**
 * 基于 TypeSafe Jev (System One) 的智能意图分类器
 *
 * 用于彻底解决简单关键词匹配（如包含“画图”两字）引发的误判问题：
 * 典型误判案例：“...硬是不解释，也不画图，害得我心中没有任何印象...” -> 误触发生图
 */

import { typeSafeClient } from './client.js';
import type { NoulAnswer } from './types.js';

/** 明确的否定或讨论模式（快速短路排除） */
const NON_DRAW_PATTERNS = [
  /也不画图/,
  /不画图/,
  /别画图/,
  /不用画图/,
  /不要画图/,
  /画图(的)?(原理|机制|算法|代码|怎么实现|为什么|区别)/,
  /为什么.*画图/,
  /什么是.*画图/,
  /画图工具.*(有哪些|比较|测评)/,
];

/** 明确的显式生图指令前缀 */
const EXPLICIT_DRAW_PREFIXES = ['/draw', '/image', '画一张', '生成一张', '帮我画', '请画一张'];

/**
 * 智能判断用户消息是否为真正的 AI 图像生成请求
 *
 * @param userQuery 用户的原始输入文本
 * @returns 是否属于生图意图
 */
export async function judgeIsDrawIntent(userQuery: string): Promise<boolean> {
  const trimmed = userQuery.trim();
  if (!trimmed) return false;

  // 1. 显式指令直接命中（0 延迟）
  if (EXPLICIT_DRAW_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return true;
  }

  // 2. 命中反向排除规则（0 延迟）
  if (NON_DRAW_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return false;
  }

  // 3. 检查是否包含潜在的生图关键词
  const hasPotentialDrawKeyword =
    trimmed.includes('画') ||
    trimmed.includes('图') ||
    trimmed.includes('海报') ||
    trimmed.includes('壁纸') ||
    trimmed.includes('插画') ||
    trimmed.includes('头像');

  if (!hasPotentialDrawKeyword) {
    return false;
  }

  // 4. 调用 TypeSafe Jev 进行 System One 结构化意图裁决
  try {
    const res = await typeSafeClient.systemOne(
      trimmed,
      {
        is_draw_request: {
          type: 'noul',
          instructions:
            '用户的核心真实诉求是否为要求 AI 立即生成、绘制或重绘一张图片/画作/海报/插图？如果用户只是在提问理论、聊天反讽、抱怨未配图、讨论画图概念或包含否定句，则为否。',
          criteria: {
            true: '用户希望 AI 立刻绘制或生成图片',
            false: '普通文本问答、理论探讨、技术提问、反讽抱怨或包含否定词',
          },
        },
      },
      { timeoutMs: 3500 }
    );

    const answer = res.answers?.is_draw_request as NoulAnswer | undefined;
    if (answer && typeof answer.noul === 'number') {
      const isDraw = answer.noul >= 0.65;
      console.log(`🧠 [Jev 意图识别] 文本: "${trimmed.slice(0, 30)}..." -> 生图意图概率: ${(answer.noul * 100).toFixed(1)}% (判定: ${isDraw ? '生图' : '通用问答'})`);
      return isDraw;
    }
  } catch (err: any) {
    // 降级回退保护：当 Jev 不可用时，使用严格语义句式匹配
    console.warn(`⚠️ [Jev 意图识别] 调用失败或超时 (${err?.message || err})，降级为精准语义正则`);
  }

  // 5. 降级规则：严格的动宾生图句式（例如：帮我画一个可爱的小猫 / 请生成赛博朋克风格的头像）
  const strictDrawRegex = /^(请|帮我|麻烦|为我)?(画|生成|制作|绘制|设计)(一个|一张|一组)?.*(图|画|头像|壁纸|海报|插画)/i;
  const isImageToImage = trimmed.includes('图生图') || (trimmed.includes('把这张图') && (trimmed.includes('改') || trimmed.includes('变')));

  return strictDrawRegex.test(trimmed) || isImageToImage;
}
