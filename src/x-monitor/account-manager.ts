import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { MonitoredAccount } from './types.js';

const DATA_DIR = join(process.cwd(), 'data');
const CONFIG_FILE = join(DATA_DIR, 'x-monitored-accounts.json');

const DEFAULT_ACCOUNTS: MonitoredAccount[] = [
  {
    handle: 'tibo_maker',
    name: 'Tibo',
    enabled: true,
    includeReplies: true,
    includeOriginal: true,
    tags: ['Indie Hacker', 'SaaS', 'Build in Public'],
    description: 'Tweet Hunter & Taplio 创始人，独立开发者与出海 SaaS 大佬，推特公开构建标杆人物',
  },
  {
    handle: 'emollick',
    name: 'Ethan Mollick',
    enabled: true,
    includeReplies: true,
    includeOriginal: true,
    tags: ['AI Research', 'Wharton', 'Trends'],
    description: '宾夕法尼亚大学沃顿商学院管理学教授，《Co-Intelligence》作者，全球顶尖 AI 实践学者',
  },
  {
    handle: 'vista8',
    name: '向阳乔木',
    enabled: true,
    includeReplies: true,
    includeOriginal: true,
    tags: ['AI PM', 'Workflow', 'Prompt Engineering'],
    description: '知名 AI 产品人与实战派专家，深度分享前沿 AI 模型实测、提示词工程与自动化工作流',
  },
  {
    "handle": "dotey",
    "name": "宝玉",
    "enabled": true,
    "includeReplies": true,
    "includeOriginal": true,
    "tags": ["AI", "Tech Translation", "Software Engineering"],
    "description": "知名中文 AI 技术博主与译者，持续高质量翻译与解读海外前沿 AI 论文与工程实践",
  },
  {
    "handle": "karpathy",
    "name": "Andrej Karpathy",
    "enabled": true,
    "includeReplies": true,
    "includeOriginal": true,
    "tags": ["AI", "Deep Learning", "Eureka Labs", "OpenAI"],
    "description": "前 Tesla AI 总监、OpenAI 联合创始人、Eureka Labs 创始人，全球顶尖 AI 科学家与科普布道者",
  },
  {
    "handle": "op7418",
    "name": "歸藏",
    "enabled": true,
    "includeReplies": true,
    "includeOriginal": true,
    "tags": ["AI", "AIGC Weekly", "Product Design", "AI Tools"],
    "description": "知名 AI 产品设计师与《AIGC 周刊》作者，专注于 AI 工具、设计工作流与视觉生成",
  },
];

export class AccountManager {
  private static instance: AccountManager;

  private constructor() {
    this.ensureConfigFile();
  }

  public static getInstance(): AccountManager {
    if (!AccountManager.instance) {
      AccountManager.instance = new AccountManager();
    }
    return AccountManager.instance;
  }

  private ensureConfigFile(): void {
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!existsSync(CONFIG_FILE)) {
      writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_ACCOUNTS, null, 2), 'utf-8');
    }
  }

  /**
   * 读取全部已配置的博主列表
   */
  public getAccounts(): MonitoredAccount[] {
    this.ensureConfigFile();
    try {
      const content = readFileSync(CONFIG_FILE, 'utf-8');
      const data = JSON.parse(content);
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.error('⚠️ 读取 X 监听博主配置文件失败，使用默认列表:', err);
      return DEFAULT_ACCOUNTS;
    }
  }

  /**
   * 获取所有处于启用状态的博主
   */
  public getEnabledAccounts(): MonitoredAccount[] {
    return this.getAccounts().filter((a) => a.enabled !== false);
  }

  /**
   * 根据 handle 查找博主
   */
  public getAccount(handle: string): MonitoredAccount | undefined {
    const cleanHandle = handle.replace(/^@/, '').toLowerCase().trim();
    return this.getAccounts().find((a) => a.handle.toLowerCase() === cleanHandle);
  }

  /**
   * 保存博主列表到本地 JSON
   */
  public saveAccounts(accounts: MonitoredAccount[]): void {
    this.ensureConfigFile();
    writeFileSync(CONFIG_FILE, JSON.stringify(accounts, null, 2), 'utf-8');
  }

  /**
   * 添加或更新博主信息
   */
  public addOrUpdateAccount(account: Partial<MonitoredAccount> & { handle: string }): MonitoredAccount {
    const cleanHandle = account.handle.replace(/^@/, '').trim();
    const accounts = this.getAccounts();
    const index = accounts.findIndex((a) => a.handle.toLowerCase() === cleanHandle.toLowerCase());

    const completeAccount: MonitoredAccount = {
      handle: cleanHandle,
      name: account.name || cleanHandle,
      enabled: account.enabled ?? true,
      includeReplies: account.includeReplies ?? true,
      includeOriginal: account.includeOriginal ?? true,
      tags: account.tags || [],
      description: account.description || '',
    };

    if (index >= 0) {
      accounts[index] = {
        ...accounts[index],
        ...completeAccount,
      };
    } else {
      accounts.push(completeAccount);
    }

    this.saveAccounts(accounts);
    return accounts[index >= 0 ? index : accounts.length - 1];
  }

  /**
   * 移除博主
   */
  public removeAccount(handle: string): boolean {
    const cleanHandle = handle.replace(/^@/, '').toLowerCase().trim();
    const accounts = this.getAccounts();
    const initialLen = accounts.length;
    const filtered = accounts.filter((a) => a.handle.toLowerCase() !== cleanHandle);

    if (filtered.length !== initialLen) {
      this.saveAccounts(filtered);
      return true;
    }
    return false;
  }

  /**
   * 切换博主的启用/禁用状态
   */
  public toggleAccount(handle: string, enabled?: boolean): boolean {
    const cleanHandle = handle.replace(/^@/, '').toLowerCase().trim();
    const accounts = this.getAccounts();
    const account = accounts.find((a) => a.handle.toLowerCase() === cleanHandle);

    if (account) {
      account.enabled = enabled !== undefined ? enabled : !account.enabled;
      this.saveAccounts(accounts);
      return true;
    }
    return false;
  }
}

export const accountManager = AccountManager.getInstance();
