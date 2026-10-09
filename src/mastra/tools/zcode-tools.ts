/**
 * ZCode 开源 AI 编程工作台代码库分析与技术问答工具集
 * 仓库路径: repos/ZCode (https://github.com/zai-org/ZCode)
 *
 * 核心功能:
 * 1. zcodeRepoOverviewTool: ZCode 全局架构、模块划分与运行指南总览
 * 2. zcodeSearchCodeTool: ZCode 源码与设计文档关键词/正则全文检索 (Git Grep + 文件系统回退)
 * 3. zcodeReadFileTool: 读取 ZCode 源码文件与行号切片
 * 4. zcodeListFilesTool: 遍历 ZCode 目录树与文件结构
 * 5. zcodeAnalyzeModuleTool: 深度剖析指定子模块(Desktop/Web/CLI/Server/Services/RPC/Provider/UI)
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ZCODE_ROOT = path.resolve(process.cwd(), 'repos', 'ZCode');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  '.cache',
  'coverage',
  '.turbo',
  'build',
  'mock-cdn',
  'bundled-agents',
  '.e2e-cache',
  '.e2e-artifacts',
  '.e2e-home',
  'dist-cua-helper',
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.node',
  '.woff', '.woff2', '.ttf', '.eot',
  '.mp3', '.mp4', '.mov', '.avi', '.m3u8'
]);

/**
 * 校验并返回 ZCode 目录内的绝对路径，严防路径遍历越界
 */
function resolveZCodePath(relPath = '.'): string {
  const normalized = relPath.trim().replace(/^repos\/ZCode[\\/]?/i, '');
  const resolved = path.resolve(ZCODE_ROOT, normalized);
  if (!resolved.startsWith(ZCODE_ROOT)) {
    throw new Error(`非法路径访问: 仅允许访问 ZCode 仓库内部文件 (${relPath})`);
  }
  return resolved;
}

/**
 * 获取相对 ZCode 根目录的标准相对路径
 */
function toZCodeRelPath(absPath: string): string {
  const rel = path.relative(ZCODE_ROOT, absPath);
  return rel ? rel.replace(/\\/g, '/') : '.';
}

/**
 * 1. ZCode 全局架构与仓库总览工具
 */
