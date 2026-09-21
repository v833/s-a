import dotenv from 'dotenv';
import { DWClient, TOPIC_ROBOT } from 'dingtalk-stream';
import { jiraAgent } from '../mastra/agents/index.js';
import {
  defaultTemperature,
  defaultTopP,
  defaultRepetitionPenalty,
  defaultFrequencyPenalty,
  defaultPresencePenalty,
} from '../mastra/config.js';
import {
  sendDingTalkMessage,
  extractAgentReplyText,
  formatContextualQuery,
  extractExecutionMetrics,
  formatMetricsFooter,
  appendCitationWarnings,
} from './client.js';
import { renderDingTalkStreamingResponse } from './streaming.js';
import { sessionManager } from './session.js';
import { sendDingTalkImage } from './media.js';
import { knowledgeManager } from '../mastra/knowledge/index.js';
import { imageGenerator } from '../mastra/image/index.js';
import { extractDingTalkImagesAndQuery } from './vision.js';
import { handleXSlashCommand } from '../x-monitor/slash-handler.js';
import { handleJevSlashCommand } from '../mastra/typesafe/slash-handler.js';
import type { DingTalkCallbackPayload } from './types.js';





dotenv.config();

const CLIENT_ID = process.env.DINGTALK_CLIENT_ID || process.env.DINGTALK_APP_KEY || '';
const CLIENT_SECRET = process.env.DINGTALK_CLIENT_SECRET || process.env.DINGTALK_APP_SECRET || '';

/**
 * 启动钉钉 Stream 模式客户端 (WebSocket 双向长连接 + 流式渲染)
 */
export async function startDingTalkStreamClient() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('❌ [Stream 模式] 未检测到 Client ID (AppKey) 或 Client Secret (AppSecret)。');
    console.log('请在 .env 文件中配置以下两项：');
    console.log('  DINGTALK_CLIENT_ID=your_app_key (如 dingxxxxxx)');
    console.log('  DINGTALK_CLIENT_SECRET=your_app_secret (如 SECxxx 或 AppSecret)\n');
    process.exit(1);
  }

  console.log('====================================================');
  console.log('🚀 正在启动 Mastra 钉钉 Stream 长连接客户端 (支持流式渲染)...');
  console.log(`🔑 Client ID: ${CLIENT_ID.slice(0, 8)}...`);
  console.log('📡 连接模式: 官方 WebSocket 实时双向长连接 (无需公网 IP)');
  console.log('✨ 渲染模式: 支持 AI 卡片流式打字机渲染 (Streaming Cards)');
  console.log('====================================================\n');

  const client = new DWClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    debug: false,
  });

  // 注册群聊机器人 @ 消息监听
  client.registerCallbackListener(TOPIC_ROBOT, async (downstream) => {
    const { messageId } = downstream.headers;
    let payload: DingTalkCallbackPayload;

    try {
      payload = JSON.parse(downstream.data);
    } catch (e) {
      console.error('解析 Stream 消息失败:', e);
      client.socketCallBackResponse(messageId, { status: 'SUCCESS' });
      return;
    }

    // 1. 立即向钉钉网关发送 ACK 响应，防止消息重试与网络超时
    client.socketCallBackResponse(messageId, {
      code: 200,
      headers: {},
      message: 'SUCCESS',
      data: JSON.stringify({ status: 'ok' }),
    });

    // 2. 重点：脱离当前回调事件栈，以独立的异步任务并发处理消息
    // 确保 listener 能够瞬时返回，WebSocket 连接永远不阻塞后续用户消息接收，支持多人同时并发提问！
    void (async () => {
      try {
        await processStreamMessage(payload);
      } catch (fatalErr: any) {
        console.error('❌ [Stream] 异步消息处理未捕获异常:', fatalErr?.message || fatalErr);
      }
    })();
  });

  try {
    await client.connect();
    console.log('🟢 [Stream] 与钉钉官方网关长连接已建立，正在实时监听群聊消息...\n');
  } catch (err: any) {
    console.error('❌ [Stream] 连接失败:', err?.message || err);
    console.log('请检查 DINGTALK_CLIENT_ID (AppKey) 与 DINGTALK_CLIENT_SECRET (AppSecret) 是否正确。');
  }

  return client;
}

