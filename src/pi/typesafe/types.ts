/**
 * TypeSafe System One API 类型定义
 *
 * 三种基础问题原语:
 * - Noul  : 判断条件是否成立, 返回"是"的概率 (0~1)
 * - Choice: 从定义好的选项集合中选一个, 返回完整概率分布
 * - Score : 沿有序等级对内容评分, 返回概率加权位置
 */

/** 可用于 question instructions / criteria 的结构化内容 */
export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

/** TypeSafe 问题类型 */
export type QuestionType = 'noul' | 'choice' | 'score';

/** 指令文本, 可以是普通字符串或结构化对象/数组 (用反引号引用 state 中的字段) */
export type Instructions = string | JsonObject | JsonValue[];

/** Noul: 是非判断题 */
export interface NoulQuestion {
  type: 'noul';
  instructions: Instructions;
  criteria?: {
    true?: string | JsonObject | JsonValue[];
    false?: string | JsonObject | JsonValue[];
  };
}

/** Choice: 单选判断 */
export interface ChoiceQuestion {
  type: 'choice';
  instructions: Instructions;
  criteria: Record<string, string | JsonObject | JsonValue[] | null>;
}

/** Score: 有序等级评分 */
export interface ScoreQuestion {
  type: 'score';
  instructions: Instructions;
  criteria: (string | JsonObject | JsonValue[])[];
}

/** 任意一个问题 */
export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;

/** System One 请求体 */
export interface SystemOneRequest {
  /** 待评估的内容: 普通文本或结构化数据 (对象/数组) */
  state: string | JsonObject | JsonValue[];
  /** 模型别名, 如 jev-latest */
  model: string;
  /** 问题映射, key 自定, 答案按相同 key 返回 */
  questions: Record<string, Question>;
}

/** Noul 答案 */
export interface NoulAnswer {
  type: 'noul';
  /** 回答"是"的概率 (0~1) */
  noul: number;
}

/** Choice 答案 */
export interface ChoiceAnswer {
  type: 'choice';
  /** 被选中的选项 */
  choice: string;
  /** 分布集中度 (0~1), 非整体正确率 */
  confidence: number;
  /** 每个选项的概率 */
  probabilities: Record<string, number>;
}

/** Score 答案 */
export interface ScoreAnswer {
  type: 'score';
  /** 概率加权后的得分 */
  score: number;
  /** 分布集中度 (0~1) */
  confidence: number;
  /** 等级下标 -> 等级描述 */
  legend?: Record<string, string>;
  /** 每个等级的概率 */
  probabilities: Record<string, number>;
}

/** 任意一个答案 */
export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

/** System One 响应体 */
export interface SystemOneResponse {
  model: string;
  answers: Record<string, Answer>;
  usage?: {
    input_tokens: number;
    output_tokens: number;
  };
}
