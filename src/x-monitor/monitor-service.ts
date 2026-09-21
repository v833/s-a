import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';
import { sendDingTalkMessage } from '../dingtalk/client.js';
import { tregClient } from '../mastra/treg/client.js';
import { accountManager } from './account-manager.js';
import { getTweetDisplayImageUrls } from './media-helper.js';
import { processTweetWithAI } from './translator.js';
import type { CheckAccountResult, MonitoredAccount, XMonitorState, XPostItem, XReplyContext } from './types.js';

dotenv.config();

const DATA_DIR = join(process.cwd(), 'data');
const STATE_FILE = join(DATA_DIR, 'x-monitor-state.json');

export class XMonitorService {
  private static instance: XMonitorService;
  private state: XMonitorState = {
    version: 1,
    lastSyncTime: 0,
    accounts: {},
  };

  private constructor() {
    this.loadState();
  }

  public static getInstance(): XMonitorService {
    if (!XMonitorService.instance) {
      XMonitorService.instance = new XMonitorService();
    }
    return XMonitorService.instance;
  }

  private loadState(): void {
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
    if (existsSync(STATE_FILE)) {
      try {
        const raw = readFileSync(STATE_FILE, 'utf-8');
        this.state = JSON.parse(raw);
        if (!this.state.accounts) {
          this.state.accounts = {};
        }
      } catch (err) {
        console.error('⚠️ 读取 X 监听状态文件失败，重置状态:', err);
      }
    }
  }

