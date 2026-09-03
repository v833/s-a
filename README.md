# Mastra AI 生产级智能体应用 (TypeScript)

> 基于 [Mastra](https://mastra.ai) 打造的生产级 AI Agent 体系，内置钉钉群机器人双模通信机制。  
> **核心架构规范**：**单一专职智能体 (Single Agent) + 确定性工作流 (Deterministic Workflows)，严格禁止使用 Sub-Agent 嵌套委派。**

---

## 🎯 核心架构特性

1. **零 Sub-Agent 纯净架构**：
   - 拒绝多 Agent 间的自然语言口头委派，彻底杜绝死循环、上下文膨胀与黑盒故障。
   - 采用单一专职 Agent (`assistantAgent`) 直接调用强类型工具，推理过程 100% 透明可控。
2. **确定性工作流驱动**：
   - 复杂多步骤业务由 **Mastra Workflow (DAG 状态机)** 编排，保障业务输出具备高确定性与可复现性。
3. **钉钉群聊双模接入**：
   - **Stream 长连接模式（推荐）**：无需公网 IP、免域名、免内网穿透，官方 WebSocket 直连，本地即开即用。
   - **HTTP Webhook 模式**：支持标准 Outgoing Webhook 回调与加签安全鉴权，适配云端与网关环境。
4. **多模型无缝切换**：
   - 统一抽象模型适配层，支持 OpenAI、DeepSeek、Google Gemini、Anthropic Claude 及各类兼容路由。

---

## 📁 生产级目录结构

```text
s-a/
├── src/
│   ├── mastra/
│   │   ├── config.ts              # 统一模型工厂 (支持 OpenAI/DeepSeek/Gemini/Claude)
│   │   ├── index.ts               # Mastra 顶层核心实例与注册中心
│   │   ├── agents/                # 独立专职智能体 (严格无 Sub-Agent)
│   │   │   ├── assistant-agent.ts # 智能助手 Agent (天气/计算/知识库/数据清洗)
│   │   │   ├── data-analyst-agent.ts # 数据分析师 Agent (指标推导与统计)
│   │   │   └── index.ts           # Agents 统一导出
│   │   ├── tools/                 # 类型安全工具库 (基于 Zod 严格校验)
│   │   │   ├── weather-tool.ts    # 真实全球实时天气与预报查询工具
│   │   │   ├── calculator-tool.ts # 高精度数学、统计与公式计算工具
│   │   │   ├── knowledge-search-tool.ts # 知识库检索与文档片段抽取工具
│   │   │   ├── data-validator-tool.ts   # 原始数据清洗、结构校验与特征提取
│   │   │   └── index.ts           # Tools 统一导出
│   │   └── workflows/             # 确定性工作流
│   │       ├── content-pipeline.ts # 内容流水线: [主题规范] -> [知识聚合] -> [结构化成文]
│   │       ├── data-report-pipeline.ts # 数据分析流水线: [数据清洗] -> [统计指标] -> [生成报告]
│   │       └── index.ts           # Workflows 统一导出
│   ├── dingtalk/                  # 钉钉机器人集成模块
│   │   ├── index.ts               # 统一调度入口 (自动识别 Stream / Webhook 模式)
│   │   ├── stream.ts              # 官方 WebSocket Stream 长连接客户端
│   │   ├── server.ts              # HTTP POST Webhook 监听服务端 (带加签鉴权)
│   │   ├── client.ts              # 钉钉消息发送客户端与签名算法
│   │   └── types.ts               # 报文类型定义
│   └── index.ts                   # 生产服务主入口
├── .env.example                   # 环境变量配置模板
├── .env                           # 本地环境变量
├── tsconfig.json                  # TypeScript 严格配置
├── package.json                   # 依赖与脚本
└── README.md                      # 项目文档
```

---

## 🚀 快速启动

### 1. 配置环境变量 (`.env`)
根据使用的服务商配置模型及钉钉凭证：
```env
# 模型网关配置 (已支持 OpenAI-compatible 路由)
DEFAULT_MODEL_PROVIDER=openai
DEFAULT_MODEL_NAME=deepseek-v4-flash-free
OPENAI_API_KEY=your_api_key
OPENAI_BASE_URL=https://api.teamorouter.cn/v1

# 钉钉机器人凭证 (在 open-dev.dingtalk.com 获取)
# 模式 A: Stream 长连接模式 (无需公网 IP / 推荐)
DINGTALK_CLIENT_ID=dingxxxxxxxxxxxx
DINGTALK_CLIENT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx

# 模式 B: HTTP Webhook 模式 (需公网 IP / 域名)
DINGTALK_PORT=3000
DINGTALK_APP_SECRET=SECxxxxxxxxxxxxxxxxxxxxxxxx
```

### 2. 启动服务
```bash
# 启动生产服务 (自动识别 Stream / Webhook 模式)
pnpm start

# 开发热重载模式
pnpm dev

# 独立启动 Stream 长连接模式
pnpm bot:stream

# 独立启动 HTTP Webhook 模式
pnpm bot:webhook

# 编译构建
pnpm build
```

在钉钉群内 `@机器人` 提问（例如 `@AI 查一下北京今天天气` 或 `@AI 计算 128 * 45 + 320`），Agent 将自动调度对应工具并直接以 Markdown 卡片回复群聊。
