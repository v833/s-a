/**
 * 风鸟 (Fengniao / Riskbird) 企业查询客户端封装
 * 
 * 官方接口标准：
 * - 认证：URL Query 携带 apikey 参数 (GET/POST)
 * - 基础端点：https://m.riskbird.com/prod-qbb-api
 * - 核心机制：支持企业模糊搜索获取 entid，并基于 entid 穿透工商基本信息、股东、高管、投资、变更及 6 大风险维度
 */
import {
  FengniaoResponse,
  FengniaoSearchItem,
  FengniaoPagination,
  FengniaoBasicInfo,
  FengniaoShareholder,
  FengniaoExecutive,
  FengniaoInvestment,
  FengniaoChange,
  FengniaoExecuted,
  FengniaoDishonest,
  FengniaoLimitConsumption,
  FengniaoAbnormal,
  FengniaoSeriousIllegal,
  FengniaoAdminPenalty,
} from "./types.js";

export class FengniaoClient {
  private static instance: FengniaoClient;

  private constructor() {}

  public static getInstance(): FengniaoClient {
    if (!FengniaoClient.instance) {
      FengniaoClient.instance = new FengniaoClient();
    }
    return FengniaoClient.instance;
  }

  private getApiKey(): string {
    return (process.env.FN_API_KEY || "").trim();
  }

  private getBaseUrl(): string {
    return (process.env.FN_API_BASE_URL || "https://m.riskbird.com/prod-qbb-api").trim().replace(/\/$/, "");
  }

