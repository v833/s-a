/**
 * 高德地图 (Amap) MCP 标准工具集
 * 适配 Mastra 框架标准工具规范，采用双通道策略 (MCP SSE 官方服务优先 + 官方 Web 服务 REST API 极速兜底)。
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { amapMcpManager } from './amap-client.js';

function getAmapApiKey(): string {
  return amapMcpManager.getApiKey();
}

const MISSING_KEY_PROMPT =
  '[高德地图] 未检测到高德开放平台 API Key。请在 .env 中设置 AMAP_KEY=你的高德Web服务Key (获取途径: 访问 https://lbs.amap.com/ 注册并创建「Web 服务」应用)。';

/** 格式化高德接口常见错误与引导诊断 */
function formatAmapError(prefix: string, info?: string, code?: string): string {
  if (info === 'USERKEY_PLAT_NOMATCH' || code === '10009') {
    return [
      `⚠️ [${prefix}] 高德 API Key 平台类型不匹配 (USERKEY_PLAT_NOMATCH)`,
      `📌 诊断说明：当前填写的 Key 在高德开放平台创建时绑定的并非【Web 服务】平台（可能选成了 Web 端 JS API、小程序或移动端 SDK）。`,
      `👉 解决指引：`,
      `  1. 打开高德控制台应用管理: https://console.amap.com/dev/key`,
      `  2. 点击「添加」或查看已有应用，在「服务平台」单选框中选择【Web 服务】；`,
      `  3. 将生成的【Web 服务】API Key 填入 .env 中的 AMAP_KEY 即可直接生效！`,
    ].join('\n');
  }
  if (info === 'INVALID_USER_KEY' || code === '10001') {
    return `⚠️ [${prefix}] 高德 API Key 无效 (INVALID_USER_KEY)，请核对 .env 中的 AMAP_KEY 是否完整且正确。`;
  }
  if (info === 'DAILY_QUERY_OVER_LIMIT' || code === '10003') {
    return `⚠️ [${prefix}] 该 API Key 今日调用配额已超限 (DAILY_QUERY_OVER_LIMIT)。`;
  }
  return `[${prefix}] 请求失败: ${info || code || '未知原因'}`;
}

// ── 1. 地理编码与逆地理编码 ──────────────────────────────

export const amapGeocodeTool = createTool({
  id: 'amap_geocode',
  description:
    '高德地图地理编码工具。支持将详细结构化地址（如"北京市朝阳区阜通东大街6号"）转换为经纬度坐标，或将坐标反查为门牌地址与所在商圈',
  inputSchema: z.object({
    address: z.string().optional().describe('要查询的结构化地址，例如: "北京市海淀区中关村南大街5号"'),
    city: z.string().optional().describe('指定查询城市（中文名或城市代码），可提高查询精度'),
    location: z.string().optional().describe('经纬度坐标（经度在前，纬度在后，逗号分隔），例如: "116.481488,39.990464" 用于逆地理编码反查地址'),
  }),
  outputSchema: z.string().describe('地址解析或经纬度反查的详细信息 Markdown'),
  execute: async ({ address, city, location }) => {
    const key = getAmapApiKey();
    if (!key) return MISSING_KEY_PROMPT;

    // 优先尝试官方 MCP Server (工具名: maps_geo / maps_regeocode)
    if (address) {
      const mcpRes = await amapMcpManager.callTool('maps_geo', { address, city });
      if (mcpRes) return mcpRes;
    } else if (location) {
      const mcpRes = await amapMcpManager.callTool('maps_regeocode', { location });
      if (mcpRes) return mcpRes;
    }

    // REST API 极速兜底
    try {
      if (location) {
        // 逆地理编码
        const url = `https://restapi.amap.com/v3/geocode/regeo?key=${key}&location=${encodeURIComponent(location)}&extensions=all`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await res.json()) as any;
        if (data.status !== '1') return formatAmapError('高德逆地理编码', data.info, data.infocode);

        const regeo = data.regeocode || {};
        const addressComponent = regeo.addressComponent || {};
        return [
          `### 📍 逆地理编码反查结果`,
          `- **格式化地址**: ${regeo.formatted_address || '未知'}`,
          `- **省/市/区**: ${addressComponent.province || ''} ${addressComponent.city || ''} ${addressComponent.district || ''}`,
          `- **所属商圈**: ${(addressComponent.businessAreas || []).map((b: any) => b.name).join(', ') || '无'}`,
          `- **附近道路**: ${addressComponent.township || ''}`,
        ].join('\n');
      } else if (address) {
        // 正向地理编码
        const cityParam = city ? `&city=${encodeURIComponent(city)}` : '';
        const url = `https://restapi.amap.com/v3/geocode/geo?key=${key}&address=${encodeURIComponent(address)}${cityParam}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await res.json()) as any;
        if (data.status !== '1') return formatAmapError('高德地理编码', data.info, data.infocode);
        if (!data.geocodes?.length) return `[高德地图] 未能找到该地址对应的地理坐标。`;

        const first = data.geocodes[0];
        return [
          `### 📍 地理编码解析结果`,
          `- **标准地址**: ${first.formatted_address}`,
          `- **经纬度坐标**: \`${first.location}\` (经度,纬度)`,
          `- **省/市/区**: ${first.province} ${first.city} ${first.district}`,
          `- **匹配级别**: ${first.level}`,
        ].join('\n');
      }

      return '[高德地图] 请提供要解析的地址 (address) 或经纬度 (location)。';
    } catch (err: any) {
      return `[高德地图] 地址解析网络异常: ${err?.message || err}`;
    }
  },
});

