import http from 'node:http'
import dotenv from 'dotenv'
import { jiraAgent } from '../mastra/agents/index.js'
import {
  defaultTemperature,
  defaultTopP,
  defaultRepetitionPenalty,
  defaultFrequencyPenalty,
  defaultPresencePenalty
} from '../mastra/config.js'
import {
  verifyDingTalkSignature,
  sendDingTalkMessage,
  extractAgentReplyText,
  formatContextualQuery,
  extractExecutionMetrics,
  formatMetricsFooter,
  appendCitationWarnings
} from './client.js'
import { sessionManager } from './session.js'
import { sendDingTalkImage } from './media.js'
import { knowledgeManager } from '../mastra/knowledge/index.js'
import { imageGenerator } from '../mastra/image/index.js'
import { extractDingTalkImagesAndQuery } from './vision.js'
import { handleXSlashCommand } from '../x-monitor/slash-handler.js'
import { handleJevSlashCommand } from '../mastra/typesafe/slash-handler.js'
import type { DingTalkCallbackPayload, DingTalkMarkdownMessage } from './types.js'

dotenv.config()

const PORT = Number(process.env.DINGTALK_PORT || process.env.PORT || 3000)
const APP_SECRET = process.env.DINGTALK_APP_SECRET || ''

/**
 * 格式化钉钉 Markdown 响应消息
 */
function buildMarkdownResponse(
  title: string,
  content: string,
  atUserId?: string
): DingTalkMarkdownMessage {
  const atText = atUserId ? `@${atUserId} ` : ''
  return {
    msgtype: 'markdown',
    markdown: {
      title,
      text: `### 📋 ${title}\n\n${atText}${content}\n\n---\n*Powered by Mastra AI*`
    },
    at: atUserId
      ? {
          atUserIds: [atUserId]
        }
      : undefined
  }
}

/**
 * 处理钉钉机器人的消息回调 (HTTP Webhook)
 */
