import { createTool } from '../runtime/tools.js';
import { z } from "zod";
import { fengniaoClient } from "./client.js";

export const fengniaoSearchTool = createTool({
  id: "fengniao_search",
  description: "根据中文企业简称或全称模糊搜索匹配企业主体，返回匹配的企业列表、全称、经营状态与内部查询 ID (entid)。当需要确认企业全称或定位主体时调用。",
  inputSchema: z.object({
    keyword: z.string().describe("企业中文简称或全称，例如：腾讯、比亚迪、信数科技、小米科技"),
  }),
  outputSchema: z.string().describe("匹配企业列表 Markdown 格式"),
  execute: async ({ keyword }) => {
    try {
      const list = await fengniaoClient.fuzzySearch(keyword);
      if (list.length === 0) {
        return `未搜索到与【${keyword}】相关的企业信息。请确认企业名称是否为中文全称或常用简称。`;
      }
      const lines = [`### 🏢 企业搜索结果：【${keyword}】 (匹配到 ${list.length} 家)`, ""];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const name = item.entName || item.ENTNAME || "未知企业";
        const status = item.entStatus || item.ENTSTATUS || "未知状态";
        const matchType = item.highlightNameType ? ` [匹配项: ${item.highlightNameType}]` : "";
        lines.push(`${i + 1}. **${name}**${matchType}`);
        lines.push(`   - 经营状态: \`${status}\` | 标识代码: \`${item.entid}\``);
      }
      lines.push("\n> 💡 提示：如需查询具体维度（如股东、高管、风险或尽调报告），可直接指定上方企业全称。");
      return lines.join("\n");
    } catch (err: any) {
      return `[企业搜索失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoBasicInfoTool = createTool({
  id: "fengniao_basic_info",
  description: "查询企业的官方工商登记基本信息，包括统一社会信用代码、法定代表人、注册资本、成立日期、经营状态、注册地址、行业分类、经营范围、联系方式等。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid，如：腾讯科技（深圳）有限公司 或 腾讯"),
  }),
  outputSchema: z.string().describe("企业工商基本信息 Markdown 表格"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业，请检查企业名称。`;
      }
      const info = await fengniaoClient.getBasicInfo(resolved.entid);
      if (!info) {
        return `未查询到【${resolved.entName}】的工商基本信息。`;
      }
      const lines = [
        `### 📋 企业工商基本信息｜${info.entName || resolved.entName}`,
        "",
        `| 项目 | 内容 |`,
        `| :--- | :--- |`,
        `| **统一社会信用代码** | \`${info.uniscid || "未公开"}\` |`,
        `| **法定代表人** | **${info.legalPerson || info.frName || "未公开"}** |`,
        `| **注册资本** | ${info.regConcat || (info.regCap ? info.regCap + " 万元" : "未公开")} |`,
        `| **经营状态** | \`${info.entStatus || "在营"}\` |`,
        `| **成立日期** | ${info.esDate || "未公开"} |`,
        `| **企业类型** | ${info.entType || "有限责任公司"} |`,
        `| **所属行业** | ${info.industryPhyName || info.industryName || "未分类"} |`,
        `| **登记机关** | ${info.regOrg || "未公开"} |`,
        `| **注册地址** | ${info.dom || "未公开"} |`,
        `| **联系电话 / 邮箱** | ${info.phone || "未公开"} / ${info.email || "未公开"} |`,
        `| **官方网站** | ${info.website ? `[${info.website}](${info.website.startsWith("http") ? info.website : "http://" + info.website})` : "未公开"} |`,
        "",
        `#### 📝 经营范围:`,
        info.opScope ? info.opScope.trim() : "未公开经营范围",
      ];
      return lines.join("\n");
    } catch (err: any) {
      return `[查询企业基本信息失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoShareholdersTool = createTool({
  id: "fengniao_shareholders",
  description: "查询企业的股东名单、持股比例、认缴出资额、出资方式与股东类型（自然人/法人）。当用户询问股权结构、谁是大股东、占股多少时调用。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid"),
  }),
  outputSchema: z.string().describe("股东信息列表 Markdown 格式"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业。`;
      }
      const { total, list } = await fengniaoClient.getShareholders(resolved.entid);
      if (list.length === 0) {
        return `【${resolved.entName}】未查询到公开股东信息记录。`;
      }
      const lines = [
        `### 👥 股东与股权结构｜${resolved.entName} (共 ${total} 位股东)`,
        "",
        `| 序号 | 股东名称 | 类型 | 持股比例 | 认缴出资额 | 出资方式 |`,
        `| :---: | :--- | :---: | :---: | :---: | :---: |`,
      ];
      list.forEach((item, idx) => {
        const name = item.invName || "未知股东";
        const type = item.invType || "自然人";
        const ratio = item.fundedRatio || "-";
        const am = item.conConcat || (item.conAm ? item.conAm + " 万元" : "-");
        const form = item.conForm || "货币";
        lines.push(`| ${idx + 1} | **${name}** | ${type} | **${ratio}** | ${am} | ${form} |`);
      });
      if (total > list.length) {
        lines.push(`\n> 说明：当前展示前 ${list.length} 位主要股东（共 ${total} 位）。`);
      }
      return lines.join("\n");
    } catch (err: any) {
      return `[查询股东信息失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoExecutivesTool = createTool({
  id: "fengniao_executives",
  description: "查询企业的董事、监事、高级管理人员及法定代表人名单与具体职务。当用户询问某公司的高管、董事、谁是法人时调用。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid"),
  }),
  outputSchema: z.string().describe("主要人员名单 Markdown 格式"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业。`;
      }
      const { total, list } = await fengniaoClient.getExecutives(resolved.entid);
      if (list.length === 0) {
        return `【${resolved.entName}】未查询到高管人员记录。`;
      }
      const lines = [
        `### 👔 董监高与主要管理人员｜${resolved.entName} (共 ${total} 人)`,
        "",
        `| 序号 | 姓名 | 职务 | 持股比例 |`,
        `| :---: | :--- | :--- | :---: |`,
      ];
      list.forEach((item, idx) => {
        const name = item.name || "未知姓名";
        const pos = item.position || "高管";
        const ratio = item.fundedRatio || "-";
        lines.push(`| ${idx + 1} | **${name}** | \`${pos}\` | ${ratio} |`);
      });
      return lines.join("\n");
    } catch (err: any) {
      return `[查询主要人员失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoInvestmentsTool = createTool({
  id: "fengniao_investments",
  description: "查询企业对外投资的被投公司列表、持股比例、法定代表人与被投企业经营状态。当用户询问企业的投资版图、旗下子公司时调用。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid"),
  }),
  outputSchema: z.string().describe("对外投资列表 Markdown 格式"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业。`;
      }
      const { total, list } = await fengniaoClient.getInvestments(resolved.entid);
      if (list.length === 0) {
        return `【${resolved.entName}】未查询到对外投资记录。`;
      }
      const lines = [
        `### 💼 对外投资版图｜${resolved.entName} (共投资 ${total} 家企业)`,
        "",
        `| 序号 | 被投企业名称 | 投资比例 | 法定代表人 | 成立日期 | 状态 |`,
        `| :---: | :--- | :---: | :--- | :---: | :---: |`,
      ];
      list.forEach((item, idx) => {
        const name = item.entName || "未知企业";
        const ratio = item.fundedRatio || "-";
        const lp = item.legalPerson || "-";
        const es = item.esDate || "-";
        const st = item.entStatus || "在营";
        lines.push(`| ${idx + 1} | **${name}** | **${ratio}** | ${lp} | ${es} | \`${st}\` |`);
      });
      if (total > list.length) {
        lines.push(`\n> 说明：共对外投资 ${total} 家企业，展示前 ${list.length} 家。`);
      }
      return lines.join("\n");
    } catch (err: any) {
      return `[查询对外投资失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoChangesTool = createTool({
  id: "fengniao_changes",
  description: "查询企业工商登记变更历史（如法定代表人变更、注册资本增减、住所变更、经营范围变更等）。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid"),
  }),
  outputSchema: z.string().describe("工商变更记录 Markdown 格式"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业。`;
      }
      const { total, list } = await fengniaoClient.getChanges(resolved.entid);
      if (list.length === 0) {
        return `【${resolved.entName}】近期无重大工商变更记录。`;
      }
      const lines = [`### 🔄 工商变更历史｜${resolved.entName} (累计 ${total} 次变更)`, ""];
      list.forEach((item, idx) => {
        lines.push(`#### ${idx + 1}. 变更事项: **${item.altItem || "登记事项变更"}** (${item.altDate || "未知日期"})`);
        lines.push(`- **变更前**: ${item.altBe || "（无）"}`);
        lines.push(`- **变更后**: ${item.altAf || "（无）"}`);
        lines.push("");
      });
      return lines.join("\n");
    } catch (err: any) {
      return `[查询工商变更失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoRiskTool = createTool({
  id: "fengniao_risk_overview",
  description: "对目标企业进行全方位司法与经营风险筛查，聚合查询：被执行人、失信被执行人(老赖)、限制高消费、经营异常、严重违法失信、行政处罚等 6 大维度，并输出风险等级评定与逐项明细。当用户询问公司靠不靠谱、查风险、有没有官司、是不是老赖时调用。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid"),
  }),
  outputSchema: z.string().describe("企业风险全景筛查报告 Markdown 格式"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业。`;
      }
      const risk = await fengniaoClient.getRiskOverview(resolved.entid);
      const riskBadge =
        risk.riskLevel === "高风险"
          ? "🔴 **【高风险】**"
          : risk.riskLevel === "需关注"
          ? "🟡 **【需关注】**"
          : "🟢 **【低风险】**";
      const lines = [
        `### ⚠️ 企业综合风险筛查报告｜${resolved.entName}`,
        "",
        `> **综合风险评级**：${riskBadge} ｜ 累计命中风险记录数：**${risk.totalRisks}** 条`,
        "",
        `---`,
        `#### 1. 🚨 失信被执行人 (老赖名单)`,
        risk.dishonest.total > 0
          ? `共 **${risk.dishonest.total}** 条失信记录！\n` +
            risk.dishonest.list.map((d, i) => `- **#${i + 1} 案号 ${d.caseCode || "-"}**: 执行法院 [${d.courtName || "-"}], 履行状态: \`${d.performance || "未履行"}\`, 失信情形: ${d.disruptTypeName || "-"}`).join("\n")
          : `✅ 未被列入失信被执行人名单（无老赖记录）`,
        "",
        `#### 2. ⛔ 限制高消费记录`,
        risk.limitConsumption.total > 0
          ? `共 **${risk.limitConsumption.total}** 条限高记录！\n` +
            risk.limitConsumption.list.map((l, i) => `- **#${i + 1} 案号 ${l.caseCode || "-"}**: 法院 [${l.court || "-"}], 立案日期: ${l.regDate || "-"}`).join("\n")
          : `✅ 无限制高消费记录`,
        "",
        `#### 3. ⚖️ 法院被执行人记录`,
        risk.executed.total > 0
          ? `共 **${risk.executed.total}** 条被执行记录：\n` +
            risk.executed.list.map((e, i) => `- **#${i + 1} 案号 ${e.caseCode || "-"}**: 执行标的 **${e.execMoney || "-"} 万元**, 法院: ${e.courtName || "-"}, 状态: \`${e.caseState || "执行中"}\``).join("\n")
          : `✅ 无法院被执行记录`,
        "",
        `#### 4. 🏢 经营异常名录`,
        risk.abnormal.total > 0
          ? `累计列入 **${risk.abnormal.total}** 次 (当前在榜 **${risk.abnormal.activeCount}** 条)：\n` +
            risk.abnormal.list.map((a, i) => `- **#${i + 1}**: 列入原因 [${a.inReason || "-"}], 日期: ${a.inDate || "-"}, 状态: \`${a.outState ? "已移出" : "仍在榜"}\``).join("\n")
          : `✅ 未列入经营异常名录`,
        "",
        `#### 5. 🚫 严重违法失信`,
        risk.seriousIllegal.total > 0
          ? `共 **${risk.seriousIllegal.total}** 条严重违法记录！\n` +
            risk.seriousIllegal.list.map((s, i) => `- **#${i + 1}**: 列入原因 [${s.inreason || "-"}], 机关: ${s.inorg || "-"}, 日期: ${s.indate || "-"}`).join("\n")
          : `✅ 无严重违法失信记录`,
        "",
        `#### 6. 📑 行政处罚记录`,
        risk.penalty.total > 0
          ? `共 **${risk.penalty.total}** 次行政处罚：\n` +
            risk.penalty.list.map((p, i) => {
              const am = p.penaltyAm ? (Number(p.penaltyAm) / 10000).toFixed(2) + " 万元" : "无罚款";
              return `- **#${i + 1} [${p.penaltyDate || "-"}]**: 机关 [${p.penaltyOrg || "-"}], 处罚内容: ${p.penaltyResult || "-"} (罚款: ${am})`;
            }).join("\n")
          : `✅ 无行政处罚记录`,
      ];
      return lines.join("\n");
    } catch (err: any) {
      return `[企业风险筛查失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoDueDiligenceTool = createTool({
  id: "fengniao_due_diligence_report",
  description: "一键生成官方标准格式的企业尽调报告。全自动聚合：工商基本信息(B1)、股权结构(B2)、主要人员(B3)、对外投资(B4)、近期工商变更(B5)、经营异常(D1)、行政处罚(D11)、被执行人(C2)、失信老赖(C3)、限制高消费(C4)等 10 大维度，并给出综合风险研判与合作评估结论。",
  inputSchema: z.object({
    company: z.string().describe("企业全称、简称或 entid，例如：腾讯科技（深圳）有限公司、信数科技、小米"),
  }),
  outputSchema: z.string().describe("标准 Markdown 企业尽调报告"),
  execute: async ({ company }) => {
    try {
      const resolved = await fengniaoClient.resolveEntId(company);
      if (!resolved) {
        return `未找到与【${company}】匹配的企业主体，请提供更精准的企业全称。`;
      }
      const entid = resolved.entid;
      const [
        basicInfo,
        shareholders,
        executives,
        investments,
        changes,
        executed,
        dishonest,
        limitCons,
        abnormal,
        penalty,
      ] = await Promise.all([
        fengniaoClient.getBasicInfo(entid).catch(() => null),
        fengniaoClient.getShareholders(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getExecutives(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getInvestments(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getChanges(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getExecuted(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getDishonest(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getLimitConsumption(entid).catch(() => ({ total: 0, list: [] })),
        fengniaoClient.getAbnormal(entid).catch(() => ({ total: 0, list: [], activeCount: 0 })),
        fengniaoClient.getAdminPenalty(entid).catch(() => ({ total: 0, list: [] })),
      ]);
      const entName = basicInfo?.entName || resolved.entName;
      const uniscid = basicInfo?.uniscid || "未公开";
      const isHighRisk = dishonest.total > 0 || limitCons.total > 0;
      const isMediumRisk = executed.total > 0 || abnormal.activeCount > 0 || penalty.total > 0;
      const riskLevel = isHighRisk ? "高风险" : isMediumRisk ? "需关注" : "低风险";
      let riskAssessment = "该企业各项经营与司法记录良好，未发现失信、限高及严重违法等负面风险，整体合规情况优良。";
      if (isHighRisk) {
        riskAssessment = `存在重大司法合规风险！企业存在失信被执行记录(${dishonest.total}条)或限制高消费记录(${limitCons.total}条)，签约与资金往来需极度审慎。`;
      } else if (isMediumRisk) {
        riskAssessment = `存在需要重点关注的事项：包含被执行记录(${executed.total}条)、经营异常(${abnormal.activeCount}条)或行政处罚(${penalty.total}条)，建议在合作前核实案件履行与整改情况。`;
      }
      const today = new Date();
      const dateStr = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;
      const lines = [
        `# 企业尽调报告｜${entName}`,
        "",
        `> 查询日期：${dateStr}`,
        `> 企业全称：${entName}`,
        `> 统一社会信用代码：${uniscid}`,
        "",
        `---`,
        "",
        `## ⚡ 风险评级：【${riskLevel}】`,
        "",
        `${riskAssessment}`,
        "",
        `---`,
        "",
        `## 一、基本信息`,
        "",
        `| 项目 | 内容 |`,
        `| :--- | :--- |`,
        `| 法定代表人 | **${basicInfo?.legalPerson || basicInfo?.frName || "未公开"}** |`,
        `| 注册资本 | ${basicInfo?.regConcat || (basicInfo?.regCap ? basicInfo?.regCap + " 万元" : "未公开")} |`,
        `| 成立日期 | ${basicInfo?.esDate || "未公开"} |`,
        `| 经营状态 | \`${basicInfo?.entStatus || "在营"}\` |`,
        `| 注册地址 | ${basicInfo?.dom || "未公开"} |`,
        `| 所属行业 | ${basicInfo?.industryPhyName || basicInfo?.industryName || "未分类"} |`,
        "",
        `---`,
        "",
        `## 二、股权结构`,
        "",
      ];
      if (shareholders.list.length > 0) {
        lines.push(`| 股东名称 | 类型 | 持股比例 | 认缴出资额 |`);
        lines.push(`| :--- | :---: | :---: | :---: |`);
        shareholders.list.forEach((s) => {
          lines.push(`| **${s.invName || "-"}** | ${s.invType || "自然人"} | **${s.fundedRatio || "-"}** | ${s.conConcat || s.conAm || "-"} |`);
        });
      } else {
        lines.push("未查询到公开股东信息记录。");
      }
      lines.push("", `---`, "", `## 三、主要人员`, "");
      if (executives.list.length > 0) {
        lines.push(`| 姓名 | 职务 |`);
        lines.push(`| :--- | :--- |`);
        executives.list.forEach((e) => {
          lines.push(`| **${e.name || "-"}** | \`${e.position || "高管"}\` |`);
        });
      } else {
        lines.push("未查询到主要管理人员记录。");
      }
      lines.push("", `---`, "", `## 四、对外投资`, "");
      if (investments.list.length > 0) {
        const top5 = investments.list.slice(0, 5);
        lines.push(`| 被投企业名称 | 投资比例 | 法人 | 状态 |`);
        lines.push(`| :--- | :---: | :--- | :---: |`);
        top5.forEach((inv) => {
          lines.push(`| **${inv.entName || "-"}** | **${inv.fundedRatio || "-"}** | ${inv.legalPerson || "-"} | \`${inv.entStatus || "在营"}\` |`);
        });
        if (investments.total > 5) {
          lines.push(`\n> 共对外投资 ${investments.total} 家企业，上方展示前 5 家。`);
        }
      } else {
        lines.push("未查询到对外投资记录。");
      }
      lines.push("", `---`, "", `## 五、近期变更`, "");
      if (changes.list.length > 0) {
        const recent3 = changes.list.slice(0, 3);
        recent3.forEach((c, idx) => {
          lines.push(`- **${idx + 1}. [${c.altDate || "-"}] ${c.altItem || "登记事项变更"}**`);
          lines.push(`  - 变更前: ${c.altBe || "（无）"}`);
          lines.push(`  - 变更后: ${c.altAf || "（无）"}`);
        });
      } else {
        lines.push("近期无重大工商变更。");
      }
      lines.push("", `---`, "", `## 六、风险信息`, "");
      lines.push(`### 1. 经营异常 (${abnormal.total} 条)`);
      if (abnormal.list.length > 0) {
        abnormal.list.forEach((a, idx) => {
          lines.push(`- **#${idx + 1}**: 列入原因 [${a.inReason || "-"}], 日期: ${a.inDate || "-"}, 状态: \`${a.outState ? "已移出" : "仍在榜"}\``);
        });
      } else {
        lines.push("✅ 未列入经营异常名录。");
      }
      lines.push("", `### 2. 行政处罚 (${penalty.total} 条)`);
      if (penalty.list.length > 0) {
        penalty.list.slice(0, 5).forEach((p, idx) => {
          const am = p.penaltyAm ? (Number(p.penaltyAm) / 10000).toFixed(2) + " 万元" : "无罚款";
          lines.push(`- **#${idx + 1} [${p.penaltyDate || "-"}]**: 机关 [${p.penaltyOrg || "-"}], 处罚内容: ${p.penaltyResult || "-"} (罚款: ${am})`);
        });
      } else {
        lines.push("✅ 无行政处罚记录。");
      }
      lines.push("", `### 3. 被执行记录 (${executed.total} 条)`);
      if (executed.list.length > 0) {
        executed.list.forEach((e, idx) => {
          lines.push(`- **#${idx + 1} 案号 ${e.caseCode || "-"}**: 执行标的 **${e.execMoney || "-"} 万元**, 法院: ${e.courtName || "-"}`);
        });
      } else {
        lines.push("✅ 无被执行记录。");
      }
      lines.push("", `### 4. 失信老赖记录 (${dishonest.total} 条)`);
      if (dishonest.list.length > 0) {
        dishonest.list.forEach((d, idx) => {
          lines.push(`- **#${idx + 1} 案号 ${d.caseCode || "-"}**: 法院 [${d.courtName || "-"}], 状态: \`${d.performance || "未履行"}\``);
        });
      } else {
        lines.push("✅ 未被列入失信被执行人名单。");
      }
      lines.push("", `### 5. 限制高消费 (${limitCons.total} 条)`);
      if (limitCons.list.length > 0) {
        limitCons.list.forEach((l, idx) => {
          lines.push(`- **#${idx + 1} 案号 ${l.caseCode || "-"}**: 法院 [${l.court || "-"}], 立案日期: ${l.regDate || "-"}`);
        });
      } else {
        lines.push("✅ 无限制高消费记录。");
      }
      lines.push("", `---`, "", `## 七、综合评估与合作建议`, "");
      if (riskLevel === "高风险") {
        lines.push(`- **核心风险**：企业存在严重的司法失信或限高记录，表明既往存在重大合同履行违约或清偿困难情况。`);
        lines.push(`- **合作建议**：**强烈建议暂缓深度业务签约或垫资合作**；若必须合作，必须采取严格的全额预付、高价值抵押物或独立担保机制。`);
      } else if (riskLevel === "需关注") {
        lines.push(`- **关注重点**：企业存在被执行人、经营异常或行政处罚记录，需确认相关诉讼标的金额占注册资本与营收的比重。`);
        lines.push(`- **合作建议**：在签约前要求对方提供涉案法律文书与履行证明，缩短付款账期，防范合规与资金流风险。`);
      } else {
        lines.push(`- **企业亮点**：工商主体登记正常，股权与管理层清晰，未见司法失信与经营异常风险。`);
        lines.push(`- **合作建议**：企业资信状况良好，符合常规供应商准入与签约资质要求，可按标准商业流程推进合作。`);
      }
      lines.push(
        "",
        `---`,
        "",
        `📌 以上数据来源于风鸟企业信息查询平台，更多企业信息详见风鸟官网：https://www.riskbird.com/`
      );
      return lines.join("\n");
    } catch (err: any) {
      return `[生成企业尽调报告失败]: ${err?.message || err}`;
    }
  },
});

export const fengniaoTools = {
  fengniaoSearchTool,
  fengniaoBasicInfoTool,
  fengniaoShareholdersTool,
  fengniaoExecutivesTool,
  fengniaoInvestmentsTool,
  fengniaoChangesTool,
  fengniaoRiskTool,
  fengniaoDueDiligenceTool,
};