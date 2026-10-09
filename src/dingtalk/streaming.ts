import dotenv from 'dotenv'
import type { DingTalkCallbackPayload } from './types.js'
import { sendDingTalkMessage } from './client.js'

dotenv.config()

const CLIENT_ID = process.env.DINGTALK_CLIENT_ID || process.env.DINGTALK_APP_KEY || ''
const CLIENT_SECRET = process.env.DINGTALK_CLIENT_SECRET || process.env.DINGTALK_APP_SECRET || ''
const CARD_TEMPLATE_ID = process.env.DINGTALK_CARD_TEMPLATE_ID || ''
// AI 卡片流式开关: 显式设为 false/0 时关闭卡片渲染, 降级为 Markdown/SPLIT 消息
const CARD_ENABLED = process.env.DINGTALK_CARD_ENABLED !== 'false' && process.env.DINGTALK_CARD_ENABLED !== '0'

interface AccessTokenCache {
  token: string
  expireTime: number
}

let tokenCache: AccessTokenCache | null = null

/**
 * 获取钉钉开放平台 AccessToken
 */
export async function getDingTalkAccessToken(): Promise<string> {
  const now = Date.now()
  if (tokenCache && tokenCache.expireTime > now + 60000) {
    return tokenCache.token
  }

  const res = await fetch('https://api.dingtalk.com/v1.0/oauth2/accessToken', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      appKey: CLIENT_ID,
      appSecret: CLIENT_SECRET
    }),
    signal: AbortSignal.timeout(5000)
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`获取钉钉 AccessToken 失败 (HTTP ${res.status}): ${errText}`)
  }

  const data = (await res.json()) as any
  if (!data.accessToken) {
    throw new Error(`获取钉钉 AccessToken 响应无 token: ${JSON.stringify(data)}`)
  }

  tokenCache = {
    token: data.accessToken,
    expireTime: now + (data.expireIn || 7200) * 1000
  }

  return data.accessToken
}

/**
 * 投放初始 AI 流式卡片
 */
export async function sendInitialStreamingCard(options: {
  openConversationId: string
  outTrackId: string
  senderStaffId?: string
  initialTitle?: string
  isGroup?: boolean
}): Promise<boolean> {
  if (!CARD_ENABLED || !CARD_TEMPLATE_ID) {
    return false
  }

  try {
    const accessToken = await getDingTalkAccessToken()
    const isGroup = options.isGroup !== false
    // AI 卡片模板固定变量规范: title(标题) + finalContent(最终内容)
    // ⚠️ cardParamMap 的 key 必须与模板中定义的变量名一致，否则投放报 MissingcardData
    // 注意: 流式更新 PUT /v1.0/card/streaming 的 key 须绑定模板「流式 Markdown 组件」变量 content,
    //       与投放阶段用的 finalContent 不同 (实测用 finalContent 做流式 key 会报 unknownError)
    const cardParamMap = {
      title: options.initialTitle || 'Jira AI 助手',
      finalContent: '🤖 正在连接 Jira 系统并检索数据，请稍候...'
      // ⚠️ 勿加 sys_lastMessageI18n：其值为 JSON 字符串，createAndDeliver 会报
      // RequestParameterMalformed / MissingcardData 导致投放失败（钉钉对该字段值校验严格）
    }

    // 钉钉官方推荐的「创建并投放卡片实例」接口 (取代已弃用的 robot/interactiveCards/send)
    // 参考: open.dingtalk.com/document/orgapp/create-and-deliver-cards
    const payload: Record<string, any> = {
      cardTemplateId: CARD_TEMPLATE_ID,
      outTrackId: options.outTrackId,
      callbackType: 'STREAM', // 必须为 STREAM，卡片才支持后续流式增量更新
      cardData: { cardParamMap },
      imGroupOpenSpaceModel: { supportForward: true },
      imRobotOpenSpaceModel: { supportForward: true }
    }

    if (isGroup) {
      payload.openSpaceId = `dtv1.card//IM_GROUP.${options.openConversationId}`
      payload.imGroupOpenDeliverModel = { robotCode: CLIENT_ID }
    } else if (options.senderStaffId) {
      payload.openSpaceId = `dtv1.card//IM_ROBOT.${options.senderStaffId}`
      payload.imRobotOpenDeliverModel = { spaceType: 'IM_ROBOT' }
    } else {
      console.warn('⚠️ [流式卡片] 单聊场景缺少 senderStaffId，无法投放 AI 卡片')
      return false
    }

    console.log(
      `📡 [流式卡片] 正在${isGroup ? '向群聊' : '向单聊'}投放初始 AI 卡片 (outTrackId: ${options.outTrackId}, template: ${CARD_TEMPLATE_ID})...`
    )

    const res = await fetch('https://api.dingtalk.com/v1.0/card/instances/createAndDeliver', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': accessToken
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000)
    })

    const resBody = await res.json().catch(() => ({}))
    if (!res.ok || resBody?.success === false) {
      console.warn(`⚠️ [流式卡片] 初始卡片投放失败 (HTTP ${res.status}): ${JSON.stringify(resBody)}`)
      console.warn(
        '💡 提示: 请确认开放平台应用已开通【Card.Instance.Write】与【Card.Streaming.Write】权限。'
      )
      return false
    }

    console.log('✅ [流式卡片] 初始 AI 卡片投放成功，进入打字机流式增量推送状态！')
    return true
  } catch (err: any) {
    console.warn('⚠️ [流式卡片] 投放 AI 卡片异常，降级为 Markdown 卡片模式:', err?.message || err)
    return false
  }
}