  /**
   * 底层 HTTP 请求封装
   */
  public async request<T = any>(
    path: string,
    params: Record<string, any> = {},
    options: { method?: string; timeoutMs?: number } = {}
  ): Promise<FengniaoResponse<T>> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error(
        "风鸟 API Key 未配置。请在 .env 中配置 FN_API_KEY，可在风鸟 Web 端「账户设置 > API Key」生成。"
      );
    }

    const baseUrl = this.getBaseUrl();
    const url = new URL(baseUrl + path);
    url.searchParams.set("apikey", apiKey);

    const method = options.method || "GET";
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "Mastra-Fengniao-Agent/1.0",
    };

    let body: string | undefined;

    if (method === "GET") {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(params);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 20000);

    try {
      const res = await fetch(url.toString(), {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const json = (await res.json().catch(() => ({
        code: 9999,
        msg: "非 JSON 响应",
        success: false,
        data: null,
      }))) as FengniaoResponse<T>;

      if (json.code === 9999 && (json.msg?.includes("访问已达上限") || json.msg?.includes("上限"))) {
        throw new Error("[风鸟 API 额度不足]: 当前账号当日 API 调用额度已用完，请前往风鸟控制台核对。");
      }

      if (json.code === 9999 && (json.msg?.includes("无效") || json.msg?.includes("未配置"))) {
        throw new Error("[风鸟 API 鉴权失败]: FN_API_KEY 无效或已过期，请核对 .env 配置。");
      }

      if (json.code === 8888) {
        throw new Error("[风鸟业务参数错误]: entid 或查询参数错误 (" + json.msg + ")");
      }

      return json;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === "AbortError") {
        throw new Error("请求风鸟 API 超时 (" + (options.timeoutMs || 20000) + "ms)");
      }
      throw err;
    }
  }

  /**
   * 1. 企业模糊搜索 (获取 entid 与匹配企业全称)
   */
  public async fuzzySearch(key: string): Promise<FengniaoSearchItem[]> {
    const trimmed = key.trim();
    if (!trimmed) {
      return [];
    }
    const res = await this.request<FengniaoSearchItem[]>("/skills/searchHint", { key: trimmed });
    if (!res.data || !Array.isArray(res.data)) {
      return [];
    }
    return res.data;
  }

  /**
   * 主体解析辅助函数 (支持直接传入 entid，或传入企业全称/简称自动模糊搜索第一条)
   */
  public async resolveEntId(keyOrEntid: string): Promise<{ entid: string; entName: string } | null> {
    const trimmed = keyOrEntid.trim();
    if (!trimmed) return null;

    // 如果是 8~20 位字母数字组合可能直接是 entid
    if (/^[a-zA-Z0-9_-]{8,20}$/.test(trimmed) && !/[\u4e00-\u9fa5]/.test(trimmed)) {
      return { entid: trimmed, entName: trimmed };
    }

    const matches = await this.fuzzySearch(trimmed);
    if (matches.length === 0) {
      return null;
    }
    const match = matches[0];
    return {
      entid: match.entid,
      entName: match.entName || match.ENTNAME || trimmed,
    };
  }

  /**
   * 2. B1 企业工商基本信息
   */
  public async getBasicInfo(entid: string): Promise<FengniaoBasicInfo | null> {
    const res = await this.request<FengniaoPagination<FengniaoBasicInfo>>("/skills/dataDimension", {
      version: "B1",
      entid,
    });
    if (!res.data || !res.data.apiData) {
      return null;
    }
    return res.data.apiData as unknown as FengniaoBasicInfo;
  }

  /**
   * 3. B2 企业股东信息
   */
  public async getShareholders(entid: string): Promise<{ total: number; list: FengniaoShareholder[] }> {
    const res = await this.request<FengniaoPagination<FengniaoShareholder>>("/skills/dataDimension", {
      version: "B2",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 4. B3 企业高级职员 (董事/监事/高管/法人)
   */
  public async getExecutives(entid: string): Promise<{ total: number; list: FengniaoExecutive[] }> {
    const res = await this.request<FengniaoPagination<FengniaoExecutive>>("/skills/dataDimension", {
      version: "B3",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 5. B4 企业对外投资
   */
  public async getInvestments(entid: string): Promise<{ total: number; list: FengniaoInvestment[] }> {
    const res = await this.request<FengniaoPagination<FengniaoInvestment>>("/skills/dataDimension", {
      version: "B4",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 6. B5 工商变更记录
   */
  public async getChanges(entid: string): Promise<{ total: number; list: FengniaoChange[] }> {
    const res = await this.request<FengniaoPagination<FengniaoChange>>("/skills/dataDimension", {
      version: "B5",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 7. C2 被执行人记录
   */
  public async getExecuted(entid: string): Promise<{ total: number; list: FengniaoExecuted[] }> {
    const res = await this.request<FengniaoPagination<FengniaoExecuted>>("/skills/dataDimension", {
      version: "C2",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 8. C3 失信被执行人 (老赖)
   */
  public async getDishonest(entid: string): Promise<{ total: number; list: FengniaoDishonest[] }> {
    const res = await this.request<FengniaoPagination<FengniaoDishonest>>("/skills/dataDimension", {
      version: "C3",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 9. C4 限制高消费记录
   */
  public async getLimitConsumption(entid: string): Promise<{ total: number; list: FengniaoLimitConsumption[] }> {
    const res = await this.request<FengniaoPagination<FengniaoLimitConsumption>>("/skills/dataDimension", {
      version: "C4",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 10. D1 经营异常
   */
  public async getAbnormal(
    entid: string
  ): Promise<{ total: number; list: FengniaoAbnormal[]; activeCount: number }> {
    const res = await this.request<FengniaoPagination<FengniaoAbnormal>>("/skills/dataDimension", {
      version: "D1",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    // outState=false 表示仍在经营异常名单中
    const activeCount = list.filter((item) => item.outState === false).length;
    return { total, list, activeCount };
  }

  /**
   * 11. D2 严重违法
   */
  public async getSeriousIllegal(entid: string): Promise<{ total: number; list: FengniaoSeriousIllegal[] }> {
    const res = await this.request<FengniaoPagination<FengniaoSeriousIllegal>>("/skills/dataDimension", {
      version: "D2",
      entid,
    });
    const total = res.data?.totalCount || 0;
    // D2 数据位于 SERILLEGAL 数组中
    const list = Array.isArray(res.data?.SERILLEGAL)
      ? res.data.SERILLEGAL
      : Array.isArray(res.data?.apiData)
      ? res.data.apiData
      : [];
    return { total, list };
  }

  /**
   * 12. D11 行政处罚
   */
  public async getAdminPenalty(entid: string): Promise<{ total: number; list: FengniaoAdminPenalty[] }> {
    const res = await this.request<FengniaoPagination<FengniaoAdminPenalty>>("/skills/dataDimension", {
      version: "D11",
      entid,
    });
    const total = res.data?.totalCount || 0;
    const list = Array.isArray(res.data?.apiData) ? res.data.apiData : [];
    return { total, list };
  }

  /**
   * 13. 企业风险全景筛查 (聚合 6 大风险维度)
   */
  public async getRiskOverview(entid: string) {
    const [executed, dishonest, limitCons, abnormal, seriousIllegal, penalty] = await Promise.all([
      this.getExecuted(entid).catch(() => ({ total: 0, list: [] })),
      this.getDishonest(entid).catch(() => ({ total: 0, list: [] })),
      this.getLimitConsumption(entid).catch(() => ({ total: 0, list: [] })),
      this.getAbnormal(entid).catch(() => ({ total: 0, list: [], activeCount: 0 })),
      this.getSeriousIllegal(entid).catch(() => ({ total: 0, list: [] })),
      this.getAdminPenalty(entid).catch(() => ({ total: 0, list: [] })),
    ]);

    const totalRisks =
      executed.total +
      dishonest.total +
      limitCons.total +
      abnormal.total +
      seriousIllegal.total +
      penalty.total;

    let riskLevel = "低风险";
    if (dishonest.total > 0 || seriousIllegal.total > 0 || limitCons.total > 0) {
      riskLevel = "高风险";
    } else if (executed.total > 0 || abnormal.total > 0 || penalty.total > 0) {
      riskLevel = "需关注";
    }

    return {
      riskLevel,
      totalRisks,
      executed,
      dishonest,
      limitConsumption: limitCons,
      abnormal,
      seriousIllegal,
      penalty,
    };
  }
}

export const fengniaoClient = FengniaoClient.getInstance();
