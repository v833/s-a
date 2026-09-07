/**
 * 钉钉多轮对话上下文会话管理器 (In-Memory Session Manager)
 * 
 * 核心特性:
 * 1. 自动隔离: 群聊按 (群ID + 用户ID) 独立隔离上下文，单聊按 (会话ID/用户ID) 隔离。
 * 2. 滑动窗口: 保留最近 N 轮对话历史（默认 12 条/6轮），避免 Token 膨胀。
 * 3. TTL 自动过期: 超过 30 分钟无新交互自动清理，杜绝内存泄漏。
 * 4. 快捷指令: 支持 /clear 或 /reset 一键重置会话。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DingTalkCallbackPayload } from './types.js';

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  | { role: 'system'; content: string };

interface SessionRecord {
  lastActiveAt: number;
  messages: ChatMessage[];
}

export class SessionManager {
  private static instance: SessionManager;
  private sessions = new Map<string, SessionRecord>();

  /** 单个会话最多保留历史消息数（12条 = 6轮问答） */
  public maxMessagesPerSession = 12;

  /** 会话过期时间（默认 30 分钟） */
  public sessionTtlMs = 30 * 60 * 1000;

  /** 本地会话持久化存储路径 */
  private storageFile: string;

  private constructor() {
    this.storageFile = path.join(process.cwd(), 'data', 'sessions.json');
    this.loadFromDisk();

    // 每 10 分钟定期扫描清理超时会话
    setInterval(() => {
      this.cleanupExpiredSessions();
    }, 10 * 60 * 1000).unref?.();
  }

  public static getInstance(): SessionManager {
    if (!SessionManager.instance) {
      SessionManager.instance = new SessionManager();
    }
    return SessionManager.instance;
  }

  /**
   * 从磁盘加载持久化会话
   */
  private loadFromDisk(): void {
    try {
      if (fs.existsSync(this.storageFile)) {
        const raw = fs.readFileSync(this.storageFile, 'utf-8');
        const parsed = JSON.parse(raw) as Record<string, SessionRecord>;
        const now = Date.now();

        for (const [key, record] of Object.entries(parsed)) {
          if (now - record.lastActiveAt <= this.sessionTtlMs && Array.isArray(record.messages)) {
            this.sessions.set(key, record);
          }
        }
      }
    } catch (err) {
      console.warn('⚠️ [SessionManager] 读取本地会话缓存失败，使用空会话:', err);
    }
  }

  private saveTimer: NodeJS.Timeout | null = null;

  /**
   * 异步防抖将当前有效会话持久化到磁盘 (避免高并发写文件竞争与性能拖累)
   */
  private scheduleSaveToDisk(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveToDisk();
    }, 500);
  }

  /**
   * 将当前有效会话持久化到磁盘
   */
  private saveToDisk(): void {
    try {
      const dataDir = path.dirname(this.storageFile);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }

      const dump: Record<string, SessionRecord> = {};
      const now = Date.now();
      for (const [key, record] of this.sessions.entries()) {
        if (now - record.lastActiveAt <= this.sessionTtlMs) {
          dump[key] = record;
        }
      }

      fs.writeFileSync(this.storageFile, JSON.stringify(dump, null, 2), 'utf-8');
    } catch (err) {
      console.warn('⚠️ [SessionManager] 持久化会话缓存失败:', err);
    }
  }

  /**
   * 根据钉钉回调 Payload 提取精准的 Session Key
   * - 群聊 (conversationType === '2'): group:${conversationId}:${senderStaffId}，群内按用户精准隔离，保证多人并发提问互不串扰
   * - 单聊 (conversationType === '1'): user:${senderStaffId || senderId}，按用户独立隔离
   */
  public getSessionKey(payload: DingTalkCallbackPayload): string {
    const uid = payload.senderStaffId || payload.senderId || payload.conversationId || 'anonymous-user';
    if (payload.conversationType === '2') {
      const cid = payload.conversationId || 'default-group';
      return `group:${cid}:${uid}`;
    }

    return `user:${uid}`;
  }

  /**
   * 检查是否为清除上下文指令 (/clear, /reset, 清空上下文, 重置对话)
   */
  public isClearCommand(text: string): boolean {
    const trimmed = text.trim().toLowerCase();
    return (
      trimmed === '/clear' ||
      trimmed === '/reset' ||
      trimmed === '清空上下文' ||
      trimmed === '重置对话' ||
      trimmed === '清空记忆'
    );
  }

  /**
   * 获取指定会话的历史消息列表
   */
  public getMessages(sessionKey: string): ChatMessage[] {
    const record = this.sessions.get(sessionKey);
    if (!record) return [];

    const now = Date.now();
    if (now - record.lastActiveAt > this.sessionTtlMs) {
      this.sessions.delete(sessionKey);
      this.saveToDisk();
      return [];
    }

    return [...record.messages];
  }

  /**
   * 追加消息并保持滑动窗口大小
   */
  public appendMessage(sessionKey: string, message: ChatMessage): void {
    const now = Date.now();
    let record = this.sessions.get(sessionKey);

    if (!record || now - record.lastActiveAt > this.sessionTtlMs) {
      record = {
        lastActiveAt: now,
        messages: [],
      };
      this.sessions.set(sessionKey, record);
    }

    record.lastActiveAt = now;
    record.messages.push(message);

    // 维持最大消息窗口
    if (record.messages.length > this.maxMessagesPerSession) {
      record.messages = record.messages.slice(-this.maxMessagesPerSession);
    }

    this.scheduleSaveToDisk();
  }

  /**
   * 清除指定会话的上下文
   */
  public clearSession(sessionKey: string): boolean {
    const res = this.sessions.delete(sessionKey);
    this.scheduleSaveToDisk();
    return res;
  }

  /**
   * 清理所有过期超时的会话
   */
  private cleanupExpiredSessions(): void {
    const now = Date.now();
    let changed = false;
    for (const [key, record] of this.sessions.entries()) {
      if (now - record.lastActiveAt > this.sessionTtlMs) {
        this.sessions.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.scheduleSaveToDisk();
    }
  }
}

export const sessionManager = SessionManager.getInstance();
