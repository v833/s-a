/**
 * TypeSafe System One (Jev) Slash 指令处理器
 *
 * 处理 /jev (别名 /typesafe、/systemone) 快捷指令, 直接编程式调用 jev 做结构化评估:
 * - /jev <陈述>                         -> 默认 noul 是非判断 (成立概率)
 * - /jev choice <内容> | 选项1 | 选项2  -> choice 单选分类 (至少 2 个选项)
 * - /jev score <内容> | 等级1 | 等级2   -> score 有序等级评分 (至少 2 个等级)
 * - /jev help                           -> 用法说明
 *
 * 结构仿照 src/x-monitor/slash-handler.ts: 非本指令前缀返回 null, 命中则返回 markdown 文本。
 */
import { typeSafeClient } from './client.js';
import type { ChoiceAnswer, NoulAnswer, ScoreAnswer, SystemOneResponse } from './types.js';

/** noul 解读阈值: ≥0.7 较可能为真 / ≤0.3 较可能为假 / 中间 不确定 */
const NOUL_HIGH = 0.7;
const NOUL_LOW = 0.3;
const TIMEOUT_MS = 15_000;

function getHelpMessage(): string {
  return [
    '### 🧠 TypeSafe System One (Jev) 结构化评估指令',
    '',
    '- `/jev <陈述>` — **是非判断 (noul)**: 判断该陈述是否成立, 返回成立概率',
    '- `/jev choice <内容> | 选项1 | 选项2 ...` — **单选分类**: 从选项中选择最合适的一个 (至少 2 个选项)',
    '- `/jev score <内容> | 等级1 | 等级2 ...` — **等级评分**: 沿有序等级对内容评分 (至少 2 个等级)',
    '- `/jev help` — 查看本帮助',
    '',
    '> 💡 **示例**:',
    '> - `/jev 2026年诺贝尔物理学奖已公布`',
    '> - `/jev choice 这个工单该谁处理 | 研发 | 运维 | 产品`',
    '> - `/jev score 这条新闻的可靠性 | 低 | 中 | 高`',
  ].join('\n');
}

/** 解析 noul 概率为中文解读 */
function interpretNoul(noul: number): string {
  if (noul >= NOUL_HIGH) return '较可能为真';
  if (noul <= NOUL_LOW) return '较可能为假';
  return '不确定';
}

/** 概率分布 markdown 列表 (按概率降序) */
function formatDistribution(probabilities: Record<string, number>, labels?: Record<string, string>): string {
  const entries = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
  return entries
    .map(([key, p]) => `- ${labels?.[key] ?? key}: \`${(p * 100).toFixed(0)}%\``)
    .join('\n');
}

/** 组装回复头部 + 原内容 + 评估结果 + 耗时与消耗信息 */
function buildReply(title: string, state: string, resultLines: string[], res: SystemOneResponse, elapsedMs: number): string {
  const lines = [
    `### 🧠 TypeSafe Jev 评估`,
    '',
    `**${title}**`,
    '',
    `> ${state.replace(/\n/g, '\n> ')}`,
    '',
    resultLines.join('\n'),
    '',
    `_模型: \`${res.model}\` ｜ ⏱️ 耗时: ${(elapsedMs / 1000).toFixed(2)}s ｜ 消耗: ${res.usage?.input_tokens ?? '-'} in / ${res.usage?.output_tokens ?? '-'} out tokens_`,
  ];
  return lines.join('\n');
}