  private saveState(): void {
    try {
      this.state.lastSyncTime = Date.now();
      writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch (err) {
      console.error('⚠️ 保存 X 监听状态文件失败:', err);
    }
  }

  /**
   * 从 Treg (TikHub) 获取指定博主的最新动态（包含推文与回复）
   */
  public async fetchUserPosts(handle: string, limit = 10): Promise<{ tweets: XPostItem[]; costUsd?: number }> {
    const cleanHandle = handle.replace(/^@/, '').trim();
    const res = await tregClient.call('tikhub.x.user.posts', {
      queryParams: {
        screen_name: cleanHandle,
      },
      timeoutMs: 30000,
    });

    const tweets: XPostItem[] = [];
    const userInfo = res?.data?.user;
    const rawTweets = res?.data?.timeline || res?.output?.data?.tweets || res?.data?.tweets || res?.tweets || [];

    if (Array.isArray(rawTweets)) {
      const sliced = rawTweets.slice(0, limit);
      for (const item of sliced) {
        if (item && (item.tweet_id || item.id)) {
          const tweetId = String(item.tweet_id || item.id);
          
          // 解析媒体列表 (支持 photo / video 结构与直接数组)
          const mediaList: { type?: string; url?: string; previewUrl?: string }[] = [];
          if (Array.isArray(item.media)) {
            mediaList.push(...item.media);
          } else if (item.media && typeof item.media === 'object') {
            if (Array.isArray(item.media.photo)) {
              for (const p of item.media.photo) {
                const imgUrl = p.media_url_https || p.url;
                if (imgUrl) mediaList.push({ type: 'photo', url: imgUrl, previewUrl: imgUrl });
              }
            }
            if (Array.isArray(item.media.video)) {
              for (const v of item.media.video) {
                const vThumb = v.media_url_https || v.url;
                if (vThumb) mediaList.push({ type: 'video', url: vThumb, previewUrl: vThumb });
              }
            }
          }

          // 时间戳解析
          let createdUtc = 0;
          if (item.createdUtc) {
            createdUtc = Number(item.createdUtc);
          } else if (item.created_at) {
            const parsedMs = new Date(item.created_at).getTime();
            createdUtc = isNaN(parsedMs) ? 0 : Math.floor(parsedMs / 1000);
          }

          const isReply = Boolean(item.reply_to || item.isReply || item.in_reply_to_status_id_str);

          tweets.push({
            id: tweetId,
            text: item.text || '',
            authorHandle: item.authorHandle || userInfo?.profile || cleanHandle,
            authorName: item.authorName || userInfo?.name || '',
            authorImage: item.authorImage || userInfo?.avatar || '',
            authorId: item.authorId || (userInfo?.id ? String(userInfo.id) : undefined),
            conversationId: item.conversation_id ? String(item.conversation_id) : (item.conversationId || undefined),
            createdUtc,
            isReply,
            isPinned: item.isPinned,
            lang: item.lang,
            likes: Number(item.favorites || item.likes || 0),
            replies: Number(item.replies || 0),
            quotes: Number(item.quotes || 0),
            retweets: Number(item.retweets || 0),
            views: Number(item.views || 0),
            bookmarks: Number(item.bookmarks || 0),
            source: item.source,
            url: item.url || `https://x.com/${cleanHandle}/status/${tweetId}`,
            media: mediaList,
          });
        }
      }
    }

    return {
      tweets,
      costUsd: res?.costUsd,
    };
  }

  /**
   * 获取回复推文所回复的原推文上下文 (tikhub tweet-detail 两次调用: 取父推文 ID -> 取父推文全文)
   * 失败/无父推文时返回 null, 绝不阻塞推送
   */
  private async fetchReplyParentContext(tweetId: string): Promise<XReplyContext | null> {
    try {
      // 1. 获取该回复推文详情, 拿到被回复原推文的 ID
      const detailRes = await tregClient.call('tikhub.x.twitter-web-fetch-tweet-detail', {
        queryParams: { tweet_id: tweetId },
        timeoutMs: 15000,
      });
      const detail = detailRes?.data || detailRes;
      const parentId = detail?.in_reply_to_status_id_str;
      if (!parentId) return null;
      const parentScreenName = detail?.in_reply_to_screen_name || '';

      // 2. 抓取被回复原推文的全文
      const parentRes = await tregClient.call('tikhub.x.twitter-web-fetch-tweet-detail', {
        queryParams: { tweet_id: parentId },
        timeoutMs: 15000,
      });
      const parent = parentRes?.data || parentRes;
      const text = parent?.display_text || parent?.text || '';
      if (!text) return null;

      const authorHandle = parent?.author?.screen_name || parentScreenName;
      return {
        id: parentId,
        text,
        authorName: parent?.author?.name || '',
        authorHandle,
        url: `https://x.com/${authorHandle}/status/${parentId}`,
      };
    } catch (err: any) {
      console.warn(`⚠️ [X Monitor] 获取回复上下文失败 (tweet ${tweetId}):`, err?.message || err);
      return null;
    }
  }

  /**
   * 格式化推文为钉钉群 Markdown 消息卡片 (支持引用背景提炼与英文智能翻译)
   */
  public async formatTweetMarkdown(account: MonitoredAccount, tweet: XPostItem): Promise<{ title: string; markdown: string }> {
    const isReply = tweet.isReply;
    const authorName = tweet.authorName || account.name;
    const authorHandle = tweet.authorHandle || account.handle;
    const typeLabel = isReply ? '💬 互动回复' : '📢 原创新推';
    const title = `${isReply ? '💬' : '📢'} ${authorName} (@${authorHandle}) ${isReply ? '发表了回复' : '发布了新推文'}`;

    // 格式化时间戳
    let timeStr = '刚刚';
    if (tweet.createdUtc > 0) {
      const date = new Date(tweet.createdUtc * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      timeStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    const tagBadges = account.tags && account.tags.length > 0
      ? account.tags.map((t) => `\`#${t}\``).join(' ')
      : '';

    // 并行: 大模型深度提炼 (引用背景 + 中文翻译) 与 回复上下文抓取 (仅回复推文)
    const [aiResult, replyContext] = await Promise.all([
      processTweetWithAI({
        text: tweet.text,
        authorName,
        isReply,
        lang: tweet.lang,
      }),
      isReply ? this.fetchReplyParentContext(tweet.id) : Promise.resolve(null),
    ]);

    const lines: string[] = [
      `### ${typeLabel} ｜ ${authorName}`,
      '',
      `**博主**: [${authorName} (@${authorHandle})](https://x.com/${authorHandle}) ${tagBadges ? ` ${tagBadges}` : ''}`,
      `**类型**: ${isReply ? '💬 **回复互动 (Reply)**' : '📝 **原创推文 (Tweet)**'} ｜ **时间**: \`${timeStr}\``,
      '',
      '---',
      '',
    ];

    // 0. 回复推文: 置顶展示被回复的原推文，便于了解对话上下文
    if (replyContext) {
      const ctxAuthor = replyContext.authorHandle
        ? `**回复了 @${replyContext.authorHandle} 的推文**`
        : '**回复的推文**';
      lines.push(
        `🗨️ ${ctxAuthor}`,
        `> ${replyContext.text.replace(/\n/g, '\n> ')}`,
        `👉 [查看被回复的推文](${replyContext.url})`,
        '',
        '---',
        ''
      );
    }

    // 1. 若检测到引用的文章/推文/回复背景，置顶展示【引用/背景摘要】
    if (aiResult.hasQuotedContext && aiResult.quoteSummary) {
      lines.push(
        '📌 **【引用 / 背景摘要】**',
        `> ${aiResult.quoteSummary.replace(/\n/g, '\n> ')}`,
        '',
        '---',
        ''
      );
    }

    // 2. 正文与翻译内容展示
    if (aiResult.isDualLanguage && aiResult.chineseTranslation) {
      lines.push(
        '🇨🇳 **【中文翻译】**',
        aiResult.chineseTranslation,
        '',
        '🇺🇸 **【原文内容】**',
        `> ${tweet.text.replace(/\n/g, '\n> ')}`,
        ''
      );
    } else {
      lines.push(tweet.text, '');
    }

    // 如果有媒体图片，通过全球高可用 CDN 代理链接内嵌展示，确保钉钉国内客户端 100% 正常秒开
    if (tweet.media && tweet.media.length > 0) {
      const displayUrls = getTweetDisplayImageUrls(tweet.media);
      if (displayUrls.length > 0) {
        lines.push('---');
        for (const imgUrl of displayUrls) {
          lines.push(`![推文配图](${imgUrl})`);
        }
        lines.push('');
      }
    }

    // 互动数据统计
    const stats: string[] = [];
    if (tweet.likes !== undefined && tweet.likes > 0) stats.push(`❤️ ${tweet.likes}`);
    if (tweet.replies !== undefined && tweet.replies > 0) stats.push(`💬 ${tweet.replies}`);
    if (tweet.retweets !== undefined && tweet.retweets > 0) stats.push(`🔄 ${tweet.retweets}`);
    if (tweet.views !== undefined && tweet.views > 0) stats.push(`👁️ ${tweet.views}`);

    if (stats.length > 0) {
      lines.push(`📊 **数据**: ${stats.join(' ｜ ')}`);
      lines.push('');
    }

    lines.push(`👉 [查看 X 原文推文](${tweet.url})`);

    return {
      title,
      markdown: lines.join('\n'),
    };
  }

  /**
   * 推送单条推文到钉钉群
   */
  public async pushTweetToDingTalk(account: MonitoredAccount, tweet: XPostItem): Promise<boolean> {
    const webhookUrl = process.env.DINGTALK_WEBHOOK_URL;
    const secret = process.env.DINGTALK_WEBHOOK_SECRET || process.env.DINGTALK_APP_SECRET;

    const { title, markdown } = await this.formatTweetMarkdown(account, tweet);

    if (!webhookUrl) {
      console.log(`\n📢 [模拟推送 - 未配置钉钉 Webhook] 目标: ${account.name} (@${account.handle})`);
      console.log(`标题: ${title}`);
      console.log(markdown);
      return true;
    }

    try {
      const res = await sendDingTalkMessage(
        webhookUrl,
        {
          msgtype: 'markdown',
          markdown: {
            title,
            text: markdown,
          },
        },
        secret
      );

      if (res.errcode === 0) {
        console.log(`✅ [钉钉推送成功] ${account.name} (@${account.handle}) -> Tweet ID: ${tweet.id}`);
        return true;
      } else {
        console.error(`❌ [钉钉推送返回错误] errcode: ${res.errcode}, errmsg: ${res.errmsg}`);
        return false;
      }
    } catch (err: any) {
      console.error(`❌ [钉钉推送异常]:`, err?.message || err);
      return false;
    }
  }

  /**
   * 检查单个博主的新动态
   * @param account 博主配置
   * @param isFirstInit 是否为首次初始化（如果是首次运行，可选择仅记录基线 ID 不全量推送）
   */
  public async checkAccount(
    account: MonitoredAccount,
    options: { limit?: number; forcePushAll?: boolean } = {}
  ): Promise<CheckAccountResult> {
    const cleanHandle = account.handle.replace(/^@/, '').toLowerCase().trim();
    const handleKey = cleanHandle;

    const result: CheckAccountResult = {
      handle: account.handle,
      name: account.name,
      success: false,
      totalFetched: 0,
      newTweets: [],
      pushedCount: 0,
    };

    if (!account.enabled) {
      return result;
    }

    try {
      const { tweets, costUsd } = await this.fetchUserPosts(account.handle, options.limit || 8);
      result.costUsd = costUsd;
      result.totalFetched = tweets.length;
      result.success = true;

      if (tweets.length === 0) {
        return result;
      }

      // 获取历史已见 ID
      const accountState = this.state.accounts[handleKey] || { seenIds: [] };
      const seenSet = new Set(accountState.seenIds || []);
      const isFirstRun = !accountState.lastCheckedAt && (!accountState.seenIds || accountState.seenIds.length === 0);

      const unreadTweets: XPostItem[] = [];

      for (const tweet of tweets) {
        // 过滤回复或原创
        if (tweet.isReply && !account.includeReplies) continue;
        if (!tweet.isReply && !account.includeOriginal) continue;

        if (!seenSet.has(tweet.id)) {
          unreadTweets.push(tweet);
        }
      }

      // 按发推时间正序排列，保证按时间先后顺序推送到群
      unreadTweets.sort((a, b) => a.createdUtc - b.createdUtc);
      result.newTweets = unreadTweets;

      if (isFirstRun && !options.forcePushAll) {
        // 首次运行：将当前已有推文标记为已读基线，推送最新一条作为初始化通知
        console.log(`ℹ️ [初次监听] 博主 ${account.name} (@${account.handle}) 初次同步，记录基线推文 ${tweets.length} 条。`);
        const latestOne = unreadTweets[unreadTweets.length - 1];
        if (latestOne) {
          await this.pushTweetToDingTalk(account, latestOne);
          result.pushedCount = 1;
        }
      } else {
        // 正常轮询：推送所有未见推文
        for (const tweet of unreadTweets) {
          const ok = await this.pushTweetToDingTalk(account, tweet);
          if (ok) {
            result.pushedCount++;
          }
        }
      }

      // 更新状态
      const allSeenIds = Array.from(new Set([...Array.from(seenSet), ...tweets.map((t) => t.id)]));
      // 只保留最近 150 个 ID 防止无限增长
      const trimmedSeenIds = allSeenIds.slice(-150);

      this.state.accounts[handleKey] = {
        lastSeenTweetId: tweets[0]?.id || accountState.lastSeenTweetId,
        seenIds: trimmedSeenIds,
        lastCheckedAt: Date.now(),
        lastTweetTime: tweets[0]?.createdUtc || accountState.lastTweetTime,
      };

      this.saveState();
      return result;
    } catch (err: any) {
      result.error = err?.message || String(err);
      console.error(`❌ [检查博主失败] ${account.name} (@${account.handle}):`, result.error);
      return result;
    }
  }

  /**
   * 批量检查所有启用的博主
   */
  public async checkAllEnabledAccounts(options: { limit?: number; forcePushAll?: boolean } = {}): Promise<CheckAccountResult[]> {
    const accounts = accountManager.getEnabledAccounts();
    const results: CheckAccountResult[] = [];

    console.log(`🔍 开始检查 ${accounts.length} 位已启用的 X 博主动态...`);

    for (const account of accounts) {
      console.log(`⏳ 正在同步博主: ${account.name} (@${account.handle})...`);
      const res = await this.checkAccount(account, options);
      results.push(res);
      // 适度间隔 1 秒，保持礼貌
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    return results;
  }
}

export const xMonitorService = XMonitorService.getInstance();