export const zcodeRepoOverviewTool = createTool({
  id: 'zcode_repo_overview',
  description: '获取 ZCode 开源 AI 编程工作台项目的全局架构全景、模块划分、技术栈、核心配置与开发运行指南。当用户询问 ZCode 是什么、ZCode 整体架构、有哪些子包、如何启动等问题时使用。',
  inputSchema: z.object({
    section: z.enum(['all', 'architecture', 'modules', 'scripts', 'design_system']).optional().default('all').describe('查询的维度: all(全量总览), architecture(分层架构), modules(子包职责), scripts(启动与开发命令), design_system(设计系统规范)'),
  }),
  execute: async ({ section = 'all' }) => {
    if (!fs.existsSync(ZCODE_ROOT)) {
      return {
        success: false,
        error: `本地尚未找到 ZCode 仓库，请先确保已将仓库克隆至 ${ZCODE_ROOT}`,
      };
    }

    const overview = {
      name: 'ZCode (zai-org/ZCode)',
      repoUrl: 'https://github.com/zai-org/ZCode',
      description: 'ZCode 是一个功能完备的开源 AI 编程工作台，提供 Electron 桌面端、浏览器 Web 端和终端 Agent CLI，采用 Monorepo 统一架构。',
      techStack: {
        runtime: 'Node.js 24.14.0 + pnpm 10.33.2 (Mise / Monorepo)',
        desktop: 'Electron + Vite + tsup + node-pty',
        web: 'Vite + React / TypeScript + Tailwind CSS (text-ui-* 专职设计规范)',
        cli: 'Node.js SEA (Single Executable Application) + TUI + Turbo',
        backend: 'Node.js RPC + WebSocket (/ws) + REST API (/api)',
      },
      monorepoStructure: {
        apps: [
          {
            name: '@zcode/cli (apps/zcode-cli)',
            description: '终端与命令行 Agent 运行时，支持交互式 TUI、独立命令行操作及 SEA 单文件二进制打包，为 Desktop 与 Web 提供底层 Agent 服务。',
          }
        ],
        packages: [
          { name: '@zcode/desktop (packages/desktop)', description: 'Electron 桌面端主进程、多窗口调度、本地资源管理与自动更新' },
          { name: '@zcode/web (packages/web)', description: 'Web 端主入口与单页应用构建' },
          { name: '@zcode/server (packages/server)', description: 'Node.js 本地与远程服务端，处理工作区协议、静态资源代理与鉴权' },
          { name: '@zcode/services (packages/services)', description: '核心业务逻辑层（会话、配置、终端管理、文件操作等）' },
          { name: '@zcode/rpc (packages/rpc)', description: '客户端与服务端之间的强类型 RPC 通信协议与调度机制' },
          { name: '@zcode/provider (packages/provider)', description: 'AI 大模型提供商抽象层（API 调用、Token 计算、流式输出）' },
          { name: '@zcode/provider-node (packages/provider-node)', description: 'Node.js 服务端专用的模型适配器与网络通道' },
          { name: '@zcode/ui (packages/ui)', description: '共享前端 UI 组件库与主题样式规范 (DESIGN.md)' },
          { name: '@zcode/client (packages/client)', description: '通用客户端状态管理、数据同步与钩子集合' },
          { name: '@zcode/shared (packages/shared)', description: '前后端通用的工具函数、类型定义与常量' },
          { name: '@zcode/zcode-cua (packages/zcode-cua)', description: '计算机使用智能体 (Computer-Use Agent / CUA) 辅助能力' },
        ]
      },
      keyScripts: {
        bootstrap: 'pnpm bootstrap —— 安装依赖、准备本地桌面运行资源并初始化构建',
        devDesktop: 'pnpm dev:desktop —— 启动 Electron 桌面版开发环境（带热更新）',
        devWeb: 'pnpm dev:web —— 启动 Web 端（5173）与后端服务器（3030）',
        devCli: 'pnpm --filter @zcode/cli dev —— 启动 Agent CLI 开发态',
        build: 'pnpm build —— 全量递归构建 Monorepo 内各子包',
        cliWeb: 'zcode --web —— 命令行版启动 Web 界面模式',
      },
      designSystemHighlight: 'ZCode 强制遵循专用 text-ui-* 字号比例规范 (text-ui-xl, text-ui-lg, text-ui-base, text-ui-caption, text-ui-sm, text-ui-xs)，严禁引入 Tailwind 默认 text-base/text-sm，详见 DESIGN.md。',
    };

    if (section === 'architecture') {
      return { success: true, section, architecture: overview.monorepoStructure, techStack: overview.techStack };
    }
    if (section === 'modules') {
      return { success: true, section, modules: overview.monorepoStructure };
    }
    if (section === 'scripts') {
      return { success: true, section, scripts: overview.keyScripts };
    }
    if (section === 'design_system') {
      return { success: true, section, designSystemHighlight: overview.designSystemHighlight, file: 'DESIGN.md' };
    }

    return { success: true, ...overview };
  },
});

/**
 * 2. ZCode 源码与文档关键词全文检索工具 (Search)
 */
