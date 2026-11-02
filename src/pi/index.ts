import { agents } from './agents/index.js';
import { workflows } from './workflows/index.js';
import { tools } from './tools/index.js';

/**
 * pi 运行时注册中心
 *
 * 架构规范:
 * 1. 严格禁止使用 Sub-Agent 嵌套委派。
 * 2. 采用【独立单 Agent】负责开放性交互与工具调用。
 * 3. 采用【确定性 Workflows】负责多步骤、多阶段、复杂业务流程编排。
 */
export const runtime = {
  agents,
  workflows,
  tools,
};

export default runtime;

// 重导出各模块供全局方便引用
export * from './agents/index.js';
export * from './workflows/index.js';
export * from './tools/index.js';
export * from './config.js';
export * from './runtime/index.js';
