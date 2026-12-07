(function(root) {
'use strict';
const providers = {
 deepseek: {model:'deepseek-flash',endpoint:'https://api.deepseek.com'},
 openai: {model:'gpt-4.1-mini',endpoint:'https://api.openai.com/v1'},
 mimo: {model:'mimo-v2.6-pro',endpoint:'https://api.xiaomimimo.com/v1'},
 dashscope: {model:'qwen-plus',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1'}
};
function config(items) {
 const provider = Object.hasOwn(providers,items.provider) ? items.provider : 'deepseek';
 const saved = items.profiles?.[provider] || (items.provider === provider || !items.provider ? items : {});
 return {provider,model:saved.model?.trim() || providers[provider].model,endpoint:saved.endpoint?.trim() || providers[provider].endpoint,apiKey:saved.apiKey?.trim() || '',prompt:items.prompt || ''};
}
function endpoint(base) {
 const url = new URL(base.trim());
 if(url.protocol !== 'https:') throw new Error('接口地址必须使用 HTTPS');
 if(url.username || url.password || url.search || url.hash) throw new Error('接口地址不能包含账号、查询参数或片段');
 url.pathname = url.pathname.replace(/\/+$/,'');
 if(url.hostname === 'api.openai.com' && (!url.pathname || url.pathname === '/')) url.pathname='/v1';
 if(!url.pathname.endsWith('/chat/completions')) url.pathname=url.pathname.replace(/\/+$/,'')+'/chat/completions';
 return url.href;
}
function video(href) {
 const url=new URL(href);
 if(!/(^|\.)bilibili\.com$/i.test(url.hostname)) return null;
 const hash=url.hash.slice(1),params=new URLSearchParams(url.search);
 new URLSearchParams(hash.split('?')[1] || '').forEach((v,k)=>{if(!params.has(k)) params.set(k,v);});
 const match=(url.pathname+'/'+hash.split('?')[0]).match(/\/(BV[0-9a-z]+|av\d+)(?:\/|$)/i);
 const raw=match?.[1] || params.get('bvid') || '';
 const bvid=/^BV[0-9a-z]+$/i.test(raw) ? 'BV'+raw.slice(2) : '';
 const aid=/^av\d+$/i.test(raw) ? raw.slice(2) : (params.get('aid') || params.get('avid') || params.get('oid') || '').replace(/^av/i,'');
 const page=Math.max(1,Number.parseInt(params.get('p') || hash.match(/\/p(\d+)(?:[/?]|$)/)?.[1],10)||1);
 return bvid ? {bvid,page} : /^\d+$/.test(aid) ? {aid,page} : null;
}
function request(cfg,prompt) {
 const headers={'Content-Type':'application/json'};
 headers[cfg.provider==='mimo'?'api-key':'Authorization']=cfg.provider==='mimo'?cfg.apiKey:'Bearer '+cfg.apiKey;
 return {url:endpoint(cfg.endpoint),options:{method:'POST',headers,body:JSON.stringify({model:cfg.model,messages:[{role:'user',content:prompt}],stream:false})}};
}
const core={providers,config,endpoint,video,request};
if(typeof module!=='undefined' && module.exports) module.exports=core; else root.AIReaderCore=core;
})(globalThis);
