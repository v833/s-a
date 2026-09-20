import type { XMediaItem } from './types.js';

/**
 * 将可能受 GFW 阻断或防盗链限制的海外图片 URL（如 pbs.twimg.com）
 * 转换为全球高质量 CDN 代理 URL (wsrv.nl / images.weserv.nl)
 * 确保在钉钉手机端与电脑端内均能 100% 正常秒开渲染
 */
export function getProxiedImageUrl(rawUrl: string): string {
  if (!rawUrl || !rawUrl.startsWith('http')) return '';

  // 如果是 Twitter / X 的图片 CDN 或其他海外受限域名，使用全球 CDN 代理
  if (
    rawUrl.includes('twimg.com') ||
    rawUrl.includes('twitter.com') ||
    rawUrl.includes('x.com') ||
    rawUrl.includes('githubusercontent.com')
  ) {
    return `https://wsrv.nl/?url=${encodeURIComponent(rawUrl)}`;
  }

  return rawUrl;
}

/**
 * 转换推文媒体数组为可在钉钉内直显的图片链接列表
 */
export function getTweetDisplayImageUrls(mediaItems?: XMediaItem[]): string[] {
  if (!mediaItems || mediaItems.length === 0) return [];

  const displayUrls: string[] = [];
  for (const item of mediaItems) {
    const raw = item.url || item.previewUrl;
    if (raw) {
      displayUrls.push(getProxiedImageUrl(raw));
    }
  }

  return displayUrls;
}
