/**
 * 钉钉多模态视觉服务 (DingTalk Vision & Image Ingestion)
 * 负责接收、下载、解析钉钉图片 (单聊/群聊图片、富文本、截图、公网图片链接) 并转为多模态视觉输入
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { getDingTalkAccessToken } from './streaming.js';
import { imageGenerator } from '../mastra/image/index.js';
import type { DingTalkCallbackPayload } from './types.js';

export interface ExtractedImage {
  buffer: Buffer;
  mimeType: string;
  base64DataUrl: string;
  localPath: string;
  fileName: string;
}

export interface ExtractedMessageInput {
  userQuery: string;
  images: ExtractedImage[];
}

/**
 * 根据文件 Buffer 的 Magic Bytes 智能判定图片真实 MIME 类型
 */
export function detectImageMimeType(buffer: Buffer, fallback = 'image/png'): string {
  if (!buffer || buffer.length < 4) return fallback;

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: 47 49 46 38 ('GIF8')
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return 'image/gif';
  }
  // WebP: 'RIFF'....'WEBP'
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  // BMP: 42 4D ('BM')
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'image/bmp';
  }

  return fallback;
}

/**
 * 根据 MIME 类型获取文件后缀名
 */
export function getExtensionFromMime(mimeType: string): string {
  switch (mimeType) {
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    case 'image/bmp':
      return '.bmp';
    default:
      return '.png';
  }
}

/**
 * 将接收到的图片 Buffer 持久化保存至本地 data/images/received/ 目录
 */
export async function saveReceivedImage(
  buffer: Buffer,
  mimeType: string,
  prefix = 'recv'
): Promise<{ localPath: string; fileName: string }> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const monthDir = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const targetDir = path.join(process.cwd(), 'data', 'images', 'received', monthDir);

  if (!fsSync.existsSync(targetDir)) {
    await fs.mkdir(targetDir, { recursive: true });
  }

  const ext = getExtensionFromMime(mimeType);
  const timeStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const randomStr = Math.random().toString(36).slice(2, 6);
  const fileName = `${prefix}_${timeStr}_${randomStr}${ext}`;
  const localPath = path.join(targetDir, fileName);

  await fs.writeFile(localPath, buffer);
  return { localPath, fileName };
}

/**
 * 辅助毫秒延迟
 */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 通过钉钉 downloadCode 获取文件下载链接并下载为 Buffer (带指数退避重试与多 RobotCode 候选容错)
 * 钉钉接口: POST https://api.dingtalk.com/v1.0/robot/messageFiles/download
 */
export async function downloadDingTalkImageByCode(
  downloadCode: string,
  candidateRobotCodes: string[] = []
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const codesToTry = candidateRobotCodes.length > 0
    ? candidateRobotCodes
    : [
        process.env.DINGTALK_ROBOT_CODE,
        process.env.DINGTALK_CLIENT_ID,
        process.env.DINGTALK_APP_KEY,
      ].filter(Boolean) as string[];

  const maxRetries = 3;
  const retryDelays = [800, 1500, 2500];

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    for (const robotCode of codesToTry) {
      try {
        const accessToken = await getDingTalkAccessToken();

        const res = await fetch('https://api.dingtalk.com/v1.0/robot/messageFiles/download', {
          method: 'POST',
          headers: {
            'x-acs-dingtalk-access-token': accessToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            downloadCode: downloadCode.trim(),
            robotCode: robotCode.trim(),
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (res.status >= 500) {
            console.warn(
              `⏳ [Vision] 钉钉文件服务返回 HTTP ${res.status} (第 ${attempt}/${maxRetries} 次, robotCode: "${robotCode}"): ${errText}`
            );
          } else {
            console.warn(
              `⚠️ [Vision] 换取钉钉图片下载链接失败 (HTTP ${res.status}, robotCode: "${robotCode}"): ${errText}`
            );
          }
          continue;
        }

        const data = (await res.json()) as { downloadUrl?: string; [key: string]: any };
        if (!data.downloadUrl) {
          console.warn('⚠️ [Vision] 钉钉返回数据缺少 downloadUrl:', data);
          continue;
        }

        console.log(`📥 [Vision] 成功解析到钉钉图片临时下载地址，正在抓取内容...`);
        const fileRes = await fetch(data.downloadUrl, {
          signal: AbortSignal.timeout(15000),
        });

        if (!fileRes.ok) {
          console.warn(`⚠️ [Vision] 下载钉钉图片文件失败 (HTTP ${fileRes.status})`);
          continue;
        }

        const arrayBuf = await fileRes.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        const headerMime = fileRes.headers.get('content-type') || '';
        const mimeType = headerMime.startsWith('image/')
          ? headerMime.split(';')[0].trim()
          : detectImageMimeType(buffer);

        console.log(`✅ [Vision] 成功下载钉钉图片 (大小: ${(buffer.length / 1024).toFixed(1)} KB, 类型: ${mimeType})`);
        return { buffer, mimeType };
      } catch (err: any) {
        console.warn(`⚠️ [Vision] 请求 downloadCode 异常 (第 ${attempt}/${maxRetries} 次, robotCode: "${robotCode}"):`, err?.message || err);
      }
    }

    if (attempt < maxRetries) {
      const waitMs = retryDelays[attempt - 1];
      console.log(`⏳ [Vision] 钉钉云端文件可能存在落盘延迟，等待 ${waitMs}ms 后进行重试...`);
      await sleep(waitMs);
    }
  }

  console.error(`❌ [Vision] 重试 ${maxRetries} 次后仍未能下载钉钉图片 (downloadCode: ${downloadCode.slice(0, 16)}...)`);
  return null;
}

/**
 * 下载任意 HTTP/HTTPS 图片地址
 */
export async function downloadHttpImage(
  url: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      console.warn(`⚠️ [Vision] 下载外部图片失败 (${url}): HTTP ${res.status}`);
      return null;
    }

    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const headerMime = res.headers.get('content-type') || '';
    const mimeType = headerMime.startsWith('image/')
      ? headerMime.split(';')[0].trim()
      : detectImageMimeType(buffer);

    return { buffer, mimeType };
  } catch (err: any) {
    console.warn(`⚠️ [Vision] 抓取外部图片 URL 异常:`, err?.message || err);
    return null;
  }
}

