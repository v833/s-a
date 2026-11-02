# pi SDK 生产级智能体应用 (TypeScript)

> 基于 [pi](https://pi.dev)（@earendil-works/pi-coding-agent SDK）打造的生产级 AI Agent 体系，内置钉钉群机器人双模通信机制。  
> **核心架构规范**：**单一专职智能体 (Single Agent) + 确定性工作流 (Deterministic Workflows)，严格禁止使用 Sub-Agent 嵌套委派。**

---

## 🎯 核心架构特性

1. **零 Sub-Agent 纯净架构**：
   - 拒绝多 Agent 间的自然语言口头委派，彻底杜绝死循环、上下文膨胀与黑盒故障。
   - 采用单一专职 Agent (`assistantAgent`) 直接调用强类型工具，推理过程 100% 透明可控。
2. **确定性工作流驱动**：
   - 复杂多步骤业务由确定性工作流编排，保障业务输出具备高确定性与可复现性。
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
│   ├── pi/
│   │   ├── config.ts              # 采样参数与当前模型信息
│   │   ├── index.ts               # pi 运行时注册中心 (agents / tools / workflows)
│   │   ├── agents/                # 独立专职智能体 (严格无 Sub-Agent)
│   │   │   ├── assistant-agent.ts # 智能助手 Agent (天气/计算/知识库/数据清洗)
│   │   │   ├── data-analyst-agent.ts # 数据分析师 Agent (指标推导与统计)
│   │   │   └── index.ts           # Agents 统一导出
│   │   ├── runtime/               # pi 运行时适配层 (Agent / createTool / ModelRuntime)
│   │   ├── tools/                 # 类型安全工具库 (Zod 声明 → pi 工具定义)
│   │   ├── fengniao/              # 风鸟企业工商与风险尽调模块 (工商/股东/高管/投资/变更/6大风险/尽调研报)
│   │   ├── v2ex/                  # V2EX 开发者社区互动模块 (热帖/最新/节点/详情)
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
├── data/                          # 本地数据与持久化目录 (.gitignore 排除)
│   ├── knowledge/                 # 知识库文档与历史问答语料 (QA/Markdown)
│   ├── images/                    # 运行时 AI 生图产物与静态资源
│   └── sessions.json              # 对话会话与上下文持久化记录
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

# 模式 C: 钉钉群自定义机器人主动推送 (带加签安全校验)
DINGTALK_WEBHOOK_URL=https://oapi.dingtalk.com/robot/send?access_token=xxxxxx
DINGTALK_WEBHOOK_SECRET=SECxxxxxxxxxxxxxxxxxxxxxxxx

# 风鸟 (Fengniao) 企业查询与尽调个人 Key (在风鸟 Web 端 API Key 页面获取)
FN_API_KEY=your_fengniao_api_key_here
```

> 📌 **环境配置与本地数据备忘规范**：
> - **配置与数据集中管理**：
>   - 项目所有敏感凭证（模型 Key、钉钉 Webhook/加签密钥等）均统一维护在项目根目录的 `.env` 中（完整示例见 `.env.example`）。
>   - 知识库语料、历史问答记录 (`data/knowledge/qa/`)、会话状态 (`data/sessions.json`) 及生图缓存 (`data/images/`) 统一持久化在项目根目录的 `data/` 目录中。
> - **开发者 / Agent 注意事项**：
>   - 由于 `.env` 与 `data/` 均已被 `.gitignore` 排除且 `.env` 属于隐藏文件，系统全局环境以及基于 gitignore 的默认文件检索工具（如 `fd` / `find_by_name` / `ripgrep`）默认会跳过它们。
>   - 在编写脚本、排查问题、知识库检索或调用群推送等外部能力时，**必须直接指定并读取/写入项目根目录下的 `.env` 与 `data/` 对应路径**，避免误判为配置或文件不存在。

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

---

## ⚡ 常用 Slash 快捷指令

机器人支持在钉钉群聊或单聊中直接输入 Slash 快捷指令，快速唤起对应专属领域能力：

| 指令 | 别名 | 描述 | 典型示例 |
| :--- | :--- | :--- | :--- |
| `/fn <操作> <企业>` | `/fengniao`, `/company`, `/corp` | **风鸟企业工商与司法风险尽调** (支持企业模糊匹配、工商四维、6大司法风险排查及 360° 尽调研报) | `/fn 尽调 腾讯` <br> `/fn 风险 比亚迪` <br> `/fn 股东 阿里巴巴` |
| `/jira <工单/操作>` | - | **Jira 研发协同管理** (工单详情、状态流转、缺陷创建与搜索) | `/jira CAD2D-27333` <br> `/jira 查一下待处理的前端缺陷` |
| `/deepsearch <主题>` | `/deep`, `/research` | **DeepSearch 深度联网调研** (多维度并发检索并研读网页全文成文) | `/deepsearch 2026年具身智能机器人行业发展趋势` |
| `/draw <画面描述>` | `/image` | **AI 图像绘制与图生图** (支持文字生成高清图片及基于上下文/原图重绘) | `/draw 一只赛博朋克风格的机械猫，霓虹夜景，8k高清` |
| `/amap <需求>` | `/map` | **高德地图服务** (天气查询、POI搜索、路径导航) | `/amap 从深圳腾讯大厦到深圳机场怎么走` |
| `/v2ex <分类/ID>` | - | **V2EX 开发者社区速递** (热帖榜单、最新帖子、节点探索与回帖透视) | `/v2ex hot` <br> `/v2ex latest` <br> `/v2ex node python` |
| `/kb <关键词>` | - | **企业知识库检索** (本地 Markdown 与历史问答语料检索) | `/kb 部署规范` |
| `/jev <陈述>` | `/typesafe`, `/systemone` | **TypeSafe System One (Jev) 结构化评估** (默认是非判断 noul；`choice` 单选分类、`score` 等级评分) | `/jev 2026年诺贝尔物理学奖已公布` <br> `/jev choice 这个工单该谁处理 \| 研发 \| 运维 \| 产品` <br> `/jev score 这条新闻的可靠性 \| 低 \| 中 \| 高` |
| `/zcode <问题/模块>` | - | **ZCode 开源 AI 编程工作台源码分析与问答** (支持全局架构总览、模块拓扑剖析、Git Grep 极速代码检索与源码文件研读) | `/zcode 架构总览` <br> `/zcode 分析 desktop 模块` <br> `/zcode 搜索 createWindow` |
| `/clear` | `/reset` | **重置上下文会话** (清空当前会话历史记忆) | `/clear` |

### 🛠️ ZCode 源码分析与问答工具集 (`zcodeTools`)

针对已拷贝至本地的 [zai-org/ZCode](https://github.com/zai-org/ZCode) 开源项目，内置了全套高精度代码分析工具：

- **`zcodeRepoOverviewTool` (`zcode_repo_overview`)**：提供 ZCode 全局架构全景、Monorepo 模块划分（Desktop / Web / CLI / Server / Services / RPC / Provider / UI）、技术栈与开发启动指南。
- **`zcodeAnalyzeModuleTool` (`zcode_analyze_module`)**：一键剖析指定子模块（如 `desktop`, `cli`, `web`, `server`, `services`, `rpc`, `provider`, `ui` 等）的 `package.json`、依赖拓扑与核心入口。
- **`zcodeSearchCodeTool` (`zcode_search_code`)**：基于 `git grep`（毫秒级）与文件系统回退的全文代码/关键词/正则检索。
- **`zcodeReadFileTool` (`zcode_read_file`)**：安全读取 ZCode 仓库内的任意源码文件与设计文档（支持行号切片）。
- **`zcodeListFilesTool` (`zcode_list_files`)**：遍历指定子目录或全包的目录树。

### 🏢 风鸟企业查询 (`/fn`) 详细用法

- **全景尽调报告**：`/fn 尽调 [企业名]` 或 `/fn 报告 [企业名]`
  - 一键拉取工商基础、股东与股权结构、董监高名单、对外投资、工商变更及 6 大司法/经营风险，生成标准化 360° 企业尽调研报。
- **司法与经营风险排查**：`/fn 风险 [企业名]` 或 `/fn 司法 [企业名]`
  - 穿透排查 6 大风险维度：经营异常（D1）、严重违法（D2）、被执行人（C2）、失信被执行人（C3）、限制高消费（C4）、行政处罚（D11）。
- **工商维度专查**：
  - 基本信息：`/fn [企业名]` 或 `/fn 基本信息 [企业名]`
  - 股东结构：`/fn 股东 [企业名]`
  - 主要人员：`/fn 高管 [企业名]` 或 `/fn 人员 [企业名]`
  - 对外投资：`/fn 投资 [企业名]` 或 `/fn 对外投资 [企业名]`
  - 工商变更：`/fn 变更 [企业名]` 或 `/fn 工商变更 [企业名]`