export async function handleJevSlashCommand(userQuery: string): Promise<string | null> {
  const trimmed = userQuery.trim();
  if (!trimmed.startsWith('/jev') && !trimmed.startsWith('/typesafe') && !trimmed.startsWith('/systemone')) {
    return null;
  }

  // 剥离前缀: /jev choice xxx | a | b
  const rawParts = trimmed.replace(/^\/(jev|typesafe|systemone)\s*/i, '').trim();
  if (!rawParts || /^(help|h|帮助)$/i.test(rawParts)) {
    return getHelpMessage();
  }

  // 显式子命令: noul / choice / score; 否则整段作为默认 noul 的陈述
  const cmdMatch = rawParts.match(/^(noul|choice|score)\s+(.*)$/is);
  const primitive = (cmdMatch?.[1] ?? 'noul').toLowerCase() as 'noul' | 'choice' | 'score';
  const args = (cmdMatch?.[2] ?? rawParts).trim();

  if (!args) {
    return `❌ **参数缺失**: \`/jev ${primitive}\` 后面需要跟评估内容。发送 \`/jev help\` 查看用法。`;
  }

  // choice / score: 按 | 分割, 首段为 state, 其余为选项/等级
  const segs = args
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    const startTime = Date.now();
    let state: string;
    let questions: Record<string, any>;

    if (primitive === 'choice') {
      if (segs.length < 3) {
        return '❌ **参数不足**: `/jev choice` 需要 `<内容> | 选项1 | 选项2 ...` 至少 2 个选项。示例: `/jev choice 这个工单该谁处理 | 研发 | 运维 | 产品`';
      }
      const [content, ...opts] = segs;
      state = content;
      const criteria: Record<string, string> = {};
      for (const opt of opts) criteria[opt] = opt;
      questions = {
        q: {
          type: 'choice',
          instructions: '从以下选项中选择与内容最匹配的一个',
          criteria,
        },
      };
    } else if (primitive === 'score') {
      if (segs.length < 3) {
        return '❌ **参数不足**: `/jev score` 需要 `<内容> | 等级1 | 等级2 ...` 至少 2 个等级。示例: `/jev score 这条新闻的可靠性 | 低 | 中 | 高`';
      }
      const [content, ...levels] = segs;
      state = content;
      questions = {
        q: {
          type: 'score',
          instructions: '沿以下有序等级对内容进行评分',
          criteria: levels,
        },
      };
    } else {
      state = args;
      questions = {
        q: {
          type: 'noul',
          instructions: '判断以下陈述是否成立/为真',
          criteria: { true: '成立/为真', false: '不成立/为假' },
        },
      };
    }

    const response = await typeSafeClient.systemOne(state, questions, { timeoutMs: TIMEOUT_MS });
    const ans = response.answers?.['q'];
    if (!ans) {
      return '❌ TypeSafe Jev 评估失败: 响应缺少 answers 字段。';
    }

    if (primitive === 'noul' && ans.type === 'noul') {
      const a = ans as NoulAnswer;
      return buildReply('是非判断 (noul)', state, [`**成立概率**: \`${a.noul.toFixed(2)}\` (${interpretNoul(a.noul)})`], response, Date.now() - startTime);
    }

    if (primitive === 'choice' && ans.type === 'choice') {
      const a = ans as ChoiceAnswer;
      const lines = [
        `**选择**: **${a.choice}** (概率 ${(a.probabilities?.[a.choice] ?? 0).toFixed(2)}, 置信 ${a.confidence.toFixed(2)})`,
        '',
        '**完整分布**:',
        formatDistribution(a.probabilities || {}),
      ];
      return buildReply('单选分类 (choice)', state, lines, response, Date.now() - startTime);
    }

    if (primitive === 'score' && ans.type === 'score') {
      const a = ans as ScoreAnswer;
      const lines = [
        `**得分**: \`${a.score.toFixed(2)}\` (置信 ${a.confidence.toFixed(2)})`,
        '',
        '**等级分布**:',
        formatDistribution(a.probabilities || {}, a.legend),
      ];
      return buildReply('等级评分 (score)', state, lines, response, Date.now() - startTime);
    }

    return `❌ TypeSafe Jev 评估失败: 返回原语与请求不一致 (期望 ${primitive}, 得到 ${ans.type})。`;
  } catch (err: any) {
    console.warn(`⚠️ [Jev Slash] TypeSafe 评估失败:`, err?.message || err);
    return `❌ **TypeSafe Jev 评估失败**: ${err?.message || err}`;
  }
}
