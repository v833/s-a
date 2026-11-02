/**
 * 企业本地知识库管理器 (Local Markdown Knowledge Base Manager)
 * 
 * 核心设计:
 * 1. 本地存储: 默认存储在项目 data/knowledge/ 目录下，标准化 Markdown 格式。
 * 2. 自动归档: 按年月 (YYYY-MM) 组织问答文件，避免单目录文件拥挤。
 * 3. 索引自维护: 自动更新 INDEX.md 索引总览表，支持 Obsidian / VS Code 友好查看与双向链接。
 * 4. 读写闭环: 全自动静默持久化有价值问答，并提供关键词检索能力供 Agent 调用与用户指令查询。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export interface QARecord {
  id: string;
  title: string;
  question: string;
  answer: string;
  category: string;
  createdAt: string;
  filePath: string;
  relativeLink: string;
}

export interface SearchResult {
  title: string;
  question: string;
  answerSnippet: string;
  createdAt: string;
  relativeLink: string;
  score: number;
}

export class KnowledgeManager {
  private static instance: KnowledgeManager;
  private baseDir: string;
  private qaDir: string;
  private indexFilePath: string;
  private initialized = false;

  private constructor() {
    this.baseDir = process.env.KNOWLEDGE_BASE_DIR || path.join(process.cwd(), 'data', 'knowledge');
    this.qaDir = path.join(this.baseDir, 'qa');
    this.indexFilePath = path.join(this.baseDir, 'INDEX.md');
  }

  public static getInstance(): KnowledgeManager {
    if (!KnowledgeManager.instance) {
      KnowledgeManager.instance = new KnowledgeManager();
    }
    return KnowledgeManager.instance;
  }

  /**
   * 初始化知识库目录与索引文件
   */
  public async init(): Promise<void> {
    if (this.initialized) return;
    try {
      await fs.mkdir(this.qaDir, { recursive: true });
      try {
        await fs.access(this.indexFilePath);
      } catch {
        const initialIndexContent = [
          '# 📚 企业本地问答知识库索引',
          '',
          '> 本文件由企业智能问答助手自动维护，记录沉淀的所有用户问题与答疑内容。',
          '',
          '| 记录时间 | 问题摘要 | 分类 | 详情链接 |',
          '| :--- | :--- | :--- | :--- |',
          '',
        ].join('\n');
        await fs.writeFile(this.indexFilePath, initialIndexContent, 'utf-8');
      }
      this.initialized = true;
    } catch (err) {
      console.error('⚠️ [KnowledgeBase] 初始化知识库目录异常:', err);
    }
  }

  /**
   * 判断提问是否适合沉淀为长期知识
   */
  public isRecordable(question: string, answer: string): boolean {
    const q = question.trim();
    const a = answer.trim();

    // 过滤空或过短输入
    if (q.length < 3 || a.length < 5) return false;

    // 过滤系统控制指令
    if (
      q === '/clear' ||
      q === '/reset' ||
      q === '/jira' ||
      q === '/amap' ||
      q === '/map' ||
      q === '/kb' ||
      q.startsWith('/kb') ||
      q === '清空上下文' ||
      q === '重置对话'
    ) {
      return false;
    }

    // 过滤纯问候或无实质内容的交流
    const casualGreetings = ['你好', '在吗', '您好', 'hi', 'hello', 'test', '测试', '收到', '好的', '1'];
    if (casualGreetings.includes(q.toLowerCase())) {
      return false;
    }

    // 过滤异常/报错回复
    if (a.includes('处理异常') || a.includes('遇到异常') || a.includes('服务超时')) {
      return false;
    }

    return true;
  }

  /**
   * 自动推断问答分类
   */
  private inferCategory(question: string): string {
    const q = question.toLowerCase();
    if (/[a-z0-9]+-\d+/i.test(q) || q.includes('/jira') || q.includes('工单') || q.includes('bug')) {
      return 'Jira研发管理';
    }
    if (q.includes('天气') || q.includes('路线') || q.includes('打车') || q.includes('导航') || q.includes('/amap')) {
      return '高德地图出行';
    }
    if (q.includes('架构') || q.includes('代码') || q.includes('函数') || q.includes('数据库') || q.includes('api')) {
      return '技术方案';
    }
    return '通用问答';
  }

  /**
   * 生成安全有效的文件名 Slug
   */
  private generateSlug(question: string): string {
    const clean = question
      .replace(/[\\/:*?"<>|#\r\n`]/g, '')
      .replace(/\s+/g, '_')
      .slice(0, 24);
    return clean || '问答记录';
  }

  /**
   * 将问答记录写入本地知识库
   */
  public async recordQA(question: string, answer: string): Promise<QARecord | null> {
    if (!this.isRecordable(question, answer)) {
      return null;
    }

    await this.init();

    try {
      const now = new Date();
      const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const timeStr = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const displayTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      const targetSubDir = path.join(this.qaDir, yearMonth);
      await fs.mkdir(targetSubDir, { recursive: true });

      const slug = this.generateSlug(question);
      const fileName = `${timeStr}_${slug}.md`;
      const fullPath = path.join(targetSubDir, fileName);
      const relativeLink = `qa/${yearMonth}/${fileName}`;
      const category = this.inferCategory(question);
      const title = question.replace(/[\r\n]+/g, ' ').slice(0, 40);

      // 构建 Markdown 正文
      const mdContent = [
        '---',
        `title: "${title}"`,
        `category: "${category}"`,
        `createdAt: "${displayTime}"`,
        '---',
        '',
        `# ${title}`,
        '',
        '## 🙋 用户提问',
        '',
        question.trim(),
        '',
        '---',
        '',
        '## 🤖 助手解答',
        '',
        answer.trim(),
        '',
      ].join('\n');

      // 1. 写入问答 Markdown 文件
      await fs.writeFile(fullPath, mdContent, 'utf-8');

      // 2. 追加记录到 INDEX.md 索引表
      const indexRow = `| ${displayTime} | ${title.replace(/\|/g, '\\|')} | ${category} | [查看详情](${relativeLink}) |\n`;
      await fs.appendFile(this.indexFilePath, indexRow, 'utf-8');

      console.log(`📖 [KnowledgeBase] 已自动将问答沉淀至本地: ${relativeLink}`);

      return {
        id: fileName,
        title,
        question: question.trim(),
        answer: answer.trim(),
        category,
        createdAt: displayTime,
        filePath: fullPath,
        relativeLink,
      };
    } catch (err) {
      console.error('❌ [KnowledgeBase] 写入问答记录异常:', err);
      return null;
    }
  }

  /**
   * 在本地知识库中按关键词检索相关的问答
   */
  public async search(query: string, limit = 3): Promise<SearchResult[]> {
    await this.init();

    const keywords = query
      .toLowerCase()
      .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ' ')
      .split(/\s+/)
      .filter((k) => k.length >= 2);

    if (keywords.length === 0) {
      // 若无有效分词，直接按原始字符串作为单一关键词
      keywords.push(query.trim().toLowerCase());
    }

    const results: SearchResult[] = [];

    try {
      // 遍历 qa 目录下的全部年月子目录与 md 文件
      const months = await fs.readdir(this.qaDir);
      for (const month of months) {
        const monthDir = path.join(this.qaDir, month);
        const stat = await fs.stat(monthDir);
        if (!stat.isDirectory()) continue;

        const files = await fs.readdir(monthDir);
        for (const file of files) {
          if (!file.endsWith('.md')) continue;

          const filePath = path.join(monthDir, file);
          const content = await fs.readFile(filePath, 'utf-8');

          let score = 0;
          const lowerContent = content.toLowerCase();

          for (const kw of keywords) {
            // 文件名或标题匹配：权重 10
            if (file.toLowerCase().includes(kw)) score += 10;
            // 提问部分匹配：权重 5
            if (lowerContent.includes(kw)) {
              const occurrences = lowerContent.split(kw).length - 1;
              score += occurrences * 2;
            }
          }

          if (score > 0) {
            // 提取提问与答疑摘要
            const qMatch = content.match(/## 🙋 用户提问\s*\n\s*([\s\S]*?)\n\s*---/);
            const aMatch = content.match(/## 🤖 助手解答\s*\n\s*([\s\S]*?)$/);
            const titleMatch = content.match(/title:\s*"([^"]+)"/);

            const questionText = qMatch ? qMatch[1].trim() : file;
            const answerText = aMatch ? aMatch[1].trim() : '';
            const title = titleMatch ? titleMatch[1] : file;

            results.push({
              title,
              question: questionText,
              answerSnippet: answerText.slice(0, 300) + (answerText.length > 300 ? '...' : ''),
              createdAt: month,
              relativeLink: `qa/${month}/${file}`,
              score,
            });
          }
        }
      }
    } catch (err) {
      console.error('⚠️ [KnowledgeBase] 检索本地知识库异常:', err);
    }

    // 按匹配评分降序排序并取前 limit 条
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  /**
   * 获取本地知识库概览与统计信息
   */
  public async getStats(): Promise<{ totalCount: number; recentItems: string[] }> {
    await this.init();
    try {
      let count = 0;
      const recent: string[] = [];

      const months = await fs.readdir(this.qaDir);
      for (const month of months) {
        const monthDir = path.join(this.qaDir, month);
        const stat = await fs.stat(monthDir);
        if (!stat.isDirectory()) continue;
        const files = (await fs.readdir(monthDir)).filter((f) => f.endsWith('.md'));
        count += files.length;
        for (const file of files) {
          recent.push(`- [${month}] ${file.replace('.md', '')}`);
        }
      }

      return {
        totalCount: count,
        recentItems: recent.slice(-5).reverse(),
      };
    } catch {
      return { totalCount: 0, recentItems: [] };
    }
  }
}

export const knowledgeManager = KnowledgeManager.getInstance();
