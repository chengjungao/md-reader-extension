/**
 * 拾光 Markdown 阅读器 —— 主逻辑
 * ------------------------------------------------------------------
 * 三条主线：
 *  1) 打开：目录选择 / 文件选择 / 拖放，统一归一成 root 树
 *  2) 记忆：FileSystemHandle + 文本快照都进 IndexedDB，重开即续读
 *  3) 阅读：渲染 / 大纲 / 搜索 / 主题 / 字号 / 宽度 / 滚动位置
 */
(function () {
  'use strict';

  /* ============================== DOM ============================== */
  const $ = (id) => document.getElementById(id);

  const dom = {
    layout: $('layout'),
    tree: $('tree'),
    treeWrap: $('treeWrap'),
    rootName: $('rootName'),
    fileCount: $('fileCount'),
    statusText: $('statusText'),
    article: $('article'),
    articleWrap: $('articleWrap'),
    welcome: $('welcome'),
    docHead: $('docHead'),
    docPath: $('docPath'),
    docMeta: $('docMeta'),
    tocList: $('tocList'),
    searchInput: $('searchInput'),
    searchClear: $('btnSearchClear'),
    searchPanel: $('searchPanel'),
    spBody: $('spBody'),
    spTitle: $('spTitle'),
    banner: $('permBanner'),
    permText: $('permText'),
    fileBanner: $('fileBanner'),
    btnFileAccess: $('btnFileAccess'),
    btnFileDismiss: $('btnFileDismiss'),
    toast: $('toast'),
    dropHint: $('dropHint'),
    zoomLabel: $('zoomLabel'),
    btnTheme: $('btnTheme'),
    btnSidebar: $('btnSidebar'),
    btnToc: $('btnToc'),
    btnWidth: $('btnWidth'),
    btnRefresh: $('btnRefresh'),
    btnCopySource: $('btnCopySource'),
    filePicker: $('filePicker'),
    themeIcon: $('themeIcon'),
  };

  /* ============================== 常量 ============================== */
  const MD_RE = /\.(md|markdown|mdx|txt)$/i;
  const MAX_FILES = 3000;
  const MAX_CACHE_BYTES = 4 * 1024 * 1024;   // 超过这个体积只记条目、不写内容快照
  const MAX_READ_BYTES = 24 * 1024 * 1024;   // 单次打开允许读写的上限
  const CONCURRENCY = 8;

  const IGNORE_DIRS = new Set([
    'node_modules', '.git', '.svn', '.hg', '.idea', '.vscode', '.vs', '.cache',
    'dist', 'build', 'out', 'target', 'vendor', '__pycache__', 'coverage',
    '.venv', 'venv', 'env', '.next', '.nuxt', '.svelte-kit', '.gradle',
    '.pytest_cache', '.mypy_cache', 'bower_components', '.terraform'
  ]);

  const WIDTHS = [
    { w: 720, name: '窄' },
    { w: 880, name: '标准' },
    { w: 1080, name: '宽' },
    { w: '100%', name: '全宽' }
  ];

  const THEME_NAMES = { auto: '跟随系统', light: '浅色', dark: '深色' };

  const esc = (s) => MDReader.escapeHtml(s == null ? '' : s);

  /* ============================== 状态 ============================== */
  const state = {
    prefs: { theme: 'auto', fontSize: 16, contentWidth: 880, sidebar: true, toc: true },
    source: null,          // 'dir' | 'files'
    rootName: '',
    rootHandle: null,
    fileHandles: [],
    tree: null,
    fileMap: new Map(),    // path -> node
    textMap: new Map(),    // path -> markdown 原文
    currentPath: null,
    headings: [],
    expanded: new Set(),
    scrollMap: new Map(),
    activeQuery: '',
    results: [],
    selIndex: -1,
    objectUrls: [],
    scanning: false
  };

  /* ============================== 小工具 ============================== */
  let toastTimer = null;
  function toast(msg, ms) {
    dom.toast.textContent = msg;
    dom.toast.hidden = false;
    requestAnimationFrame(() => dom.toast.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toast.classList.remove('show');
      setTimeout(() => { dom.toast.hidden = true; }, 200);
    }, ms || 2600);
  }

  function setStatus(text) {
    dom.statusText.textContent = text;
  }

  const nextTick = () => new Promise((r) => setTimeout(r, 0));

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function cmpName(a, b) {
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  }

  /** 拼接并规范化相对路径，越界（../../ 跑出根）返回 null */
  function joinPath(baseDir, rel) {
    if (!rel) return null;
    let p = String(rel).trim();
    if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:/.test(p)) return null; // http: data: 等
    if (p.charAt(0) === '/') p = p.slice(1);
    try { p = decodeURIComponent(p); } catch (e) { /* 保留原样 */ }
    const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
    const segs = p.split('/');
    for (const segRaw of segs) {
      const seg = segRaw.trim();
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (!parts.length) return null;
        parts.pop();
        continue;
      }
      parts.push(seg);
    }
    return parts.join('/');
  }

  const dirOf = (p) => (p && p.indexOf('/') !== -1 ? p.slice(0, p.lastIndexOf('/')) : '');

  /* ============================== 偏好 ============================== */
  function effectiveTheme() {
    const m = state.prefs.theme;
    if (m === 'light' || m === 'dark') return m;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyPrefs() {
    const p = state.prefs;

    document.documentElement.setAttribute('data-theme', effectiveTheme());
    document.documentElement.style.setProperty('--font-size', p.fontSize + 'px');
    document.documentElement.style.setProperty(
      '--content-w', typeof p.contentWidth === 'number' ? p.contentWidth + 'px' : p.contentWidth
    );
    dom.zoomLabel.textContent = Math.round((p.fontSize / 16) * 100) + '%';

    dom.layout.classList.toggle('hide-sidebar', !p.sidebar);
    dom.layout.classList.toggle('hide-toc', !p.toc);
    dom.btnSidebar.classList.toggle('on', !!p.sidebar);
    dom.btnToc.classList.toggle('on', !!p.toc);

    const found = WIDTHS.findIndex((x) => x.w === p.contentWidth);
    dom.btnWidth.title = '正文宽度：' + (found >= 0 ? WIDTHS[found].name : '标准');
    dom.btnTheme.title = '主题：' + THEME_NAMES[p.theme] +
      ' · 点击切换明暗，Shift+点击回到跟随系统（Ctrl+Shift+L）';
    dom.btnTheme.classList.toggle('on', p.theme !== 'auto');

    // 主题图标：auto 半填充 / light 空心圆+射线 / dark 实心
    dom.themeIcon.innerHTML = p.theme === 'light'
      ? '<circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M12.8 3.2l-1.1 1.1M4.3 11.7l-1.1 1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>'
      : p.theme === 'dark'
        ? '<path d="M13.4 9.6A5.7 5.7 0 0 1 6.4 2.6a5.9 5.9 0 1 0 7 7z" fill="currentColor"/>'
        : '<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 2.4a5.6 5.6 0 0 0 0 11.2z" fill="currentColor"/>';

    // 明暗变了要重画 Mermaid（图表配色是渲染时烤进 SVG 的）
    refreshDiagramTheme();
  }

  let prefsTimer = null;
  function savePrefs() {
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => {
      Store.set('prefs', state.prefs).catch(() => {});
    }, 300);
  }

  async function loadPrefs() {
    try {
      const saved = await Store.get('prefs');
      if (saved && typeof saved === 'object') {
        Object.assign(state.prefs, saved);
      }
    } catch (e) {
      console.warn('[md-reader] 读取偏好失败', e);
    }
    if (typeof state.prefs.fontSize !== 'number' || state.prefs.fontSize < 12) state.prefs.fontSize = 16;
  }

  /* ============================== 树 ============================== */
  const SVG = {
    chevron: '<svg viewBox="0 0 12 12" width="12" height="12"><path d="M4.2 2.4L8 6l-3.8 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    folder: '<svg viewBox="0 0 16 16" class="n-ico"><path d="M1.6 4.1c0-.5.4-.9.9-.9h3l1.3 1.5h5.7c.5 0 .9.4.9.9v6.3c0 .5-.4.9-.9.9H2.5c-.5 0-.9-.4-.9-.9z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
    file: '<svg viewBox="0 0 16 16" class="n-ico"><path d="M3.6 1.9h5.2l3.6 3.6v8.6H3.6z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M8.6 2v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>'
  };

  function nodeHtml(node, depth) {
    const pathAttr = esc(node.path);
    const titleAttr = esc(node.path || node.name);

    if (node.kind === 'dir') {
      const open = state.expanded.has(node.path);
      let html = `<div class="node dir${open ? ' open' : ''}" data-kind="dir" data-path="${pathAttr}" style="--d:${depth}" title="${titleAttr}">` +
        `<span class="twisty">${SVG.chevron}</span>${SVG.folder}` +
        `<span class="label">${esc(node.name)}</span></div>`;
      if (open) {
        html += node.children.map((c) => nodeHtml(c, depth + 1)).join('');
      }
      return html;
    }

    const active = state.currentPath === node.path ? ' active' : '';
    return `<div class="node file${active}" data-kind="file" data-path="${pathAttr}" style="--d:${depth}" title="${titleAttr}">` +
      `${SVG.file}<span class="label">${esc(node.name)}</span></div>`;
  }

  function renderTree() {
    if (!state.tree) {
      dom.tree.innerHTML = '<div class="tree-empty">还没有打开任何目录。<br>点左上角「打开文件夹」，或把文件夹拖进窗口。</div>';
      dom.rootName.textContent = '未打开目录';
      dom.fileCount.textContent = '';
      return;
    }
    const children = state.tree.children || [];
    dom.tree.innerHTML = children.length
      ? children.map((c) => nodeHtml(c, 0)).join('')
      : '<div class="tree-empty">这个目录里没有 Markdown 文件。</div>';
    dom.rootName.textContent = state.rootName || '目录';
    dom.rootName.title = state.rootName || '';
    dom.fileCount.textContent = state.fileMap.size + ' 篇';
  }

  function updateTreeActive() {
    const nodes = dom.tree.querySelectorAll('.node.file');
    nodes.forEach((n) => {
      n.classList.toggle('active', n.dataset.path === state.currentPath);
    });
    const active = dom.tree.querySelector('.node.file.active');
    if (active) {
      const wrap = dom.treeWrap;
      const top = active.offsetTop;
      const h = active.offsetHeight;
      if (top < wrap.scrollTop + 40 || top + h > wrap.scrollTop + wrap.clientHeight - 20) {
        wrap.scrollTop = Math.max(0, top - wrap.clientHeight / 2);
      }
    }
  }

  /* ============================== 扫描 ============================== */
  async function scanDirectory(rootHandle, onProgress) {
    const fileMap = new Map();
    const textMap = new Map();
    const records = [];
    let count = 0;
    let truncated = false;
    let readErrors = 0;

    async function walk(dirHandle, path) {
      const dirs = [];
      const files = [];

      for await (const entry of dirHandle.values()) {
        if (entry.kind === 'directory') {
          if (IGNORE_DIRS.has(entry.name.toLowerCase())) continue;
          if (entry.name.charAt(0) === '.' && entry.name !== '.') {
            // 隐藏目录里也可能有笔记，但默认跳过，避免 .obsidian 之类噪声
            continue;
          }
          dirs.push(entry);
        } else if (entry.kind === 'file' && MD_RE.test(entry.name)) {
          files.push(entry);
        }
      }

      dirs.sort(cmpName);
      files.sort(cmpName);

      const children = [];

      for (const d of dirs) {
        if (count >= MAX_FILES) { truncated = true; break; }
        const sub = await walk(d, path + d.name + '/');
        if (sub.children.length) children.push(sub);
      }

      // 并发读取文本，兼顾速度与内存
      const queue = files.slice();
      const batch = [];

      async function worker() {
        while (queue.length) {
          if (count >= MAX_FILES) { truncated = true; return; }
          const fh = queue.shift();
          const node = { kind: 'file', name: fh.name, path: path + fh.name, size: 0, mtime: 0 };
          try {
            const file = await fh.getFile();
            node.size = file.size;
            node.mtime = file.lastModified;
            if (file.size <= MAX_CACHE_BYTES) {
              const text = await file.text();
              textMap.set(node.path, text);
              records.push({ path: node.path, text: text, size: file.size, mtime: file.lastModified });
            }
          } catch (err) {
            readErrors++;
          }
          fileMap.set(node.path, node);
          batch.push(node);
          count++;
          if (count % 20 === 0 && onProgress) onProgress(count);
        }
      }

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length || 1) }, worker));

      // 保持与磁盘一致的排序（并发读出顺序是乱的）
      batch.sort(cmpName);
      children.push.apply(children, batch);
      return { kind: 'dir', name: dirHandle.name, path: path, children: children };
    }

    const tree = await walk(rootHandle, '');
    return { tree, fileMap, textMap, records, truncated, readErrors, count };
  }

  async function persistRecords(records) {
    // 分批写，避免单个大事务把 UI 拖住
    const CHUNK = 200;
    for (let i = 0; i < records.length; i += CHUNK) {
      await Store.putFiles(records.slice(i, i + CHUNK));
    }
  }

  function serializeTree(node) {
    if (!node) return null;
    return {
      kind: node.kind,
      name: node.name,
      path: node.path,
      size: node.size,
      mtime: node.mtime,
      children: node.children ? node.children.map(serializeTree) : undefined
    };
  }

  function rebuildFromSnapshot(node, fileMap) {
    if (!node) return null;
    if (node.kind === 'file') {
      const n = { kind: 'file', name: node.name, path: node.path, size: node.size, mtime: node.mtime };
      fileMap.set(n.path, n);
      return n;
    }
    return {
      kind: 'dir',
      name: node.name,
      path: node.path,
      children: (node.children || []).map((c) => rebuildFromSnapshot(c, fileMap)).filter(Boolean)
    };
  }

  /* ============================== 工作区 ============================== */
  async function saveWorkspace(lastPath) {
    try {
      // 阅读位置只保留最近 400 条，避免元数据无限膨胀
      const scrolls = {};
      let n = 0;
      for (const entry of state.scrollMap) {
        if (n++ >= 400) break;
        scrolls[entry[0]] = Math.round(entry[1]);
      }
      const payload = {
        source: state.source,
        rootName: state.rootName,
        handle: state.rootHandle || null,
        handles: state.source === 'files' ? state.fileHandles : null,
        tree: serializeTree(state.tree),
        expanded: Array.from(state.expanded),
        scrolls: scrolls,
        lastPath: lastPath !== undefined ? lastPath : state.currentPath,
        savedAt: Date.now()
      };
      await Store.saveWorkspace(payload);
    } catch (e) {
      console.warn('[md-reader] 保存工作区失败', e);
    }
  }

  function applyScanResult(result) {
    state.tree = result.tree;
    state.fileMap = result.fileMap;
    state.textMap = result.textMap;

    // 默认展开第一层目录（仅当用户还没展开任何目录时）
    if (!state.expanded.size) {
      (result.tree.children || []).forEach((c) => {
        if (c.kind === 'dir') state.expanded.add(c.path);
      });
    }
    renderTree();
  }

  async function loadFromDirHandle(handle) {
    state.source = 'dir';
    state.rootHandle = handle;
    state.fileHandles = [];
    state.rootName = handle.name;
    state.expanded = new Set();
    state.scanning = true;
    setStatus('正在扫描…');
    renderTree();

    try {
      const result = await scanDirectory(handle, (n) => setStatus(`已读取 ${n} 个文件…`));
      applyScanResult(result);
      await Store.clearFiles();
      await persistRecords(result.records);
      await saveWorkspace(null);

      const notes = [];
      notes.push(`${result.count} 篇`);
      if (result.truncated) notes.push(`超出 ${MAX_FILES} 篇上限，已截断`);
      if (result.readErrors) notes.push(`${result.readErrors} 篇读取失败`);
      setStatus(notes.join(' · '));

      const first = findFirstFile(state.tree);
      if (first) await openDocument(first.path);
      else {
        dom.welcome.hidden = false;
        dom.docHead.hidden = true;
        dom.article.innerHTML = '';
        dom.tocList.innerHTML = '<div class="toc-empty">当前文档没有标题。</div>';
      }
      hideBanner();
    } catch (err) {
      console.error(err);
      toast('扫描失败：' + (err && err.message ? err.message : err));
      setStatus('扫描失败');
    } finally {
      state.scanning = false;
    }
  }

  async function loadFromFileHandles(handles) {
    state.source = 'files';
    state.rootHandle = null;
    state.fileHandles = handles.slice();
    state.expanded = new Set();
    state.scanning = true;
    setStatus('正在读取文件…');

    const fileMap = new Map();
    const textMap = new Map();
    const records = [];
    const children = [];
    const used = new Set();

    for (const h of handles) {
      if (!h || h.kind !== 'file') continue;
      if (!MD_RE.test(h.name)) continue;
      let path = h.name;
      let i = 2;
      while (used.has(path)) {
        path = h.name.replace(/(\.[^.]+)$/, '') + ' (' + i + ')' + (h.name.match(/(\.[^.]+)$/) || [''])[0];
        i++;
      }
      used.add(path);

      const node = { kind: 'file', name: h.name, path: path, size: 0, mtime: 0 };
      try {
        const file = await h.getFile();
        node.size = file.size;
        node.mtime = file.lastModified;
        if (file.size <= MAX_CACHE_BYTES) {
          const text = await file.text();
          textMap.set(path, text);
          records.push({ path: path, text: text, size: file.size, mtime: file.lastModified });
        }
      } catch (e) { /* 忽略单个失败 */ }
      fileMap.set(path, node);
      children.push(node);
    }

    children.sort(cmpName);
    state.rootName = children.length === 1 ? children[0].name : `${children.length} 个文件`;
    state.tree = { kind: 'dir', name: state.rootName, path: '', children: children };
    state.fileMap = fileMap;
    state.textMap = textMap;

    renderTree();
    try {
      await Store.clearFiles();
      await persistRecords(records);
      await saveWorkspace(children.length ? children[0].path : null);
    } catch (e) { console.warn(e); }

    setStatus(`${children.length} 篇`);
    state.scanning = false;

    if (children.length) await openDocument(children[0].path);
    else toast('选中的文件里没有 Markdown');
  }

  function findFirstFile(node) {
    if (!node) return null;
    if (node.kind === 'file') return node;
    for (const c of node.children || []) {
      const f = findFirstFile(c);
      if (f) return f;
    }
    return null;
  }

  /* ============================== 打开文档 ============================== */
  function revokeObjectUrls() {
    state.objectUrls.forEach((u) => URL.revokeObjectURL(u));
    state.objectUrls = [];
  }

  function saveScroll() {
    if (!state.currentPath) return;
    state.scrollMap.set(state.currentPath, dom.articleWrap.scrollTop);
  }

  async function readTextFromDisk(path) {
    if (!state.rootHandle) return null;
    try {
      const file = await Store.readFileByPath(state.rootHandle, path);
      if (!file) return null;
      if (file.size > MAX_READ_BYTES) return null;
      return await file.text();
    } catch (e) {
      return null;
    }
  }

  async function openDocument(path, options) {
    const opts = options || {};
    const node = state.fileMap.get(path);
    if (!node) { toast('文件不存在：' + path); return; }

    if (!opts.keepScroll && state.currentPath && state.currentPath !== path) saveScroll();

    let text = state.textMap.get(path);
    if (text == null) {
      text = await readTextFromDisk(path);
      if (text == null) {
        toast('读取失败：没有文件权限，或文件超过 ' + fmtSize(MAX_READ_BYTES));
        return;
      }
      state.textMap.set(path, text);
      Store.putFile({ path: path, text: text, size: node.size, mtime: node.mtime }).catch(() => {});
    }

    revokeObjectUrls();

    state.currentPath = path;
    const rendered = MDReader.render(text);
    dom.article.innerHTML = rendered.html;
    state.headings = rendered.headings;

    dom.welcome.hidden = true;
    dom.docHead.hidden = false;
    dom.docPath.textContent = path;
    dom.docPath.title = path;
    dom.btnCopySource.disabled = false;

    // 字数按「渲染后可见文本」算，避免把 markdown 标记也算进去
    const chars = (dom.article.textContent || '').replace(/\s/g, '').length;
    dom.docMeta.textContent = [
      chars >= 1000 ? Math.round(chars / 1000) + 'k 字' : chars + ' 字',
      fmtSize(node.size),
      node.mtime ? fmtTime(node.mtime) : ''
    ].filter(Boolean).join(' · ');

    buildToc();
    observeHeadings();

    // 滚动位置：优先本会话记忆
    if (!opts.keepScroll) {
      const remembered = state.scrollMap.has(path) ? state.scrollMap.get(path) : 0;
      dom.articleWrap.scrollTop = remembered;
    }

    updateTreeActive();

    // 图片是相对路径的话，从磁盘读出来转 blob URL
    resolveImages();

    // Mermaid 图表异步补渲染（不阻塞正文出现）
    renderDiagrams();

    if (opts.markQuery && state.activeQuery) markQuery(state.activeQuery);

    saveWorkspace(path);
    document.title = node.name + ' · 拾光 Markdown 阅读器';
  }

  async function resolveImages() {
    const imgs = dom.article.querySelectorAll('img.md-img');
    if (!imgs.length) return;

    const baseDir = dirOf(state.currentPath);
    const perm = state.rootHandle ? await Store.permState(state.rootHandle) : 'denied';

    if (perm !== 'granted') {
      // 没有磁盘权限时，相对路径图片读不到，直接换成占位提示
      imgs.forEach((img) => {
        const raw = img.getAttribute('src') || '';
        if (!/^(https?:|blob:|data:)/i.test(raw)) markBroken(img, raw);
      });
      return;
    }

    for (const img of imgs) {
      const raw = img.getAttribute('src') || '';
      if (/^(https?:|blob:|data:)/i.test(raw)) continue;
      const target = joinPath(baseDir, raw);
      if (!target) { markBroken(img, raw); continue; }
      const file = await Store.readFileByPath(state.rootHandle, target);
      if (!file) { markBroken(img, raw); continue; }
      const url = URL.createObjectURL(file);
      state.objectUrls.push(url);
      img.src = url;
      img.addEventListener('error', () => markBroken(img, raw), { once: true });
    }
  }

  function markBroken(img, raw) {
    const span = document.createElement('span');
    span.className = 'md-img-broken';
    span.textContent = '图片未找到：' + raw;
    if (img.parentNode) img.parentNode.replaceChild(span, img);
  }

  /* ============================ Mermaid 图表 ============================ */
  // 渲染器只吐占位容器，真正的 SVG 在这里按需加载 mermaid 后异步补上。
  // 好处：不开文档、文档里没图时，那 3.5MB 一点都不会加载。
  const MERMAID_SRC = '../vendor/mermaid.min.js';
  let mermaidLoading = null;
  let mermaidLoaded = false;
  let diagramTheme = '';      // 当前 SVG 是按哪套配色画的
  let diagramSeq = 0;

  function ensureMermaid() {
    if (window.mermaid) {
      mermaidLoaded = true;
      return Promise.resolve(window.mermaid);
    }
    if (mermaidLoading) return mermaidLoading;

    mermaidLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = MERMAID_SRC;
      s.async = true;
      s.onload = () => {
        if (!window.mermaid) { reject(new Error('脚本已加载，但没有导出 mermaid')); return; }
        mermaidLoaded = true;
        resolve(window.mermaid);
      };
      s.onerror = () => reject(new Error('找不到 ' + MERMAID_SRC));
      document.head.appendChild(s);
    }).catch((err) => {
      mermaidLoading = null;   // 允许下次重试
      throw err;
    });

    return mermaidLoading;
  }

  function currentDiagramTheme() {
    return effectiveTheme() === 'dark' ? 'dark' : 'light';
  }

  function initMermaid() {
    const dark = currentDiagramTheme() === 'dark';
    const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';
    // 配色与选项放在 mermaid-setup.js，和网页模式的离屏渲染器共用一份
    window.mermaid.initialize(MDPMermaid.config(dark, fontFamily));
    diagramTheme = dark ? 'dark' : 'light';
  }

  function diagramSource(block) {
    try {
      return MDReader.b64decode(block.getAttribute('data-src') || '');
    } catch (e) {
      return '';
    }
  }

  /** 把 mermaid 的英文异常翻成一句能看懂的话（实现在 mermaid-setup.js） */
  function humanizeDiagramError(msg) {
    return MDPMermaid.humanizeError(msg);
  }

  function diagramError(block, msg) {
    block.classList.remove('ok');
    block.classList.add('error');
    const host = block.querySelector('[data-diagram-body]');
    if (host) {
      const text = humanizeDiagramError(msg);
      host.innerHTML = '<div class="md-diagram-error">' +
        '<b>图表渲染失败</b>' +
        '<span title="' + esc(text) + '">' + esc(text) + '</span>' +
        '<em>原始源码已展开在下方，改好语法重新打开这篇文档即可。</em>' +
        '</div>';
    }
    const pre = block.querySelector('.md-diagram-src');
    if (pre) pre.hidden = false;
  }

  /** mermaid 渲染失败时可能在 body 里留下残余节点，顺手清掉 */
  function cleanupMermaidArtifacts(id) {
    [id, 'd' + id].forEach((x) => {
      const n = document.getElementById(x);
      if (n && !dom.article.contains(n)) n.remove();
    });
    document.querySelectorAll('body > svg[id^="mmd-"], body > svg[id^="dmmd-"]').forEach((n) => n.remove());
  }

  function fitDiagram(host) {
    MDPMermaid.fit(host);
  }

  async function renderDiagrams(force) {
    const blocks = Array.from(dom.article.querySelectorAll('.md-diagram[data-diagram="mermaid"]'));
    if (!blocks.length) return;

    let mermaid;
    try {
      mermaid = await ensureMermaid();
    } catch (err) {
      blocks.forEach((b) => { if (b.isConnected) diagramError(b, err.message); });
      return;
    }

    if (diagramTheme !== currentDiagramTheme()) initMermaid();

    for (const block of blocks) {
      if (!block.isConnected) continue;
      if (!force && block.classList.contains('ok')) continue;

      const code = diagramSource(block);
      if (!code.trim()) { diagramError(block, '图表源码为空'); continue; }

      const host = block.querySelector('[data-diagram-body]');
      if (!host) continue;
      const id = 'mmd-' + (++diagramSeq);

      try {
        const out = await mermaid.render(id, code);
        cleanupMermaidArtifacts(id);
        if (!block.isConnected) continue;   // 渲染期间切走了文档
        host.innerHTML = out.svg;
        block.classList.remove('error');
        block.classList.add('ok');
        fitDiagram(host);
        if (typeof out.bindFunctions === 'function') {
          try { out.bindFunctions(host); } catch (e) { /* 不影响阅读 */ }
        }
        const pre = block.querySelector('.md-diagram-src');
        if (pre) pre.hidden = !block.classList.contains('show-src');
      } catch (err) {
        console.warn('[md-reader] Mermaid 渲染失败', err);
        cleanupMermaidArtifacts(id);
        if (block.isConnected) diagramError(block, err && err.message ? err.message : String(err));
      }
    }
  }

  /** 主题切换后按新配色重画（只有真的加载过图表库才需要） */
  function refreshDiagramTheme() {
    if (!mermaidLoaded) return;
    if (diagramTheme === currentDiagramTheme()) return;
    initMermaid();
    renderDiagrams(true);
  }

  /* ============================== 剪贴板 ============================== */
  async function writeClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (e) { /* 权限被拒 → 走老办法 */ }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-2000px;left:-2000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (!ok) throw new Error('浏览器拒绝了剪贴板写入');
  }

  /** 一键复制当前文档的 Markdown 原文（含 front matter，不做任何加工） */
  async function copyMarkdownSource() {
    const path = state.currentPath;
    if (!path) { toast('还没有打开文档'); return; }

    let text = state.textMap.get(path);
    if (text == null) text = await readTextFromDisk(path);
    if (text == null) { toast('拿不到原文：没有文件权限或文件过大'); return; }

    try {
      await writeClipboard(text);
      const chars = text.length;
      toast('已复制 Markdown 原文 · ' + (chars >= 1000 ? (chars / 1000).toFixed(1) + 'k' : chars) + ' 字符', 1800);
    } catch (err) {
      toast('复制失败：' + (err.message || err));
    }
  }

  /* ============================== 大纲 ============================== */
  function buildToc() {
    const list = dom.tocList;
    if (!state.headings.length) {
      list.innerHTML = '<div class="toc-empty">当前文档没有标题。</div>';
      return;
    }
    list.innerHTML = state.headings.map((h) =>
      `<a class="toc-item" data-id="${h.id}" style="--lv:${Math.max(0, h.level - 1)}" title="${esc(h.text)}">${esc(h.text)}</a>`
    ).join('');
  }

  let tocObserver = null;
  let headingEls = [];

  function observeHeadings() {
    headingEls = state.headings
      .map((h) => ({ id: h.id, el: document.getElementById(h.id) }))
      .filter((x) => x.el);
  }

  let activeTocId = '';
  function updateActiveHeading() {
    if (!headingEls.length) return;
    const wrapTop = dom.articleWrap.getBoundingClientRect().top;
    let current = headingEls[0].id;
    for (const item of headingEls) {
      const top = item.el.getBoundingClientRect().top - wrapTop;
      if (top <= 80) current = item.id;
      else break;
    }
    if (current === activeTocId) return;
    activeTocId = current;
    dom.tocList.querySelectorAll('.toc-item').forEach((a) => {
      const on = a.dataset.id === current;
      a.classList.toggle('active', on);
      if (on) {
        const wrap = a.parentNode;
        const top = a.offsetTop - wrap.parentNode.scrollTop;
        if (top < 0 || top > wrap.parentNode.clientHeight - 40) {
          a.scrollIntoView({ block: 'nearest' });
        }
      }
    });
  }

  function scrollToAnchor(anchor) {
    if (!anchor) return;
    let target = null;
    try { target = document.getElementById(anchor); } catch (e) { /* 非法 id */ }
    if (!target) {
      const norm = (s) => String(s).toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, '');
      const key = norm(anchor);
      const hit = state.headings.find((h) => {
        const t = norm(h.text);
        return t === key || (key.length > 3 && (t.startsWith(key) || key.startsWith(t)));
      });
      if (hit) target = document.getElementById(hit.id);
    }
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ============================== 搜索 ============================== */
  /** 搜索结果摘要去掉 Markdown 标记，别把 ```mermaid 这类噪声直接摊给用户 */
  function cleanSnippet(s) {
    return String(s)
      .replace(/^\s{0,3}(`{3,}|~{3,})[^\n]*$/gm, ' ')
      .replace(/`([^`\n]*)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(^|\s)#{1,6}\s+/g, '$1')     // 切窗后行首可能不在，所以不做行首锚定
      .replace(/(^|\s)>\s?/g, '$1')
      .replace(/(^|\s)[-*+]\s+/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function runSearch(q) {
    const ql = q.toLowerCase();
    const results = [];

    for (const [path, node] of state.fileMap) {
      const nameHit = node.name.toLowerCase().indexOf(ql) !== -1;
      const text = state.textMap.get(path) || '';
      const idx = text ? text.toLowerCase().indexOf(ql) : -1;
      if (!nameHit && idx === -1) continue;

      let snippet = '';
      if (idx !== -1) {
        const start = Math.max(0, idx - 36);
        const raw = (start > 0 ? '…' : '') + text.slice(start, idx + q.length + 90);
        const cleaned = cleanSnippet(raw);
        // 关键词本身可能长在 ```mermaid 这种标记里，清完就找不到了 —— 那就退回原文
        snippet = cleaned.toLowerCase().includes(ql) ? cleaned : raw.replace(/\s+/g, ' ');
      } else {
        snippet = cleanSnippet(MDReader.toPlainText(text)).slice(0, 110);
      }
      results.push({ path, node, snippet, nameHit, idx });
    }

    results.sort((a, b) => {
      if (a.nameHit !== b.nameHit) return a.nameHit ? -1 : 1;
      return (b.node.mtime || 0) - (a.node.mtime || 0) || cmpName(a.node, b.node);
    });

    state.results = results;
    state.selIndex = results.length ? 0 : -1;
    renderSearchResults(q);
  }

  function highlightSnippet(text, q) {
    const escaped = esc(text);
    if (!q) return escaped;
    const eq = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return escaped.replace(new RegExp(eq, 'gi'), (m) => '<span class="sp-hit">' + m + '</span>');
    } catch (e) {
      return escaped;
    }
  }

  function renderSearchResults(q) {
    const list = state.results;
    dom.spTitle.textContent = list.length ? `搜索结果 · ${list.length} 篇` : '搜索结果';

    if (!list.length) {
      dom.spBody.innerHTML = `<div class="sp-none">没找到包含「${esc(q)}」的文档</div>`;
      dom.searchPanel.hidden = false;
      return;
    }

    dom.spBody.innerHTML = list.slice(0, 200).map((r, i) => {
      const dir = dirOf(r.path);
      return `<a class="sp-item${i === state.selIndex ? ' sel' : ''}" data-path="${esc(r.path)}" data-i="${i}">` +
        `<div class="sp-name">${highlightSnippet(r.node.name, q)}` +
        (dir ? ` <span class="sp-dir">${esc(dir)}/</span>` : '') + '</div>' +
        `<div class="sp-snippet">${highlightSnippet(r.snippet, q) || '（无正文缓存）'}</div></a>`;
    }).join('');

    dom.searchPanel.hidden = false;
  }

  function markQuery(q) {
    if (!q) return;
    const lower = q.toLowerCase();
    const root = dom.article;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (/^(SCRIPT|STYLE|PRE|CODE|MARK)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('.md-code-block')) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().indexOf(lower) !== -1
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    let first = null;
    let total = 0;
    for (const node of nodes) {
      const text = node.nodeValue;
      const low = text.toLowerCase();
      const frag = document.createDocumentFragment();
      let last = 0;
      let pos;
      let found = false;
      while ((pos = low.indexOf(lower, last)) !== -1) {
        if (pos > last) frag.appendChild(document.createTextNode(text.slice(last, pos)));
        const mark = document.createElement('mark');
        mark.textContent = text.slice(pos, pos + q.length);
        frag.appendChild(mark);
        if (!first) first = mark;
        last = pos + q.length;
        found = true;
        total++;
        if (total > 500) break;
      }
      if (found) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    }

    if (first) {
      first.classList.add('current');
      setTimeout(() => first.scrollIntoView({ block: 'center', behavior: 'smooth' }), 30);
    }
  }

  function closeSearchPanel() {
    dom.searchPanel.hidden = true;
    state.selIndex = -1;
  }

  /* ============================== 权限提示 ============================== */
  function showBanner(text, showRestore) {
    dom.permText.textContent = text;
    $('btnRestore').hidden = !showRestore;
    dom.banner.hidden = false;
  }

  function hideBanner() {
    dom.banner.hidden = true;
  }

  /* ============================== 恢复工作区 ============================== */
  async function resumeWorkspace() {
    let ws = null;
    try {
      ws = await Store.getWorkspace();
    } catch (e) {
      return false;
    }
    if (!ws || !ws.tree) return false;

    // ① 先用快照秒开（断网断权限也能读）
    const cached = new Map();
    try {
      const all = await Store.getAllFiles();
      all.forEach((r) => cached.set(r.path, r.text));
    } catch (e) { /* ignore */ }

    state.source = ws.source || 'dir';
    state.rootName = ws.rootName || '目录';
    state.fileMap = new Map();
    state.textMap = cached;
    state.tree = rebuildFromSnapshot(ws.tree, state.fileMap);
    state.expanded = new Set(Array.isArray(ws.expanded) ? ws.expanded : []);
    if (ws.scrolls && typeof ws.scrolls === 'object') {
      Object.keys(ws.scrolls).forEach((k) => state.scrollMap.set(k, ws.scrolls[k]));
    }
    if (!state.expanded.size) {
      (state.tree.children || []).forEach((c) => { if (c.kind === 'dir') state.expanded.add(c.path); });
    }
    renderTree();
    setStatus(`缓存快照 · ${state.fileMap.size} 篇`);

    if (ws.lastPath && state.fileMap.has(ws.lastPath)) {
      await openDocument(ws.lastPath);
    } else {
      const first = findFirstFile(state.tree);
      if (first) await openDocument(first.path);
    }

    // ② 再尝试拿回文件句柄，后台刷新为磁盘最新内容
    const handle = ws.handle;
    const handles = ws.handles || [];

    if (state.source === 'dir' && handle) {
      state.rootHandle = handle;
      const perm = await Store.permState(handle);
      if (perm === 'granted') {
        hideBanner();
        revalidateDir(handle, true);
      } else {
        showBanner('已载入上次的缓存快照（' + state.fileMap.size + ' 篇）。浏览器需要你重新授权才能读取磁盘最新内容。', true);
      }
    } else if (state.source === 'files' && handles.length) {
      state.fileHandles = handles;
      let granted = 0;
      for (const h of handles) {
        if (await Store.permState(h) === 'granted') granted++;
      }
      if (granted === handles.length) hideBanner();
      else showBanner('已载入上次的缓存快照（' + state.fileMap.size + ' 篇）。点「重新连接」恢复磁盘读取权限。', true);
    }

    return true;
  }

  async function revalidateDir(handle, silent) {
    if (state.scanning) return;
    state.scanning = true;
    try {
      const result = await scanDirectory(handle, (n) => {
        if (!silent) setStatus(`重新扫描 ${n} 个文件…`);
      });

      const currentBefore = state.currentPath;
      const textBefore = currentBefore ? state.textMap.get(currentBefore) : null;

      state.tree = result.tree;
      state.fileMap = result.fileMap;
      state.textMap = result.textMap;
      renderTree();
      updateTreeActive();

      await Store.clearFiles();
      await persistRecords(result.records);
      await saveWorkspace();

      setStatus(`${result.count} 篇 · 已同步磁盘`);

      // 当前文档内容变了才重渲染
      if (currentBefore && state.fileMap.has(currentBefore)) {
        const after = state.textMap.get(currentBefore);
        if (after != null && after !== textBefore) {
          const keep = dom.articleWrap.scrollTop;
          await openDocument(currentBefore, { keepScroll: true });
          dom.articleWrap.scrollTop = keep;
          if (!silent) toast('已重新载入最新内容');
        }
      } else if (currentBefore && !state.fileMap.has(currentBefore)) {
        const first = findFirstFile(state.tree);
        if (first) await openDocument(first.path);
      }
    } catch (err) {
      console.warn('[md-reader] 重新扫描失败', err);
      if (!silent) toast('重新扫描失败：' + (err.message || err));
    } finally {
      state.scanning = false;
    }
  }

  /* ============================== 交互绑定 ============================== */
  function bindToolbar() {
    $('btnOpenDir').addEventListener('click', pickDirectory);
    $('btnOpenFiles').addEventListener('click', pickFiles);
    $('btnWelcomeDir').addEventListener('click', pickDirectory);
    $('btnWelcomeFiles').addEventListener('click', pickFiles);

    dom.btnCopySource.addEventListener('click', copyMarkdownSource);

    dom.btnRefresh.addEventListener('click', async () => {
      if (state.source === 'dir' && state.rootHandle) {
        const perm = await Store.permState(state.rootHandle);
        if (perm !== 'granted') {
          const res = await Store.requestPerm(state.rootHandle);
          if (res !== 'granted') { toast('未获得目录读取权限'); return; }
        }
        hideBanner();
        await revalidateDir(state.rootHandle, false);
      } else if (state.source === 'files' && state.fileHandles.length) {
        await loadFromFileHandles(state.fileHandles);
      } else {
        toast('还没有打开任何目录');
      }
    });

    $('btnRestore').addEventListener('click', async () => {
      if (state.source === 'dir' && state.rootHandle) {
        const res = await Store.requestPerm(state.rootHandle);
        if (res === 'granted') {
          hideBanner();
          toast('已恢复访问，正在同步磁盘…');
          await revalidateDir(state.rootHandle, false);
        } else {
          toast('未授权，可继续阅读缓存内容');
        }
      } else if (state.source === 'files' && state.fileHandles.length) {
        let ok = 0;
        for (const h of state.fileHandles) {
          const res = await Store.requestPerm(h);
          if (res === 'granted') ok++;
        }
        if (ok) {
          hideBanner();
          toast(`已恢复 ${ok} 个文件的访问权限`);
        } else {
          toast('未授权，可继续阅读缓存内容');
        }
      }
    });

    $('btnForget').addEventListener('click', async () => {
      if (!confirm('清除记住的目录和所有缓存快照？下次需要重新选择文件夹。')) return;
      await Store.clearWorkspace();
      state.tree = null;
      state.fileMap = new Map();
      state.textMap = new Map();
      state.currentPath = null;
      state.rootHandle = null;
      state.fileHandles = [];
      state.scrollMap.clear();
      revokeObjectUrls();
      hideBanner();
      renderTree();
      dom.article.innerHTML = '';
      dom.docHead.hidden = true;
      dom.welcome.hidden = false;
      dom.tocList.innerHTML = '<div class="toc-empty">当前文档没有标题。</div>';
      setStatus('已清除');
      document.title = '拾光 Markdown 阅读器';
      toast('已忘掉这个目录');
    });

    /* 主题 / 字号 / 宽度 / 面板 */
    // 点击 = 在当前实际明暗之间切换（跟随系统状态下也能一次点亮效果）；
    // Shift+点击 = 回到跟随系统。
    dom.btnTheme.addEventListener('click', (e) => {
      if (e.shiftKey) {
        state.prefs.theme = 'auto';
        toast('主题：跟随系统', 1400);
      } else {
        state.prefs.theme = effectiveTheme() === 'dark' ? 'light' : 'dark';
        toast('主题：' + THEME_NAMES[state.prefs.theme], 1400);
      }
      applyPrefs();
      savePrefs();
    });

    $('btnFontMinus').addEventListener('click', () => {
      state.prefs.fontSize = Math.max(12, state.prefs.fontSize - 1);
      applyPrefs();
      savePrefs();
    });
    $('btnFontPlus').addEventListener('click', () => {
      state.prefs.fontSize = Math.min(24, state.prefs.fontSize + 1);
      applyPrefs();
      savePrefs();
    });

    dom.btnWidth.addEventListener('click', () => {
      const i = WIDTHS.findIndex((x) => x.w === state.prefs.contentWidth);
      const next = WIDTHS[(i + 1) % WIDTHS.length];
      state.prefs.contentWidth = next.w;
      applyPrefs();
      savePrefs();
      toast('正文宽度：' + next.name, 1400);
    });

    dom.btnSidebar.addEventListener('click', () => {
      state.prefs.sidebar = !state.prefs.sidebar;
      applyPrefs();
      savePrefs();
    });
    dom.btnToc.addEventListener('click', () => {
      state.prefs.toc = !state.prefs.toc;
      applyPrefs();
      savePrefs();
    });
  }

  function bindTree() {
    dom.tree.addEventListener('click', (e) => {
      const node = e.target.closest('.node');
      if (!node) return;
      const path = node.dataset.path;

      if (node.dataset.kind === 'dir') {
        if (state.expanded.has(path)) state.expanded.delete(path);
        else state.expanded.add(path);
        renderTree();
        saveWorkspace();
        return;
      }
      openDocument(path);
    });
  }

  function bindArticle() {
    dom.article.addEventListener('click', async (e) => {
      // 图表 / 源码切换
      const srcToggle = e.target.closest('[data-diagram-src]');
      if (srcToggle) {
        const block = srcToggle.closest('.md-diagram');
        if (block) {
          const on = block.classList.toggle('show-src');
          const pre = block.querySelector('.md-diagram-src');
          if (pre) pre.hidden = !on;
          srcToggle.textContent = on ? '图表' : '源码';
          srcToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        return;
      }

      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        const block = copyBtn.closest('.md-code-block, .md-diagram');
        const code = block ? block.querySelector('code') : null;
        if (code) {
          try {
            await writeClipboard(code.textContent);
            copyBtn.textContent = '已复制';
            copyBtn.classList.add('done');
            setTimeout(() => {
              copyBtn.textContent = '复制';
              copyBtn.classList.remove('done');
            }, 1600);
          } catch (err) {
            toast('复制失败：' + (err.message || err));
          }
        }
        return;
      }

      const a = e.target.closest('a');
      if (!a) return;
      const href = a.getAttribute('data-href') || a.getAttribute('href') || '';
      if (!href) return;

      if (href.charAt(0) === '#') {
        e.preventDefault();
        scrollToAnchor(href.slice(1));
        return;
      }
      if (/^(https?|mailto|tel):/i.test(href)) return; // 交给浏览器新标签打开

      e.preventDefault();
      const hashIdx = href.indexOf('#');
      const rawPath = hashIdx === -1 ? href : href.slice(0, hashIdx);
      const anchor = hashIdx === -1 ? '' : href.slice(hashIdx + 1);
      const baseDir = dirOf(state.currentPath);
      const target = joinPath(baseDir, rawPath);

      if (target && state.fileMap.has(target)) {
        await openDocument(target);
        if (anchor) setTimeout(() => scrollToAnchor(anchor), 60);
        return;
      }
      // 退路：按文件名匹配
      const baseName = (target || rawPath).split('/').pop().toLowerCase();
      const cand = Array.from(state.fileMap.keys()).find((p) => p.split('/').pop().toLowerCase() === baseName);
      if (cand) {
        await openDocument(cand);
        if (anchor) setTimeout(() => scrollToAnchor(anchor), 60);
        return;
      }
      toast('目录里没有这个文件：' + (target || rawPath));
    });

    dom.tocList.addEventListener('click', (e) => {
      const item = e.target.closest('.toc-item');
      if (!item) return;
      const el = document.getElementById(item.dataset.id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 滚动：更新大纲高亮 + 记录阅读位置
    let rafPending = false;
    dom.articleWrap.addEventListener('scroll', () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        updateActiveHeading();
        saveScroll();
      });
    }, { passive: true });
  }

  function bindSearch() {
    let timer = null;

    dom.searchInput.addEventListener('input', () => {
      const q = dom.searchInput.value.trim();
      dom.searchClear.hidden = !q;
      clearTimeout(timer);
      if (!q) {
        closeSearchPanel();
        state.activeQuery = '';
        return;
      }
      timer = setTimeout(() => {
        if (!state.tree) { toast('先打开一个目录再搜索'); return; }
        runSearch(q);
      }, 160);
    });

    dom.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        dom.searchInput.value = '';
        dom.searchClear.hidden = true;
        closeSearchPanel();
        dom.searchInput.blur();
        return;
      }
      if (dom.searchPanel.hidden || !state.results.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = Math.min(state.results.length, 200);
        if (!n) return;
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        state.selIndex = ((state.selIndex < 0 ? 0 : state.selIndex) + delta + n) % n;
        dom.spBody.querySelectorAll('.sp-item').forEach((n, i) => {
          n.classList.toggle('sel', i === state.selIndex);
          if (i === state.selIndex) n.scrollIntoView({ block: 'nearest' });
        });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const r = state.results[state.selIndex >= 0 ? state.selIndex : 0];
        if (r) openFromSearch(r.path, dom.searchInput.value.trim());
      }
    });

    dom.searchClear.addEventListener('click', () => {
      dom.searchInput.value = '';
      dom.searchClear.hidden = true;
      closeSearchPanel();
      state.activeQuery = '';
      dom.searchInput.focus();
    });

    dom.spBody.addEventListener('click', (e) => {
      const item = e.target.closest('.sp-item');
      if (!item) return;
      openFromSearch(item.dataset.path, dom.searchInput.value.trim());
    });

    $('spClose').addEventListener('click', closeSearchPanel);

    document.addEventListener('click', (e) => {
      if (dom.searchPanel.hidden) return;
      if (dom.searchPanel.contains(e.target) || e.target === dom.searchInput) return;
      closeSearchPanel();
    });
  }

  async function openFromSearch(path, query) {
    closeSearchPanel();
    state.activeQuery = query || '';
    await openDocument(path, { markQuery: !!state.activeQuery });
  }

  function bindKeyboard() {
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();

      if (k === 'k') {
        e.preventDefault();
        dom.searchInput.focus();
        dom.searchInput.select();
        return;
      }
      if (k === 'b' && !e.shiftKey) {
        e.preventDefault();
        dom.btnSidebar.click();
        return;
      }
      if (k === 'b' && e.shiftKey) {
        e.preventDefault();
        dom.btnToc.click();
        return;
      }
      if (k === 'l' && e.shiftKey) {
        e.preventDefault();
        dom.btnTheme.click();
        return;
      }
      if (k === 'c' && e.shiftKey) {
        e.preventDefault();
        dom.btnCopySource.click();
        return;
      }
      if (k === '=' || k === '+') {
        e.preventDefault();
        $('btnFontPlus').click();
        return;
      }
      if (k === '-') {
        e.preventDefault();
        $('btnFontMinus').click();
      }
    });
  }

  function bindDrop() {
    let depth = 0;
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types).indexOf('Files') === -1) return;
      depth++;
      dom.dropHint.hidden = false;
    });
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).indexOf('Files') !== -1) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    window.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) dom.dropHint.hidden = true;
    });
    window.addEventListener('drop', async (e) => {
      if (!e.dataTransfer) return;
      e.preventDefault();
      depth = 0;
      dom.dropHint.hidden = true;

      const items = Array.from(e.dataTransfer.items || []).filter((i) => i.kind === 'file');
      const handles = [];
      for (const item of items) {
        if (typeof item.getAsFileSystemHandle !== 'function') continue;
        try {
          const h = await item.getAsFileSystemHandle();
          if (h) handles.push(h);
        } catch (err) { /* 某些拖放源不支持 */ }
      }

      const dir = handles.find((h) => h.kind === 'directory');
      if (dir) {
        if (await Store.permState(dir) !== 'granted') await Store.requestPerm(dir);
        await loadFromDirHandle(dir);
        return;
      }
      const fileHandles = handles.filter((h) => h.kind === 'file');
      if (fileHandles.length) {
        await loadFromFileHandles(fileHandles);
        return;
      }

      // 最后退路：只能拿到 File 对象
      const files = Array.from(e.dataTransfer.files || []).filter((f) => MD_RE.test(f.name));
      if (files.length) {
        await loadFromFileList(files);
        return;
      }
      toast('没认出可读的文件，试试拖文件夹或 .md 文件');
    });
  }

  async function loadFromFileList(files) {
    const records = [];
    const children = [];
    const fileMap = new Map();
    const textMap = new Map();

    for (const f of files) {
      const path = f.name;
      const text = f.size <= MAX_CACHE_BYTES ? await f.text() : '';
      const node = { kind: 'file', name: f.name, path, size: f.size, mtime: f.lastModified };
      fileMap.set(path, node);
      if (text) textMap.set(path, text);
      records.push({ path, text, size: f.size, mtime: f.lastModified });
      children.push(node);
    }

    children.sort(cmpName);
    state.source = 'files';
    state.rootHandle = null;
    state.fileHandles = [];
    state.rootName = children.length === 1 ? children[0].name : `${children.length} 个文件`;
    state.tree = { kind: 'dir', name: state.rootName, path: '', children };
    state.fileMap = fileMap;
    state.textMap = textMap;
    renderTree();

    await Store.clearFiles();
    await persistRecords(records);
    await saveWorkspace(children.length ? children[0].path : null);
    setStatus(`${children.length} 篇`);

    if (children.length) await openDocument(children[0].path);
    showBanner('这批文件是通过拖放导入的，浏览器不给我们持久句柄，下次进来只能读缓存快照。想长期记住请用「打开文件夹」。', false);
  }

  /* ============================== 选择器 ============================== */
  async function pickDirectory() {
    if (typeof window.showDirectoryPicker !== 'function') {
      toast('当前浏览器不支持目录选择，请用 Chrome 102+ / Edge 102+');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ id: 'md-reader-root', mode: 'read' });
      if (await Store.permState(handle) !== 'granted') {
        const res = await Store.requestPerm(handle);
        if (res !== 'granted') { toast('未获得读取权限'); return; }
      }
      await loadFromDirHandle(handle);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error(err);
      toast('打开目录失败：' + (err.message || err));
    }
  }

  async function pickFiles() {
    if (typeof window.showOpenFilePicker === 'function') {
      try {
        const handles = await window.showOpenFilePicker({
          id: 'md-reader-files',
          multiple: true,
          types: [{
            description: 'Markdown / 文本',
            accept: { 'text/markdown': ['.md', '.markdown', '.mdx'], 'text/plain': ['.txt'] }
          }]
        });
        await loadFromFileHandles(handles);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        console.warn('[md-reader] showOpenFilePicker 失败，回退 input', err);
      }
    }
    dom.filePicker.click();
  }

  /* ============================== 启动 ============================== */
  async function init() {
    await loadPrefs();
    applyPrefs();

    bindToolbar();
    bindTree();
    bindArticle();
    bindSearch();
    bindKeyboard();
    bindDrop();

    dom.filePicker.addEventListener('change', async () => {
      const files = Array.from(dom.filePicker.files || []).filter((f) => MD_RE.test(f.name));
      dom.filePicker.value = '';
      if (files.length) await loadFromFileList(files);
    });

    // 系统主题变化时，auto 模式要跟着变
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemTheme = () => {
      if (state.prefs.theme === 'auto') applyPrefs();
    };
    if (mq.addEventListener) mq.addEventListener('change', onSystemTheme);
    else if (mq.addListener) mq.addListener(onSystemTheme);

    // 切回标签页时刷新大纲高亮（滚动位置可能已被浏览器恢复）
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) updateActiveHeading();
    });

    checkFileSchemeAccess();

    const resumed = await resumeWorkspace();
    if (!resumed) {
      renderTree(); // 空状态：侧栏给出引导文案
      dom.welcome.hidden = false;
      setStatus('就绪');
    }
  }

  /**
   * 网页模式（浏览器里直接打开 .md）需要浏览器级的「允许访问文件网址」授权，
   * 这是用户手动勾的开关，扩展装完默认是关的。关着的时候本地 .md 打开后
   * 完全没反应 —— 所以在这里主动说清楚，并给一个直达设置的入口。
   */
  function checkFileSchemeAccess() {
    if (!chrome.extension || typeof chrome.extension.isAllowedFileSchemeAccess !== 'function') return;
    try {
      chrome.extension.isAllowedFileSchemeAccess((allowed) => {
        if (allowed) return;
        dom.fileBanner.hidden = false;

        dom.btnFileAccess.addEventListener('click', () => {
          const scheme = /Edg\//.test(navigator.userAgent) ? 'edge://extensions/' : 'chrome://extensions/';
          const url = scheme + '?id=' + chrome.runtime.id;
          try {
            chrome.tabs.create({ url: url });
          } catch (e) {
            toast('请手动打开扩展详情页，打开「允许访问文件网址」', 5000);
          }
        });

        dom.btnFileDismiss.addEventListener('click', () => {
          dom.fileBanner.hidden = true;
        });
      });
    } catch (e) {
      /* 拿不到就算了，不影响主功能 */
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
