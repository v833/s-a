/**
 * 钉钉多媒体资产服务 (DingTalk Media Uploader & Sender)
 * 负责本地图片向钉钉媒体库的上传与图片消息推送
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDingTalkAccessToken } from './streaming.js';
import { sendDingTalkMessage } from './client.js';
import type { DingTalkImageMessage } from './types.js';

export interface UploadMediaResult {
  mediaId: string;
  createdAt: number;
  type: string;
}

/**
 * 将本地图片文件或 Buffer 上传至钉钉媒体库
 * 调用接口: POST https://oapi.dingtalk.com/media/upload?access_token=...&type=image
 */
export async function uploadImageToDingTalk(
  source: string | Buffer,
  fileName?: string
): Promise<UploadMediaResult> {
  let fileBuffer: Buffer;
  let finalFileName: string;

  if (typeof source === 'string') {
    fileBuffer = await fs.readFile(source);
    finalFileName = fileName || path.basename(source) || 'image.png';
  } else {
    fileBuffer = source;
    finalFileName = fileName || `image_${Date.now()}.png`;
  }

  const accessToken = await getDingTalkAccessToken();

  const form = new FormData();
  const blob = new Blob([new Uint8Array(fileBuffer)], { type: 'image/png' });
  form.append('media', blob, finalFileName);


  const url = `https://oapi.dingtalk.com/media/upload?access_token=${accessToken}&type=image`;
  const res = await fetch(url, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`上传图片至钉钉媒体库失败 (HTTP ${res.status}): ${errText}`);
  }

  const data = (await res.json()) as any;
  if (data.errcode !== 0 || !data.media_id) {
    throw new Error(`钉钉媒体上传接口返回异常: [${data.errcode}] ${data.errmsg || '未知错误'}`);
  }

  return {
    mediaId: data.media_id,
    createdAt: data.created_at,
    type: data.type || 'image',
  };
}

/**
 * 通过 sessionWebhook 或群 Webhook 直接发送原生图片消息
 */
export async function sendDingTalkImage(options: {
  webhookUrl: string;
  picUrl?: string;
  mediaId?: string;
  atUserId?: string;
  secret?: string;
}): Promise<{ errcode: number; errmsg: string }> {
  const { webhookUrl, picUrl, mediaId, atUserId, secret } = options;

  const imageMsg: DingTalkImageMessage = {
    msgtype: 'image',
    image: {
      picURL: picUrl,
      media_id: mediaId,
    },
    at: atUserId ? { atUserIds: [atUserId] } : undefined,
  };

  return await sendDingTalkMessage(webhookUrl, imageMsg, secret);
}

