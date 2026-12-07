importScripts('core.js');
const API = typeof browser !== 'undefined' ? browser : chrome;

API.runtime.onInstalled.addListener(() => {
  console.log('AI Reader installed');

  API.contextMenus.create({
    id: 'aireader-summarize-selection',
    title: 'AI 总结选中文本',
    contexts: ['selection']
  });
});

API.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'aireader-summarize-selection' && info.selectionText) {
    API.tabs.sendMessage(tab.id, {
      action: 'summarize-selection',
      text: info.selectionText
    });
  }
});

// 从扩展后台调用 API，避免网页的 CORS/CSP 干扰。
API.runtime.onMessage.addListener((message, sender, respond) => {
 if (message.action !== 'aireader-summarize') return;
 if (sender.id !== API.runtime.id || typeof message.prompt !== 'string') return;
 (async () => {
  const cfg = AIReaderCore.config(await API.storage.local.get(null));
  if (!cfg.apiKey) throw new Error('请先在扩展设置中填写 API Key');
  const req = AIReaderCore.request(cfg, message.prompt);
  const response = await fetch(req.url, {...req.options, signal: AbortSignal.timeout(120000)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`API ${response.status}: ${data.error?.message || '请求失败，请检查模型、密钥和额度'}`);
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('API 未返回文本，请检查模型或稍后重试');
  return text;
 })().then(text => respond({text}), error => respond({error: error.message}));
 return true;
});