/**
 * 独立的异步非阻塞消息处理器 (支持多人全并发执行)
 */
async function processStreamMessage(payload: DingTalkCallbackPayload) {
  // 解析用户提问与可能包含的图片资产 (多模态视觉)
  const { userQuery, images } = await extractDingTalkImagesAndQuery(payload);
  const senderNick = payload.senderNick || '用户';
  const senderStaffId = payload.senderStaffId || payload.senderId;
  const sessionWebhook = payload.sessionWebhook;

  console.log(`\n📩 [Stream] 收到来自【${senderNick}】的消息: "${userQuery}" (图片附件数: ${images.length})`);

  if (!userQuery && images.length === 0) {
    console.log(`ℹ️ [Stream] 收到空消息 (用户未输入文字或非文本消息类型): msgtype=${payload.msgtype}, text=${JSON.stringify(payload.text || {})}, content=${JSON.stringify(payload.content || {})}`);
    if (sessionWebhook) {
      await sendDingTalkMessage(sessionWebhook, {
        msgtype: 'markdown',
        markdown: {
          title: '企业助手提示',
          text: '你好！我是企业智能问答助手。\n\n- 💡 **技术与业务问答**：支持日常技术探讨、编程协助与联网搜索。\n- 🔬 **DeepSearch 深度调研**：输入 `/deepsearch 主题` 或直接提要求，系统将自动拆解多维度子方向、并发多源权威检索并深度研读网页全文，输出严谨的深度研报。\n- 🖼️ **多模态图像识别**：直接发送截图、报错日志图或架构图，我能精准识别并进行代码排查与分析。\n- 📌 **Jira 研发管理**：直接提及工单号（如 CAD3D-12169），或输入 `/jira` 快速激活。\n- 🗺️ **高德地图出行**：支持天气查询、周边地点检索、两地路线规划（可输入 `/amap` 或直接询问天气/路线）。\n- 🔄 **多轮对话记忆**：默认支持上下文多轮追问；输入 `/clear` 或 `/reset` 可清空当前会话记忆。\n- 📚 **本地问答知识库**：问答全自动沉淀在本地 Markdown 文件中；输入 `/kb` 查看概览，输入 `/kb 关键词` 可直接检索历史记录。\n- 🎨 **AI 绘图与图生图**：支持输入 `/draw 描述` 或让助手画图；支持连续图生图（如“把上一张图改成赛博朋克风”），生成后自动在会话中渲染展示大图。',
        },
      });
    }
    return;
  }

  // 若用户发送了图片但因钉钉网关异常未能下载成功，给出明确友好的排查与兜底引导
  const hasIncomingImage =
    payload.msgtype === 'picture' ||
    Boolean((payload.content as any)?.downloadCode) ||
    Boolean((payload.content as any)?.pictureDownloadCode) ||
    Boolean(payload.picture?.downloadCode);

  if (images.length === 0 && hasIncomingImage) {
    console.warn('⚠️ [Stream] 检测到用户发送了图片，但多次重试后仍未能通过钉钉网关获取到文件流');
    if (sessionWebhook) {
      await sendDingTalkMessage(sessionWebhook, {
        msgtype: 'markdown',
        markdown: {
          title: '图片接收提示',
          text: '⚠️ **未成功获取到图片内容**\n\n钉钉图片服务接口返回了服务器异常 (`HTTP 500 未知错误`)。常见原因与解决建议：\n1. **云端落盘延迟**：钉钉服务器异步存储未就绪，建议稍等 2 秒重新发送一次该图片；\n2. **单聊私信**：在与机器人的单聊窗口中直接发送（钉钉单聊媒体通道权限更完备）；\n3. **直接贴文字/链接**：如果是报错或日志截图，可直接复制关键报错行甩群里，或发送公网可访问的图片 URL。',
        },
      });
    }
    return;
  }

  const sessionKey = sessionManager.getSessionKey(payload);

  // 快捷清除上下文指令响应
  if (sessionManager.isClearCommand(userQuery)) {
    sessionManager.clearSession(sessionKey);
    const clearReply = '🧹 **已清空当前对话上下文记忆**\n\n历史记忆已重置，我们可以开始全新的话题了！';
    await renderDingTalkStreamingResponse({
      payload,
      fullText: clearReply,
      senderStaffId,
      title: '会话已重置',
    });
    console.log(`🧹 [Stream] 用户【${senderNick}】已清空上下文记忆 (${sessionKey})`);
    return;
  }

  // 快捷本地知识库检索与概览指令 (/kb 或 /kb 关键词)
  if (userQuery === '/kb' || userQuery.startsWith('/kb ') || userQuery.startsWith('/kb\n')) {
    const kbKeyword = userQuery.replace('/kb', '').trim();
    let kbReply = '';
    if (!kbKeyword) {
      const stats = await knowledgeManager.getStats();
      kbReply = [
        '### 📚 企业本地知识库概览',
        `- **已沉淀问答总数**: ${stats.totalCount} 篇`,
        `- **存储格式**: Markdown 文件（保存在 \`data/knowledge/qa/\`，索引位于 \`data/knowledge/INDEX.md\`）`,
        '',
        '**最新沉淀问答**: ',
        stats.recentItems.length ? stats.recentItems.join('\n') : '暂无问答记录（每次有效问答后将全自动沉淀）',
        '',
        '👉 **快速检索**: 发送 `/kb 关键词`（例如 `/kb 天气`、`/kb 网关`）可直接检索知识库。',
      ].join('\n');
    } else {
      const searchRes = await knowledgeManager.search(kbKeyword, 3);
      if (searchRes.length === 0) {
        kbReply = `[企业本地知识库] 未检索到与 "${kbKeyword}" 相关的历史问答记录。`;
      } else {
        const lines = [`### 🔍 知识库检索结果: "${kbKeyword}"\n`];
        for (let i = 0; i < searchRes.length; i++) {
          const item = searchRes[i];
          lines.push(`**${i + 1}. ${item.title}**`);
          lines.push(`- **问答索引**: \`${item.relativeLink}\``);
          lines.push(`- **历史提问**: ${item.question}`);
          lines.push(`- **解答摘要**: ${item.answerSnippet}`);
          lines.push('');
        }
        kbReply = lines.join('\n');
      }
    }

    await renderDingTalkStreamingResponse({
      payload,
      fullText: kbReply,
      senderStaffId,
      title: '企业知识库',
    });
    return;
  }

  // 快捷 X (Twitter) 名人动态监听管理指令 (/x 或 /twitter)
  if (userQuery.startsWith('/x') || userQuery.startsWith('/twitter')) {
    const xReply = await handleXSlashCommand(userQuery);
    if (xReply) {
      await renderDingTalkStreamingResponse({
        payload,
        fullText: xReply,
        senderStaffId,
        title: 'X 博主监听管理',
      });
      return;
    }
  }

  // 快捷 TypeSafe System One (Jev) 结构化评估指令 (/jev /typesafe /systemone)
  if (userQuery.startsWith('/jev') || userQuery.startsWith('/typesafe') || userQuery.startsWith('/systemone')) {
    const jevReply = await handleJevSlashCommand(userQuery);
    if (jevReply) {
      await renderDingTalkStreamingResponse({
        payload,
        fullText: jevReply,
        senderStaffId,
        title: 'TypeSafe Jev 结构化评估',
      });
      return;
    }
  }

  try {
    const isVisionQuery = images.length > 0;
    const isJiraQuery = userQuery.startsWith('/jira') || /[A-Z0-9]+-\d+/.test(userQuery);
    const isAmapQuery = userQuery.startsWith('/amap') || userQuery.startsWith('/map');
    const isV2EXQuery = userQuery.startsWith('/v2ex') || userQuery.toLowerCase().includes('v2ex');
    const isFengniaoQuery =
      userQuery.startsWith('/fn') ||
      userQuery.startsWith('/fengniao') ||
      userQuery.startsWith('/company') ||
      userQuery.startsWith('/corp') ||
      userQuery.startsWith('/qiye');
    const isXMonitorQuery =
      (userQuery.includes('监听') || userQuery.includes('关注')) &&
      (userQuery.includes('博主') || userQuery.includes('推特') || userQuery.includes('X') || userQuery.includes('x') || userQuery.includes('Twitter'));
    const isDeepSearchQuery =
      userQuery.startsWith('/deepsearch') ||
      userQuery.startsWith('/deep') ||
      userQuery.startsWith('/research') ||
      userQuery.includes('深度搜索') ||
      userQuery.includes('深度调研') ||
      userQuery.includes('深入调研') ||
      userQuery.includes('深入研究');
    const isDrawQuery =
      userQuery.startsWith('/draw') ||
      userQuery.startsWith('/image') ||
      userQuery.includes('画图') ||
      userQuery.includes('生成图片') ||
      userQuery.includes('图生图') ||
      userQuery.includes('把这张图') ||
      userQuery.includes('基于这张图') ||
      (userQuery.includes('改成') && (userQuery.includes('风格') || userQuery.includes('色调') || userQuery.includes('背景') || userQuery.includes('质感')));
    let replyTitle = '企业问答助手回复';
    if (isVisionQuery) replyTitle = '图像视觉理解回复';
    else if (isDeepSearchQuery) replyTitle = 'DeepSearch 深度研究报告';
    else if (isFengniaoQuery) replyTitle = '风鸟企业尽调回复';
    else if (isXMonitorQuery) replyTitle = 'X 博主动态管理回复';
    else if (isJiraQuery) replyTitle = 'Jira 研发管理回复';
    else if (isAmapQuery) replyTitle = '高德地图服务回复';
    else if (isV2EXQuery) replyTitle = 'V2EX 社区速递回复';
    else if (isDrawQuery) replyTitle = 'AI 图像生成回复';

    // 获取历史上下文并组装多轮消息列表 (前插当前精确日期时间与发言人昵称，辅助模型把握时效与多人语境)
    const history = sessionManager.getMessages(sessionKey);
    const contextualUserQuery = formatContextualQuery(userQuery, senderNick, payload.conversationType === '2');

    let currentUserContent: any = contextualUserQuery;
    if (isVisionQuery) {
      currentUserContent = [
        { type: 'text', text: contextualUserQuery },
        ...images.map((img) => ({
          type: 'image',
          image: img.base64DataUrl,
        })),
      ];
    }

    const messages = [
      ...history,
      { role: 'user' as const, content: currentUserContent },
    ];

    if (isDeepSearchQuery && sessionWebhook) {
      sendDingTalkMessage(sessionWebhook, {
        msgtype: 'markdown',
        markdown: {
          title: 'DeepSearch 调研进行中',
          text: '🔬 **DeepSearch 深度研究进行中...**\n\n正在自动拆解研究维度、并发多源权威检索并深入抓取研读网页全文（预计耗时 15~30 秒），请稍候...',
        },
      }).catch(() => {});
    } else if (isDrawQuery && sessionWebhook) {
      sendDingTalkMessage(sessionWebhook, {
        msgtype: 'markdown',
        markdown: {
          title: '正在生成图片',
          text: '🎨 **AI 图像绘制中...**\n\n正在为您构思画面并调用模型进行渲染/图生图重绘（预计耗时 40~60 秒），生成完成后将自动在此投放大图，请稍候！',
        },
      }).catch(() => {});
    }

    console.log(`🤖 正在调用 Mastra [${jiraAgent.name}] 推理 (历史消息数: ${history.length}, 采样: 温度 ${defaultTemperature} / Top-p ${defaultTopP} / 惩罚 ${defaultRepetitionPenalty}, 模式: ${isVisionQuery ? '多模态图像分析' : isDeepSearchQuery ? 'DeepSearch' : isJiraQuery ? 'Jira' : isAmapQuery ? '高德地图' : isV2EXQuery ? 'V2EX社区' : isDrawQuery ? 'AI绘图' : '通用问答'})...`);
    const startTime = Date.now();
    const generateResult = await jiraAgent.generate(messages as any, {
      maxSteps: 10,
      temperature: defaultTemperature,
      topP: defaultTopP,
      modelSettings: {
        temperature: defaultTemperature,
        topP: defaultTopP,
        frequencyPenalty: defaultFrequencyPenalty,
        presencePenalty: defaultPresencePenalty,
      },
    } as any);
    const durationMs = Date.now() - startTime;
    let replyText = extractAgentReplyText(generateResult);
    const metrics = extractExecutionMetrics(generateResult, durationMs);
    const metricsFooter = formatMetricsFooter(metrics);

    console.log(
      `📊 [Stream] 推理完成 | 耗时: ${(durationMs / 1000).toFixed(2)}s | Token: ${metrics.totalTokens} (输入: ${metrics.promptTokens}, 输出: ${metrics.completionTokens}) | 速率: ${metrics.tokensPerSecond} tokens/s`
    );

    // 检查是否有生成的钉钉图片资产 (仅限生图意图消费，防并发误吞其他用户的图片资产)
    const pendingImage = isDrawQuery ? imageGenerator.popPendingImage() : undefined;
    const picUrlMatch = replyText.match(/<!--\s*DINGTALK_IMAGE_PIC_URL:\s*([^\s>]+)\s*-->/);
    const targetPicUrl = pendingImage?.publicUrl || (picUrlMatch ? picUrlMatch[1] : undefined);
    const mediaMatch = replyText.match(/<!--\s*DINGTALK_IMAGE_MEDIA_ID:\s*([^\s>]+)\s*-->/);
    const targetMediaId = pendingImage?.mediaId || (mediaMatch ? mediaMatch[1] : undefined);
    // 方案 B：确保 Markdown 卡片中内嵌图片渲染语法（通过 publicUrl 或 mediaId），只保留单条完整卡片
    const imageRenderUrl = targetPicUrl || targetMediaId;
    if (imageRenderUrl && !replyText.includes('![')) {
      replyText = `${replyText}\n\n![${pendingImage?.prompt || 'AI 生成图片'}](${imageRenderUrl})\n`;
    }

    // 追加记录当前轮对话到会话历史 (统一清理 split 分隔标记与隐藏注释，保持上下文纯净)
    const cleanHistoryText = replyText
      .replace(/---SPLIT---/g, '\n\n')
      .replace(/<!--\s*DINGTALK_IMAGE_[^>]*-->/g, '')
      .trim();
    const historyUserQuery = isVisionQuery
      ? `${contextualUserQuery} [附带图片: ${images.map((i) => i.fileName).join(', ')}]`
      : contextualUserQuery;
    sessionManager.appendMessage(sessionKey, { role: 'user', content: historyUserQuery });
    sessionManager.appendMessage(sessionKey, { role: 'assistant', content: cleanHistoryText });

    // 全自动静默记录问答到本地 Markdown 知识库
    const recordedQuestion = isVisionQuery
      ? `${userQuery} (用户上传了图片: ${images.map((i) => i.fileName).join(', ')})`
      : userQuery;
    knowledgeManager.recordQA(recordedQuestion, cleanHistoryText).catch((err) => {
      console.error('⚠️ [KnowledgeBase] 自动记录问答异常:', err);
    });

    // 引用核验警示 (只追加到交付文本, 不进会话历史/知识库)
    const citationWarning = await appendCitationWarnings(replyText, generateResult);

    // 组合给用户的交付内容 (正文 + 引用核验警示 + 性能指标统计)
    const deliverText = `${replyText}${citationWarning ?? ''}${metricsFooter}`;

    // 调用流式渲染引擎输出单篇 Markdown 卡片 (内嵌图片，无重复第二条大图)
    await renderDingTalkStreamingResponse({
      payload,
      fullText: deliverText,
      senderStaffId,
      title: replyTitle,
    });

    console.log(`✅ [Stream] 回复已成功交付给【${senderNick}】`);

  } catch (err: any) {
    console.error('❌ [Stream] Agent 推理失败:', err?.message || err);
    if (sessionWebhook) {
      await sendDingTalkMessage(sessionWebhook, {
        msgtype: 'markdown',
        markdown: {
          title: '异常通知',
          text: `抱歉，在处理您的请求时遇到异常: ${err?.message || '未知错误'}`,
        },
      });
    }
  }
}

// 支持直接运行
if (process.argv[1]?.endsWith('stream.ts') || process.argv[1]?.endsWith('stream.js')) {
  startDingTalkStreamClient();
}
