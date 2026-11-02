/**
 * 风鸟 (Fengniao / Riskbird) 企业查询与尽调 API 类型定义
 */

export interface FengniaoResponse<T = any> {
  code: number;
  msg: string;
  success: boolean;
  data: T;
}

/** 模糊搜索结果单项 */
export interface FengniaoSearchItem {
  entid: string;
  entName: string;
  ENTNAME?: string;
  entStatus?: string;
  ENTSTATUS?: string;
  entStatusColor?: string;
  entPic?: string;
  ENTNAME_SEARCH?: string;
  highlightNameType?: string;
  dataType?: string;
}

/** 分页响应包装 */
export interface FengniaoPagination<T> {
  totalCount: number;
  exportCount?: number;
  filterData?: any;
  aggregation?: any;
  extraInfo?: any;
  apiData: T[];
  SERILLEGAL?: T[]; // D2 严重违法特有字段
}

/** B1 企业工商基本信息 */
export interface FengniaoBasicInfo {
  entid?: string;
  entName?: string;
  uniscid?: string;
  regNo?: string;
  entStatus?: string;
  entType?: string;
  legalPerson?: string;
  frName?: string;
  regCap?: string;
  regConcat?: string;
  esDate?: string;
  opFrom?: string;
  opTo?: string;
  regOrg?: string;
  dom?: string; // 注册地址
  opScope?: string; // 经营范围
  industryPhyName?: string;
  industryName?: string;
  email?: string;
  phone?: string;
  website?: string;
  historyNames?: string[];
  entBrief?: string;
}

/** B2 股东信息 */
export interface FengniaoShareholder {
  id?: string;
  entid?: string;
  invName?: string;
  invType?: string; // 自然人 / 企业法人
  conDate?: string;
  conAm?: string;
  conConcat?: string; // 认缴出资额（含单位）
  fundedRatio?: string; // 持股比例（如 "60%"）
  conForm?: string; // 出资方式（如 "货币"）
}

/** B3 主要人员 (高管/董事/监事) */
export interface FengniaoExecutive {
  id?: string;
  entid?: string;
  name?: string;
  position?: string; // 职务，可能多个以逗号分隔
  fundedRatio?: string; // 持股比例
}

/** B4 对外投资 */
export interface FengniaoInvestment {
  id?: string;
  entid?: string;
  entName?: string; // 被投企业名称
  legalPerson?: string;
  regCap?: string;
  regConcat?: string;
  esDate?: string;
  fundedRatio?: string; // 投资比例
  entStatus?: string; // 经营状态
}

/** B5 工商变更记录 */
export interface FengniaoChange {
  id?: string;
  entid?: string;
  altDate?: string; // 变更日期
  altItem?: string; // 变更事项
  altBe?: string; // 变更前
  altAf?: string; // 变更后
}

/** C2 被执行人 */
export interface FengniaoExecuted {
  id?: string;
  entid?: string;
  entityName?: string;
  courtName?: string;
  caseCode?: string;
  caseState?: string;
  execMoney?: string; // 单位：万元
  execMoneyFormat?: string;
  regDate?: string;
  gistId?: string;
}

/** C3 失信被执行人 (老赖) */
export interface FengniaoDishonest {
  id?: string;
  entid?: string;
  entityName?: string;
  caseCode?: string;
  courtName?: string;
  gistId?: string;
  gistUnit?: string;
  regDate?: string;
  publishDate?: string;
  duty?: string;
  performance?: string; // 如 "全部未履行"
  disruptTypeName?: string;
  partyTypeName?: string;
  status?: string; // "未下架"
}

/** C4 限制高消费 */
export interface FengniaoLimitConsumption {
  id?: string;
  entid?: string;
  entName?: string;
  caseCode?: string;
  court?: string;
  regDate?: string;
  publishDate?: string;
  pdfUrl?: string;
  applicationList?: Array<{ entityName?: string; entityType?: string }>;
  relatedList?: Array<{ entityName?: string; entityType?: string }>;
}

/** D1 经营异常 */
export interface FengniaoAbnormal {
  id?: number;
  entname?: string;
  regno?: string;
  uniscid?: string;
  inDate?: string;
  inReason?: string;
  inRegOrg?: string;
  outDate?: string | null;
  outReason?: string;
  outRegOrg?: string;
  outState?: boolean; // false=仍在名单, true=已移出
}

/** D2 严重违法 */
export interface FengniaoSeriousIllegal {
  entname?: string;
  regno?: string;
  uniscid?: string;
  inreason?: string;
  indate?: string;
  inorg?: string;
  outreason?: string;
  outdate?: string | null;
  outorg?: string;
}

/** D11 行政处罚 */
export interface FengniaoAdminPenalty {
  id?: string;
  entid?: string;
  entName?: string;
  docNo?: string;
  penaltyDate?: string;
  publishDate?: string;
  penaltyOrg?: string;
  illegalFact?: string;
  illegalType?: string;
  penaltyAm?: string | null; // 单位：元，需换算
  penaltyResult?: string;
  penaltyBasis?: string;
}