/**
 * 从钉钉回调 Payload 中全面提取用户提问与包含的全部图片资产
 */
export async function extractDingTalkImagesAndQuery(
  payload: DingTalkCallbackPayload
): Promise<ExtractedMessageInput> {
  const images: ExtractedImage[] = [];
  const downloadCodes = new Set<string>();
  const imageUrls = new Set<string>();

  // 1. 提取原始文本 (全面覆盖 text.content、content 字符串、content.text、语音 recognition、文件 fileName、卡片 title 等)
  let rawText = payload.text?.content || '';
  if (!rawText && typeof payload.content === 'string') {
    rawText = payload.content;
  }
  const contentObj = (typeof payload.content === 'object' && payload.content !== null ? payload.content : {}) as any;
  if (!rawText && contentObj.text) {
    rawText = contentObj.text;
  }
  if (!rawText && contentObj.content && typeof contentObj.content === 'string') {
    rawText = contentObj.content;
  }
  if (!rawText && contentObj.recognition) {
    // 钉钉语音消息识别结果 (msgtype: audio)
    rawText = contentObj.recognition;
  }
  if (!rawText && contentObj.fileName) {
    // 钉钉文件/附件消息 (msgtype: file)
    rawText = `[收到文件: ${contentObj.fileName}]`;
  }
  if (!rawText && contentObj.title) {
    rawText = contentObj.title;
  }

  // 2. 检查 payload.content 中的各类图片字段
  if (contentObj.downloadCode) downloadCodes.add(contentObj.downloadCode);
  if (contentObj.pictureDownloadCode) downloadCodes.add(contentObj.pictureDownloadCode);

  // 检查 richText 富文本结构
  if (Array.isArray(contentObj.richText)) {
    const richTextSegments: string[] = [];
    for (const item of contentObj.richText) {
      if (item.downloadCode) downloadCodes.add(item.downloadCode);
      if (item.pictureDownloadCode) downloadCodes.add(item.pictureDownloadCode);
      if (item.pictureUrl) imageUrls.add(item.pictureUrl);
      if (item.picUrl) imageUrls.add(item.picUrl);

      // 提取所有文本片段 (兼容包含或不包含 type 属性的结构)
      if (typeof item.text === 'string' && item.text) {
        richTextSegments.push(item.text);
      } else if (typeof item.content === 'string' && item.content) {
        richTextSegments.push(item.content);
      }
    }

    if (richTextSegments.length > 0) {
      const combinedRichText = richTextSegments.join(' ').trim();
      if (!rawText) {
        rawText = combinedRichText;
      } else if (!rawText.includes(combinedRichText)) {
        rawText = `${rawText} ${combinedRichText}`;
      }
    }
  }

  // 检查 picture 对象
  if (payload.picture) {
    if (payload.picture.downloadCode) downloadCodes.add(payload.picture.downloadCode);
    if (payload.picture.pictureDownloadCode) downloadCodes.add(payload.picture.pictureDownloadCode);
    if (payload.picture.pictureUrl) imageUrls.add(payload.picture.pictureUrl);
  }

  // 检查 image 结构
  if (payload.image) {
    if (payload.image.downloadCode) downloadCodes.add(payload.image.downloadCode);
    if (payload.image.picURL) imageUrls.add(payload.image.picURL);
  }

  // 3. 从文本内容中提取 Markdown 图片链接与显式图片 URL
  const mdImgRegex = /!\[.*?\]\((https?:\/\/[^\s\)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdImgRegex.exec(rawText)) !== null) {
    imageUrls.add(match[1]);
  }

  const plainImgRegex = /(https?:\/\/[^\s]+?\.(?:png|jpe?g|webp|gif|bmp)(?:\?[^\s]*)?)/gi;
  while ((match = plainImgRegex.exec(rawText)) !== null) {
    imageUrls.add(match[1]);
  }

  // 提取可能的 RobotCode 标识候选列表 (payload.robotCode, chatbotUserId 等)
  const candidateRobotCodes: string[] = [];
  if (payload.robotCode) candidateRobotCodes.push(payload.robotCode);
  if ((payload as any).chatbotUserId) candidateRobotCodes.push((payload as any).chatbotUserId);
  if (process.env.DINGTALK_ROBOT_CODE) candidateRobotCodes.push(process.env.DINGTALK_ROBOT_CODE);
  if (process.env.DINGTALK_CLIENT_ID) candidateRobotCodes.push(process.env.DINGTALK_CLIENT_ID);
  if (process.env.DINGTALK_APP_KEY) candidateRobotCodes.push(process.env.DINGTALK_APP_KEY);
  const uniqueRobotCodes = [...new Set(candidateRobotCodes.filter(Boolean))];

  // 4. 处理并下载所有 downloadCode
  for (const code of downloadCodes) {
    console.log(`🖼️ [Vision] 正在通过 downloadCode 解析钉钉图片 (候选 RobotCode: ${uniqueRobotCodes.join(', ')})...`);
    const downloaded = await downloadDingTalkImageByCode(code, uniqueRobotCodes);
    if (downloaded) {
      const { localPath, fileName } = await saveReceivedImage(downloaded.buffer, downloaded.mimeType);
      const base64DataUrl = `data:${downloaded.mimeType};base64,${downloaded.buffer.toString('base64')}`;
      images.push({
        buffer: downloaded.buffer,
        mimeType: downloaded.mimeType,
        base64DataUrl,
        localPath,
        fileName,
      });

      // 注册到本地生图单例中，方便后续无缝进行图生图/重绘
      imageGenerator.registerUploadedImage({
        localPath,
        fileName,
        prompt: rawText || '用户上传的参考图片',
      });
    }
  }

  // 5. 处理并下载所有公网图片 URL
  for (const url of imageUrls) {
    console.log(`🌐 [Vision] 正在拉取用户提供的外部图片: ${url.slice(0, 80)}...`);
    const downloaded = await downloadHttpImage(url);
    if (downloaded) {
      const { localPath, fileName } = await saveReceivedImage(downloaded.buffer, downloaded.mimeType);
      const base64DataUrl = `data:${downloaded.mimeType};base64,${downloaded.buffer.toString('base64')}`;
      images.push({
        buffer: downloaded.buffer,
        mimeType: downloaded.mimeType,
        base64DataUrl,
        localPath,
        fileName,
      });

      imageGenerator.registerUploadedImage({
        localPath,
        fileName,
        prompt: rawText || '外部图片链接',
      });
    }
  }

  // 6. 清理并归一化 userQuery
  let cleanedQuery = rawText
    .replace(/!\[.*?\]\((https?:\/\/[^\s\)]+)\)/g, '') // 移除 markdown 图片标记
    .replace(/^@\S+\s*/g, '') // 移除开头的 @机器人 标记 (如 @小钉、@机器人)
    .trim();

  // 若用户仅发送了图片而没有文字输入，或输入仅为默认标记如 "[图片]"
  const hasImageIntent =
    images.length > 0 || downloadCodes.size > 0 || imageUrls.size > 0 || payload.msgtype === 'picture';

  if (!cleanedQuery || cleanedQuery === '[图片]' || cleanedQuery === '【图片】') {
    if (hasImageIntent) {
      cleanedQuery = '请详细分析并说明这张图片的内容（如识别图中的文字、报错信息、架构图解或画面核心要素）。';
    }
  }

  return {
    userQuery: cleanedQuery,
    images,
  };
}
