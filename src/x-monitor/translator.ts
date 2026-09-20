import dotenv from 'dotenv';

dotenv.config();

export interface ProcessedTweetResult {
  /** 是否检测到引用推文、外部链接/论文/产品、或针对特定话题的回复 */
  hasQuotedContext: boolean;
  /** 被引用内容/背景信息的核心提炼摘要 (1~2 句话) */
  quoteSummary?: string | null;
  /** 中文翻译内容 (若原文为英文或需翻译) */
  chineseTranslation?: string | null;
  /** 是否需要中英双语展示 */
  isDualLanguage: boolean;
}

/**
 * 判断推文是否需要翻译为中文
 */
export function shouldTranslate(text: string, lang?: string): boolean {
  if (!text || text.trim().length === 0) return false;

  if (lang && (lang === 'zh' || lang.startsWith('zh-') || lang === 'zh-cn' || lang === 'zh-tw')) {
    return false;
  }

  const clean = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@\w+/g, '')
    .trim();

  if (!clean) return false;

  const chineseChars = clean.match(/[\u4e00-\u9fa5]/g) || [];

  if (clean.length > 0 && chineseChars.length / clean.length >= 0.4) {
    return false;
  }

  return true;
}

/**
 * 判断推文是否包含引用特征（链接、回复、引用推文、探讨特定论文/事件等）
 */
export function hasQuotationClues(text: string, isReply: boolean): boolean {
  if (isReply) return true;
  if (/https?:\/\/\S+/i.test(text)) return true;
  if (/^RT\s+@|via\s+@|@\w+/i.test(text)) return true;
  if (/quoted|paper|article|link|check out|source|release|announcing/i.test(text)) return true;
  if (/开源|论文|发布|链接|项目|引用|转载/i.test(text)) return true;
  return false;
}

/**
 * 使用大模型对推文进行深度理解：
 * 1. 提炼【引用内容 / 外部链接 / 讨论背景摘要】
 * 2. 翻译非中文内容为高质量地道中文
 */
export async function processTweetWithAI(options: {
  text: string;
  authorName: string;
  isReply: boolean;
  lang?: string;
}): Promise<ProcessedTweetResult> {
  const { text, authorName, isReply, lang } = options;
  const needsTranslate = shouldTranslate(text, lang);
  const likelyHasQuote = hasQuotationClues(text, isReply);

  const apiKey = process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY;
  let baseURL = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  if (!baseURL.endsWith('/v1') && !baseURL.endsWith('/v1/')) {
    baseURL = `${baseURL.replace(/\/$/, '')}/v1`;
  }
  const model = process.env.DEFAULT_MODEL_NAME || 'glm-5.3-flash';

  if (!apiKey) {
    return {
      hasQuotedContext: false,
      quoteSummary: null,
      chineseTranslation: null,
      isDualLanguage: false,
    };
  }

  const prompt = `你是一个精通科技互联网的资深分析师与技术翻译专家。请深入分析以下来自海外知名 X (Twitter) 博主【${authorName}】的推文或互动回复，并严格按 JSON 格式完成两项任务：

【任务 1：提取与总结引用/背景信息 (quoteSummary)】
- 判断推文是否引用了外部论文、项目、工具、网页链接、引用推文 (Quote Tweet)，或者作为回复互动探讨了某个具体话题/事件。
- 如果存在引用或讨论背景，请用 1~2 句话提炼【被引用的核心信息、论文/项目主题或对话背景】（简练明了，突出核心事实）；若无任何引用背景，则填写 null。

【任务 2：中文地道翻译 (chineseTranslation)】
- 如果推文是英文或非纯中文，请将其精准翻译为符合中文技术圈阅读习惯的高质量中文（术语准确，如 LLM、Agent、Prompt、SaaS 等保持专业，保留 @提及、链接与 Emoji）；如果推文原本就是纯中文，此字段填 null。

推文属性：${isReply ? '💬 互动回复 (Reply)' : '📝 推文 / 引用推文'}
推文正文：
"""
${text}
"""

请输出严格的 JSON 字符串（不要包含任何 markdown 代码块标记如 \`\`\`json，直接输出 JSON）：
{
  "hasQuotedContext": boolean,
  "quoteSummary": string | null,
  "chineseTranslation": string | null
}`;

  try {
    const url = `${baseURL.replace(/\/$/, '')}/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You are a specialized AI analyzer. Return ONLY valid JSON format without markdown code blocks or extra text.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(18000),
    });

    if (!res.ok) {
      console.error(`❌ [AI Processor] 请求失败: HTTP ${res.status}`);
      return {
        hasQuotedContext: false,
        quoteSummary: null,
        chineseTranslation: null,
        isDualLanguage: false,
      };
    }

    const data: any = await res.json();
    let reply = data?.choices?.[0]?.message?.content?.trim() || '';

    // 去除可能存在的 ```json 代码块
    reply = reply.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/```$/, '').trim();

    const parsed = JSON.parse(reply);
    return {
      hasQuotedContext: Boolean(parsed.hasQuotedContext && parsed.quoteSummary),
      quoteSummary: parsed.quoteSummary || null,
      chineseTranslation: parsed.chineseTranslation || null,
      isDualLanguage: Boolean(parsed.chineseTranslation && parsed.chineseTranslation.trim() !== text.trim()),
    };
  } catch (err: any) {
    console.error(`❌ [AI Processor] 推文总结与翻译解析异常:`, err?.message || err);
    return {
      hasQuotedContext: false,
      quoteSummary: null,
      chineseTranslation: null,
      isDualLanguage: false,
    };
  }
}