// ── 2. 天气查询工具 ──────────────────────────────

export const amapWeatherTool = createTool({
  id: 'amap_weather',
  description: '查询全国任意指定城市或区域的实时天气与未来数天天气预报（包含温度、风向风力、湿度、天气状况等）',
  inputSchema: z.object({
    city: z.string().describe('城市中文名称或行政区划代码，例如: "北京市", "上海市", "深圳市", "朝阳区", "310000"'),
    type: z.enum(['base', 'all']).optional().default('all').describe('查询类型: "base" 为实时天气，"all" 为未来多天预报'),
  }),
  outputSchema: z.string().describe('城市天气 Markdown 格式概览'),
  execute: async ({ city, type = 'all' }) => {
    const key = getAmapApiKey();
    if (!key) return MISSING_KEY_PROMPT;

    // 优先尝试官方 MCP Server (工具名: maps_weather)
    const mcpRes = await amapMcpManager.callTool('maps_weather', { city, extensions: type });
    if (mcpRes) return mcpRes;

    // REST 兜底
    try {
      const url = `https://restapi.amap.com/v3/weather/weatherInfo?key=${key}&city=${encodeURIComponent(city)}&extensions=${type}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const data = (await res.json()) as any;

      if (data.status !== '1') {
        return formatAmapError('高德天气', data.info, data.infocode);
      }

      const lines: string[] = [];
      if (type === 'base' || data.lives?.length) {
        const live = data.lives?.[0] || {};
        lines.push(`### ⛅ 【${live.city || city}】实时天气`);
        lines.push(`- **天气状况**: ${live.weather || '未知'}`);
        lines.push(`- **当前气温**: ${live.temperature || 'N/A'} ℃`);
        lines.push(`- **风向风力**: ${live.winddirection || ''}风 ${live.windpower || ''}级`);
        lines.push(`- **空气湿度**: ${live.humidity || 'N/A'}%`);
        lines.push(`- **发布时间**: ${live.reporttime || ''}`);
      }

      if (type === 'all' && data.forecasts?.length) {
        const forecast = data.forecasts[0];
        lines.push(`\n### 📅 【${forecast.city || city}】未来天气预报`);
        for (const cast of forecast.casts || []) {
          lines.push(
            `- **${cast.date}** (${cast.dayweather === cast.nightweather ? cast.dayweather : `${cast.dayweather}转${cast.nightweather}`}): 白天 ${cast.daytemp}℃ / 夜间 ${cast.nighttemp}℃，${cast.daywind}风 ${cast.daypower}级`
          );
        }
      }

      return lines.join('\n') || '暂无天气数据返回';
    } catch (err: any) {
      return `[高德天气] 网络请求异常: ${err?.message || err}`;
    }
  },
});

// ── 3. POI 兴趣点与周边搜索 ──────────────────────────────

