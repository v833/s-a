/**
 * TypeSafe 候选重排 (场景 2: 搜索/候选排序)
 *
 * 用 System One 的 Noul 原语对每个 (查询, 候选) 打分, 按 noul 概率降序重排,
 * 只把高相关候选交给 Agent。单次 systemOne 调用以 speculative fan-out 并行打分。
 *
 * 失败/候选过少时降级为保持原顺序返回, 绝不阻塞搜索链路。
 */
import { typeSafeClient } from './client.js';
import type { JsonObject, NoulQuestion } from './types.js';

export interface RerankCandidate {
  title: string;
  url: string; // 去重与排序稳定性的主键
  snippet: string;
  publishedDate?: string; // 保留原字段, 用于展示日期标签
}

export interface RerankResult {
  items: RerankCandidate[]; // 重排后候选 (截断未打分的按原序追加尾部)
  scores: Record<string, number> | null; // url -> noul 分数; 未评分/失败为 null
  error?: string; // 供日志, 不影响调用方
}

export const RERANK_CONFIG = {
  MIN_CANDIDATES: 3, // 候选少于该值: 不评分直接返回
  MAX_CANDIDATES: 12, // 候选超过该值: 只对前 N 个评分 (成本控制)
  MIN_SCORE: 0.3, // 低于该分丢弃 (对齐官方 cookbook FITS_THRESHOLD≈0.3)
  KEEP_FLOOR: 3, // 丢弃后至少保留数量, 防输出为空
  TIMEOUT_MS: 15_000, // 评分超时 (比默认 30s 短, 避免拖慢搜索)
} as const;

/**
 * 对候选按与查询的相关度重排
 * @param query 检索意图
 * @param candidates 候选列表
 * @param options minScore 低分过滤阈值 / keepFloor 过滤后保底数量 / timeoutMs 超时
 */
export async function rerankCandidates(
  query: string,
  candidates: RerankCandidate[],
  options: { minScore?: number; keepFloor?: number; timeoutMs?: number } = {}
): Promise<RerankResult> {
  if (!candidates.length) return { items: candidates, scores: null };

  // 候选过少: 不评分, 零调用
  if (candidates.length < RERANK_CONFIG.MIN_CANDIDATES) {
    return {
      items: candidates,
      scores: null,
      error: `候选仅 ${candidates.length} 条 (< ${RERANK_CONFIG.MIN_CANDIDATES}), 跳过评分保持原顺序`,
    };
  }

  const minScore = options.minScore ?? RERANK_CONFIG.MIN_SCORE;
  const keepFloor = options.keepFloor ?? RERANK_CONFIG.KEEP_FLOOR;
  const timeoutMs = options.timeoutMs ?? RERANK_CONFIG.TIMEOUT_MS;

  // 成本控制: 只对前 N 个评分, 尾部按原序保留
  const scored = candidates.slice(0, RERANK_CONFIG.MAX_CANDIDATES);
  const tail = candidates.slice(RERANK_CONFIG.MAX_CANDIDATES);

  try {
    const questions: Record<string, NoulQuestion> = {};
    for (let i = 0; i < scored.length; i++) {
      questions[`score_${i}`] = {
        type: 'noul',
        instructions:
          `用户检索意图: "${query}"。` +
          `请判断候选结果 \`state.candidates[${i}]\` 与检索意图的相关度: ` +
          `该结果是否高度相关、内容直接有助于回答检索问题?`,
        criteria: {
          true: '高度相关, 应排在前列',
          false: '无关、过时或无参考价值, 应排在后面',
        },
      };
    }

    const response = await typeSafeClient.systemOne(
      { query, candidates: scored } as unknown as JsonObject,
      questions,
      { timeoutMs }
    );

    const scores: Record<string, number> = {};
    for (let i = 0; i < scored.length; i++) {
      const ans = response.answers?.[`score_${i}`];
      scores[scored[i].url] = ans && ans.type === 'noul' ? ans.noul : 0;
    }

    // 低分过滤 (不足 keepFloor 则保底保留过滤前的前 keepFloor 名, 防输出为空)
    let kept = scored.filter((c) => (scores[c.url] ?? 0) >= minScore);
    if (kept.length < keepFloor) {
      const floor = scored.slice(0, keepFloor);
      kept = [...floor, ...kept.filter((c) => !floor.includes(c))];
    }

    // 按分数降序 (V8 稳定排序保证同分保持原序)
    const ranked = [...kept].sort((a, b) => (scores[b.url] ?? 0) - (scores[a.url] ?? 0));

    const items = [...ranked, ...tail];
    const top = items.slice(0, 2).map((c) => `${c.title.slice(0, 30)}(${(scores[c.url] ?? 0).toFixed(2)})`);
    console.log(
      `🎯 [TypeSafe Rerank] "${query.slice(0, 40)}" 已重排 ${items.length} 条候选 (评分 ${scored.length} 条, 过滤后保留 ${ranked.length} 条), top2: ${top.join(' | ')}`
    );

    return { items, scores };
  } catch (err: any) {
    console.warn(`⚠️ [TypeSafe Rerank] 评分失败, 保持原顺序: ${err?.message || err}`);
    return { items: candidates, scores: null, error: err?.message || String(err) };
  }
}
