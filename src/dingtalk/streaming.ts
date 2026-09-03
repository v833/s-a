import dotenv from 'dotenv'
import type { DingTalkCallbackPayload } from './types.js'
import { sendDingTalkMessage } from './client.js'

dotenv.config()

const CLIENT_ID = process.env.DINGTALK_CLIENT_ID || process.env.DINGTALK_APP_KEY || ''
const CLIENT_SECRET = process.env.DINGTALK_CLIENT_SECRET || process.env.DINGTALK_APP_SECRET || ''
const CARD_TEMPLATE_ID = process.env.DINGTALK_CARD_TEMPLATE_ID || ''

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
}): Promise<boolean> {
  if (!CARD_TEMPLATE_ID) {
    return false
  }

  try {
    const accessToken = await getDingTalkAccessToken()
    const payload = {
      cardTemplateId: CARD_TEMPLATE_ID,
      openConversationId: options.openConversationId,
      conversationType: 1, // 1: 群聊, 0: 单聊
      outTrackId: options.outTrackId,
      robotCode: CLIENT_ID,
      cardData: {
        cardParamMap: {
          title: options.initialTitle || 'Jira AI 助手',
          content: '🤖 正在连接 Jira 系统并检索数据，请稍候...',
          markdown: '🤖 正在连接 Jira 系统并检索数据，请稍候...',
          msg: '🤖 正在连接 Jira 系统并检索数据，请稍候...',
          sys_lastMessageI18n: JSON.stringify({ zh_CN: options.initialTitle || 'Jira AI 助手回复' })
        }
      },
      userIdType: 1
    }

    console.log(
      `📡 [流式卡片] 正在向群聊投放初始 AI 卡片 (outTrackId: ${options.outTrackId}, template: ${CARD_TEMPLATE_ID})...`
    )

    const res = await fetch('https://api.dingtalk.com/v1.0/im/v1.0/robot/interactiveCards/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-acs-dingtalk-access-token': accessToken
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000)
    })

    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      console.warn(`⚠️ [流式卡片] 初始卡片投放接口返回 HTTP ${res.status}: ${errBody}`)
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
        key: options.key || 'content',
        content: options.content,
        isFinalize: Boolean(options.isFinalize),
        isFull: true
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

  // 0. 检查是否为拟人化多消息拆分协议 (---SPLIT---)
  if (fullText.includes('---SPLIT---') && sessionWebhook) {
    const parts = fullText
      .split(/---SPLIT---/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4); // 单次最多拆分为 4 条，防刷屏防限流

    if (parts.length > 1) {
      console.log(`💬 [多消息连发] 检测到拟人化分条协议，即将顺序弹出 ${parts.length} 条独立消息气泡...`);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const atText = i === 0 && senderStaffId ? `@${senderStaffId} ` : '';

        await sendDingTalkMessage(sessionWebhook, {
          msgtype: 'markdown',
          markdown: {
            title: title || '助手回复',
            text: `${atText}${part}`,
          },
          at: i === 0 && senderStaffId ? { atUserIds: [senderStaffId] } : undefined,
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

  // 1. 检查并尝试使用钉钉官方 AI 互动卡片流式输出

  let hasCard = false
  if (CARD_TEMPLATE_ID && conversationId) {
    hasCard = await sendInitialStreamingCard({
      openConversationId: conversationId,
      outTrackId,
      senderStaffId,
      initialTitle: title
    })
  }

  // 2. 原生 AI 互动卡片流式打字机渲染
  if (hasCard) {
    const chunkSize = 20 // 每次输出字符量
    let currentLength = 0

    while (currentLength < fullText.length) {
      currentLength = Math.min(currentLength + chunkSize, fullText.length)
      const isFinal = currentLength >= fullText.length
      const sliceText = fullText.slice(0, currentLength)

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

  // 3. 降级模式: SessionWebhook 回复 Markdown 卡片
  if (sessionWebhook) {
    const atText = senderStaffId ? `@${senderStaffId} ` : ''
    await sendDingTalkMessage(sessionWebhook, {
      msgtype: 'markdown',
      markdown: {
        title,
        text: `### 📋 ${title}\n\n${atText}${fullText}\n\n---\n*Powered by Mastra AI*`
      },
      at: senderStaffId ? { atUserIds: [senderStaffId] } : undefined
    })
    console.log('✅ [流式渲染] Markdown 消息已成功交付。')
  }
}
