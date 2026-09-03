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
  });

  if (!response.ok) {
    throw new Error(`钉钉接口请求失败: HTTP ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as { errcode: number; errmsg: string };
  return data;
}
