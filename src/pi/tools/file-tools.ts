/**
 * 项目本地工程与文件开发闭环工具集
 * 提供：
 * 1. readFileTool: 读取指定文件内容与代码行切片
 * 2. listFilesTool: 遍历项目目录树、定位文件结构
 * 3. searchCodeTool: 全文关键词与正则表达式代码搜索 (Grep)
 * 4. gitStatusTool: 查询当前 Git 分支状态与近期提交历史
 */
import { createTool } from '../runtime/tools.js';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

import os from 'node:os';

/**
 * 默认忽略的高容量或编译产物目录
 */
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.cache',
  'coverage',
  '.gemini',
  '.agents',
  '.claude',
  '.turbo',
  'build',
]);

/**
 * 常见二进制文件后缀，跳过全文检索
 */
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib',
  '.woff', '.woff2', '.ttf', '.eot',
  '.mp3', '.mp4', '.mov', '.avi'
]);

export interface AllowedDirectoryRoot {
  label: string;
  rootPath: string;
  aliases: string[];
}

/**
 * 获取所有允许被工具操作的安全根目录列表
 * 包含：当前 s-a 工程目录、本机 WorkBuddy 工作区与配置数据目录
 */
export function getAllowedRoots(): AllowedDirectoryRoot[] {
  const home = os.homedir();
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';

  const roots: AllowedDirectoryRoot[] = [
    {
      label: 's-a',
      rootPath: path.resolve(process.cwd()),
      aliases: ['s-a', '.', './'],
    },
    {
      label: 'WorkBuddy-Workspace',
      rootPath: path.resolve(home, 'WorkBuddy AI'),
      aliases: ['workbuddy', 'workbuddy ai', 'workbuddy-workspace', '~/workbuddy ai'],
    },
    {
      label: 'WorkBuddy-Core',
      rootPath: path.resolve(home, '.workbuddy-ai'),
      aliases: ['.workbuddy-ai', 'workbuddy-ai', '~/.workbuddy-ai'],
    },
    {
      label: 'WorkBuddy-Home',
      rootPath: path.resolve(home, '.workbuddy'),
      aliases: ['.workbuddy', '~/.workbuddy'],
    },
    {
      label: 'WorkBuddy-Source',
      rootPath: path.resolve('D:\\workBuddy\\source'),
      aliases: ['workbuddy-source', 'workbuddy-src', 'workbuddy/source', 'workbuddy_source', 'source', 'd:/workbuddy/source'],
    },
    {
      label: 'WorkBuddy-App',
      rootPath: path.resolve('D:\\workBuddy'),
      aliases: ['workbuddy-app', 'workbuddy-bin', 'd:/workbuddy', 'd:\\workbuddy'],
    },
  ];

  if (appData) {
    roots.push({
      label: 'WorkBuddy-Roaming',
      rootPath: path.resolve(appData, 'WorkBuddy AI'),
      aliases: ['workbuddy-roaming'],
    });
  }

  if (localAppData) {
    roots.push({
      label: 'WorkBuddy-LocalAppData',
      rootPath: path.resolve(localAppData, 'workbuddy-ai'),
      aliases: ['workbuddy-localappdata'],
    });
  }

  return roots;
}

/**
 * 判断指定路径是否严格位于允许的父根目录内
 */
