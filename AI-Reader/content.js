(function () {
  'use strict';

  // ── DOM 工具 ──────────────────────────────────────────────────────
  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    if (attrs) Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else e.setAttribute(k, v);
    });
    children.forEach(c => e.append(c));
    return e;
  }

  function getMeta(name) {
    return document.querySelector(`meta[name="${name}"], meta[property="og:${name}"], meta[property="article:${name}"]`)
      ?.getAttribute('content') || '';
  }

  // ── 通用正文提取 ──────────────────────────────────────────────────
  function extractMainContent() {
    const selectors = [
      'article', '[role="main"]', 'main', '#content', '.content',
      '.post-content', '.entry-content', '#main-content', '.markdown-body'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent.trim().length > 200) return el;
    }
    let best = null, bestLen = 0;
    document.querySelectorAll('div, section').forEach(el => {
      if (el.closest('.aireader-panel, .aireader-btn-container')) return;
      const totalLen = el.textContent.trim().length;
      if (totalLen < 300) return;
      const clones = el.querySelectorAll('script, style, nav, footer, header, aside, iframe');
      let noise = 0;
      clones.forEach(c => noise += c.textContent.length);
      const effective = totalLen - noise;
      if (effective > bestLen) { bestLen = effective; best = el; }
    });
    return best || document.body;
  }

  function cleanHTML(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll('.aireader-panel, .aireader-btn-container, script, style, nav, footer, header, aside, .sidebar, .nav, .menu, .ad, iframe').forEach(el => el.remove());
    clone.querySelectorAll('[style]').forEach(el => el.removeAttribute('style'));
    return clone.innerHTML;
  }

  function getPageData() {
    const main = extractMainContent();
    const contentHTML = cleanHTML(main);
    const textRoot = main.cloneNode(true);
    textRoot.querySelectorAll('.aireader-panel, .aireader-btn-container, script, style').forEach(e => e.remove());
    return {
      title: document.title || getMeta('title'),
      author: getMeta('author'),
      description: getMeta('description'),
      url: document.URL,
      domain: document.location.hostname,
      content: contentHTML,
      textContent: textRoot.textContent.replace(/\s+/g, ' ').trim(),
      published: getMeta('published_time') || getMeta('published') || getMeta('date'),
    };
  }

  // ── B 站字幕提取（纯 fetch，基于 constansino）────────────────────
  function normalizeUrl(url) {
    if (!url) return '';
    if (url.startsWith('//')) return 'https:' + url;
    if (/^http:\/\//i.test(url)) return url.replace(/^http:\/\//i, 'https://');
    return url;
  }

  async function requestJson(url, withCredentials) {
    const res = await fetch(normalizeUrl(url), {
      credentials: withCredentials ? 'include' : 'omit',
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function loadVideoMeta(video, log) {
    const id = video.bvid ? 'bvid=' + encodeURIComponent(video.bvid) : 'aid=' + video.aid;
    const url = `https://api.bilibili.com/x/web-interface/view?${id}`;
    log(`GET ${url}`);
    const j = await requestJson(url, true);
    log(`→ code=${j.code} msg=${j.message || ''}`);
    if (Number(j.code) !== 0) throw new Error(`view API code=${j.code}: ${j.message || ''}`);
    const d = j.data || {};
    const page = d.pages?.find(p => Number(p.page) === video.page);
    if (video.page > 1 && !page) throw new Error('未找到指定分 P');
    return {
      aid: String(d.aid || ''),
      bvid: String(d.bvid || video.bvid || ''),
      cid: String(page?.cid || d.cid || d.pages?.[0]?.cid || ''),
      title: String(d.title || ''),
    };
  }

  async function loadSubtitleTracks(bvid, cid, log) {
    const url = `https://api.bilibili.com/x/player/wbi/v2?bvid=${encodeURIComponent(bvid)}&cid=${encodeURIComponent(cid)}`;
    log(`GET ${url}`);
    const j = await requestJson(url, true);
    log(`→ code=${j.code} msg=${j.message || ''}`);
    if (Number(j.code) !== 0) throw new Error(`player API code=${j.code}: ${j.message || ''}`);
    const tracks = (((j.data || {}).subtitle || {}).subtitles || []).map(t => ({
      id: String(t.id || ''),
      lan: String(t.lan || ''),
      lanDoc: String(t.lan_doc || t.lan || ''),
      url: normalizeUrl(String(t.subtitle_url || '')),
    })).filter(x => x.url);
    return tracks;
  }

  async function loadSubtitleBody(url, log) {
    log(`GET ${url}`);
    const j = await requestJson(url, false);
    const rows = (j.body || []).map(r => ({
      from: Number(r.from || 0),
      to: Number(r.to || 0),
      text: String(r.content || '').trim(),
    })).filter(x => x.text);
    log(`→ ${rows.length} 条字幕`);
    return rows;
  }

  async function extractBilibiliSubtitle(onStep) {
        onStep({ step: '视频编号', status: 'running' });
    const sourceUrl = location.href;
    const video = AIReaderCore.video(sourceUrl);
    const bvid = video?.bvid || (video?.aid ? 'av' + video.aid : '');
    if (!bvid) { onStep({ step: '视频编号', status: 'fail', msg: '请先在稍后再看列表中打开一个视频（未找到 BV/AV 号）' }); throw new Error('请先在稍后再看列表中打开一个视频（未找到 BV/AV 号）'); }
    onStep({ step: '视频编号', status: 'ok', msg: bvid });

    onStep({ step: '视频信息', status: 'running' });
    let meta;
    try { meta = await loadVideoMeta(video, msg => onStep({ step: '视频信息', msg })); }
    catch (e) { onStep({ step: '视频信息', status: 'fail', msg: e.message }); throw e; }
    if (!meta.cid) { onStep({ step: '视频信息', status: 'fail', msg: '未获取到 CID' }); throw new Error('未获取到 CID'); }
    onStep({ step: '视频信息', status: 'ok', msg: `cid=${meta.cid} title=${meta.title}` });

    onStep({ step: '字幕轨道', status: 'running' });
    let tracks;
    try { tracks = await loadSubtitleTracks(meta.bvid, meta.cid, msg => onStep({ step: '字幕轨道', msg })); }
    catch (e) { onStep({ step: '字幕轨道', status: 'fail', msg: e.message }); throw e; }
    if (!tracks.length) { onStep({ step: '字幕轨道', status: 'fail', msg: '该视频没有 CC 字幕' }); throw new Error('该视频没有 CC 字幕'); }
    const track = tracks.find(t => ['zh-CN', 'zh-Hans', 'ai-zh', 'zh'].includes(t.lan)) || tracks[0];
    onStep({ step: '字幕轨道', status: 'ok', msg: `${tracks.length} 个轨道，选用 ${track.lanDoc}(${track.lan})` });

    onStep({ step: '字幕内容', status: 'running' });
    let rows;
    try { rows = await loadSubtitleBody(track.url, msg => onStep({ step: '字幕内容', msg })); }
    catch (e) { onStep({ step: '字幕内容', status: 'fail', msg: e.message }); throw e; }
    if (!rows.length) { onStep({ step: '字幕内容', status: 'fail', msg: '字幕 body 为空' }); throw new Error('字幕内容为空'); }

    if (location.href !== sourceUrl) throw new Error('视频已切换，请重新点击提取');
    const fullText = rows.map(r => r.text).join(' ');
    onStep({ step: '字幕内容', status: 'ok', msg: `${rows.length} 条字幕，合并 ${fullText.length} 字` });

    return {
      title: meta.title || document.title || '',
      author: '', description: '',
      url: location.href, domain: 'www.bilibili.com',
      content: fullText, textContent: fullText,
    };
  }

  // ── AI API ────────────────────────────────────────────────────────
  function buildPrompt(template, data) {
    return template
      .replace(/\{\{title\}\}/g, data.title || '')
      .replace(/\{\{content\}\}/g, data.textContent || data.content || '')
      .replace(/\{\{url\}\}/g, data.url || '')
      .replace(/\{\{author\}\}/g, data.author || '')
      .replace(/\{\{description\}\}/g, data.description || '');
  }

  const STORAGE = typeof browser !== 'undefined' ? browser.storage.local : chrome.storage.local;

  async function readConfig() {
    return AIReaderCore.config(await STORAGE.get(null));
  }
  async function callAPI(promptText) {
    const result = await chrome.runtime.sendMessage({action: 'aireader-summarize', prompt: promptText});
    if (result?.error) throw new Error(result.error);
    if (!result?.text) throw new Error('扩展后台未响应，请重新加载扩展');
    return result.text;
  }

  // ── 状态 ──────────────────────────────────────────────────────────
  let cachedPageData = null;
  const DEFAULT_PROMPT = '请用中文总结以下内容的要点，控制在 200 字以内。\n\n标题：{{title}}\n\n内容：\n{{content}}';
  const SELECTION_PROMPT = '请用中文总结以下选中文本的要点，控制在 200 字以内。\n\n{{content}}';

  // ── 进度渲染（B 站专用）───────────────────────────────────────────
  const STEP_ICON = { ok: '✅', fail: '❌', running: '⏳' };
  const stepOrder = ['视频编号', '视频信息', '字幕轨道', '字幕内容'];
  let currentSteps = {};

  function renderProgress() {
    const html = stepOrder.map(name => {
      const s = currentSteps[name];
      if (!s) return `<div style="padding:4px 0;font-size:12px;color:#999">⬜ ${name}</div>`;
      const icon = STEP_ICON[s.status] || '⏳';
      const color = s.status === 'ok' ? '#10a37f' : s.status === 'fail' ? '#dc3545' : '#4a6cf7';
      const lines = (s.messages || []).map(m =>
        `<div style="padding:1px 0 1px 24px;font-size:11px;color:#666;word-break:break-all">${String(m).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</div>`
      ).join('');
      return `<div style="padding:4px 0;font-size:12px;font-weight:600;color:${color}">${icon} ${name}</div>${lines}`;
    }).join('');
    bodyEl.innerHTML = html;
  }

  function onStep({ step, status, msg }) {
    if (step) {
      if (!currentSteps[step]) currentSteps[step] = { status: 'running', messages: [] };
      if (status) currentSteps[step].status = status;
    }
    if (msg && step) {
      currentSteps[step].messages = currentSteps[step].messages || [];
      currentSteps[step].messages.push(msg);
    }
    renderProgress();
  }

  // ── UI ────────────────────────────────────────────────────────────
  const btnContainer = el('div', { class: 'aireader-btn-container' });
  Object.assign(btnContainer.style, {
    position: 'fixed', right: '20px', top: '40%', zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', alignItems: 'flex-end',
  });

  const btn = el('div', { class: 'aireader-float-btn', title: '提取正文' }, '📄');
  Object.assign(btn.style, {
    width: '40px', height: '40px', borderRadius: '20px',
    background: '#4a6cf7', color: '#fff', fontSize: '18px',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'grab', border: 'none', boxShadow: '-2px 2px 8px rgba(0,0,0,0.2)',
    transition: 'transform 0.2s', userSelect: 'none', position: 'relative',
  });

  const closeFloatBtn = el('div', { class: 'aireader-close-float', title: '暂时关闭' }, '✕');
  Object.assign(closeFloatBtn.style, {
    position: 'absolute', top: '-6px', left: '-6px',
    width: '16px', height: '16px', borderRadius: '50%',
    background: '#888', color: '#fff', fontSize: '10px',
    display: 'none', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer', border: 'none', lineHeight: '1',
  });
  btn.appendChild(closeFloatBtn);

  btn.addEventListener('mouseenter', () => {
    btn.style.transform = 'scale(1.1)';
    closeFloatBtn.style.display = 'flex';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.transform = 'scale(1)';
    closeFloatBtn.style.display = 'none';
  });

  closeFloatBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    btnContainer.style.display = 'none';
  });

  // 拖拽功能
  let isDragging = false;
  let dragStartX, dragStartY, startLeft, startTop;
  let hasMoved = false;

  btn.addEventListener('mousedown', (e) => {
    if (e.target === closeFloatBtn) return;
    isDragging = true;
    hasMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    
    const rect = btnContainer.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    
    btn.style.cursor = 'grabbing';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      hasMoved = true;
    }
    
    const newLeft = startLeft + dx;
    const newTop = startTop + dy;
    
    btnContainer.style.right = 'auto';
    btnContainer.style.left = Math.max(16, Math.min(window.innerWidth - 56, newLeft)) + 'px';
    btnContainer.style.top = Math.max(16, Math.min(window.innerHeight - 56, newTop)) + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      btn.style.cursor = 'grab';
    }
  });

  btnContainer.appendChild(btn);
  document.body.appendChild(btnContainer);

  const panel = el('div', { class: 'aireader-panel' });
  Object.assign(panel.style, {
    position: 'fixed', right: '24px', top: '24px', width: '400px', height: 'min(720px, calc(100vh - 48px))',
    maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)', borderRadius: '14px', overflow: 'hidden', boxSizing: 'border-box',
    zIndex: '2147483647', background: '#fff', color: '#333',
    boxShadow: '-4px 0 20px rgba(0,0,0,0.15)',
    font: '14px/1.6 -apple-system, BlinkMacSystemFont, sans-serif',
    display: 'none', flexDirection: 'column',
  });

  const headerBar = el('div');
  Object.assign(headerBar.style, {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '10px 16px', borderBottom: '1px solid #eee', flexShrink: '0', cursor: 'grab', touchAction: 'none', userSelect: 'none',
  });
  headerBar.innerHTML = '<span style="font-weight:700;font-size:15px">AI Reader</span>';

  const headerRight = el('div', { style: 'display:flex;align-items:center;gap:8px' });
  const wordCountEl = el('span', {
    style: 'font-size:12px;color:#999;background:#f0f0f0;padding:2px 8px;border-radius:10px;display:none',
  });
  const copyBtn = el('button', { style: 'background:none;border:none;cursor:pointer;font-size:15px;padding:2px 6px', title: '复制' }, '📋');
  const closeBtn = el('button', { style: 'background:none;border:none;cursor:pointer;font-size:17px;padding:2px 6px', title: '关闭' }, '✕');
  headerRight.append(wordCountEl, copyBtn, closeBtn);
  headerBar.appendChild(headerRight);

  const actionBar = el('div');
  Object.assign(actionBar.style, { padding: '10px 16px', borderBottom: '1px solid #eee', flexShrink: '0', display: 'flex', gap: '8px' });
  
  const summarizeBtn = el('button');
  Object.assign(summarizeBtn.style, {
    flex: '1', padding: '8px', border: 'none', borderRadius: '6px',
    background: '#10a37f', color: '#fff', fontSize: '14px', fontWeight: '600', cursor: 'pointer',
  });
  summarizeBtn.textContent = '🤖 AI 总结';

  const clipboardBtn = el('button');
  Object.assign(clipboardBtn.style, {
    flex: '1', padding: '8px', border: 'none', borderRadius: '6px',
    background: '#4a6cf7', color: '#fff', fontSize: '14px', fontWeight: '600', cursor: 'pointer',
  });
  clipboardBtn.textContent = '📋 总结剪贴板';
  
  actionBar.append(summarizeBtn, clipboardBtn);

  const bodyEl = el('div', {
    style: 'flex:1;overflow-y:auto;padding:16px;font-size:13px;line-height:1.8;white-space:pre-wrap;word-break:break-word',
  });

  const footerEl = el('div', {
    style: 'padding:6px 16px;border-top:1px solid #eee;font-size:11px;color:#999;text-align:center;flex-shrink:0;display:none',
  });

  panel.append(headerBar, actionBar, bodyEl, footerEl);
  document.body.appendChild(panel);

  // ── 面板逻辑 ─────────────────────────────────────────────────────
  function keepPanelVisible() {
    if (panel.style.display === 'none') return;
    const r = panel.getBoundingClientRect();
    panel.style.right = 'auto';
    panel.style.left = Math.max(16, Math.min(innerWidth - r.width - 16, r.left)) + 'px';
    panel.style.top = Math.max(16, Math.min(innerHeight - r.height - 16, r.top)) + 'px';
  }
  function showPanel() { panel.style.display = 'flex'; keepPanelVisible(); }
  function hidePanel() { panel.style.display = 'none'; }
  let panelDrag;
  headerBar.title = '拖动标题栏移动窗口';
  headerBar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = panel.getBoundingClientRect();
    panelDrag = {x: e.clientX - r.left, y: e.clientY - r.top};
    headerBar.setPointerCapture(e.pointerId);
    headerBar.style.cursor = 'grabbing';
    e.preventDefault();
  });
  headerBar.addEventListener('pointermove', e => {
    if (!panelDrag) return;
    panel.style.right = 'auto';
    panel.style.left = e.clientX - panelDrag.x + 'px';
    panel.style.top = e.clientY - panelDrag.y + 'px';
    keepPanelVisible();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    headerBar.addEventListener(type, () => { panelDrag = null; headerBar.style.cursor = 'grab'; });
  }
  window.addEventListener('resize', keepPanelVisible);
  closeBtn.onclick = hidePanel;

  copyBtn.onclick = () => {
    const text = bodyEl.textContent;
    if (!text) return;
    navigator.clipboard.writeText(text);
    footerEl.textContent = '已复制到剪贴板';
    footerEl.style.display = '';
    setTimeout(() => { footerEl.textContent = ''; footerEl.style.display = 'none'; }, 1500);
  };

  const isBilibiliPage = () => /(^|\.)bilibili\.com$/.test(location.hostname) && (/^\/(video|list|medialist|watchlater)(\/|$)/.test(location.pathname) || !!AIReaderCore.video(location.href));

  // ── AI 总结函数 ──────────────────────────────────────────────────
  async function doSummarize(data, promptTemplate) {
    const config = await readConfig();
    if (!config.apiKey) {
      bodyEl.textContent = '⚠️ 请先在扩展设置中填写 API Key\n\n点击工具栏扩展图标 → 配置 API Key';
      return;
    }

    summarizeBtn.dataset.busy = 'true';
    summarizeBtn.textContent = '⏳ 总结中...';
    summarizeBtn.disabled = true;
    summarizeBtn.style.opacity = '0.5';
    clipboardBtn.disabled = true;
    clipboardBtn.style.opacity = '0.5';

    const prevContent = bodyEl.textContent;
    bodyEl.textContent = '正在调用 AI...';

    try {
      const rawPrompt = promptTemplate || config.prompt || DEFAULT_PROMPT;
      const promptText = buildPrompt(rawPrompt, data);
      footerEl.textContent = `发送中（${data.textContent.length} 字符）`;
      footerEl.style.display = '';
      const result = await callAPI(promptText);
      bodyEl.textContent = result;
      footerEl.textContent = `来源：${config.provider} · ${config.model}`;
    } catch (e) {
      bodyEl.textContent = prevContent;
      footerEl.textContent = '❌ ' + e.message;
      footerEl.style.display = '';
    } finally {
      summarizeBtn.textContent = '🤖 AI 总结';
      summarizeBtn.disabled = false;
      summarizeBtn.style.opacity = '1';
      clipboardBtn.disabled = false;
      clipboardBtn.style.opacity = '1';
      delete summarizeBtn.dataset.busy;
    }
  }

  // ── 提取按钮 ─────────────────────────────────────────────────────
  btn.addEventListener('click', async () => {
    if (hasMoved) return;
    if (btn.dataset.busy === 'true') return;
    const isBilibili = isBilibiliPage();
    btn.dataset.busy = 'true';
    btn.textContent = '⏳';
    showPanel();
    summarizeBtn.disabled = true;
    summarizeBtn.style.opacity = '0.5';
    clipboardBtn.disabled = true;
    clipboardBtn.style.opacity = '0.5';
    wordCountEl.style.display = 'none';
    footerEl.style.display = 'none';

    try {
      let pageData;

      if (isBilibili) {
        currentSteps = {};
        renderProgress();
        pageData = await extractBilibiliSubtitle(onStep);
      } else {
        bodyEl.textContent = '正在提取正文...';
        pageData = getPageData();
      }

      cachedPageData = pageData;
      bodyEl.textContent = pageData.textContent;
      wordCountEl.textContent = `${pageData.textContent.length} 字`;
      wordCountEl.style.display = '';
      summarizeBtn.disabled = false;
      summarizeBtn.style.opacity = '1';
      clipboardBtn.disabled = false;
      clipboardBtn.style.opacity = '1';
    } catch (e) {
      if (!isBilibili) bodyEl.textContent = '❌ 提取失败：' + e.message;
      else {
        const errDiv = el('div', {
          style: 'margin-top:12px;padding:8px;background:#fff0f0;border:1px solid #f5c6cb;border-radius:6px;font-size:12px;color:#dc3545',
        }, `❌ ${e.message}`);
        bodyEl.appendChild(errDiv);
      }
      cachedPageData = null;
    } finally {
      btn.innerHTML = '📄';
      btn.appendChild(closeFloatBtn);
      delete btn.dataset.busy;
      clipboardBtn.disabled = false;
      clipboardBtn.style.opacity = '1';
    }
  });

  // ── AI 总结 ──────────────────────────────────────────────────────
  summarizeBtn.addEventListener('click', async () => {
    if (summarizeBtn.dataset.busy === 'true') return;
    if (cachedPageData?.domain === 'www.bilibili.com' && cachedPageData.url !== location.href) cachedPageData = null;
    if (!cachedPageData) { bodyEl.textContent = '⚠️ 请先点击右侧按钮提取'; return; }
    await doSummarize(cachedPageData);
  });

  // ── 总结剪贴板 ──────────────────────────────────────────────────
  clipboardBtn.addEventListener('click', async () => {
    if (clipboardBtn.dataset.busy === 'true') return;
    
    try {
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText || clipboardText.trim().length === 0) {
        bodyEl.textContent = '⚠️ 剪贴板为空';
        return;
      }
      
      showPanel();
      cachedPageData = {
        title: '剪贴板内容',
        author: '',
        description: '',
        url: '',
        domain: '',
        content: clipboardText,
        textContent: clipboardText,
      };
      bodyEl.textContent = clipboardText;
      wordCountEl.textContent = `${clipboardText.length} 字`;
      wordCountEl.style.display = '';
      
      await doSummarize(cachedPageData, SELECTION_PROMPT);
    } catch (e) {
      bodyEl.textContent = '❌ 读取剪贴板失败：' + e.message;
    }
  });

  // ── 右键菜单消息处理 ──────────────────────────────────────────────
  if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === 'summarize-selection' && message.text) {
        showPanel();
        cachedPageData = {
          title: '选中文本',
          author: '',
          description: '',
          url: document.URL,
          domain: document.location.hostname,
          content: message.text,
          textContent: message.text,
        };
        bodyEl.textContent = message.text;
        wordCountEl.textContent = `${message.text.length} 字`;
        wordCountEl.style.display = '';
        doSummarize(cachedPageData, SELECTION_PROMPT);
      }
    });
  }
})();
