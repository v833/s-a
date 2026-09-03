/**
 * 图像生成与编辑 Mastra 标准工具集
 */
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { imageGenerator } from './image-generator.js';

/**
 * 1. 文生图工具
 */
export const generateImageTool = createTool({
  id: 'generate_image',
  description:
    '根据用户的提示词要求生成全新的高质量图片或示意图，自动持久化存储到本地并上传至钉钉媒体库展示大图。当用户提出从零画图、生成图片、插图、概念设计草图等需求时调用此工具',
  inputSchema: z.object({
    prompt: z.string().describe('详细的生图英文或中文提示词，描述画面主体、构图、风格、色彩等'),
    size: z.enum(['1024x1024', '1024x1792', '1792x1024']).optional().default('1024x1024').describe('图片分辨率，默认 1024x1024'),
  }),
  outputSchema: z.string().describe('生成与上传结果 Markdown 说明'),
  execute: async ({ prompt, size = '1024x1024' }) => {
    try {
      const result = await imageGenerator.generateAndUpload(prompt, { size });

      const lines = [
        `### 🎨 图像已生成完成`,
        `- **生图提示词**: ${prompt}`,
        `- **本地归档路径**: \`${result.relativeLink}\``,
      ];

      if (result.publicUrl) {
        lines.push('');
        lines.push(`![${prompt}](${result.publicUrl})`);
        lines.push('');
        lines.push(`<!-- DINGTALK_IMAGE_PIC_URL:${result.publicUrl} -->`);
      }

      lines.push(`<!-- DINGTALK_IMAGE_MEDIA_ID:${result.mediaId} -->`);
      lines.push('已为您在钉钉会话中生成并投放展示大图。');

      return lines.join('\n');
    } catch (err: any) {
      return `[图像生成与上传失败]: ${err?.message || err}`;
    }
  },
});

/**
 * 2. 图生图工具 (Image-to-Image / Edits)
 */
export const imageToImageTool = createTool({
  id: 'image_to_image',
  description:
    '基于参考图片进行“图生图”变换与编辑重绘（例如：基于上一张生成的图片修改配色、转为特定风格、局部微调、垫图生图，或对用户提供的外部图片进行风格迁移）。支持传入图片 URL、本地路径，默认自动引用会话中上一张生成的图片。',
  inputSchema: z.object({
    prompt: z.string().describe('详细的修改、重绘或风格转换提示词，如“转成赛博朋克霓虹风”、“换成红金配色并增加光晕”'),
    imageSource: z
      .string()
      .optional()
      .default('last')
      .describe("参考图来源，支持公网图片 URL、本地路径，或填 'last'（默认自动使用上一张图）"),
    size: z.enum(['1024x1024', '1024x1792', '1792x1024']).optional().default('1024x1024').describe('图片分辨率'),
  }),
  outputSchema: z.string().describe('图生图生成与上传结果 Markdown 说明'),
  execute: async ({ prompt, imageSource = 'last', size = '1024x1024' }) => {
    try {
      const result = await imageGenerator.generateImageToImage(prompt, { imageSource, size });

      const lines = [
        `### 🖼️ 图生图变换已完成`,
        `- **变换提示词**: ${prompt}`,
        `- **本地归档路径**: \`${result.relativeLink}\``,
      ];

      if (result.publicUrl) {
        lines.push('');
        lines.push(`![${prompt}](${result.publicUrl})`);
        lines.push('');
        lines.push(`<!-- DINGTALK_IMAGE_PIC_URL:${result.publicUrl} -->`);
      }

      lines.push(`<!-- DINGTALK_IMAGE_MEDIA_ID:${result.mediaId} -->`);
      lines.push('已为您在钉钉会话中生成并投放展示大图。');

      return lines.join('\n');
    } catch (err: any) {
      return `[图生图处理失败]: ${err?.message || err}`;
    }
  },
});

export const imageTools = {
  generateImageTool,
  imageToImageTool,
};