export const zcodeSearchCodeTool = createTool({
  id: 'zcode_search_code',
  description: '在 ZCode 源码仓库 (repos/ZCode) 中执行高效代码、函数名、类名、配置或文档关键词全文搜索。支持目录限定与文件类型过滤。',
  inputSchema: z.object({
    query: z.string().min(1).describe('搜索关键词或正则表达式 (例如 "createWindow", "RpcServer", "text-ui-base", "zcode-cli")'),
    path: z.string().optional().describe('相对 ZCode 根目录的子路径过滤 (例如 "packages/desktop", "apps/zcode-cli", "packages/rpc")'),
    extensions: z.string().optional().describe('过滤文件后缀，英文逗号分隔 (例如 ".ts,.tsx" 或 ".json,.md")'),
    maxResults: z.number().int().min(1).max(50).optional().default(20).describe('最多返回匹配条数，默认 20 条'),
    isRegex: z.boolean().optional().default(false).describe('是否作为正则表达式搜索，默认 false'),
  }),
  execute: async ({ query, path: subPath, extensions, maxResults = 20, isRegex = false }) => {
    try {
      const searchRoot = resolveZCodePath(subPath || '.');
      if (!fs.existsSync(searchRoot)) {
        return { success: false, error: `搜索路径不存在: ${subPath || '.'}` };
      }

      const extSet = extensions
        ? new Set(extensions.split(',').map((e: string) => (e.trim().startsWith('.') ? e.trim().toLowerCase() : `.${e.trim().toLowerCase()}`)))
        : null;

      const results: Array<{
        file: string;
        line: number;
        content: string;
        contextSnippet?: string;
      }> = [];

      // 1. 优先使用 git grep 毫秒级极速检索
      try {
        const gitArgs = ['grep', '-n', '-i', '-I'];
        if (isRegex) {
          gitArgs.push('-E', '-e', query);
        } else {
          gitArgs.push('-F', '-e', query);
        }

        if (subPath && subPath !== '.') {
          gitArgs.push('--', subPath.replace(/\\/g, '/'));
        }

        const { stdout } = await execFileAsync('git', gitArgs, {
          cwd: ZCODE_ROOT,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
        });

        if (stdout) {
          const lines = stdout.trim().split(/\r?\n/);
          for (const line of lines) {
            if (results.length >= maxResults) break;
            const match = line.match(/^([^:]+):(\d+):(.*)$/);
            if (match) {
              const fileRel = match[1].replace(/\\/g, '/');
              const lineNum = parseInt(match[2], 10);
              const content = match[3];

              // 后缀过滤
              if (extSet) {
                const ext = path.extname(fileRel).toLowerCase();
                if (!extSet.has(ext)) continue;
              }

              results.push({
                file: fileRel,
                line: lineNum,
                content: content.trim(),
              });
            }
          }

          if (results.length > 0) {
            return {
              success: true,
              query,
              targetPath: subPath || '.',
              totalMatches: results.length,
              source: 'git-grep',
              results,
            };
          }
        }
      } catch {
        // git grep 没找到匹配项(exit code 1) 或无法使用 git 时，回退到 walk
      }

      // 2. 文件系统回退遍历
      let matcher: RegExp;
      if (isRegex) {
        matcher = new RegExp(query, 'i');
      } else {
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        matcher = new RegExp(escaped, 'i');
      }

      function walk(currentDir: string): boolean {
        if (results.length >= maxResults) return true;

        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
          return false;
        }

        for (const entry of entries) {
          if (results.length >= maxResults) return true;

          const fullPath = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.git')) {
              continue;
            }
            const stopped = walk(fullPath);
            if (stopped) return true;
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (BINARY_EXTS.has(ext)) continue;
            if (extSet && !extSet.has(ext)) continue;

            try {
              const stat = fs.statSync(fullPath);
              if (stat.size > 2 * 1024 * 1024) continue; // 跳过 > 2MB 的大文件

              const content = fs.readFileSync(fullPath, 'utf-8');
              const lines = content.split('\n');

              for (let i = 0; i < lines.length; i++) {
                if (results.length >= maxResults) return true;
                const line = lines[i];
                if (matcher.test(line)) {
                  const relFile = toZCodeRelPath(fullPath);
                  
                  // 获取前后 2 行上下文
                  const start = Math.max(0, i - 1);
                  const end = Math.min(lines.length - 1, i + 1);
                  const snippet = lines
                    .slice(start, end + 1)
                    .map((l, idx) => `${start + idx + 1}: ${l}`)
                    .join('\n');

                  results.push({
                    file: relFile,
                    line: i + 1,
                    content: line.trim(),
                    contextSnippet: snippet,
                  });
                }
              }
            } catch {
              // 忽略单个文件的读取错误
            }
          }
        }
        return false;
      }

      walk(searchRoot);

      return {
        success: true,
        query,
        targetPath: subPath || '.',
        totalMatches: results.length,
        source: 'fs-walk',
        results,
      };
    } catch (err: any) {
      return {
        success: false,
        error: `搜索 ZCode 代码库失败: ${err?.message || String(err)}`,
      };
    }
  },
});

