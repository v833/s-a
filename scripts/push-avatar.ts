import dotenv from 'dotenv';
import { sendDingTalkMessage } from '../src/dingtalk/client.js';

dotenv.config();

async function main() {
  const webhookUrl = process.env.DINGTALK_WEBHOOK_URL;
  const secret = process.env.DINGTALK_WEBHOOK_SECRET || process.env.DINGTALK_APP_SECRET;

  if (!webhookUrl) {
    console.error('❌ 未在 .env 中找到 DINGTALK_WEBHOOK_URL 配置');
    process.exit(1);
  }

  // 经深度排查验证：iili.io 永久直链无反爬拦截，国内网络直连 200 秒开
  const permanentImageUrl = 'https://iili.io/nuMcuig.jpg';

  console.log('📨 正在重新推送修复后的 Markdown 设计介绍卡片...');
  const mdContent = [
    '### 🎨 [nostics.dev](https://nostics.dev/) 定制极简开发者头像 ✨',
    '',
    '> **品牌灵感**：源自 Vercel Labs 旗下开源错误诊断与堆栈解析工具 `nostics`（*Errors worth reading*）。',
    '',
    '---',
    '',
    '#### 🔍 视觉设计要素',
    '- 🟢🔵 **双目诊断指示灯**：左翡翠薄荷绿（Emerald Mint）+ 右电光青蓝（Electric Cyan）发光镜片，精准呼应 nostics 官方 Logo 双眼。',
    '- 🛡️ **机甲几何结构**：深色黑曜石哑光钛金外壳与磨砂质感倒角，兼具极客力量感与极简优雅。',
    '- 📐 **标准 1:1 方形构图**：完美适配 GitHub、Twitter/X、Discord、钉钉等开发者个人头像。',
    '',
    '---',
    '',
    `![nostics_avatar](${permanentImageUrl})`
  ].join('\n');

  const cardRes = await sendDingTalkMessage(webhookUrl, {
    msgtype: 'markdown',
    markdown: {
      title: 'nostics.dev 开发者定制头像 (已修复直显)',
      text: mdContent,
    },
  }, secret);
  console.log('✅ Markdown 卡片推送结果:', JSON.stringify(cardRes));

  // 同时也推送一条标准 image 类型的图片消息
  console.log('🖼️ 正在向钉钉群推送原生大图消息...');
  const imgRes = await sendDingTalkMessage(webhookUrl, {
    msgtype: 'image',
    image: {
      picURL: permanentImageUrl,
    },
  }, secret);
  console.log('✅ 原生图片消息推送结果:', JSON.stringify(imgRes));
}

main().catch((err) => {
  console.error('❌ 推送执行失败:', err);
  process.exit(1);
});
