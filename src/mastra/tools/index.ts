import { jiraGetIssueTool, jiraSearchIssuesTool, jiraAddCommentTool } from './jira-tools.js';
import {
  tavilySearchTool,
  serperSearchTool,
  webSearchTool,
  pickSearchTool,
  webFetchTool,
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

export {
  jiraGetIssueTool,
  jiraSearchIssuesTool,
  jiraAddCommentTool,
  tavilySearchTool,
  serperSearchTool,
  webSearchTool,
  pickSearchTool,
  webFetchTool,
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
};

export const tools = {
  jiraGetIssueTool,
  jiraSearchIssuesTool,
  jiraAddCommentTool,
  webSearchTool,
  webFetchTool,
  amapGeocodeTool,
  amapWeatherTool,
  amapSearchPoiTool,
  amapDirectionTool,
  knowledgeSearchTool,
  knowledgeRecordTool,
  generateImageTool,
  imageToImageTool,
};