/**
 * 3. ZCode 源码与设计文档读取工具 (Read)
 */
export const zcodeReadFileTool = createTool({
  id: 'zcode_read_file',
  description: '读取 ZCode 仓库 (repos/ZCode) 中的源码文件或设计文档，支持指定行号切片。用于深入研读某个具体文件、配置或实现逻辑。',
  inputSchema: z.object({
    filePath: z.string().describe('相对 ZCode 根目录的文件路径 (例如 "README.md", "DESIGN.md", "packages/desktop/package.json", "apps/zcode-cli/src/index.ts")'),
    startLine: z.number().int().min(1).optional().describe('起始行号 (从 1 开始，可选)'),
    endLine: z.number().int().min(1).optional().describe('结束行号 (可选，若指定必须 >= startLine)'),
  }),
  execute: async ({ filePath, startLine, endLine }) => {
    try {
      const fullPath = resolveZCodePath(filePath);
      if (!fs.existsSync(fullPath)) {
        return {
          success: false,
          error: `文件不存在: ${filePath} (在 ZCode 仓库根目录下未找到)`,
        };
      }

      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        return {
          success: false,
          error: `${filePath} 是一个目录而非文件，请使用 zcode_list_files 工具查看目录列表。`,
        };
      }

      const ext = path.extname(fullPath).toLowerCase();
      if (BINARY_EXTS.has(ext)) {
        return {
          success: false,
          error: `暂不支持直接读取二进制媒体/编译文件: ${filePath}`,
        };
      }

      const raw = fs.readFileSync(fullPath, 'utf-8');
      const allLines = raw.split('\n');
      const totalLines = allLines.length;

      let s = startLine ? Math.max(1, startLine) : 1;
      let e = endLine ? Math.min(totalLines, endLine) : totalLines;
      if (s > totalLines) {
        s = totalLines;
      }
      if (e < s) {
        e = s;
      }

      // 单次最多读取 600 行
      if (e - s + 1 > 600) {
        e = s + 599;
      }

      const sliceLines = allLines.slice(s - 1, e);
      const numberedContent = sliceLines
        .map((line, idx) => `${String(s + idx).padStart(4, ' ')}: ${line}`)
        .join('\n');

      return {
        success: true,
        filePath: toZCodeRelPath(fullPath),
        totalLines,
        startLine: s,
        endLine: e,
        content: numberedContent,
        rawContent: sliceLines.join('\n'),
      };
    } catch (err: any) {
      return {
        success: false,
        error: `读取 ZCode 文件失败 [${filePath}]: ${err?.message || String(err)}`,
      };
    }
  },
});

/**
 * 4. ZCode 文件与目录树遍历工具 (List)
 */
export const zcodeListFilesTool = createTool({
  id: 'zcode_list_files',
  description: '遍历并列出 ZCode 仓库中指定子目录的文件与目录树结构，帮助快速摸清项目文件布局。',
  inputSchema: z.object({
    subPath: z.string().optional().default('.').describe('相对 ZCode 根目录的子目录 (例如 "apps", "packages", "packages/desktop", "scripts")，默认根目录'),
    maxDepth: z.number().int().min(1).max(5).optional().default(2).describe('遍历的最大目录深度，默认 2 层，最多 5 层'),
    includeFiles: z.boolean().optional().default(true).describe('是否包含具体文件，设为 false 时仅列出子目录'),
  }),
  execute: async ({ subPath = '.', maxDepth = 2, includeFiles = true }) => {
    try {
      const rootDir = resolveZCodePath(subPath);
      if (!fs.existsSync(rootDir)) {
        return { success: false, error: `目录不存在: ${subPath}` };
      }

      interface TreeNode {
        name: string;
        path: string;
        type: 'dir' | 'file';
        size?: number;
        children?: TreeNode[];
      }

      function buildTree(currentPath: string, depth: number): TreeNode[] {
        if (depth > maxDepth) return [];
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(currentPath, { withFileTypes: true });
        } catch {
          return [];
        }

        const nodes: TreeNode[] = [];
        for (const ent of entries) {
          if (IGNORED_DIRS.has(ent.name) || ent.name.startsWith('.git')) {
            continue;
          }

          const fullPath = path.join(currentPath, ent.name);
          const relPath = toZCodeRelPath(fullPath);

          if (ent.isDirectory()) {
            nodes.push({
              name: ent.name,
              path: relPath,
              type: 'dir',
              children: buildTree(fullPath, depth + 1),
            });
          } else if (includeFiles && ent.isFile()) {
            let size = 0;
            try {
              size = fs.statSync(fullPath).size;
            } catch {}
            nodes.push({
              name: ent.name,
              path: relPath,
              type: 'file',
              size,
            });
          }
        }
        return nodes;
      }

      const tree = buildTree(rootDir, 1);
      return {
        success: true,
        targetPath: subPath,
        maxDepth,
        tree,
      };
    } catch (err: any) {
      return {
        success: false,
        error: `遍历 ZCode 目录失败: ${err?.message || String(err)}`,
      };
    }
  },
});

