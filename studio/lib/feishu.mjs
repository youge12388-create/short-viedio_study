/**
 * 二期飞书 Webhook 卡片推送适配器（一期预留，填入 Webhook URL 即可测试与启用）
 */

export async function sendFeishuCard({ webhookUrl, title, markdownContent }) {
  const url = String(webhookUrl || '').trim();
  if (!url) {
    return { ok: false, message: '未配置飞书机器人 Webhook 地址' };
  }
  if (!/^https:\/\/open\.(feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\//.test(url)) {
    return { ok: false, message: 'Webhook 地址格式需为标准飞书机器人地址（https://open.feishu.cn/open-apis/bot/v2/hook/...）' };
  }

  const payload = {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: 'indigo',
        title: { tag: 'plain_text', content: title || '抖音 AI 爆款获客日报' },
      },
      elements: [
        {
          tag: 'markdown',
          content: String(markdownContent || '').slice(0, 3800),
        },
      ],
    },
  };

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, message: `飞书接口报错 HTTP ${resp.status}: ${text.slice(0, 150)}` };
    }
    return { ok: true, message: '飞书卡片推送成功' };
  } catch (err) {
    return { ok: false, message: `推送异常：${err.message}` };
  }
}
