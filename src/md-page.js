/**
 * 拾光 Markdown —— 网页模式（content script）
 * ==================================================================
 * 目标：用浏览器直接打开一个 .md 文件（本地 file:// 或网上的 http），
 *       不需要用户点扩展图标、也不需要进阅读器，当场按 Markdown 渲染。
 *
 * 三条硬约束决定了这里的写法：
 *
 *  1. 不能误伤。扩展的 matches 只能按 URL 匹配，而 GitHub 的
 *     /blob/main/README.md 也是 .md 结尾，那是个正经 HTML 页面，
 *     整页接管会毁掉它。所以真正的判据是 **document.contentType**：
 *     只有 text/markdown，或 text/plain + .md 路径 + body 里只有一个
 *     <pre>（浏览器渲染纯文本的标准结构）才动手。
 *
 *  2. 不能闪。浏览器已经把纯文本画出来了，再替换会闪一下。
 *     所以检测通过后立刻把 <html> 设成 visibility:hidden，
 *     等 DOM 和样式都就位再放出来。
 *
 *  3. 不能依赖页面 CSP。网站可以发 default-src 'none'，mermaid 插不进来。
 *     图表渲染因此走 background 的离屏文档，见 offscreen.js。
 */
(function () {
  'use strict';

  /* ------------------------------ 守卫 ------------------------------ */
  if (window.__mdpvMounted) return;
  window.__mdpvMounted = true;

  // 只接管最顶层文档，iframe 里的 .md 不碰（避免把嵌入的示例撑开）
  if (window.top !== window.self) return;

  const MD_PATH = /\.(md|markdown|mdown|mkd|mdx)$/i;
  const PREFS_KEY = 'prefs';
  const SCROLL_KEY = 'pageScroll';
  const SCROLL_MAX = 80;
  const FONT_MIN = 12;
  const FONT_MAX = 26;

  const docEl = document.documentElement;

  const kind = detectMarkdown();
  if (!kind) return;

  const rawText = readSource();
  if (rawText == null) return;

  // 先藏起来 —— 不然用户会看到「纯文本闪一下再变成渲染版」
  const prevVisibility = docEl.style.visibility;
  docEl.style.visibility = 'hidden';

  boot().catch((err) => {
    console.warn('[md-reader] 网页模式初始化失败，保留原始文本', err);
    docEl.style.visibility = prevVisibility || '';
  });

  /* ============================== 检测 ============================== */

  function safePathname() {
    try {
      return decodeURIComponent(location.pathname);
    } catch (e) {
      return location.pathname || '';
    }
  }

  /** 浏览器渲染纯文本时，body 下只有一个 <pre>；多了就说明不是纯文本页 */
  function rawPre() {
    const pre = document.querySelector('body > pre');
    if (!pre) return null;
    const others = Array.prototype.filter.call(
      document.body.children,
      (n) => n !== pre && n.tagName !== 'SCRIPT' && n.tagName !== 'STYLE'
    );
    return others.length === 0 ? pre : null;
  }

  function detectMarkdown() {
    const ct = String(document.contentType || '').toLowerCase();

    if (ct === 'text/markdown' || ct === 'text/x-markdown') return 'markdown';

    if (ct === 'text/plain' && MD_PATH.test(safePathname()) && rawPre()) return 'plaintext';

    return '';
  }

  function readSource() {
    const pre = rawPre();
    if (pre) return pre.textContent;
    if (document.body) return document.body.innerText;
    return null;
  }

  /* ============================== 启动 ============================== */

  async function boot() {
    const prefs = await loadPrefs();
    const theme = resolveTheme(prefs.theme);

    const dom = buildShell(prefs, theme);
    docEl.style.visibility = prevVisibility || '';

    // 首屏已经出来了，剩下的都不该挡着阅读
    later(() => {
      decorate();
      watchImages();
      bindEvents(dom);
      restoreScroll(dom);
      bindScrollMemory(dom);
      renderDiagrams(dom, false);
    });
  }

  /**
   * 保留原页面的一切非正文元素（title / meta），但把样式清掉 ——
   * 纯文本页本来没什么样式，清掉反而避免 --bg 之类变量被别处定义干扰。
   */
  function stripPageStyles() {
    document.querySelectorAll('head link[rel~="stylesheet"], head style').forEach((n) => n.remove());
    document.body.removeAttribute('class');
    document.body.removeAttribute('bgcolor');
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';
    docEl.style.overflow = 'hidden';
  }

  function buildShell(prefs, theme) {
    stripPageStyles();

    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);

    const root = document.createElement('div');
    root.id = 'mdpv-root';
    root.setAttribute('data-theme', theme);
    root.style.setProperty('--font-size', prefs.fontSize + 'px');
    root.style.setProperty('--content-w', prefs.contentWidth + 'px');

    root.innerHTML = [
      '<header class="mdpv-bar">',
      '  <span class="mdpv-name" id="mdpvName"></span>',
      '  <span class="mdpv-tag mdpv-hide-sm">Markdown</span>',
      '  <div class="mdpv-actions">',
      '    <button type="button" class="mdpv-btn" data-act="raw" aria-pressed="false"',
      '            title="切换 Markdown 原文（Ctrl+Shift+E）">原文</button>',
      '    <span class="mdpv-sep"></span>',
      '    <button type="button" class="mdpv-btn" data-act="fontMinus" title="缩小字号（Ctrl+-）">A−</button>',
      '    <button type="button" class="mdpv-btn" data-act="fontPlus" title="放大字号（Ctrl+=）">A+</button>',
      '    <span class="mdpv-sep"></span>',
      '    <button type="button" class="mdpv-btn" data-act="theme" title="切换明暗（Ctrl+Shift+L）"></button>',
      '    <button type="button" class="mdpv-btn" data-act="copy" title="复制 Markdown 原文（Ctrl+Shift+C）">',
      '      <svg class="ico" viewBox="0 0 16 16" aria-hidden="true">',
      '        <rect x="5.4" y="5.4" width="7.8" height="8.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.3"/>',
      '        <path d="M10.5 3.7v-.4c0-.7-.6-1.3-1.3-1.3H3.9c-.7 0-1.3.6-1.3 1.3v6.3c0 .7.6 1.3 1.3 1.3h.4"',
      '              fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
      '      </svg>',
      '      <span class="mdpv-hide-sm">复制</span>',
      '    </button>',
      '  </div>',
      '</header>',
      '<div class="mdpv-main" id="mdpvMain">',
      '  <article class="markdown" id="mdpvArticle"></article>',
      '  <pre class="mdpv-raw" id="mdpvRaw" hidden></pre>',
      '</div>',
      '<div class="mdpv-toast" id="mdpvToast" hidden></div>'
    ].join('\n');

    document.body.appendChild(root);

    const dom = {
      root: root,
      main: root.querySelector('#mdpvMain'),
      article: root.querySelector('#mdpvArticle'),
      raw: root.querySelector('#mdpvRaw'),
      toastEl: root.querySelector('#mdpvToast'),
      nameEl: root.querySelector('#mdpvName'),
      themeBtn: root.querySelector('[data-act="theme"]'),
      rawBtn: root.querySelector('[data-act="raw"]'),
      copyBtn: root.querySelector('[data-act="copy"]')
    };

    dom.nameEl.textContent = fileName();
    dom.nameEl.title = decodeURI(location.href);

    // 正文
    const res = MDReader.render(rawText);
    dom.article.innerHTML = res.html;
    if (!res.html || /^<p class="md-empty">/.test(res.html.trim())) {
      dom.article.innerHTML = '<p class="md-empty">（这份文件是空的）</p>';
    }
    dom.raw.textContent = rawText;

    paintThemeIcon(dom.themeBtn, theme);
    dom.state = { prefs: prefs, view: 'rendered', slugMap: null, diagramToken: 0, diagramsDone: false, diagramTheme: '' };

    // 偏好里记着「上次在看原文」
    if (prefs.pageView === 'raw') applyView(dom, 'raw', false);

    return dom;
  }

  /** 渲染后的一次性加工：标题 slug、代码块语言标签之类 */
  function decorate() { /* 目前只需标题 slug，在 bindEvents 里随点击惰性建表 */ }

  function buildSlugMap(article) {
    const map = new Map();
    const heads = article.querySelectorAll('h1,h2,h3,h4,h5,h6');
    Array.prototype.forEach.call(heads, (h) => {
      const span = h.querySelector('.md-h-text');
      const text = (span || h).textContent || '';
      const slug = slugify(text);
      if (!slug) return;
      if (!map.has(slug)) {
        map.set(slug, h);
        h.setAttribute('data-slug', slug);
      }
      // GitHub 对重复标题会加 -1 / -2 后缀，这里只保证第一个能跳
    });
    return map;
  }

  /* ============================== 偏好 ============================== */

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  async function loadPrefs() {
    let saved = {};
    try {
      const r = await chrome.storage.local.get(PREFS_KEY);
      saved = (r && r[PREFS_KEY]) || {};
    } catch (e) { /* 拿不到就用默认值 */ }

    const w = typeof saved.contentWidth === 'number'
      ? saved.contentWidth
      : parseInt(saved.contentWidth, 10);

    return {
      theme: ['auto', 'light', 'dark'].indexOf(saved.theme) !== -1 ? saved.theme : 'auto',
      fontSize: typeof saved.fontSize === 'number' ? clamp(saved.fontSize, FONT_MIN, FONT_MAX) : 16,
      contentWidth: w >= 480 && w <= 1600 ? w : 820,
      pageView: saved.pageView === 'raw' ? 'raw' : 'rendered'
    };
  }

  let prefsTimer = 0;
  function savePrefs(patch) {
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(async () => {
      try {
        // 合并写：这一层是「阅读器和网页模式共用的偏好」，别把别人的字段冲掉
        const r = await chrome.storage.local.get(PREFS_KEY);
        const merged = Object.assign({}, (r && r[PREFS_KEY]) || {}, patch);
        await chrome.storage.local.set({ [PREFS_KEY]: merged });
      } catch (e) { /* 存不下不影响阅读 */ }
    }, 250);
  }

  /* ============================== 交互 ============================== */

  function paintThemeIcon(btn, theme) {
    btn.innerHTML = theme === 'dark'
      ? '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M13.4 9.7A5.8 5.8 0 0 1 6.3 2.6a5.9 5.9 0 1 0 7.1 7.1z" fill="currentColor"/></svg>'
      : '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="3.1" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
        '<path d="M8 1.4v1.5M8 13.1v1.5M1.4 8h1.5M13.1 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1' +
        'M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
  }

  function applyTheme(dom, theme) {
    dom.root.setAttribute('data-theme', theme);
    paintThemeIcon(dom.themeBtn, theme);
    savePrefs({ theme: theme });
    if (dom.state.diagramsDone && dom.state.diagramTheme !== theme) {
      renderDiagrams(dom, true);   // 图表配色是写进 SVG 的，得按新主题重画
    }
  }

  function applyView(dom, view, remember) {
    dom.state.view = view;
    dom.article.hidden = view === 'raw';
    dom.raw.hidden = view !== 'raw';
    dom.rawBtn.classList.toggle('on', view === 'raw');
    dom.rawBtn.setAttribute('aria-pressed', String(view === 'raw'));
    if (remember) savePrefs({ pageView: view });
  }

  function setFont(dom, size) {
    const n = clamp(size, FONT_MIN, FONT_MAX);
    dom.state.prefs.fontSize = n;
    dom.root.style.setProperty('--font-size', n + 'px');
    savePrefs({ fontSize: n });
    return n;
  }

  let toastTimer = 0;
  function toast(dom, text, ms) {
    const el = dom.toastEl;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms || 1800);
  }

  async function writeClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) { /* 权限被拒 → 走老办法 */ }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  async function copySource(dom) {
    const ok = await writeClipboard(rawText);
    if (ok) {
      dom.copyBtn.classList.add('done');
      toast(dom, '已复制 Markdown 原文 · ' + rawText.length.toLocaleString() + ' 字符');
      setTimeout(() => dom.copyBtn.classList.remove('done'), 1500);
    } else {
      toast(dom, '复制失败，可以在「原文」视图里全选复制');
    }
  }

  function bindEvents(dom) {
    const { root, article, main } = dom;

    /* ---- 顶栏按钮 ---- */
    root.querySelector('.mdpv-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.getAttribute('data-act');

      if (act === 'raw') {
        applyView(dom, dom.state.view === 'raw' ? 'rendered' : 'raw', true);
        return;
      }
      if (act === 'fontPlus') {
        const n = setFont(dom, dom.state.prefs.fontSize + 1);
        toast(dom, '字号 ' + Math.round((n / 16) * 100) + '%', 900);
        return;
      }
      if (act === 'fontMinus') {
        const n = setFont(dom, dom.state.prefs.fontSize - 1);
        toast(dom, '字号 ' + Math.round((n / 16) * 100) + '%', 900);
        return;
      }
      if (act === 'theme') {
        const next = dom.root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(dom, next);
        toast(dom, next === 'dark' ? '深色' : '浅色', 900);
        return;
      }
      if (act === 'copy') copySource(dom);
    });

    /* ---- 正文里的代码复制 / 图表源码 / 锚点 ---- */
    article.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        const box = copyBtn.closest('.md-code-block, .md-diagram');
        const code = box && (box.querySelector('.md-diagram-src code') || box.querySelector('code'));
        if (code) {
          writeClipboard(code.textContent).then((ok) => {
            if (!ok) { toast(dom, '复制失败'); return; }
            copyBtn.classList.add('done');
            const label = copyBtn.textContent;
            copyBtn.textContent = '已复制';
            setTimeout(() => {
              copyBtn.textContent = label;
              copyBtn.classList.remove('done');
            }, 1400);
          });
        }
        return;
      }

      const srcToggle = e.target.closest('[data-diagram-src]');
      if (srcToggle) {
        const block = srcToggle.closest('.md-diagram');
        if (block) {
          const pre = block.querySelector('.md-diagram-src');
          const show = pre.hidden;
          pre.hidden = !show;
          srcToggle.setAttribute('aria-pressed', String(show));
          block.classList.toggle('show-src', show);
        }
        return;
      }

      const anchor = e.target.closest('a[href^="#"]');
      if (anchor) {
        const rawHash = anchor.getAttribute('href').slice(1);
        if (!rawHash) return;
        let id = rawHash;
        try { id = decodeURIComponent(rawHash); } catch (err) { /* 保留原样 */ }

        let target = document.getElementById(id);
        if (!target) {
          if (!dom.state.slugMap) dom.state.slugMap = buildSlugMap(article);
          target = dom.state.slugMap.get(slugify(id)) || null;
        }
        if (!target) return;

        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        try { history.replaceState(null, '', '#' + rawHash); } catch (err) { /* 无所谓 */ }
      }
    });

    /* ---- 快捷键 ---- */
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      if (e.shiftKey && (e.key === 'L' || e.key === 'l')) {
        e.preventDefault();
        const next = dom.root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(dom, next);
        toast(dom, next === 'dark' ? '深色' : '浅色', 900);
        return;
      }
      if (e.shiftKey && (e.key === 'C' || e.key === 'c')) {
        e.preventDefault();
        copySource(dom);
        return;
      }
      if (e.shiftKey && (e.key === 'E' || e.key === 'e')) {
        e.preventDefault();
        applyView(dom, dom.state.view === 'raw' ? 'rendered' : 'raw', true);
        return;
      }
      if (!e.shiftKey && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setFont(dom, dom.state.prefs.fontSize + 1);
        return;
      }
      if (!e.shiftKey && e.key === '-') {
        e.preventDefault();
        setFont(dom, dom.state.prefs.fontSize - 1);
        return;
      }
    });

    /* ---- 跟随系统主题 ---- */
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => {
      if (dom.state.prefs.theme !== 'auto') return;
      const t = resolveTheme('auto');
      if (dom.root.getAttribute('data-theme') !== t) applyTheme(dom, t);
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onScheme);
    else if (typeof mq.addListener === 'function') mq.addListener(onScheme);
  }

  /* ============================== 图片 ============================== */

  function markBroken(img, src) {
    const span = document.createElement('span');
    span.className = 'md-img-broken';
    span.textContent = '图片未找到：' + (src || '');
    if (img.parentNode) img.parentNode.replaceChild(span, img);
  }

  function watchImages() {
    const imgs = document.querySelectorAll('#mdpvArticle img.md-img');
    Array.prototype.forEach.call(imgs, (img) => {
      img.addEventListener('error', () => markBroken(img, img.getAttribute('src')), { once: true });
      // 命中缓存时 error 不会再触发，这里补一次判断
      if (img.complete && img.naturalWidth === 0) markBroken(img, img.getAttribute('src'));
    });
  }

  /* ============================== 图表 ============================== */

  function diagramSource(block) {
    try {
      return MDReader.b64decode(block.getAttribute('data-src') || '');
    } catch (e) {
      return '';
    }
  }

  function fillDiagram(block, svg) {
    const host = block.querySelector('[data-diagram-body]');
    if (!host) return;
    host.innerHTML = svg;
    block.classList.remove('error');
    block.classList.add('ok');
    MDPMermaid.fit(host);
  }

  function diagramFail(block, title, detail) {
    const host = block.querySelector('[data-diagram-body]');
    if (host) {
      host.innerHTML = '<div class="md-diagram-error"><b>' + MDReader.escapeHtml(title) + '</b>' +
        '<span>' + MDReader.escapeHtml(detail || '') + '</span>' +
        '<em>图表源码已展开在下方。</em></div>';
    }
    const pre = block.querySelector('.md-diagram-src');
    if (pre) pre.hidden = false;
    block.classList.remove('ok');
    block.classList.add('error', 'show-src');
  }

  async function renderDiagrams(dom, force) {
    const blocks = Array.prototype.slice.call(
      dom.article.querySelectorAll('.md-diagram[data-diagram="mermaid"]')
    );
    if (!blocks.length) return;

    const theme = dom.root.getAttribute('data-theme');
    const pending = blocks.filter((b) => force || !b.classList.contains('ok'));
    if (!pending.length) { dom.state.diagramsDone = true; dom.state.diagramTheme = theme; return; }

    const token = ++dom.state.diagramToken;
    const items = pending.map((b, i) => ({ id: 'b' + i, code: diagramSource(b) }));

    let res = null;
    try {
      res = await chrome.runtime.sendMessage({
        type: 'mdpv:mermaid',
        items: items,
        theme: theme,
        fontFamily: getComputedStyle(dom.root).fontFamily
      });
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : String(err) };
    }

    // 期间用户又切了主题 / 关了标签页，这批结果作废
    if (token !== dom.state.diagramToken) return;

    if (!res || !res.ok) {
      const why = (res && res.error) || '图表渲染通道不可用';
      pending.forEach((b) => {
        if (b.isConnected) diagramFail(b, '暂时没法渲染图表', why);
      });
      dom.state.diagramsDone = false;
      return;
    }

    const byId = new Map();
    (res.results || []).forEach((r) => byId.set(r.id, r));

    pending.forEach((block, i) => {
      if (!block.isConnected) return;
      const r = byId.get('b' + i);
      if (!r) { diagramFail(block, '图表渲染失败', '没有拿到结果'); return; }
      if (r.ok) fillDiagram(block, r.svg);
      else diagramFail(block, '图表渲染失败', MDPMermaid.humanizeError(r.error));
    });

    dom.state.diagramsDone = true;
    dom.state.diagramTheme = theme;
  }

  /* ============================== 阅读位置 ============================== */

  function normalizeUrl() {
    return (location.href || '').split('#')[0];
  }

  async function restoreScroll(dom) {
    try {
      const r = await chrome.storage.local.get(SCROLL_KEY);
      const all = (r && r[SCROLL_KEY]) || {};
      const rec = all[normalizeUrl()];
      if (rec && rec.top > 40) dom.main.scrollTop = rec.top;
    } catch (e) { /* 无所谓 */ }
  }

  function bindScrollMemory(dom) {
    let timer = 0;
    const save = () => {
      const top = Math.round(dom.main.scrollTop);
      const key = normalizeUrl();
      chrome.storage.local.get(SCROLL_KEY).then((r) => {
        const all = (r && r[SCROLL_KEY]) || {};
        all[key] = { top: top, at: Date.now() };
        const keys = Object.keys(all);
        if (keys.length > SCROLL_MAX) {
          keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
          keys.slice(0, keys.length - SCROLL_MAX).forEach((k) => { delete all[k]; });
        }
        return chrome.storage.local.set({ [SCROLL_KEY]: all });
      }).catch(() => {});
    };

    dom.main.addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(save, 500);
    }, { passive: true });

    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) save();
    });
  }

  /* ============================== 小工具 ============================== */

  function fileName() {
    try {
      const p = decodeURIComponent(location.pathname);
      const n = p.split('/').filter(Boolean).pop();
      if (n) return n;
    } catch (e) { /* 落到下面 */ }
    return location.hostname || 'Markdown';
  }

  /** GitHub 风格的标题锚点：小写、去标点、空白转连字符；中文原样保留 */
  function slugify(text) {
    return String(text == null ? '' : text)
      .trim()
      .toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[!-,./:-@\[-^`{-~]/g, '')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function later(fn) {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => setTimeout(fn, 0));
    } else {
      setTimeout(fn, 0);
    }
  }
})();