/**
 * 推送 AI 卡片流式更新 chunk (PUT /v1.0/card/streaming)
 */
export async function updateStreamingCardChunk(options: {
  outTrackId: string
  content: string
  isFinalize?: boolean
  key?: string
}): Promise<boolean> {
  if (!CARD_TEMPLATE_ID) return false

  try {
    const accessToken = await getDingTalkAccessToken()
    const res = await fetch('https://api.dingtalk.com/v1.0/card/streaming', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': accessToken
      },
      body: JSON.stringify({
        outTrackId: options.outTrackId,
        guid: `chunk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        key: options.key || 'content', // 绑定模板「流式 Markdown 组件」变量 content (实测: finalContent 会报 unknownError)
        content: options.content,
        isFinalize: Boolean(options.isFinalize),
        isFull: true,
        isError: false
      }),
      signal: AbortSignal.timeout(4000)
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      console.warn(`⚠️ [流式卡片] 流式更新 HTTP ${res.status}: ${errText}`)
      return false
    }
    return true
  } catch (err) {
    return false
  }
}

/**
 * 将超长 Markdown 文本安全分段 (每段 ≤ 3200 字符，按标题/段落无损切分)
 */
export function splitMarkdownIntoSafeChunks(text: string, maxChunkLength: number = 3200): string[] {
  if (!text || text.length <= maxChunkLength) {
    return [text];
  }

  const chunks: string[] = [];
  const lines = text.split('\n');
  let currentChunk = '';

  for (const line of lines) {
    if ((currentChunk + '\n' + line).length > maxChunkLength && currentChunk.trim().length > 0) {
      chunks.push(currentChunk.trim());
      currentChunk = line;
    } else {
      currentChunk = currentChunk ? `${currentChunk}\n${line}` : line;
    }
  }

  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * 钉钉流式打字机渲染器 (Streaming Typewriter Dispatcher)
 */
export async function renderDingTalkStreamingResponse(options: {
  payload: DingTalkCallbackPayload
  fullText: string
  senderStaffId?: string
  title?: string
}) {
  const { payload, fullText, senderStaffId, title = 'Jira 工单回复' } = options
  const sessionWebhook = payload.sessionWebhook
  const conversationId = payload.conversationId || (payload as any).openConversationId || ''
  const outTrackId = `track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  // 0. 优先尝试投放钉钉官方 AI 互动卡片 (AI 流式卡片优先于拟人化分条协议)
  let hasCard = false
  if (CARD_ENABLED && CARD_TEMPLATE_ID && conversationId) {
    hasCard = await sendInitialStreamingCard({
      openConversationId: conversationId,
      outTrackId,
      senderStaffId,
      initialTitle: title,
      isGroup: payload.conversationType === '2'
    })
  }

  // 1. 原生 AI 互动卡片流式打字机渲染 (卡片可用时优先)
  if (hasCard) {
    // 清理拟人化分条标记，避免 `---SPLIT---` 字面量出现在卡片正文
    const cardText = fullText.replace(/---SPLIT---/g, '\n\n')
    const chunkSize = 20 // 每次输出字符量
    let currentLength = 0

    while (currentLength < cardText.length) {
      currentLength = Math.min(currentLength + chunkSize, cardText.length)
      const isFinal = currentLength >= cardText.length
      const sliceText = cardText.slice(0, currentLength)

      await updateStreamingCardChunk({
        outTrackId,
        content: sliceText,
        isFinalize: isFinal
      })

      if (!isFinal) {
        await new Promise((r) => setTimeout(r, 60)) // 控制打字机动画节奏
      }
    }
    console.log('🏁 [流式卡片] 原生 AI 卡片流式打字机渲染完成！')
    return
  }

  // 2. 降级: 拟人化多消息拆分协议 (---SPLIT---)，仅在 AI 卡片不可用时生效
  if (fullText.includes('---SPLIT---') && sessionWebhook) {
    const parts = fullText
      .split(/---SPLIT---/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4); // 单次最多拆分为 4 条，防刷屏防限流

    if (parts.length > 1) {
      console.log(`💬 [多消息连发] 检测到拟人化分条协议，即将顺序弹出 ${parts.length} 条独立消息气泡...`);
      const isGroup = payload.conversationType === '2';
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        // 私聊场景无需 @ 用户；仅群聊首条消息 @ 发言人以提醒
        const atText = i === 0 && isGroup && senderStaffId ? `@${senderStaffId} ` : '';

        await sendDingTalkMessage(sessionWebhook, {
          msgtype: 'markdown',
          markdown: {
            title: title || '助手回复',
            text: `${atText}${part}`,
          },
          at: i === 0 && isGroup && senderStaffId ? { atUserIds: [senderStaffId] } : undefined,
        });

        // 间隔 500ms 模拟真人发送节奏并保障钉钉客户端顺序一致
        if (i < parts.length - 1) {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      console.log(`🏁 [多消息连发] 全部 ${parts.length} 条独立消息气泡已成功交付！`);
      return;
    }
  }

  // 3. 降级模式: SessionWebhook 回复 Markdown 卡片 (支持超长文本智能分段与全局 Webhook 兜底)
  const isGroup = payload.conversationType === '2';
  const chunks = splitMarkdownIntoSafeChunks(fullText, 3200);

  const fallbackWebhook = process.env.DINGTALK_WEBHOOK_URL;
  const fallbackSecret = process.env.DINGTALK_WEBHOOK_SECRET;

  const targetWebhook = sessionWebhook || fallbackWebhook;
  if (!targetWebhook) {
    console.warn('⚠️ [DingTalk] 未找到有效的 sessionWebhook 或 DINGTALK_WEBHOOK_URL，无法发送回复');
    return;
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const atText = i === 0 && isGroup && senderStaffId ? `@${senderStaffId} ` : '';
    const partTitle = chunks.length > 1 ? `${title} (${i + 1}/${chunks.length})` : title;
    const footer = i === chunks.length - 1 ? `\n\n---\n*Powered by Mastra AI*` : '';

    try {
      const sendRes = await sendDingTalkMessage(
        targetWebhook,
        {
          msgtype: 'markdown',
          markdown: {
            title: partTitle,
            text: `### 📋 ${partTitle}\n\n${atText}${chunk}${footer}`,
          },
          at: i === 0 && isGroup && senderStaffId ? { atUserIds: [senderStaffId] } : undefined,
        },
        targetWebhook === fallbackWebhook ? fallbackSecret : undefined
      );

      // 如果 sessionWebhook 业务错误 (如超时 300001 或过长)，自动尝试全局 Webhook 兜底
      if (sendRes.errcode !== 0 && sessionWebhook && fallbackWebhook && targetWebhook === sessionWebhook) {
        console.warn(`⚠️ [DingTalk] SessionWebhook 状态码 ${sendRes.errcode} (${sendRes.errmsg})，自动切换全局 Webhook 兜底...`);
        await sendDingTalkMessage(
          fallbackWebhook,
          {
            msgtype: 'markdown',
            markdown: {
              title: partTitle,
              text: `### 📋 ${partTitle}\n\n${atText}${chunk}${footer}`,
            },
            at: i === 0 && isGroup && senderStaffId ? { atUserIds: [senderStaffId] } : undefined,
          },
          fallbackSecret
        ).catch(() => {});
      }
    } catch (err: any) {
      if (sessionWebhook && fallbackWebhook && targetWebhook === sessionWebhook) {
        console.warn(`⚠️ [DingTalk] SessionWebhook 发送异常 (${err.message})，自动切换全局 Webhook 兜底...`);
        await sendDingTalkMessage(
          fallbackWebhook,
          {
            msgtype: 'markdown',
            markdown: {
              title: partTitle,
              text: `### 📋 ${partTitle}\n\n${atText}${chunk}${footer}`,
            },
            at: i === 0 && isGroup && senderStaffId ? { atUserIds: [senderStaffId] } : undefined,
          },
          fallbackSecret
        ).catch(() => {});
      }
    }

    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 600)); // 避免触发钉钉速率限制并保障阅读顺序
    }
  }

  console.log(`✅ [流式渲染] Markdown 消息交付完成 (共 ${chunks.length} 个分段)。`);
}

