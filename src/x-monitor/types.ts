/**
 * X (Twitter) 博主监听系统类型定义
 */

export interface MonitoredAccount {
  /** X 平台用户名 (不带 @，如 vista8 / dotey) */
  handle: string;
  /** 博主展示昵称 (如 向阳乔木 / 宝玉) */
  name: string;
  /** 是否启用监听 */
  enabled: boolean;
  /** 是否监听并推送回复 (Replies) */
  includeReplies: boolean;
  /** 是否监听并推送原创/转发推文 (Original Posts) */
  includeOriginal: boolean;
  /** 分类标签列表 */
  tags?: string[];
  /** 博主背景介绍/备注说明 */
  description?: string;
}

export interface XMediaItem {
  type?: string;
  url?: string;
  previewUrl?: string;
}

/** 被回复原推文的上下文 (仅回复推文会填充, 用于展示博主回复的那条推文) */
export interface XReplyContext {
  /** 被回复原推文 ID */
  id: string;
  /** 被回复原推文全文 */
  text: string;
  /** 原推文作者昵称 */
  authorName?: string;
  /** 原推文作者 handle (不带 @) */
  authorHandle?: string;
  /** 原推文链接 */
  url: string;
}

export interface XPostItem {
  id: string;
  text: string;
  authorHandle?: string;
  authorName?: string;
  authorImage?: string;
  authorId?: string;
  conversationId?: string;
  createdUtc: number;
  isReply: boolean;
  isPinned?: boolean | null;
  lang?: string;
  likes?: number;
  replies?: number;
  quotes?: number;
  retweets?: number;
  views?: number;
  bookmarks?: number;
  source?: string;
  url: string;
  media?: XMediaItem[];
}

export interface XAccountState {
  lastSeenTweetId?: string;
  seenIds: string[];
  lastCheckedAt?: number;
  lastTweetTime?: number;
}

export interface XMonitorState {
  version: number;
  lastSyncTime: number;
  accounts: Record<string, XAccountState>;
}

export interface CheckAccountResult {
  handle: string;
  name: string;
  success: boolean;
  totalFetched: number;
  newTweets: XPostItem[];
  pushedCount: number;
  costUsd?: number;
  error?: string;
}