export const amapSearchPoiTool = createTool({
  id: 'amap_search_poi',
  description: '搜索指定城市或周边的具体兴趣点 (POI)，如餐厅、商场、医院、写字楼、地铁站、景点等，获取地址、电话及坐标',
  inputSchema: z.object({
    keywords: z.string().describe('搜索关键词，例如: "咖啡馆", "同仁医院", "科技园"'),
    city: z.string().optional().describe('搜索目标城市，例如: "北京", "深圳"'),
    types: z.string().optional().describe('兴趣点分类代码或名称，例如: "餐饮服务", "商务住宅", "风景名胜"'),
    limit: z.number().optional().default(5).describe('返回结果数量，默认 5，最多 10'),
  }),
  outputSchema: z.string().describe('POI 地点列表 Markdown'),
  execute: async ({ keywords, city, types, limit = 5 }) => {
    const key = getAmapApiKey();
    if (!key) return MISSING_KEY_PROMPT;

    // 优先尝试官方 MCP Server (工具名: maps_text_search)
    const mcpRes = await amapMcpManager.callTool('maps_text_search', { keywords, city, types, page_size: limit });
    if (mcpRes) return mcpRes;

    // REST 兜底
    try {
      const cityParam = city ? `&city=${encodeURIComponent(city)}` : '';
      const typesParam = types ? `&types=${encodeURIComponent(types)}` : '';
      const pageSize = Math.min(Math.max(1, limit), 10);
      const url = `https://restapi.amap.com/v3/place/text?key=${key}&keywords=${encodeURIComponent(keywords)}${cityParam}${typesParam}&offset=${pageSize}&page=1`;

      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const data = (await res.json()) as any;

      if (data.status !== '1') {
        return formatAmapError('高德搜索', data.info, data.infocode);
      }
      if (!data.pois?.length) {
        return `[高德搜索] 未检索到与 "${keywords}" 相关的地点。`;
      }

      const lines: string[] = [`### 🔍 高德 POI 检索结果: "${keywords}"\n`];
      for (let i = 0; i < data.pois.length; i++) {
        const poi = data.pois[i];
        lines.push(`**${i + 1}. ${poi.name}**`);
        lines.push(`- **详细地址**: ${poi.pname || ''}${poi.cityname || ''}${poi.adname || ''}${poi.address || '暂无详细地址'}`);
        if (poi.tel && poi.tel.length > 0) lines.push(`- **联系电话**: ${poi.tel}`);
        if (poi.type) lines.push(`- **分类类型**: ${poi.type}`);
        lines.push(`- **地理坐标**: \`${poi.location}\``);
        lines.push('');
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[高德搜索] 网络请求异常: ${err?.message || err}`;
    }
  },
});

// ── 4. 路径规划与出行方案 ──────────────────────────────

export const amapDirectionTool = createTool({
  id: 'amap_direction',
  description:
    '高德地图路径规划工具。计算起点到终点的出行路线，支持驾车 (driving)、步行 (walking)、公交 (transit) 或骑行 (bicycling)，返回距离与预计耗时',
  inputSchema: z.object({
    origin: z.string().describe('起点坐标（经度,纬度，如 "116.481028,39.989643"）或起点详细地名'),
    destination: z.string().describe('终点坐标（经度,纬度，如 "116.434446,39.90816"）或终点详细地名'),
    mode: z.enum(['driving', 'walking', 'transit', 'bicycling']).optional().default('driving').describe('出行方式: 驾车(driving)、步行(walking)、公交(transit)、骑行(bicycling)'),
    city: z.string().optional().describe('公交规划时必需的城市名称或代码，如 "北京"'),
  }),
  outputSchema: z.string().describe('路线规划方案及耗时距离 Markdown'),
  execute: async ({ origin, destination, mode = 'driving', city = '北京' }) => {
    const key = getAmapApiKey();
    if (!key) return MISSING_KEY_PROMPT;

    // 辅助函数: 如果输入是地名，先通过地理编码转换为经纬度坐标
    const resolveCoord = async (input: string): Promise<string> => {
      if (/^\d+(\.\d+)?[,\s]\d+(\.\d+)?$/.test(input.trim())) {
        return input.trim().replace(/\s+/, ',');
      }
      try {
        const geoUrl = `https://restapi.amap.com/v3/geocode/geo?key=${key}&address=${encodeURIComponent(input)}`;
        const gRes = await fetch(geoUrl, { signal: AbortSignal.timeout(6000) });
        const gData = (await gRes.json()) as any;
        if (gData.status === '1' && gData.geocodes?.[0]?.location) {
          return gData.geocodes[0].location;
        }
      } catch {}
      return input;
    };

    const startCoord = await resolveCoord(origin);
    const endCoord = await resolveCoord(destination);

    // 优先尝试官方 MCP Server 对应路径工具
    const mcpToolMap: Record<string, string> = {
      driving: 'maps_direction_driving',
      walking: 'maps_direction_walking',
      transit: 'maps_direction_transit_integrated',
      bicycling: 'maps_direction_bicycling',
    };
    const mcpToolName = mcpToolMap[mode] || 'maps_direction_driving';
    const mcpRes = await amapMcpManager.callTool(mcpToolName, {
      origin: startCoord,
      destination: endCoord,
      city,
    });
    if (mcpRes && !mcpRes.includes('INVALID_PARAMS') && !mcpRes.includes('高德 MCP 错误')) {
      return mcpRes;
    }

    // REST 兜底
    try {


      let endpoint = '';
      if (mode === 'driving') {
        endpoint = `https://restapi.amap.com/v3/direction/driving?key=${key}&origin=${startCoord}&destination=${endCoord}`;
      } else if (mode === 'walking') {
        endpoint = `https://restapi.amap.com/v3/direction/walking?key=${key}&origin=${startCoord}&destination=${endCoord}`;
      } else if (mode === 'transit') {
        endpoint = `https://restapi.amap.com/v3/direction/transit/integrated?key=${key}&origin=${startCoord}&destination=${endCoord}&city=${encodeURIComponent(city)}`;
      } else if (mode === 'bicycling') {
        endpoint = `https://restapi.amap.com/v4/direction/bicycling?key=${key}&origin=${startCoord}&destination=${endCoord}`;
      }

      const res = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
      const data = (await res.json()) as any;

      if (data.status !== '1' && data.errcode !== 0) {
        return formatAmapError('高德导航', data.info || data.errmsg, data.infocode);
      }

      const route = data.route || data.data || {};
      const paths = route.paths || route.transits || [];
      if (!paths.length) return '[高德导航] 未能计算出两地之间的有效路线方案。';

      const firstPath = paths[0];
      const distanceMeters = Number(firstPath.distance) || 0;
      const durationSeconds = Number(firstPath.duration || firstPath.cost?.duration) || 0;

      const distanceKm = (distanceMeters / 1000).toFixed(1);
      const durationMins = Math.round(durationSeconds / 60);

      const modeLabels: Record<string, string> = {
        driving: '🚗 驾车',
        walking: '🚶 步行',
        transit: '🚌 公交/地铁',
        bicycling: '🚲 骑行',
      };

      const lines: string[] = [
        `### ${modeLabels[mode]} 路径规划方案`,
        `- **起点**: ${origin} (\`${startCoord}\`)`,
        `- **终点**: ${destination} (\`${endCoord}\`)`,
        `- **全程总距离**: 约 ${distanceKm} 公里`,
        `- **预计出行时间**: 约 ${durationMins} 分钟`,
      ];

      if (firstPath.steps?.length) {
        lines.push(`\n**核心行驶指引**:`);
        const stepsPreview = firstPath.steps.slice(0, 5);
        for (let i = 0; i < stepsPreview.length; i++) {
          lines.push(`${i + 1}. ${stepsPreview[i].instruction}`);
        }
        if (firstPath.steps.length > 5) {
          lines.push(`...（共 ${firstPath.steps.length} 个导航分段）`);
        }
      }

      return lines.join('\n');
    } catch (err: any) {
      return `[高德导航] 路线规划请求异常: ${err?.message || err}`;
    }
  },
});

// ── 5. 通用高德 MCP 工具统一集合导出 ──────────────────────────────

export const amapTools = {
  amapGeocodeTool,
  amapWeatherTool,
  amapSearchPoiTool,
  amapDirectionTool,
};