function isPathInside(childPath: string, parentRoot: string): boolean {
  const rel = path.relative(parentRoot, childPath);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * 获取项目根目录 (s-a 根目录)
 */
function getProjectRoot(): string {
  return path.resolve(process.cwd());
}

/**
 * 安全解析并校验目标路径在 s-a 或本机 WorkBuddy 目录下
 */
export function resolveSafePath(inputPath: string): {
  safePath: string;
  relativePath: string;
  matchedRoot?: AllowedDirectoryRoot;
  error?: string;
} {
  const roots = getAllowedRoots();
  const normalizedInput = (inputPath || '.').trim();

  // 1. 处理波浪号 ~ 展开
  let expandedPath = normalizedInput;
  if (expandedPath === '~' || expandedPath.startsWith('~/') || expandedPath.startsWith('~\\')) {
    expandedPath = path.join(os.homedir(), expandedPath.slice(1));
  }

  // 2. 处理特定别名前缀
  const lowerInput = expandedPath.toLowerCase().replace(/\\/g, '/');
  for (const root of roots) {
    for (const alias of root.aliases) {
      const cleanAlias = alias.toLowerCase().replace(/\\/g, '/');
      if (lowerInput === cleanAlias) {
        return {
          safePath: root.rootPath,
          relativePath: `[${root.label}] .`,
          matchedRoot: root,
        };
      }
      if (lowerInput.startsWith(`${cleanAlias}/`)) {
        const sub = expandedPath.slice(alias.length + 1);
        const resolved = path.resolve(root.rootPath, sub);
        if (isPathInside(resolved, root.rootPath)) {
          const rel = path.relative(root.rootPath, resolved).replace(/\\/g, '/');
          return {
            safePath: resolved,
            relativePath: `[${root.label}] ${rel || '.'}`,
            matchedRoot: root,
          };
        }
      }
    }
  }

  // 3. 处理绝对路径
  if (path.isAbsolute(expandedPath)) {
    const resolved = path.resolve(expandedPath);
    for (const root of roots) {
      if (isPathInside(resolved, root.rootPath)) {
        const rel = path.relative(root.rootPath, resolved).replace(/\\/g, '/');
        return {
          safePath: resolved,
          relativePath: `[${root.label}] ${rel || '.'}`,
          matchedRoot: root,
        };
      }
    }
    return {
      safePath: resolved,
      relativePath: expandedPath,
      error: `[安全限制] 仅允许操作 s-a 项目目录与本机 WorkBuddy 目录（WorkBuddy AI、.workbuddy-ai 等），目标 "${inputPath}" 超出允许范围。`,
    };
  }

  // 4. 相对路径处理
  const defaultProjectRoot = roots[0];
  const projectResolved = path.resolve(defaultProjectRoot.rootPath, expandedPath);

  if (isPathInside(projectResolved, defaultProjectRoot.rootPath)) {
    if (fs.existsSync(projectResolved)) {
      const rel = path.relative(defaultProjectRoot.rootPath, projectResolved).replace(/\\/g, '/');
      return {
        safePath: projectResolved,
        relativePath: `[${defaultProjectRoot.label}] ${rel || '.'}`,
        matchedRoot: defaultProjectRoot,
      };
    }

    // 若在 s-a 下不存在但在 WorkBuddy 目录下存在同名路径，智能匹配
    for (let i = 1; i < roots.length; i++) {
      const candidateRoot = roots[i];
      const candidateResolved = path.resolve(candidateRoot.rootPath, expandedPath);
      if (fs.existsSync(candidateResolved) && isPathInside(candidateResolved, candidateRoot.rootPath)) {
        const rel = path.relative(candidateRoot.rootPath, candidateResolved).replace(/\\/g, '/');
        return {
          safePath: candidateResolved,
          relativePath: `[${candidateRoot.label}] ${rel || '.'}`,
          matchedRoot: candidateRoot,
        };
      }
    }

    const rel = path.relative(defaultProjectRoot.rootPath, projectResolved).replace(/\\/g, '/');
    return {
      safePath: projectResolved,
      relativePath: `[${defaultProjectRoot.label}] ${rel || '.'}`,
      matchedRoot: defaultProjectRoot,
    };
  }

  return {
    safePath: projectResolved,
    relativePath: expandedPath,
    error: `[安全限制] 目标路径 "${inputPath}" 解析后超出允许的 s-a 及 WorkBuddy 目录范围。`,
  };
}

/**
 * 格式化文件字节大小为易读文本
 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 1. 读文件工具 (readFileTool / readTool)
 */
export const readFileTool = createTool({
  id: 'read_file',
  description:
    '读取当前项目（s-a 目录）或本机 WorkBuddy 目录（如 WorkBuddy AI, .workbuddy-ai）下的指定文本或代码文件内容。支持相对路径或绝对路径。支持按起始行号与结束行号精确切片读取。',
  inputSchema: z.object({
    filePath: z
      .string()
      .describe('要读取的文件相对路径或绝对路径，例如: "src/dingtalk/stream.ts", "package.json", "WorkBuddy AI/...", ".workbuddy-ai/..."'),
    startLine: z
      .number()
      .optional()
      .describe('起始行号（从 1 开始），默认从第 1 行开始读取'),
    endLine: z
      .number()
      .optional()
      .describe('结束行号（包含），默认读取到文件末尾或最大限制行数'),
    maxLines: z
      .number()
      .optional()
      .default(500)
      .describe('单次最多读取的行数，默认 500 行，避免大文件超出上下文'),
  }),
  outputSchema: z.string().describe('读取到的文件内容或错误提示'),
  execute: async ({ filePath, startLine = 1, endLine, maxLines = 500 }) => {
    try {
      const { safePath, relativePath, error } = resolveSafePath(filePath);
      if (error) return error;

      if (!fs.existsSync(safePath)) {
        return `[读取失败] 文件不存在: "${filePath}" (解析路径: ${safePath})`;
      }

      const stat = fs.statSync(safePath);
      if (!stat.isFile()) {
        return `[读取失败] 目标路径不是有效文件: "${filePath}"`;
      }

      // 读取文件内容 (始终使用 utf-8 编码)
      const rawContent = fs.readFileSync(safePath, 'utf-8');
      const lines = rawContent.split(/\r?\n/);
      const totalLines = lines.length;

      const effectiveStart = Math.max(1, startLine);
      const effectiveEnd = endLine
        ? Math.min(totalLines, Math.max(effectiveStart, endLine))
        : Math.min(totalLines, effectiveStart + maxLines - 1);

      const selectedLines = lines.slice(effectiveStart - 1, effectiveEnd);

      // 构造带行号的代码块输出
      const numberedContent = selectedLines
        .map((line, idx) => `${effectiveStart + idx}: ${line}`)
        .join('\n');

      let header = `📄 文件路径: \`${relativePath}\` (共 ${totalLines} 行，当前展示第 ${effectiveStart} ~ ${effectiveEnd} 行)\n`;
      if (effectiveEnd < totalLines && !endLine) {
        header += `> 提示：内容已截断至前 ${selectedLines.length} 行，若需查看后续内容可指定 startLine: ${effectiveEnd + 1} 继续读取。\n\n`;
      } else {
        header += '\n';
      }

      return `${header}\`\`\`\n${numberedContent}\n\`\`\``;
    } catch (err: any) {
      return `[读取异常] 读取文件 "${filePath}" 失败: ${err?.message || err}`;
    }
  },
});

export const readTool = readFileTool;

/**
 * 2. 目录树与文件列表查看工具 (listFilesTool)
 */
export const listFilesTool = createTool({
  id: 'list_files',
  description:
    '列出当前项目（s-a 目录）或本机 WorkBuddy 目录（如 WorkBuddy AI, .workbuddy-ai 等）下的目录结构与文件列表。支持按子目录浏览以及按文件名模式过滤。',
  inputSchema: z.object({
    directoryPath: z
      .string()
      .optional()
      .default('.')
      .describe('要浏览的相对目录路径或别名，默认为根目录 "."，例如: "src", "WorkBuddy AI", ".workbuddy-ai", "skills"'),
    pattern: z
      .string()
      .optional()
      .describe('可选的文件名过滤模式或关键词，例如: "stream", "*.ts", "config", "workbuddy"'),
    maxDepth: z
      .number()
      .optional()
      .default(3)
      .describe('目录遍历最大深度，默认为 3 层'),
    maxResults: z
      .number()
      .optional()
      .default(80)
      .describe('最多返回的文件/目录条数，默认 80 条'),
  }),
  outputSchema: z.string().describe('目录结构列表 Markdown'),
  execute: async ({ directoryPath = '.', pattern, maxDepth = 3, maxResults = 80 }) => {
    try {
      const { safePath, relativePath, matchedRoot, error } = resolveSafePath(directoryPath);
      if (error) return error;

      if (!fs.existsSync(safePath)) {
        return `[查看失败] 目录不存在: "${directoryPath}" (解析路径: ${safePath})`;
      }

      const rootStat = fs.statSync(safePath);
      if (!rootStat.isDirectory()) {
        return `[查看失败] 目标路径不是有效目录: "${directoryPath}"`;
      }

      const rootDir = matchedRoot ? matchedRoot.rootPath : safePath;
      const rootPrefix = matchedRoot ? `[${matchedRoot.label}] ` : '';
      const results: Array<{ relPath: string; isDir: boolean; size: number }> = [];

      function walk(currentDir: string, currentDepth: number) {
        if (currentDepth > maxDepth || results.length >= maxResults) return;

        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
          return;
        }

        // 排序：目录在前，文件在后，按字母顺序排列
        entries.sort((a, b) => {
          if (a.isDirectory() && !b.isDirectory()) return -1;
          if (!a.isDirectory() && b.isDirectory()) return 1;
          return a.name.localeCompare(b.name);
        });

        for (const entry of entries) {
          if (results.length >= maxResults) break;
          const name = entry.name;
          if (IGNORED_DIRS.has(name)) continue;

          const fullPath = path.join(currentDir, name);
          const relToRoot = path.relative(rootDir, fullPath).replace(/\\/g, '/');

          if (entry.isDirectory()) {
            if (!pattern || name.toLowerCase().includes(pattern.toLowerCase())) {
              results.push({ relPath: `${rootPrefix}${relToRoot}`, isDir: true, size: 0 });
            }
            walk(fullPath, currentDepth + 1);
          } else if (entry.isFile()) {
            let matches = true;
            if (pattern) {
              const cleanPat = pattern.replace(/^\*/, '').toLowerCase();
              matches = name.toLowerCase().includes(cleanPat);
            }
            if (matches) {
              let size = 0;
              try {
                size = fs.statSync(fullPath).size;
              } catch {}
              results.push({ relPath: `${rootPrefix}${relToRoot}`, isDir: false, size });
            }
          }
        }
      }

      walk(safePath, 1);

      if (results.length === 0) {
        return `📁 目录 \`${relativePath}\` 下未找到匹配的文件或子目录${pattern ? ` (过滤条件: "${pattern}")` : ''}。`;
      }

      const lines: string[] = [
        `### 📁 目录结构: \`${relativePath}\` (共检索到 ${results.length} 项${results.length >= maxResults ? '，已达到上限' : ''})\n`,
      ];

      for (const item of results) {
        if (item.isDir) {
          lines.push(`- 📂 \`${item.relPath}/\``);
        } else {
          lines.push(`- 📄 \`${item.relPath}\` (${formatFileSize(item.size)})`);
        }
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[遍历异常] 查看目录 "${directoryPath}" 失败: ${err?.message || err}`;
    }
  },
});

/**
 * 3. 代码全文内容检索工具 (searchCodeTool / grep)
 */
export const searchCodeTool = createTool({
  id: 'search_code',
  description:
    '在当前项目（s-a 目录）或本机 WorkBuddy 目录中进行全文搜索 (Grep)。支持关键词匹配或正则表达式，返回匹配的文件路径、行号及代码上下文。',
  inputSchema: z.object({
    query: z
      .string()
      .describe('要搜索的代码片段、函数名、变量名或文本关键词，例如: "processStreamMessage", "WorkBuddy", "config"'),
    isRegex: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否按正则表达式检索，默认 false（纯文本字面量匹配）'),
    caseSensitive: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否区分大小写，默认 false'),
    directory: z
      .string()
      .optional()
      .default('.')
      .describe('要限定搜索的目录或别名，默认为 "."，可指定 "src", "WorkBuddy AI", ".workbuddy-ai" 等'),
    fileExtensions: z
      .array(z.string())
      .optional()
      .describe('限制的文件后缀列表，例如: [".ts", ".js", ".json", ".md"]'),
    maxMatches: z
      .number()
      .optional()
      .default(30)
      .describe('最多返回的匹配行数，默认 30 条'),
  }),
  outputSchema: z.string().describe('代码搜索结果列表 Markdown'),
  execute: async ({
    query,
    isRegex = false,
    caseSensitive = false,
    directory = '.',
    fileExtensions,
    maxMatches = 30,
  }) => {
    try {
      const { safePath, relativePath, matchedRoot, error } = resolveSafePath(directory);
      if (error) return error;

      if (!fs.existsSync(safePath)) {
        return `[搜索失败] 目标目录不存在: "${directory}" (解析路径: ${safePath})`;
      }

      let regex: RegExp;
      try {
        const flags = caseSensitive ? 'g' : 'gi';
        regex = isRegex ? new RegExp(query, flags) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
      } catch (regexErr: any) {
        return `[搜索失败] 正则表达式语法错误: ${regexErr?.message || regexErr}`;
      }

      const rootDir = matchedRoot ? matchedRoot.rootPath : safePath;
      const rootPrefix = matchedRoot ? `[${matchedRoot.label}] ` : '';
      const matchedFiles: Array<{
        fileRelPath: string;
        matches: Array<{ lineNum: number; lineContent: string }>;
      }> = [];
      let totalMatchCount = 0;

      const allowedExts = fileExtensions
        ? new Set(fileExtensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`)))
        : null;

      function scanDir(currentDir: string) {
        if (totalMatchCount >= maxMatches) return;

        let entries: fs.Dirent[] = [];
        try {
          entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
          return;
        }

        for (const entry of entries) {
          if (totalMatchCount >= maxMatches) break;
          const name = entry.name;
          if (IGNORED_DIRS.has(name)) continue;

          const fullPath = path.join(currentDir, name);

          if (entry.isDirectory()) {
            scanDir(fullPath);
          } else if (entry.isFile()) {
            const ext = path.extname(name).toLowerCase();
            if (BINARY_EXTENSIONS.has(ext)) continue;
            if (allowedExts && !allowedExts.has(ext)) continue;

            try {
              const fileContent = fs.readFileSync(fullPath, 'utf-8');
              const lines = fileContent.split(/\r?\n/);
              const fileMatches: Array<{ lineNum: number; lineContent: string }> = [];

              for (let i = 0; i < lines.length; i++) {
                if (totalMatchCount >= maxMatches) break;
                const line = lines[i];
                regex.lastIndex = 0;
                if (regex.test(line)) {
                  fileMatches.push({
                    lineNum: i + 1,
                    lineContent: line.trim().slice(0, 160), // 避免极长单行挤占上下文
                  });
                  totalMatchCount++;
                }
              }

              if (fileMatches.length > 0) {
                const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
                matchedFiles.push({ fileRelPath: `${rootPrefix}${relPath}`, matches: fileMatches });
              }
            } catch {
              // 忽略无法以 utf-8 解码的文件
            }
          }
        }
      }

      scanDir(safePath);

      if (matchedFiles.length === 0) {
        return `🔍 在 \`${relativePath}\` 目录下未搜索到与 "${query}" 匹配的代码或文本内容。`;
      }

      const lines: string[] = [
        `### 🔍 代码搜索结果: \`${query}\` (共检索到 ${totalMatchCount} 处匹配${totalMatchCount >= maxMatches ? '，已达上限' : ''})\n`,
      ];

      for (const fileGroup of matchedFiles) {
        lines.push(`📄 **\`${fileGroup.fileRelPath}\`**`);
        for (const m of fileGroup.matches) {
          lines.push(`- L${m.lineNum}: \`${m.lineContent}\``);
        }
        lines.push('');
      }

      lines.push('> 💡 可根据上方文件路径与行号，调用 [read_file] 查看完整上下文实现。');
      return lines.join('\n');
    } catch (err: any) {
      return `[搜索异常] 搜索 "${query}" 失败: ${err?.message || err}`;
    }
  },
});

