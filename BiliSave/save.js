async function status(tabId, text, title) {
  await chrome.action.setBadgeText({tabId, text});
  await chrome.action.setTitle({tabId, title});
}

function videoLink(raw) {
  const url = new URL(raw);
  if (!["https:", "http:"].includes(url.protocol) ||
      !["bilibili.com", "www.bilibili.com", "m.bilibili.com"].includes(url.hostname)) return null;
  const video = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)\/?$/i);
  let videoId = video?.[1];
  if (/^\/list\/watchlater\/?$/.test(url.pathname)) {
    videoId = url.searchParams.get("bvid");
    if (!/^BV[A-Za-z0-9]{10}$/.test(videoId || "")) return null;
  }
  if (!videoId) return null;
  const page = url.searchParams.get("p");
  return "https://www.bilibili.com/video/" + videoId + "/" +
    (page && /^[1-9]\d*$/.test(page) ? "?p=" + page : "");
}

const pending = new Set();
chrome.action.onClicked.addListener(async tab => {
  if (!tab.url || pending.has(tab.id)) return;
  pending.add(tab.id);
  try {
    const {token, channel} = await chrome.storage.local.get(["token", "channel"]);
    if (!token || !channel) return await chrome.runtime.openOptionsPage();
    const link = videoLink(tab.url);
    if (!link) return await status(tab.id, "!", "请在 B站视频页点击");
    await status(tab.id, "…", "正在发送链接");
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({chat_id: channel, text: link}), signal: AbortSignal.timeout(20000)
    });
    const result = await response.json();
    if (!result.ok) return await status(tab.id, "!", result.description || "Telegram 未接受请求");
    await status(tab.id, "✓", "链接已提交至频道");
  } catch {
    await status(tab.id, "?", "发送状态未知，请查看频道后再重试");
  } finally {
    pending.delete(tab.id);
  }
});
