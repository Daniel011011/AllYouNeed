const API = typeof browser !== 'undefined' ? browser : chrome;
const $ = id => document.getElementById(id);
let profiles = {}, active = 'deepseek', ready = false;
const fields = ['model', 'endpoint', 'apiKey'];
function show(provider) {
 active = provider;
 const cfg = AIReaderCore.config({provider, profiles});
 fields.forEach(k => { $(k).value = cfg[k]; $(k).placeholder = AIReaderCore.providers[provider][k] || '填写此供应商的 API Key'; });
}
function save() {
 profiles[active] = Object.fromEntries(fields.map(k => [k, $(k).value.trim()]));
 API.storage.local.set({provider: active, profiles, ...profiles[active], prompt: $('prompt').value}, () => {
  $('status').textContent = API.runtime.lastError ? '保存失败：' + API.runtime.lastError.message : '已保存';
 });
}
API.storage.local.get(null, items => {
 const cfg = AIReaderCore.config(items);
 profiles = items.profiles || {};
 if (!profiles[cfg.provider]) profiles[cfg.provider] = cfg;
 $('provider').value = cfg.provider;
 $('prompt').value = cfg.prompt;
 show(cfg.provider);
 ready = true;
});
$('provider').addEventListener('change', () => {
 if (!ready) return;
 profiles[active] = Object.fromEntries(fields.map(k => [k, $(k).value.trim()]));
 show($('provider').value);
 save();
});
[...fields, 'prompt'].forEach(k => $(k).addEventListener('input', () => { if (ready) save(); }));