/**
 * 5. ZCode 单模块深度剖析工具 (Module Analyzer)
 */
export const zcodeAnalyzeModuleTool = createTool({
  id: 'zcode_analyze_module',
  description: '一键深度剖析 ZCode 的指定核心子模块（如 desktop, cli, web, server, services, rpc, provider, ui 等），自动读取其 package.json、依赖拓扑、目录布局与核心入口。',
  inputSchema: z.object({
    moduleName: z.string().describe('模块标识或路径 (支持: "desktop", "cli", "web", "server", "services", "rpc", "provider", "provider-node", "ui", "client", "shared", 或完整相对路径如 "packages/desktop")'),
  }),
  execute: async ({ moduleName }) => {
    try {
      const aliasMap: Record<string, string> = {
        cli: 'apps/zcode-cli',
        desktop: 'packages/desktop',
        web: 'packages/web',
        server: 'packages/server',
        services: 'packages/services',
        rpc: 'packages/rpc',
        provider: 'packages/provider',
        'provider-node': 'packages/provider-node',
        ui: 'packages/ui',
        client: 'packages/client',
        shared: 'packages/shared',
        cua: 'packages/zcode-cua',
      };

      const relDir = aliasMap[moduleName.toLowerCase()] || moduleName;
      const targetDir = resolveZCodePath(relDir);

      if (!fs.existsSync(targetDir)) {
        return {
          success: false,
          error: `未找到模块目录: ${relDir} (输入模块: ${moduleName})`,
        };
      }

      const pkgPath = path.join(targetDir, 'package.json');
      let pkgJson: any = null;
      if (fs.existsSync(pkgPath)) {
        try {
          pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        } catch {}
      }

      // 列出顶级源文件与结构
      let subItems: string[] = [];
      try {
        subItems = fs.readdirSync(targetDir);
      } catch {}

      const srcDir = path.join(targetDir, 'src');
      let srcItems: string[] = [];
      if (fs.existsSync(srcDir) && fs.statSync(srcDir).isDirectory()) {
        try {
          srcItems = fs.readdirSync(srcDir);
        } catch {}
      }

      return {
        success: true,
        moduleName,
        relativeDirectory: relDir,
        packageName: pkgJson?.name || null,
        version: pkgJson?.version || null,
        description: pkgJson?.description || null,
        mainEntry: pkgJson?.main || pkgJson?.module || null,
        scripts: pkgJson?.scripts || {},
        workspaceDependencies: Object.keys(pkgJson?.dependencies || {}).filter(k => k.startsWith('@zcode/')),
        dependenciesCount: Object.keys(pkgJson?.dependencies || {}).length,
        devDependenciesCount: Object.keys(pkgJson?.devDependencies || {}).length,
        topLevelEntries: subItems.filter(i => !IGNORED_DIRS.has(i)),
        srcEntries: srcItems.slice(0, 30),
      };
    } catch (err: any) {
      return {
        success: false,
        error: `分析 ZCode 模块失败 [${moduleName}]: ${err?.message || String(err)}`,
      };
    }
  },
});

export const zcodeTools = {
  zcodeRepoOverviewTool,
  zcodeSearchCodeTool,
  zcodeReadFileTool,
  zcodeListFilesTool,
  zcodeAnalyzeModuleTool,
};
