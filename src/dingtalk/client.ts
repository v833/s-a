import crypto from 'node:crypto';
import type { DingTalkMessage } from './types.js';

/**
 * 计算钉钉 Webhook 签名 (HMAC-SHA256)
 */
export function generateDingTalkSign(secret: string, timestamp: number): string {
  const stringToSign = `${timestamp}\n${secret}`;
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(stringToSign);
  return hmac.digest('base64');
}

/**
 * 校验钉钉 HTTP 回调请求头中的签名 (Outgoing Webhook 鉴权)
 */
export function verifyDingTalkSignature(
  timestamp: string | string[] | undefined,
  sign: string | string[] | undefined,
  secret: string
): boolean {
  if (!timestamp || !sign || !secret) {
    return false;
  }

  const ts = Array.isArray(timestamp) ? timestamp[0] : timestamp;
  const signature = Array.isArray(sign) ? sign[0] : sign;

  // 校验时间戳防重放 (允许 1 小时内的时间差)
  const timeDiff = Math.abs(Date.now() - Number(ts));
  if (isNaN(timeDiff) || timeDiff > 3600 * 1000) {
    return false;
  }

  const expectedSign = generateDingTalkSign(secret, Number(ts));
  return expectedSign === signature;
}

/**
 * 向钉钉群 Webhook 发送消息 (支持 sessionWebhook 或 Incoming Webhook)
 */
export async function sendDingTalkMessage(
  webhookUrl: string,
  message: DingTalkMessage,
  secret?: string
): Promise<{ errcode: number; errmsg: string }> {
  let targetUrl = webhookUrl;

  // 如果提供了 secret，则为 URL 附加 timestamp 和 sign 参数
  if (secret && !targetUrl.includes('timestamp=')) {
    const timestamp = Date.now();
    const sign = encodeURIComponent(generateDingTalkSign(secret, timestamp));
    const separator = targetUrl.includes('?') ? '&' : '?';
    targetUrl = `${targetUrl}${separator}timestamp=${timestamp}&sign=${sign}`;
  }

  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`钉钉接口请求失败: HTTP ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as { errcode: number; errmsg: string };
  return data;
}

/**
 * 从 Mastra Agent 的推理结果中深度提取有效回复文本
 * 优先级: 正式正文 text -> 思考链 reasoningText -> steps 历史输出 -> toolResults 工具结果 -> 友好兜底
 */
export function extractAgentReplyText(generateResult: any): string {
  if (!generateResult) {
    return '已完成处理，暂无文本回复。';
  }

  // 1. 优先使用模型正式正文输出
  const text = generateResult.text?.trim();
  if (text) return text;

  // 2. 回退检查 reasoningText / reasoning (针对思考型模型如 Gemini Flash Thinking, DeepSeek-R1)
  const reasoning = generateResult.reasoningText?.trim() || generateResult.reasoning?.trim();
  if (reasoning) {
    console.log('💡 [Agent] 正文为空，回退提取 reasoningText 思考链输出作为回复');
    return reasoning;
  }

  // 3. 回退检查 steps 中是否包含某个 step 的非空 text
  if (Array.isArray(generateResult.steps) && generateResult.steps.length > 0) {
    for (let i = generateResult.steps.length - 1; i >= 0; i--) {
      const stepText = generateResult.steps[i]?.text?.trim();
      if (stepText) return stepText;
    }

    // 4. 如果所有 step 的 text 都为空，但有工具执行返回的结果 (如 web_search 返回了搜索摘要)
    const lastStepWithResults = [...generateResult.steps]
      .reverse()
      .find((s: any) => Array.isArray(s.toolResults) && s.toolResults.length > 0);

    if (lastStepWithResults) {
      const toolOutput = lastStepWithResults.toolResults
        .map((tr: any) => {
          const res = tr.result;
          if (typeof res === 'string') return res;
          if (typeof res === 'object') return JSON.stringify(res, null, 2);
          return '';
        })
        .filter(Boolean)
        .join('\n\n');

      if (toolOutput) {
        console.log('💡 [Agent] 正文与思考均为空，提取工具执行结果 (toolResults) 作为回复');
        return toolOutput;
      }
    }
  }

  return '已处理完成，本次未生成更多文本内容。如需联网检索，建议补充具体关键词再次提问。';
}

/**
 * 格式化送入大模型及会话历史的用户消息
 * 在消息前插入当前时间戳（精确到秒），并在群聊时附带发言人昵称，辅助模型掌握即时时效性与多人语境
 */
export function formatContextualQuery(userQuery: string, senderNick?: string, isGroup = false): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  if (senderNick) {
    return `[${dateStr}] [${senderNick}]: ${userQuery}`;
  }
  return `[${dateStr}]: ${userQuery}`;
}
