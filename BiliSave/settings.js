const form = document.querySelector("form");
const tokenField = document.querySelector("#token");
const channelField = document.querySelector("#channel");
const feedback = document.querySelector("output");
chrome.storage.local.get(["token", "channel"]).then(settings => {
  tokenField.value = settings.token || "";
  channelField.value = settings.channel || "";
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  const token = tokenField.value.trim();
  const raw = channelField.value.trim();
  const link = raw.match(/^https:\/\/t\.me\/c\/(\d+)\/\d+\/?$/);
  const channel = link ? "-100" + link[1] : raw;
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token) || !/^-100\d+$/.test(channel)) {
    feedback.textContent = "请检查 Token 和频道 ID 或消息链接。";
    return;
  }
  await chrome.storage.local.set({token, channel});
  feedback.textContent = "已保存，可以去 B站视频页点击插件。";
});
