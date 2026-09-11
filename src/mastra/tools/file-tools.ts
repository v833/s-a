/**
 * 项目本地文件读取工具集
 * 提供安全读取 s-a 项目根目录下代码与文本文件的能力
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 获取项目根目录 (s-a 根目录)
 */
function getProjectRoot(): string {
  return path.resolve(process.cwd());
}

/**
 * 读文件工具 (支持读取 s-a 目录下的任意代码或文本文件)
 */
export const readFileTool = createTool({
  id: 'read_file',
  description:
    '读取当前项目（s-a 目录）下的指定文本或代码文件内容。支持相对路径（如 "src/index.ts", "package.json", "data/knowledge/INDEX.md"）或绝对路径。支持按起始行号与结束行号精确切片读取。',
  inputSchema: z.object({
    filePath: z
      .string()
      .describe('要读取的文件相对路径或绝对路径，例如: "src/dingtalk/stream.ts", "package.json", "data/knowledge/INDEX.md"'),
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
      const rootDir = getProjectRoot();
      const normalizedInput = filePath.trim();

      // 解析绝对路径
      const targetPath = path.isAbsolute(normalizedInput)
        ? path.resolve(normalizedInput)
        : path.resolve(rootDir, normalizedInput);

      // 安全校验：限制只允许读取 s-a 项目目录下的文件
      const relative = path.relative(rootDir, targetPath);
      if (relative.startsWith('..') && !path.isAbsolute(relative)) {
        return `[读取失败] 安全限制：只允许读取 s-a 项目目录下的文件。目标路径 "${filePath}" 超出项目范围。`;
      }

      if (!fs.existsSync(targetPath)) {
        return `[读取失败] 文件不存在: "${filePath}" (解析路径: ${targetPath})`;
      }

      const stat = fs.statSync(targetPath);
      if (!stat.isFile()) {
        return `[读取失败] 目标路径不是有效文件: "${filePath}"`;
      }

      // 读取文件内容 (始终使用 utf-8 编码)
      const rawContent = fs.readFileSync(targetPath, 'utf-8');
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

      const relativeDisplayPath = path.relative(rootDir, targetPath) || path.basename(targetPath);

      let header = `📄 文件路径: \`${relativeDisplayPath}\` (共 ${totalLines} 行，当前展示第 ${effectiveStart} ~ ${effectiveEnd} 行)\n`;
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

export const fileTools = {
  readFileTool,
  readTool,
};