async function handleDingTalkWebhook(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  rawBody: string
) {
  // 1. 签名鉴权 (如果配置了 APP_SECRET)
  if (APP_SECRET) {
    const timestamp = req.headers['timestamp']
    const sign = req.headers['sign']
    const isValid = verifyDingTalkSignature(timestamp, sign, APP_SECRET)

    if (!isValid) {
      console.warn('⚠️ [DingTalk] 签名鉴权失败，拒绝请求')
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ errcode: 403, errmsg: 'Invalid Signature' }))
      return
    }
  }

  // 2. 解析请求体
  let payload: DingTalkCallbackPayload
  try {
    payload = JSON.parse(rawBody)
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ errcode: 400, errmsg: 'Invalid JSON' }))
    return
  }

  // 解析用户提问与可能包含的图片资产 (多模态视觉)
  const { userQuery, images } = await extractDingTalkImagesAndQuery(payload)
  const senderNick = payload.senderNick || '用户'
  const senderStaffId = payload.senderStaffId || payload.senderId
  const sessionWebhook = payload.sessionWebhook

  console.log(
    `\n📩 [DingTalk] 收到来自【${senderNick}】的消息: "${userQuery}" (图片附件数: ${images.length})`
  )

  if (!userQuery && images.length === 0) {
    const emptyReply = buildMarkdownResponse(
      '企业助手提示',
      '你好！我是企业智能问答助手。\n\n- 💡 **技术与业务问答**：支持日常技术探讨、编程协助与联网搜索。\n- 🔬 **DeepSearch 深度调研**：输入 `/deepsearch 主题` 或直接提要求，系统将自动拆解多维度子方向、并发多源权威检索并深度研读网页全文，输出严谨的深度研报。\n- 🖼️ **多模态图像识别**：直接发送截图、报错日志图或架构图，我能精准识别并进行代码排查与分析。\n- 📌 **Jira 研发管理**：直接提及工单号（如 CAD3D-12169），或输入 `/jira` 快速激活。\n- 🗺️ **高德地图出行**：支持天气查询、周边地点检索、两地路线规划（可输入 `/amap` 或直接询问天气/路线）。\n- 🔄 **多轮对话记忆**：默认支持上下文多轮追问；输入 `/clear` 或 `/reset` 可清空当前会话记忆。\n- 📚 **本地问答知识库**：问答全自动沉淀在本地 Markdown 文件中；输入 `/kb` 查看概览，输入 `/kb 关键词` 可直接检索历史记录。\n- 🎨 **AI 绘图与图生图**：支持输入 `/draw 描述` 或让助手画图；支持连续图生图（如“把上一张图改成赛博朋克风”），生成后自动在会话中渲染展示大图。',
      senderStaffId
    )

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(emptyReply))
    return
  }

  // 若用户发送了图片但因钉钉网关异常未能下载成功，给出明确友好的排查与兜底引导
  const hasIncomingImage =
    payload.msgtype === 'picture' ||
    Boolean((payload.content as any)?.downloadCode) ||
    Boolean((payload.content as any)?.pictureDownloadCode) ||
    Boolean(payload.picture?.downloadCode)

  if (images.length === 0 && hasIncomingImage) {
    console.warn('⚠️ [DingTalk] 检测到用户发送了图片，但多次重试后仍未能通过钉钉网关获取到文件流')
    const failReply = buildMarkdownResponse(
      '图片接收提示',
      '⚠️ **未成功获取到图片内容**\n\n钉钉图片服务接口返回了服务器异常 (`HTTP 500 未知错误`)。常见原因与解决建议：\n1. **云端落盘延迟**：钉钉服务器异步存储未就绪，建议稍等 2 秒重新发送一次该图片；\n2. **单聊私信**：在与机器人的单聊窗口中直接发送（钉钉单聊媒体通道权限更完备）；\n3. **直接贴文字/链接**：如果是报错或日志截图，可直接复制关键报错行甩群里，或发送公网可访问的图片 URL。',
      senderStaffId
    )
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(failReply))
    return
  }

  const sessionKey = sessionManager.getSessionKey(payload)

  // 快捷清除上下文指令响应
  if (sessionManager.isClearCommand(userQuery)) {
    sessionManager.clearSession(sessionKey)
    const clearReply = buildMarkdownResponse(
      '会话已重置',
      '🧹 **已清空当前对话上下文记忆**\n\n历史记忆已重置，我们可以开始全新的话题了！',
      senderStaffId
    )
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(clearReply))
    console.log(`🧹 [DingTalk] 用户【${senderNick}】已清空上下文记忆 (${sessionKey})`)
    return
  }

  // 快捷本地知识库检索与概览指令 (/kb 或 /kb 关键词)
  if (userQuery === '/kb' || userQuery.startsWith('/kb ') || userQuery.startsWith('/kb\n')) {
    const kbKeyword = userQuery.replace('/kb', '').trim()
    let kbText = ''
    if (!kbKeyword) {
      const stats = await knowledgeManager.getStats()
      kbText = [
        '### 📚 企业本地知识库概览',
        `- **已沉淀问答总数**: ${stats.totalCount} 篇`,
        `- **存储格式**: Markdown 文件（保存在 \`data/knowledge/qa/\`，索引位于 \`data/knowledge/INDEX.md\`）`,
        '',
        '**最新沉淀问答**: ',
        stats.recentItems.length
          ? stats.recentItems.join('\n')
          : '暂无问答记录（每次有效问答后将全自动沉淀）',
        '',
        '👉 **快速检索**: 发送 `/kb 关键词`（例如 `/kb 天气`、`/kb 网关`）可直接检索知识库。'
      ].join('\n')
    } else {
      const searchRes = await knowledgeManager.search(kbKeyword, 3)
      if (searchRes.length === 0) {
        kbText = `[企业本地知识库] 未检索到与 "${kbKeyword}" 相关的历史问答记录。`
      } else {
        const lines = [`### 🔍 知识库检索结果: "${kbKeyword}"\n`]
        for (let i = 0; i < searchRes.length; i++) {
          const item = searchRes[i]
          lines.push(`**${i + 1}. ${item.title}**`)
          lines.push(`- **问答索引**: \`${item.relativeLink}\``)
          lines.push(`- **历史提问**: ${item.question}`)
          lines.push(`- **解答摘要**: ${item.answerSnippet}`)
          lines.push('')
        }
        kbText = lines.join('\n')
      }
    }

    const kbMsg = buildMarkdownResponse('企业知识库', kbText, senderStaffId)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(kbMsg))
    return
  }

  // 快捷 X (Twitter) 名人动态监听管理指令 (/x 或 /twitter)
  if (userQuery.startsWith('/x') || userQuery.startsWith('/twitter')) {
    const xReply = await handleXSlashCommand(userQuery);
    if (xReply) {
      const xMsg = buildMarkdownResponse('X 博主监听管理', xReply, senderStaffId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(xMsg));
      return;
    }
  }

  // 快捷 TypeSafe System One (Jev) 结构化评估指令 (/jev /typesafe /systemone)
  if (userQuery.startsWith('/jev') || userQuery.startsWith('/typesafe') || userQuery.startsWith('/systemone')) {
    const jevReply = await handleJevSlashCommand(userQuery);
    if (jevReply) {
      const jevMsg = buildMarkdownResponse('TypeSafe Jev 结构化评估', jevReply, senderStaffId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jevMsg));
      return;
    }
  }

  // 3. 设置 4 秒快速同步响应超时防护 (钉钉 Webhook 要求 5 秒内返回)
  let isResponded = false

  const asyncProcess = async () => {
    try {
      const isJiraQuery = userQuery.startsWith('/jira') || /[A-Z0-9]+-\d+/.test(userQuery)
      const isAmapQuery = userQuery.startsWith('/amap') || userQuery.startsWith('/map')
      const isV2EXQuery = userQuery.startsWith('/v2ex') || userQuery.toLowerCase().includes('v2ex')
      const isFengniaoQuery =
        userQuery.startsWith('/fn') ||
        userQuery.startsWith('/fengniao') ||
        userQuery.startsWith('/company') ||
        userQuery.startsWith('/corp') ||
        userQuery.startsWith('/qiye')
      const isDeepSearchQuery =
        userQuery.startsWith('/deepsearch') ||
        userQuery.startsWith('/deep') ||
        userQuery.startsWith('/research') ||
        userQuery.includes('深度搜索') ||
        userQuery.includes('深度调研') ||
        userQuery.includes('深入调研') ||
        userQuery.includes('深入研究')
      const isDrawQuery =
        userQuery.startsWith('/draw') ||
        userQuery.startsWith('/image') ||
        userQuery.includes('画图') ||
        userQuery.includes('生成图片') ||
        userQuery.includes('图生图') ||
        userQuery.includes('把这张图') ||
        userQuery.includes('基于这张图') ||
        (userQuery.includes('改成') &&
          (userQuery.includes('风格') ||
            userQuery.includes('色调') ||
            userQuery.includes('背景') ||
            userQuery.includes('质感')))
      const isVisionQuery = images.length > 0
      let replyTitle = '企业问答助手回复'
      if (isVisionQuery) replyTitle = '图像视觉理解回复'
      else if (isDeepSearchQuery) replyTitle = 'DeepSearch 深度研究报告'
      else if (isFengniaoQuery) replyTitle = '风鸟企业尽调回复'
      else if (isJiraQuery) replyTitle = 'Jira 研发管理回复'
      else if (isAmapQuery) replyTitle = '高德地图服务回复'
      else if (isV2EXQuery) replyTitle = 'V2EX 社区速递回复'
      else if (isDrawQuery) replyTitle = 'AI 图像生成回复'

      // 获取历史上下文并组装多轮消息列表 (前插当前精确日期时间与发言人昵称，辅助模型把握时效与多人语境)
      const history = sessionManager.getMessages(sessionKey)
      const contextualUserQuery = formatContextualQuery(
        userQuery,
        senderNick,
        payload.conversationType === '2'
      )

      let currentUserContent: any = contextualUserQuery
      if (isVisionQuery) {
        currentUserContent = [
          { type: 'text', text: contextualUserQuery },
          ...images.map((img) => ({
            type: 'image',
            image: img.base64DataUrl
          }))
        ]
      }

      const messages = [...history, { role: 'user' as const, content: currentUserContent }]

      if (isDeepSearchQuery && sessionWebhook) {
        sendDingTalkMessage(sessionWebhook, {
          msgtype: 'markdown',
          markdown: {
            title: 'DeepSearch 调研进行中',
            text: '🔬 **DeepSearch 深度研究进行中...**\n\n正在自动拆解研究维度、并发多源权威检索并深入抓取研读网页全文（预计耗时 15~30 秒），请稍候...'
          }
        }).catch(() => {})
      } else if (isFengniaoQuery && sessionWebhook) {
        sendDingTalkMessage(sessionWebhook, {
          msgtype: 'markdown',
          markdown: {
            title: '正在进行风鸟企业尽调',
            text: '🏢 **风鸟企业工商与风险查询中...**\n\n正在调取全国企业信用及工商风险数据库分析中，请稍候...'
          }
        }).catch(() => {})
      } else if (isDrawQuery && sessionWebhook) {
        sendDingTalkMessage(sessionWebhook, {
          msgtype: 'markdown',
          markdown: {
            title: '正在生成图片',
            text: '🎨 **AI 图像绘制中...**\n\n正在为您构思画面并调用模型进行渲染/图生图重绘（预计耗时 40~60 秒），生成完成后将自动在此投放大图，请稍候！'
          }
        }).catch(() => {})
      }

      console.log(
        `🤖 正在调用 Mastra [${jiraAgent.name}] 推理 (历史消息数: ${history.length}, 采样: 温度 ${defaultTemperature} / Top-p ${defaultTopP} / 惩罚 ${defaultRepetitionPenalty}, 模式: ${isVisionQuery ? '多模态图像分析' : isDeepSearchQuery ? 'DeepSearch' : isFengniaoQuery ? '风鸟企业尽调' : isJiraQuery ? 'Jira' : isAmapQuery ? '高德地图' : isV2EXQuery ? 'V2EX' : isDrawQuery ? 'AI绘图' : '通用问答'})...`
      )
      const startTime = Date.now()
      const generateResult = await jiraAgent.generate(
        messages as any,
        {
          maxSteps: 10,
          temperature: defaultTemperature,
          topP: defaultTopP,
          modelSettings: {
            temperature: defaultTemperature,
            topP: defaultTopP,
            frequencyPenalty: defaultFrequencyPenalty,
            presencePenalty: defaultPresencePenalty
          }
        } as any
      )
      const durationMs = Date.now() - startTime
      let replyText = extractAgentReplyText(generateResult)
      const metrics = extractExecutionMetrics(generateResult, durationMs)
      const metricsFooter = formatMetricsFooter(metrics)

      console.log(
        `📊 [DingTalk] 推理完成 | 耗时: ${(durationMs / 1000).toFixed(2)}s | Token: ${metrics.totalTokens} (输入: ${metrics.promptTokens}, 输出: ${metrics.completionTokens}) | 速率: ${metrics.tokensPerSecond} tokens/s`
      )

      // 检查是否有生成的钉钉图片资产 (仅限生图意图消费，防并发误吞其他用户的图片资产)
      const pendingImage = isDrawQuery ? imageGenerator.popPendingImage() : undefined
      const picUrlMatch = replyText.match(/<!--\s*DINGTALK_IMAGE_PIC_URL:\s*([^\s>]+)\s*-->/)
      const targetPicUrl = pendingImage?.publicUrl || (picUrlMatch ? picUrlMatch[1] : undefined)
      const mediaMatch = replyText.match(/<!--\s*DINGTALK_IMAGE_MEDIA_ID:\s*([^\s>]+)\s*-->/)
      const targetMediaId = pendingImage?.mediaId || (mediaMatch ? mediaMatch[1] : undefined)

      // 双重保障 1: 如果正文中未内嵌 markdown 图片标签，但有公网 URL，自动在末尾追加渲染语法
      if (targetPicUrl && !replyText.includes('![')) {
        replyText = `${replyText}\n\n![${pendingImage?.prompt || 'AI 生成图片'}](${targetPicUrl})\n`
      }

      // 追加记录当前轮对话到会话历史 (统一清理 split 分隔标记，保持上下文纯净)
      const cleanHistoryText = replyText.replace(/---SPLIT---/g, '\n\n').trim()
      const historyUserQuery = isVisionQuery
        ? `${contextualUserQuery} [附带图片: ${images.map((i) => i.fileName).join(', ')}]`
        : contextualUserQuery
      sessionManager.appendMessage(sessionKey, { role: 'user', content: historyUserQuery })
      sessionManager.appendMessage(sessionKey, { role: 'assistant', content: cleanHistoryText })

      // 全自动静默记录问答到本地 Markdown 知识库
      const recordedQuestion = isVisionQuery
        ? `${userQuery} (用户上传了图片: ${images.map((i) => i.fileName).join(', ')})`
        : userQuery
      knowledgeManager.recordQA(recordedQuestion, cleanHistoryText).catch((err) => {
        console.error('⚠️ [KnowledgeBase] 自动记录问答异常:', err)
      })

      // 引用核验警示 (只追加到交付文本, 不进会话历史/知识库)
      const citationWarning = await appendCitationWarnings(replyText, generateResult)

      // 组合交付给用户的消息文本 (正文 + 引用核验警示 + 性能指标)
      const deliverText = `${replyText}${citationWarning ?? ''}${metricsFooter}`

      // 检查是否为拟人化多消息拆分协议 (---SPLIT---)
      if (deliverText.includes('---SPLIT---')) {
        const parts = deliverText
          .split(/---SPLIT---/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4)

        if (parts.length > 1) {
          console.log(
            `💬 [DingTalk] 检测到拟人化多分条协议，正在顺序弹出 ${parts.length} 条独立消息气泡...`
          )
          let startIndex = 0
          if (!isResponded) {
            isResponded = true
            const firstMsg = buildMarkdownResponse(replyTitle, parts[0], senderStaffId)
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(firstMsg))
            startIndex = 1
          }

          if (sessionWebhook) {
            for (let i = startIndex; i < parts.length; i++) {
              await new Promise((r) => setTimeout(r, 500))
              const nextMsg = buildMarkdownResponse(replyTitle, parts[i])
              await sendDingTalkMessage(sessionWebhook, nextMsg).catch(() => {})
            }
          }
          console.log(
            `✅ [DingTalk] 已成功向【${senderNick}】交付全部 ${parts.length} 条独立气泡！`
          )
        }
      } else {
        const replyMsg = buildMarkdownResponse(replyTitle, deliverText, senderStaffId)

        // 如果尚未超时且尚未向 HTTP 响应，则直接同步返回
        if (!isResponded) {
          isResponded = true
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(replyMsg))
          console.log(`✅ [DingTalk] 已同步响应【${senderNick}】`)
        } else if (sessionWebhook) {
          // 若已超时，通过 sessionWebhook 异步推送回群
          await sendDingTalkMessage(sessionWebhook, replyMsg)
          console.log(`✅ [DingTalk] 已通过 sessionWebhook 异步推送回复给【${senderNick}】`)
        }
      }

      // 双重保障 2: 向会话发送原生独立大图卡片 (优先使用合法 picURL)
      if (sessionWebhook && (targetPicUrl || targetMediaId)) {
        console.log(
          `🖼️ [DingTalk] 正在向钉钉推送原生大图卡片 (picURL: ${targetPicUrl || 'none'}, mediaId: ${targetMediaId || 'none'})...`
        )
        await sendDingTalkImage({
          webhookUrl: sessionWebhook,
          picUrl: targetPicUrl,
          mediaId: targetMediaId,
          atUserId: senderStaffId
        }).catch((err) => {
          console.error('⚠️ [DingTalk] 推送钉钉大图展示失败:', err)
        })
      }
    } catch (err: any) {
      console.error('❌ [DingTalk] Agent 执行失败:', err)
      const errorMsg = buildMarkdownResponse(
        '处理异常',
        `抱歉，在处理您的请求时遇到问题: ${err?.message || '未知错误'}`
      )

      if (!isResponded) {
        isResponded = true
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(errorMsg))
      } else if (sessionWebhook) {
        await sendDingTalkMessage(sessionWebhook, errorMsg).catch(() => {})
      }
    }
  }

  // 启动后台异步处理任务
  const taskPromise = asyncProcess().catch((err) => {
    console.error('❌ [DingTalk] 异步处理未捕获异常:', err)
  })

  // 等待快速响应 (最多等待 3.5s)，若大模型在 3.5s 内返回则直接 HTTP 同步回复；
  // 若耗时超过 3.5s 则立即向钉钉返回 HTTP empty 释放连接，大模型在后台继续执行并通过 sessionWebhook 异步推送
  await Promise.race([
    taskPromise,
    new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!isResponded) {
          isResponded = true
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ msgtype: 'empty' }))
          console.log(
            `⏳ [DingTalk] 响应耗时超过 3.5s，已向 HTTP 回复 empty，切入 sessionWebhook 后台异步推送模式`
          )
        }
        resolve()
      }, 3500)
    })
  ])
}

