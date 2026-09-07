/**
 * 钉钉群机器人回调请求 Body 结构 (Outgoing Webhook)
 */
export interface DingTalkCallbackPayload {
  msgtype: 'text' | 'markdown' | 'picture' | 'richText' | 'image' | string;
  text?: {
    content: string;
  };
  content?: {
    downloadCode?: string;
    pictureDownloadCode?: string;
    recognition?: string;
    richText?: Array<{
      type?: string;
      text?: string;
      downloadCode?: string;
      pictureDownloadCode?: string;
      [key: string]: any;
    }>;
    [key: string]: any;
  };
  picture?: {
    downloadCode?: string;
    pictureDownloadCode?: string;
    pictureUrl?: string;
    [key: string]: any;
  };
  image?: {
    picURL?: string;
    media_id?: string;
    downloadCode?: string;
    [key: string]: any;
  };
  msgId?: string;
  createAt?: number;
  conversationType?: '1' | '2'; // 1: 单聊, 2: 群聊
  conversationId?: string;
  conversationTitle?: string;
  senderId?: string;
  senderNick?: string;
  senderCorpId?: string;
  senderStaffId?: string;
  robotCode?: string;
  chatbotUserId?: string;
  chatbotCorpId?: string;
  sessionWebhook?: string;
  sessionWebhookExpiredTime?: number;
  isAdmin?: boolean;
}

/**
 * 钉钉响应/发送的 Text 消息格式
 */
export interface DingTalkTextMessage {
  msgtype: 'text';
  text: {
    content: string;
  };
  at?: {
    atMobiles?: string[];
    atUserIds?: string[];
    isAtAll?: boolean;
  };
}

/**
 * 钉钉响应/发送的 Markdown 消息格式
 */
export interface DingTalkMarkdownMessage {
  msgtype: 'markdown';
  markdown: {
    title: string;
    text: string;
  };
  at?: {
    atMobiles?: string[];
    atUserIds?: string[];
    isAtAll?: boolean;
  };
}

/**
 * 钉钉响应/发送的 Image 图片消息格式
 */
export interface DingTalkImageMessage {
  msgtype: 'image';
  image: {
    picURL?: string;
    media_id?: string;
  };
  at?: {

    atMobiles?: string[];
    atUserIds?: string[];
    isAtAll?: boolean;
  };
}

export type DingTalkMessage = DingTalkTextMessage | DingTalkMarkdownMessage | DingTalkImageMessage;

