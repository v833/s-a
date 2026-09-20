import dotenv from 'dotenv';
import { sendDingTalkMessage } from '../src/dingtalk/client.js';

dotenv.config();

async function main() {
  const webhookUrl = process.env.DINGTALK_WEBHOOK_URL;
  const secret = process.env.DINGTALK_WEBHOOK_SECRET || process.env.DINGTALK_APP_SECRET;
  const clientId = process.env.DINGTALK_CLIENT_ID;

  if (!webhookUrl) {
    console.error('❌ 未在 .env 中找到 DINGTALK_WEBHOOK_URL 配置');
    process.exit(1);
  }

  console.log(`🤖 正在通过机器人 (Client ID: ${clientId}) 推送消息并 @所有人 ...`);

  const mdText = [
    '### 🧋 活力下午茶 · 拼单邀约 ☕ 🍰',
    '',
    '> **打工人能量补给站上线！下午茶时间到，来杯饮品提神回血吧～**',
    '',
    '---',
    '',
    '#### 📋 拼单详情',
    '- **⏰ 截单时间**：今日 15:00（准时下单）',
    '- **📍 取餐地点**：茶水间 / 前台',
    '- **🥤 热门品类推荐**：',
    '  - ☕ **咖啡专区**：生椰拿铁、美式咖啡、燕麦拿铁',
    '  - 🍋 **清爽果茶**：多肉葡萄、手打暴打柠檬茶、百香果双响炮',
    '  - 🍰 **甜点烘焙**：原味瑞士卷、半熟芝士、葡式蛋挞',
    '',
    '---',
    '💡 **想喝的小伙伴请直接在群内回复：【饮品/点心名称 + 甜度/冰度/规格】即可拼单上车！**',
    '',
    '@所有人'
  ].join('\n');

  const message = {
    msgtype: 'markdown' as const,
    markdown: {
      title: '活力下午茶 · 拼单邀约',
      text: mdText,
    },
    at: {
      isAtAll: true,
    },
  };

  try {
    const res = await sendDingTalkMessage(webhookUrl, message, secret);
    console.log('✅ 钉钉群 @所有人 推送结果:', JSON.stringify(res));
  } catch (err: any) {
    console.error('❌ 推送失败:', err?.message || err);
    process.exit(1);
  }
}

main();
