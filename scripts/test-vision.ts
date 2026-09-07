import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectImageMimeType,
  getExtensionFromMime,
  saveReceivedImage,
  extractDingTalkImagesAndQuery,
} from '../src/dingtalk/vision.js';
import { imageGenerator } from '../src/mastra/image/index.js';
import { jiraAgent } from '../src/mastra/agents/index.js';
import { extractAgentReplyText } from '../src/dingtalk/client.js';

async function runTests() {
  console.log('🧪 开始多模态视觉能力全面测试...\n');

  // 1. 测试 MIME 类型识别
  console.log('1️⃣ 测试 MIME Magic Bytes 检测...');
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.strictEqual(detectImageMimeType(pngHeader), 'image/png');

  const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  assert.strictEqual(detectImageMimeType(jpgHeader), 'image/jpeg');

  const gifHeader = Buffer.from('GIF89a');
  assert.strictEqual(detectImageMimeType(gifHeader), 'image/gif');

  assert.strictEqual(getExtensionFromMime('image/png'), '.png');
  assert.strictEqual(getExtensionFromMime('image/jpeg'), '.jpg');
  console.log('✅ MIME 检测与扩展名映射测试通过！\n');

  // 2. 测试图片落盘保存
  console.log('2️⃣ 测试图片本地落盘保存...');
  const testPngBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const { localPath, fileName } = await saveReceivedImage(testPngBuffer, 'image/png');
  assert(fs.existsSync(localPath), '落盘文件必须真实存在');
  console.log(`✅ 图片成功落盘保存: ${fileName} (${localPath})`);

  // 3. 测试从各类 DingTalk Callback Payload 中解析
  console.log('\n3️⃣ 测试各类钉钉 Payload 的图片与提问解析...');

  // 场景 A: 纯图片消息（无文本输入，应生成默认分析引导词）
  const payloadPicOnly = {
    msgtype: 'picture',
    content: {
      downloadCode: 'mock_code_not_exist',
    },
    senderNick: '测试开发者',
  };
  const resA = await extractDingTalkImagesAndQuery(payloadPicOnly as any);
  console.log('场景 A (纯图片) 提问解析结果:', resA.userQuery);
  assert(resA.userQuery.includes('请详细分析并说明这张图片的内容'));

  // 场景 B: 文本中包含公网图片链接
  const payloadWithUrl = {
    msgtype: 'text',
    text: {
      content: '帮我看下这个图标的颜色 https://static.alibabacloud.com/favicon.png',
    },
    senderNick: '测试开发者',
  };
  const resB = await extractDingTalkImagesAndQuery(payloadWithUrl as any);
  console.log(`场景 B 解析出图片数: ${resB.images.length}, 提问: "${resB.userQuery}"`);

  // 场景 C: 富文本 richText (图文混合)
  const payloadRich = {
    msgtype: 'richText',
    content: {
      richText: [
        { type: 'text', text: '这张截图里报了什么错？' },
        { type: 'picture', downloadCode: 'mock_rich_code' },
      ],
    },
    senderNick: '测试开发者',
  };
  const resC = await extractDingTalkImagesAndQuery(payloadRich as any);
  console.log(`场景 C 富文本提问解析: "${resC.userQuery}"`);
  assert.strictEqual(resC.userQuery, '这张截图里报了什么错？');

  // 4. 测试大模型多模态视觉实际推理 (真实调用)
  console.log('\n4️⃣ 测试大模型多模态图片识别端到端推理...');
  const base64DataUrl = `data:image/png;base64,${testPngBuffer.toString('base64')}`;

  const visionGenerateRes = await jiraAgent.generate(
    [
      {
        role: 'user' as const,
        content: [
          { type: 'text', text: '请说明你能否看到我传入的测试单像素图片，并说出它的主色调是什么？' },
          { type: 'image', image: base64DataUrl },
        ],
      },
    ] as any,
    { maxSteps: 2 }
  );

  const replyText = extractAgentReplyText(visionGenerateRes);
  console.log('🤖 模型多模态视觉解答:\n' + replyText);
  assert(replyText.length > 0, '模型必须输出有效回复');

  // 5. 测试“你能看懂我发的图吗”通用问答反馈
  console.log('\n5️⃣ 测试针对“你能看懂我发的图吗”系统 Prompt 认知校验...');
  const askCapabilityRes = await jiraAgent.generate(
    [
      {
        role: 'user' as const,
        content: '你能看懂我发的图吗？',
      },
    ] as any,
    { maxSteps: 2 }
  );
  const capReply = extractAgentReplyText(askCapabilityRes);
  console.log('🤖 针对“你能看懂我发的图吗”的回答:\n' + capReply);
  assert(
    capReply.includes('可以') || capReply.includes('能') || capReply.includes('看懂') || capReply.includes('支持') || capReply.includes('视觉'),
    '模型应该明确告知支持看图'
  );

  console.log('\n🎉 所有多模态视觉能力测试全部顺利通过！');
}

runTests().catch((err) => {
  console.error('❌ 测试失败:', err);
  process.exit(1);
});
