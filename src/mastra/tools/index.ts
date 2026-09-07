import { jiraGetIssueTool, jiraSearchIssuesTool, jiraAddCommentTool } from './jira-tools.js';
import {
  tavilySearchTool,
  serperSearchTool,
  webSearchTool,
  pickSearchTool,
  webFetchTool,
  deepSearchTool,
} from './search-tools.js';
import {
  amapGeocodeTool,

  amapWeatherTool,
  amapSearchPoiTool,
  amapDirectionTool,
  amapTools,
} from '../mcp/index.js';
import {
  knowledgeSearchTool,
  knowledgeRecordTool,
  knowledgeTools,
  knowledgeManager,
} from '../knowledge/index.js';
import {
  generateImageTool,
  imageToImageTool,
  imageTools,
  imageGenerator,
} from '../image/index.js';
import {
  v2exHotTopicsTool,
  v2exLatestTopicsTool,
  v2exNodeTopicsTool,
  v2exTopicDetailsTool,
  v2exTokenInfoTool,
  v2exTools,
  v2exClient,
} from '../v2ex/index.js';

export {
  jiraGetIssueTool,
  jiraSearchIssuesTool,
  jiraAddCommentTool,
  tavilySearchTool,
  serperSearchTool,
  webSearchTool,
  pickSearchTool,
  webFetchTool,
  deepSearchTool,
  amapGeocodeTool,
  amapWeatherTool,
  amapSearchPoiTool,
  amapDirectionTool,
  amapTools,
  knowledgeSearchTool,
  knowledgeRecordTool,
  knowledgeTools,
  knowledgeManager,
  generateImageTool,
  imageToImageTool,
  imageTools,
  imageGenerator,
  v2exHotTopicsTool,
  v2exLatestTopicsTool,
  v2exNodeTopicsTool,
  v2exTopicDetailsTool,
  v2exTokenInfoTool,
  v2exTools,
  v2exClient,
};

export const tools = {
  jiraGetIssueTool,
  jiraSearchIssuesTool,
  jiraAddCommentTool,
  webSearchTool,
  webFetchTool,
  deepSearchTool,
  amapGeocodeTool,
  amapWeatherTool,
  amapSearchPoiTool,
  amapDirectionTool,
  knowledgeSearchTool,
  knowledgeRecordTool,
  generateImageTool,
  imageToImageTool,
  v2exHotTopicsTool,
  v2exLatestTopicsTool,
  v2exNodeTopicsTool,
  v2exTopicDetailsTool,
  v2exTokenInfoTool,
};