/**
 * 启动钉钉 Webhook 监听服务
 */
export function startDingTalkServer(port = PORT) {
  const server = http.createServer((req, res) => {
    const url = req.url || ''
    const method = req.method || 'GET'

    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, timestamp, sign')

    if (method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    // 健康检查
    if (url === '/health' || url === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({ status: 'ok', server: 'Mastra-Jira-Bot', time: new Date().toISOString() })
      )
      return
    }

    // 钉钉 Webhook 接收入口
    if (method === 'POST' && (url.startsWith('/webhook/dingtalk') || url === '/')) {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })

      req.on('end', () => {
        handleDingTalkWebhook(req, res, body).catch((err) => {
          console.error('Webhook 处理未捕获异常:', err)
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ errcode: 500, errmsg: 'Internal Server Error' }))
          }
        })
      })
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ errcode: 404, errmsg: 'Endpoint Not Found' }))
  })

  server.listen(port, () => {
    console.log('\n====================================================')
    console.log(`🤖 Mastra Jira 钉钉群机器人 Webhook 服务已启动！`)
    console.log(`📡 监听端口: http://localhost:${port}`)
    console.log(`🔗 Webhook 回调地址: http://<你的公网IP或域名>:${port}/webhook/dingtalk`)
    console.log(`🩺 健康检查地址: http://localhost:${port}/health`)
    console.log(`🔒 签名鉴权: ${APP_SECRET ? '已开启 (HMAC-SHA256)' : '未配置'}`)
    console.log('====================================================\n')
  })

  return server
}

// 支持直接运行
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  startDingTalkServer()
}
