/**
 * TypeSafe 引用/事实验证 (场景 4)
 *
 * 对 LLM 回答中的引用做校验, 拦截幻觉:
 * 1. 字符串匹配: 回答中的引用 URL 在本次检索证据池 (toolResults) 中找不到 → 标为 unverified (轻提示)
 * 2. Choice 判断: 对能匹配到证据的引用, 用 System One 判断声明与来源的关系
 *    (supports / contradicts / says_nothing), 按置信度阈值决定是否追加 ⚠️ 警示块。
 *
 * 校验失败/无引用时返回 null, 绝不拦截或阻塞回答交付。
 */
import { typeSafeClient } from './client.js';
import type { ChoiceQuestion, JsonObject } from './types.js';

export interface Reference {
  url: string;
  title: string;
}

export interface CitationIssue {
  kind: 'contradicts' | 'says_nothing';
  url: string;
  title: string;
  claim: string;
  confidence: number;
}

export const CITATION_CONFIG = {
  MAX_CITATIONS: 8, // 最多校验引用条数, 超出截断 (成本控制)
  EVIDENCE_MAX_CHARS: 1_500, // 每条来源证据截取上限 (控制 state 体积)
  CONTRADICT_MIN_CONF: 0.6, // contradicts: 置信度≥该值即警示 (矛盾风险高)
  SAYS_NOTHING_MIN_CONF: 0.8, // says_nothing: 高置信才警示 (高置信"来源没提"→疑似编造引用)
  TIMEOUT_MS: 10_000, // 校验超时, 避免明显拖慢回复交付
} as const;

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)(\?|#|$)/i;

/** 归一化 URL (去协议/www./尾部斜杠/转小写), 证据池与引用匹配共用 */
export function normalizeUrl(url: string): string {
  let u = url.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
  return u.toLowerCase();
}

/** 从回答文本中提取引用 (Markdown 链接 + 裸 URL), 排除图片, 按归一化 URL 去重 */
export function extractReferenceUrls(text: string): Reference[] {
  const refs: Reference[] = [];
  const seen = new Set<string>();

  const add = (title: string, url: string) => {
    if (!url || IMAGE_EXT_RE.test(url)) return;
    const key = normalizeUrl(url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    refs.push({ url, title: title?.trim() || url });
  };

  // 1. Markdown 链接 [title](url) — 负向后行断言排除 ![alt](url) 图片
  const mdRe = /(?<!!)\[([^\]]{1,80})\]\(((?:https?:\/\/)[^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdRe.exec(text)) !== null) add(m[1], m[2]);

  // 2. 裸 URL (兼容未生成完整 Markdown 链接的情况)
  const bareRe = /https?:\/\/[^\s)\]]+/g;
  while ((m = bareRe.exec(text)) !== null) {
    const clean = m[0].replace(/[.,;:!?，。；：！？]+$/, '');
    add(clean, clean);
  }

  return refs;
}