/**
 * 4. Git 仓库状态与提交历史查看工具 (gitStatusTool)
 */
export const gitStatusTool = createTool({
  id: 'git_status',
  description:
    '查看当前项目（s-a 仓库）的 Git 状态，包括当前分支名称、工作区修改/暂存文件列表以及最近 5 条 Commit 提交记录。',
  inputSchema: z.object({
    commitLimit: z
      .number()
      .optional()
      .default(5)
      .describe('返回最近的 Commit 提交记录条数，默认 5 条'),
  }),
  outputSchema: z.string().describe('Git 状态与最近提交列表 Markdown'),
  execute: async ({ commitLimit = 5 }) => {
    try {
      const rootDir = getProjectRoot();

      const [statusRes, branchRes, logRes] = await Promise.all([
        execFileAsync('git.exe', ['status', '--short'], { cwd: rootDir }),
        execFileAsync('git.exe', ['branch', '--show-current'], { cwd: rootDir }),
        execFileAsync('git.exe', ['log', `-n`, String(commitLimit), '--pretty=format:%h|%an|%ar|%s'], {
          cwd: rootDir,
        }),
      ]);

      const currentBranch = branchRes.stdout.trim() || 'main';
      const statusOutput = statusRes.stdout.trim();
      const logOutput = logRes.stdout.trim();

      const lines: string[] = [
        `### 🌿 Git 仓库状态 (\`s-a\`)`,
        `- **当前分支**: \`${currentBranch}\``,
        '',
      ];

      lines.push(`#### 📋 工作区变更状态`);
      if (!statusOutput) {
        lines.push(`- ✅ 工作区干净，没有未提交的变更。`);
      } else {
        lines.push('```');
        lines.push(statusOutput);
        lines.push('```');
      }
      lines.push('');

      lines.push(`#### 📜 最近 ${commitLimit} 条提交历史`);
      if (!logOutput) {
        lines.push(`- 暂无提交记录`);
      } else {
        const commitLines = logOutput.split(/\r?\n/);
        for (const c of commitLines) {
          const [hash, author, date, msg] = c.split('|');
          lines.push(`- \`${hash}\` - **${msg}** (\`${author}\`, ${date})`);
        }
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[Git 查询失败] 执行 git 命令异常: ${err?.message || err}`;
    }
  },
});

export const fileTools = {
  readFileTool,
  readTool,
  listFilesTool,
  searchCodeTool,
  gitStatusTool,
};