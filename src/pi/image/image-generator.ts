/**
 * AI 图像生成服务 (AI Image Generation & DingTalk Media Bridge)
 * 
 * 核心能力:
 * 1. 文生图 (Text-to-Image): 调用 /images/generations 生成高质量图片
 * 2. 图生图 (Image-to-Image / Edits): 基于参考图、修改提示词或上下文上一张图进行重绘与风格变换
 * 3. 本地持久化与钉钉媒体上传: 自动落盘至 data/images/YYYY-MM/，并直连钉钉媒体库
 * 4. 双重保障队列: pendingImages 确保钉钉会话 100% 渲染展示图片
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { uploadImageToDingTalk } from '../../dingtalk/media.js';

export interface GeneratedImageResult {
  mediaId: string;
  localPath: string;
  relativeLink: string;
  publicUrl?: string;
  prompt: string;
  fileName: string;
  sourceType?: 'text-to-image' | 'image-to-image';
}

export class ImageGenerator {
  private static instance: ImageGenerator;
  private baseDir: string;
  private pendingImages: GeneratedImageResult[] = [];
  private lastGeneratedImage: GeneratedImageResult | null = null;

  private constructor() {
    this.baseDir = path.join(process.cwd(), 'data', 'images');
  }

  public static getInstance(): ImageGenerator {
    if (!ImageGenerator.instance) {
      ImageGenerator.instance = new ImageGenerator();
    }
    return ImageGenerator.instance;
  }

  /**
   * 获取最近一张生成的图片资产（供图生图上下文引用）
   */
  public getLastGeneratedImage(): GeneratedImageResult | null {
    return this.lastGeneratedImage;
  }

  /**
   * 注册用户上传或钉钉接收到的参考图片（供后续图生图自动引用）
   */
  public registerUploadedImage(options: {
    localPath: string;
    fileName: string;
    prompt?: string;
    mediaId?: string;
  }): void {
    this.lastGeneratedImage = {
      mediaId: options.mediaId || '',
      localPath: options.localPath,
      relativeLink: path.relative(process.cwd(), options.localPath).replace(/\\/g, '/'),
      prompt: options.prompt || '用户上传/发送的参考图片',
      fileName: options.fileName,
      sourceType: 'image-to-image',
    };
  }

  /**
   * 弹出最新生成的待推送钉钉图片
   */
  public popPendingImage(): GeneratedImageResult | undefined {
    return this.pendingImages.shift();
  }

  /**
   * 查看所有待推送图片
   */
  public getPendingImages(): GeneratedImageResult[] {
    return [...this.pendingImages];
  }

  /**
   * 清空待推送图片列表
   */
  public clearPendingImages(): void {
    this.pendingImages = [];
  }

  /**
   * 辅助方法：解析任意图片来源为 Buffer
   */
  private async resolveImageBuffer(source?: string | Buffer): Promise<{ buffer: Buffer; fileName: string }> {
    if (Buffer.isBuffer(source)) {
      return { buffer: source, fileName: 'input.png' };
    }

    if (!source || source === 'last') {
      if (this.lastGeneratedImage?.localPath) {
        const buf = await fs.readFile(this.lastGeneratedImage.localPath);
        return { buffer: buf, fileName: this.lastGeneratedImage.fileName || 'last_image.png' };
      }
      throw new Error('当前会话历史中未找到上一张生成的图片，请提供具体的图片 URL 或图片路径。');
    }

    if (source.startsWith('http://') || source.startsWith('https://')) {
      console.log(`🌐 [ImageGen] 正在下载外部参考图: ${source.slice(0, 60)}...`);
      const res = await fetch(source, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        throw new Error(`下载参考图片失败 (HTTP ${res.status}): ${res.statusText}`);
      }
      const arrayBuf = await res.arrayBuffer();
      const baseName = path.basename(new URL(source).pathname) || 'source.png';
      return { buffer: Buffer.from(arrayBuf), fileName: baseName };
    }

    // 本地绝对路径或相对路径
    const fullPath = path.isAbsolute(source) ? source : path.join(process.cwd(), source);
    const buf = await fs.readFile(fullPath);
    return { buffer: buf, fileName: path.basename(fullPath) };
  }

  /**
   * 获取按优先级排序的可用图像生成网关通道列表
   */
  private getImageChannels(): Array<{ name: string; baseUrl: string; apiKey: string }> {
    const channels: Array<{ name: string; baseUrl: string; apiKey: string }> = [];
    const seenUrls = new Set<string>();

    const addChannel = (name: string, url?: string, key?: string) => {
      if (!url || !key) return;
      const clean = url.replace(/\/+$/, '');
      if (seenUrls.has(clean)) return;
      seenUrls.add(clean);
      channels.push({ name, baseUrl: clean, apiKey: key });
    };

    // 1. 优先使用当前配置的首选生图网关 (IMAGE_API_BASE_URL)
    addChannel('首选生图网关', process.env.IMAGE_API_BASE_URL, process.env.IMAGE_API_KEY);

    // 2. 自动补充主模型网关 (如 TeamoRouter，支持 /images/generations 与 /images/edits)
    addChannel('OpenAI主通道备选网关', process.env.OPENAI_BASE_URL, process.env.OPENAI_API_KEY);

    // 3. 补充备用通道 (如 Rolldek)
    addChannel('Rolldek备用网关', process.env.IMAGE_FALLBACK_API_BASE_URL, process.env.IMAGE_FALLBACK_API_KEY);

    return channels;
  }

  /**
   * 获取生图与图生图单次请求超时阈值 (默认 180000ms / 3分钟，可通过 IMAGE_API_TIMEOUT_MS 动态调节)
   */
  private getImageTimeoutMs(): number {
    const envVal = process.env.IMAGE_API_TIMEOUT_MS;
    if (envVal && !isNaN(Number(envVal))) {
      return Math.max(10000, Number(envVal));
    }
    return 180000; // 默认 180 秒 (3分钟)
  }

  /**
   * 核心单次 API 请求 (文生图 /images/generations)
   */
  private async requestGenerationsApi(
    baseUrl: string,
    apiKey: string,
    model: string,
    prompt: string,
    size: string
  ): Promise<any> {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    const timeoutMs = this.getImageTimeoutMs();
    console.log(`🎨 [ImageGen] 正在调用 [${cleanUrl}] 文生图模型 [${model}]，提示词: "${prompt.slice(0, 45)}..." (超时设置: ${Math.round(timeoutMs / 1000)}s)`);

    const res = await fetch(`${cleanUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt,
        size,
        n: 1,
      }),
      signal: AbortSignal.timeout(timeoutMs), // 动态扩展超时时间
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`生图网关返回异常 (HTTP ${res.status}): ${errText}`);
    }

    const data = (await res.json()) as any;
    const item = data.data?.[0];
    if (!item) {
      throw new Error('生图响应未返回有效图像数据');
    }
    return item;
  }

  /**
   * 核心单次 API 请求 (图生图 /images/edits)
   */
  private async requestEditsApi(
    baseUrl: string,
    apiKey: string,
    model: string,
    prompt: string,
    imageBuffer: Buffer,
    fileName: string,
    size: string
  ): Promise<any> {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    const timeoutMs = this.getImageTimeoutMs();
    console.log(`🖼️ [ImageToImage] 正在调用 [${cleanUrl}] 图生图 [${model}]，参考图: ${fileName} (${(imageBuffer.length / 1024).toFixed(1)} KB) (超时设置: ${Math.round(timeoutMs / 1000)}s)`);

    const form = new FormData();
    const blob = new Blob([new Uint8Array(imageBuffer)], { type: 'image/png' });
    form.append('image', blob, fileName);
    form.append('prompt', prompt);
    form.append('model', model);
    form.append('size', size);

    const res = await fetch(`${cleanUrl}/images/edits`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(timeoutMs), // 动态扩展超时时间
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`图生图网关返回异常 (HTTP ${res.status}): ${errText}`);
    }

    const data = (await res.json()) as any;
    const item = data.data?.[0];
    if (!item) {
      throw new Error('图生图响应未返回有效图像数据');
    }
    return item;
  }

  /**
   * 1. 文生图 (Text to Image) - 多通道自动容灾
   */
  public async generateAndUpload(prompt: string, options?: { size?: string }): Promise<GeneratedImageResult> {
    const channels = this.getImageChannels();
    if (channels.length === 0) {
      throw new Error('未配置任何可用生图 API Key，无法调用 AI 图像生成服务');
    }

    const model = process.env.IMAGE_MODEL_NAME || 'gpt-image-2';
    const size = options?.size || '1024x1024';

    let item: any = null;
    let lastError: any = null;

    for (let i = 0; i < channels.length; i++) {
      const channel = channels[i];
      try {
        item = await this.requestGenerationsApi(channel.baseUrl, channel.apiKey, model, prompt, size);
        break;
      } catch (err: any) {
        lastError = err;
        console.warn(`⚠️ [ImageGen] 通道 [${channel.name} | ${channel.baseUrl}] 异常: ${err?.message || err}`);
        if (i < channels.length - 1) {
          console.log(`🔄 [ImageGen] 正在自动切换至下一个通道 [${channels[i + 1].name} | ${channels[i + 1].baseUrl}] 重试...`);
        }
      }
    }

    if (!item) {
      throw lastError || new Error('所有生图网关通道均尝试失败');
    }

    return await this.saveAndRecordImage(item, prompt, 'text-to-image');
  }

  /**
   * 2. 图生图 (Image to Image / Image Edits) - 多通道自动容灾
   */
  public async generateImageToImage(
    prompt: string,
    options?: { imageSource?: string | Buffer; size?: string }
  ): Promise<GeneratedImageResult> {
    const channels = this.getImageChannels();
    if (channels.length === 0) {
      throw new Error('未配置任何可用生图 API Key，无法调用 AI 图像生成服务');
    }

    const model = process.env.IMAGE_MODEL_NAME || 'gpt-image-2';
    const size = options?.size || '1024x1024';

    // 解析输入图片
    const { buffer, fileName } = await this.resolveImageBuffer(options?.imageSource);

    let item: any = null;
    let lastError: any = null;

    for (let i = 0; i < channels.length; i++) {
      const channel = channels[i];
      try {
        item = await this.requestEditsApi(channel.baseUrl, channel.apiKey, model, prompt, buffer, fileName, size);
        break;
      } catch (err: any) {
        lastError = err;
        console.warn(`⚠️ [ImageToImage] 通道 [${channel.name} | ${channel.baseUrl}] 异常: ${err?.message || err}`);
        if (i < channels.length - 1) {
          console.log(`🔄 [ImageToImage] 正在自动切换至下一个通道 [${channels[i + 1].name} | ${channels[i + 1].baseUrl}] 重试...`);
        }
      }
    }

    if (!item) {
      throw lastError || new Error('所有图生图通道均尝试失败');
    }

    return await this.saveAndRecordImage(item, prompt, 'image-to-image');
  }

  /**
   * 通用落盘、上传钉钉与入队逻辑
   */
  private async saveAndRecordImage(
    item: any,
    prompt: string,
    sourceType: 'text-to-image' | 'image-to-image'
  ): Promise<GeneratedImageResult> {
    let imageBuffer: Buffer;
    let publicUrl: string | undefined = undefined;

    if (item.b64_json) {
      imageBuffer = Buffer.from(item.b64_json, 'base64');
    } else if (item.url) {
      publicUrl = item.url;
      const imgFetch = await fetch(item.url);
      imageBuffer = Buffer.from(await imgFetch.arrayBuffer());
    } else {
      throw new Error('生图响应中既无 b64_json 也无 url 字段');
    }

    // 本地持久化保存
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const timePrefix = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const prefix = sourceType === 'image-to-image' ? 'i2i_' : '';
    const slug = prompt
      .replace(/[\\/:*?"<>|#\r\n`]/g, '')
      .replace(/\s+/g, '_')
      .slice(0, 20) || 'image';
    const fileName = `${timePrefix}_${prefix}${slug}.png`;
    const targetDir = path.join(this.baseDir, yearMonth);

    await fs.mkdir(targetDir, { recursive: true });
    const localPath = path.join(targetDir, fileName);
    await fs.writeFile(localPath, imageBuffer);
    const relativeLink = `data/images/${yearMonth}/${fileName}`;

    console.log(`💾 [ImageGen] 图片已持久化保存至本地: ${relativeLink} (${(imageBuffer.length / 1024).toFixed(1)} KB)`);

    // 上传至钉钉开放平台媒体库换取 media_id
    console.log(`📤 [ImageGen] 正在将图片上传至钉钉媒体库...`);
    const uploadRes = await uploadImageToDingTalk(imageBuffer, fileName);
    console.log(`✅ [ImageGen] 钉钉媒体库上传成功，MediaId: ${uploadRes.mediaId}`);

    const result: GeneratedImageResult = {
      mediaId: uploadRes.mediaId,
      localPath,
      relativeLink,
      publicUrl,
      prompt,
      fileName,
      sourceType,
    };

    // 缓存最新图片并加入待推送队列
    this.lastGeneratedImage = result;
    this.pendingImages.push(result);

    return result;
  }
}

export const imageGenerator = ImageGenerator.getInstance();