/** 定位 URL 在回答中的位置, 取之前最近的句子作为声明上下文 (≤100 字符) */
export function extractClaimContext(text: string, url: string): string {
  // 优先按 Markdown 链接整体 [title](url) 定位, 避免定位到链接标题之后的 "](", 混入无关文本
  const escUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mdMatch = text.match(new RegExp(`\\[[^\\]]{1,80}\\]\\(${escUrl}\\)`));
  const idx = mdMatch ? (mdMatch.index ?? -1) : text.indexOf(url);
  if (idx < 0) return `该回答引用了 ${url}`;
  const before = text.slice(0, idx);
  const segs = before
    .split(/(?<=[。！？!?\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
  let claim = segs[segs.length - 1] || before.trim();
  if (claim.length > 100) claim = claim.slice(-100);
  return claim || `该回答引用了 ${url}`;
}

/** 从 generateResult 的工具执行结果中收集证据池 (归一化 URL -> 结果文本, 同 URL 留更长者) */
export function collectEvidencePool(generateResult: any): Map<string, string> {
  const pool = new Map<string, string>();
  if (!generateResult?.steps) return pool;

  for (const step of generateResult.steps) {
    if (!Array.isArray(step?.toolResults)) continue;
    for (const tr of step.toolResults) {
      let text = '';
      const res = tr?.result;
      if (typeof res === 'string') text = res;
      else if (res && typeof res === 'object') text = JSON.stringify(res);
      if (!text) continue;

      const urls = text.match(/https?:\/\/[^\s)\]]+/g) || [];
      for (const rawUrl of urls) {
        const clean = rawUrl.replace(/[.,;:!?，。；：！？]+$/, '');
        if (!clean || IMAGE_EXT_RE.test(clean)) continue;
        const key = normalizeUrl(clean);
        if (!key) continue;
        const existing = pool.get(key);
        if (!existing || text.length > existing.length) pool.set(key, text);
      }
    }
  }
  return pool;
}

/** 组装警示块 (issues 用 ⚠️ 块; 仅 unverified 用轻提示) */
function buildCitationBlock(issues: CitationIssue[], unverified: Reference[]): string {
  if (issues.length > 0) {
    const parts: string[] = [
      `\n\n---\n## ⚠️ 引用与来源核验提醒`,
      `> 系统已自动将回答中的引用与本次检索到的来源内容比对，以下问题请以原始来源为准复核：\n`,
    ];
    issues.forEach((it, i) => {
      if (it.kind === 'contradicts') {
        parts.push(
          `${i + 1}. ❌ **[${it.title}](${it.url})** — 回答中的说法与来源内容相矛盾（核验置信度 ${it.confidence.toFixed(2)}）`
        );
      } else {
        parts.push(
          `${i + 1}. ⚠️ **[${it.title}](${it.url})** — 来源内容未提及该说法，引用依据不足（核验置信度 ${it.confidence.toFixed(2)}）`
        );
      }
    });
    if (unverified.length > 0) {
      const links = unverified
        .slice(0, 3)
        .map((r) => `[${r.title}](${r.url})`)
        .join('、');
      const rest = unverified.length > 3 ? `等 ${unverified.length} 条` : '';
      parts.push(
        `\n📝 另有 ${unverified.length} 条引用未能匹配到本次检索的来源内容，建议点击链接自行核对：${links}${rest}`
      );
    }
    return parts.join('\n');
  }

  if (unverified.length > 0) {
    const links = unverified
      .slice(0, 3)
      .map((r) => `[${r.title}](${r.url})`)
      .join('、');
    const rest = unverified.length > 3 ? `等 ${unverified.length} 条` : '';
    return `\n\n---\n📝 **引用核验提示**：以下引用未能在本次检索内容中定位到来源，请点击链接自行核对：${links}${rest}`;
  }

  return '';
}

/**
 * 校验回答引用, 发现问题返回警示块文本; 无引用/校验失败返回 null (不拦截回复)
 */
export async function verifyCitations(replyText: string, generateResult: any): Promise<string | null> {
  const refs = extractReferenceUrls(replyText);
  if (refs.length === 0) return null; // 无引用: 零 TypeSafe 调用, 零额外延迟

  const pool = collectEvidencePool(generateResult);

  const verifiable: { ref: Reference; evidence: string; claim: string }[] = [];
  const unverified: Reference[] = [];
  for (const ref of refs) {
    const evidence = pool.get(normalizeUrl(ref.url));
    if (evidence) {
      if (verifiable.length >= CITATION_CONFIG.MAX_CITATIONS) {
        unverified.push(ref); // 超出校验上限按未验证处理
        continue;
      }
      verifiable.push({ ref, evidence, claim: extractClaimContext(replyText, ref.url) });
    } else {
      unverified.push(ref);
    }
  }

  const issues: CitationIssue[] = [];

  if (verifiable.length > 0) {
    try {
      const citations = verifiable.map((v) => ({
        claim: v.claim,
        source_url: v.ref.url,
        source_text: v.evidence.slice(0, CITATION_CONFIG.EVIDENCE_MAX_CHARS),
      }));

      // 一次 systemOne 调用 (speculative fan-out), 每条约一个 Choice 问题
      const questions: Record<string, ChoiceQuestion> = {};
      for (let i = 0; i < citations.length; i++) {
        questions[`verify_${i}`] = {
          type: 'choice',
          instructions:
            `判断一条回答声明与它引用的来源内容之间的关系。\n` +
            `回答声明: "${citations[i].claim}"\n` +
            `引用来源 URL: \`state.citations[${i}].source_url\`\n` +
            `来源正文内容: \`state.citations[${i}].source_text\``,
          criteria: {
            supports: '来源内容支持或与声明一致',
            contradicts: '来源内容与声明相矛盾或相反',
            says_nothing: '来源内容完全未提及声明所涉及的任何信息',
          },
        };
      }

      const response = await typeSafeClient.systemOne({ citations } as unknown as JsonObject, questions, {
        timeoutMs: CITATION_CONFIG.TIMEOUT_MS,
      });

      for (let i = 0; i < verifiable.length; i++) {
        const ans = response.answers?.[`verify_${i}`];
        if (!ans || ans.type !== 'choice') continue;
        const probs = ans.probabilities || {};
        const pContradicts = probs['contradicts'] ?? 0;
        const pSaysNothing = probs['says_nothing'] ?? 0;
        const { ref, claim } = verifiable[i];
        if (pContradicts >= CITATION_CONFIG.CONTRADICT_MIN_CONF) {
          issues.push({ kind: 'contradicts', url: ref.url, title: ref.title, claim, confidence: pContradicts });
        } else if (pSaysNothing >= CITATION_CONFIG.SAYS_NOTHING_MIN_CONF) {
          issues.push({ kind: 'says_nothing', url: ref.url, title: ref.title, claim, confidence: pSaysNothing });
        }
      }

      console.log(
        `🔎 [Citation] 校验 ${refs.length} 条引用 (可验证 ${verifiable.length}, 未匹配 ${unverified.length}), 发现 ${issues.length} 个问题`
      );
    } catch (err: any) {
      // 校验失败: 可验证项无法判定 (不纳入 unverified, 无依据不误报), 仅返回未匹配轻提示
      console.warn(`⚠️ [Citation] TypeSafe 校验失败, 仅返回未匹配提示: ${err?.message || err}`);
    }
  }

  if (issues.length === 0 && unverified.length === 0) return null;
  return buildCitationBlock(issues, unverified);
}
