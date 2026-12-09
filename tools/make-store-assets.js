/**
 * 生成 Edge 商店素材：node tools/make-store-assets.js
 *
 * 产物（全部落在 store/）：
 *   logo-300.png        300x300   扩展 logo（商店必填，1:1）
 *   tile-440x280.png    440x280   小促销图（选填）
 *   tile-1400x560.png   1400x560  大促销图（选填，PNG）
 *   shot-01..05.png     1280x800  截图（商店只收 640x480 或 1280x800）
 *
 * 做法：
 *  1) 截图不是裁剪现有 1440x900，而是用 1280x800 视口重开真实扩展截——像素级对齐规格。
 *  2) logo / 促销图用 HTML + SVG 在浏览器里画，再截屏导出，复用系统字体，不引入 Pillow 之类依赖。
 *  3) 截图用的目录是真实渲染（IndexedDB 快照 + 渲染器 + Mermaid），不是 P 图。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright-core');

const EXT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(EXT_DIR, 'store');
const CHROME = process.env.MD_READER_CHROME ||
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe');

const SHOT_W = 1280;
const SHOT_H = 800;

/* ----------------------------- 示例文档 ----------------------------- */

const DOC_GUIDE = `---
title: 使用说明
tags: [markdown, 阅读器]
---

# 拾光 Markdown 阅读器

把一整个目录的笔记**当成一本书**来读。打开过的目录会被记住，下次点开图标直接续读。

## 为什么需要它

笔记散在几十个 \`.md\` 文件里，用编辑器看是代码，用记事本看是符号。这个扩展只做一件事：
把本地目录里的 Markdown 渲染成能安静读下去的排版，并且**记住你读到哪儿**。

## 核心能力

| 能力 | 说明 |
|---|---|
| 目录树 | 递归扫描整个文件夹，中文按拼音自然排序 |
| 全文搜索 | 文件名和正文一起搜，结果带上下文 |
| 大纲联动 | 从标题自动生成，滚动时高亮当前章节 |
| 图表 | \`mermaid\` 代码块渲染成矢量图 |
| 阅读记忆 | 目录、文件、滚动位置、字号主题全部记住 |

## 数据流

\`\`\`mermaid
graph LR
  A[本地目录] --> B[递归扫描]
  B --> C[Markdown 渲染]
  C --> D[阅读视图]
  D --> E[(IndexedDB 记忆)]
\`\`\`

## 一个最小例子

\`\`\`javascript
const tree = await scanDirectory(handle);
const doc = await readFile(tree[0].path);
article.innerHTML = MDReader.render(doc).html;
\`\`\`

> 全部在本机完成：不联网、不上传、不请求任何远程资源。
> 换台机器就没有任何痕迹。

## 适合谁

- [x] 用 Obsidian / Typora 写笔记，但想要一个更纯粹的阅读模式
- [x] 需要读别人给的 Markdown 文档目录（技术方案、课程资料）
- [ ] 需要在浏览器里编辑 Markdown（本扩展不做编辑）
`;

const DOC_MERMAID = `# 图表渲染

正文里的 \`mermaid\` 代码块直接渲染成矢量图，缩放无损，配色跟随明暗主题重画。

\`\`\`mermaid
graph LR
  A[本地目录] --> B[扫描索引] --> C[渲染排版] --> D[阅读视图]
\`\`\`

## 时序：打开一篇文档

\`\`\`mermaid
sequenceDiagram
  participant U as 用户
  participant R as 阅读器
  participant DB as IndexedDB
  U->>R: 点开目录树里的文件
  R->>DB: 查文本快照
  alt 命中缓存
    DB-->>R: 立即返回
  else 未命中
    R->>R: 从磁盘读取
  end
  R-->>U: 渲染 + 恢复滚动位置
\`\`\`
`;

const DOC_NOTES = `# 读书笔记

## 摘录

> 复杂的系统都是从简单的系统演化出来的，
> 而不是被设计出来的。

## 三条判断

1. 先让它跑起来，再让它跑得快
2. 能被验证的直觉才叫经验
3. 缓存是最便宜的优化，也是最贵的 bug 来源

## 待办

- [x] 整理第三章
- [ ] 补上第四章的图
`;

const DOC_TOC = `# 大纲与搜索

## 搜索怎么用

按 \`Ctrl+K\`，输入关键词，文件名和正文一起搜。

## 结果怎么排

文件名命中的排在正文命中之前，正文命中按出现次数加权。

## 跳转

点结果直接打开文档，并把关键词在正文里高亮。
`;

function buildPayload() {
  const files = [
    { path: '快速上手/使用说明.md', text: DOC_GUIDE, size: DOC_GUIDE.length, mtime: 1793000000000 },
    { path: '快速上手/图表渲染.md', text: DOC_MERMAID, size: DOC_MERMAID.length, mtime: 1793000100000 },
    { path: '进阶用法/大纲与搜索.md', text: DOC_TOC, size: DOC_TOC.length, mtime: 1793000200000 },
    { path: '读书笔记/摘录.md', text: DOC_NOTES, size: DOC_NOTES.length, mtime: 1793000300000 }
  ];
  const tree = {
    kind: 'dir', name: '我的笔记', path: '',
    children: [
      {
        kind: 'dir', name: '快速上手', path: '快速上手/', children: [
          { kind: 'file', name: '使用说明.md', path: '快速上手/使用说明.md', size: DOC_GUIDE.length, mtime: 1793000000000 },
          { kind: 'file', name: '图表渲染.md', path: '快速上手/图表渲染.md', size: DOC_MERMAID.length, mtime: 1793000100000 }
        ]
      },
      {
        kind: 'dir', name: '进阶用法', path: '进阶用法/', children: [
          { kind: 'file', name: '大纲与搜索.md', path: '进阶用法/大纲与搜索.md', size: DOC_TOC.length, mtime: 1793000200000 }
        ]
      },
      {
        kind: 'dir', name: '读书笔记', path: '读书笔记/', children: [
          { kind: 'file', name: '摘录.md', path: '读书笔记/摘录.md', size: DOC_NOTES.length, mtime: 1793000300000 }
        ]
      }
    ]
  };
  return {
    files,
    workspace: {
      source: 'dir', rootName: '我的笔记', handle: null, handles: null, tree,
      expanded: ['快速上手/', '进阶用法/', '读书笔记/'],
      scrolls: {}, lastPath: '快速上手/使用说明.md', savedAt: Date.now()
    }
  };
}

async function seed(page, payload) {
  await page.evaluate(async (p) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('md-reader-db', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'path' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise((res, rej) => {
      const t = db.transaction(['kv', 'files'], 'readwrite');
      t.objectStore('kv').put(p.workspace, 'workspace');
      const s = t.objectStore('files');
      p.files.forEach((f) => s.put(f));
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    db.close();
  }, payload);
}

/* ----------------------------- 图形素材 ----------------------------- */

const LOGO_SVG = `<svg viewBox="0 0 120 120" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3B6EF5"/><stop offset="1" stop-color="#244AC8"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="120" height="120" rx="27" fill="url(#g)"/>
  <path d="M33 90 V38 L60 70 L87 38 V90" fill="none" stroke="#fff" stroke-width="7.2"
        stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function logoTile(size, bg, radius) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${size}px;height:${size}px;background:${bg};overflow:hidden}
    .pad{position:absolute;inset:${Math.round(size * 0.09)}px}
  </style></head><body><div class="pad">${LOGO_SVG.replace(/rx="27"/, `rx="${radius}"`)}</div></body></html>`;
}

function tileHtml(w, h, opts) {
  const { withShot, shotB64 } = opts;
  const pad = Math.round(h * 0.09);
  const logoSize = Math.round(h * 0.28);
  const mockW = Math.round(w * 0.4);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:${w}px;height:${h}px;overflow:hidden;
      font-family:"Microsoft YaHei","PingFang SC",system-ui,-apple-system,"Segoe UI",sans-serif;
      background:linear-gradient(135deg,#f7f9fd 0%,#eef3fc 55%,#e6edfb 100%);}
    .wrap{position:relative;width:100%;height:100%;padding:${pad}px;display:flex;align-items:center;gap:${Math.round(h * 0.055)}px}
    .logo{width:${logoSize}px;height:${logoSize}px;flex:0 0 auto;
      filter:drop-shadow(0 10px 24px rgba(36,74,200,.28))}
    .txt{flex:1 1 auto;min-width:0}
    h1{font-size:${Math.round(h * 0.083)}px;line-height:1.2;color:#141a26;letter-spacing:-.02em;font-weight:700}
    .sub{margin-top:${Math.round(h * 0.032)}px;font-size:${Math.round(h * 0.05)}px;line-height:1.45;color:#4a5261}
    .chips{margin-top:${Math.round(h * 0.05)}px;display:flex;flex-wrap:wrap;gap:${Math.round(h * 0.02)}px}
    .chip{font-size:${Math.round(h * 0.034)}px;color:#2f62e8;background:rgba(47,98,232,.09);
      border:1px solid rgba(47,98,232,.16);border-radius:999px;padding:${Math.round(h*0.011)}px ${Math.round(h*0.024)}px}
    .mock{flex:0 0 auto;width:${mockW}px;border-radius:12px;
      overflow:hidden;background:#fff;border:1px solid rgba(20,26,38,.1);
      box-shadow:0 24px 48px -12px rgba(20,26,38,.28),0 0 0 1px rgba(255,255,255,.6) inset;
      transform:rotate(-1.2deg)}
    .mock img{display:block;width:100%;height:auto}
    .glow{position:absolute;right:-8%;top:-30%;width:52%;height:120%;border-radius:50%;
      background:radial-gradient(circle,rgba(59,110,245,.16),rgba(59,110,245,0) 68%)}
  </style></head><body><div class="wrap">
    <div class="glow"></div>
    <div class="logo">${LOGO_SVG}</div>
    <div class="txt">
      <h1>拾光 Markdown<br>阅读器</h1>
      <div class="sub">把整个笔记目录当成一本书来读</div>
      <div class="chips">
        <span class="chip">目录树</span><span class="chip">全文搜索</span>
        <span class="chip">Mermaid 图表</span><span class="chip">进度记忆</span>
      </div>
    </div>
    ${withShot ? `<div class="mock"><img src="data:image/png;base64,${shotB64}"></div>` : ''}
  </div></body></html>`;
}

/** 440x280 太小，横排会把标题挤断行，改成竖排居中 */
function tileSmall(w, h) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:${w}px;height:${h}px;overflow:hidden;
      font-family:"Microsoft YaHei","PingFang SC",system-ui,-apple-system,"Segoe UI",sans-serif;
      background:linear-gradient(140deg,#f7f9fd 0%,#eaf0fc 60%,#e2ebfb 100%);}
    .wrap{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;
      justify-content:center;text-align:center;padding:18px 20px}
    .logo{width:74px;height:74px;filter:drop-shadow(0 8px 18px rgba(36,74,200,.26))}
    h1{margin-top:14px;font-size:24px;line-height:1.2;color:#141a26;letter-spacing:-.01em;font-weight:700}
    .sub{margin-top:7px;font-size:13.5px;line-height:1.4;color:#4a5261}
    .chips{margin-top:12px;display:flex;gap:7px}
    .chip{font-size:11.5px;color:#2f62e8;background:rgba(47,98,232,.09);
      border:1px solid rgba(47,98,232,.16);border-radius:999px;padding:4px 10px;white-space:nowrap}
  </style></head><body><div class="wrap">
    <div class="logo">${LOGO_SVG}</div>
    <h1>拾光 Markdown 阅读器</h1>
    <div class="sub">把整个笔记目录当成一本书来读</div>
    <div class="chips">
      <span class="chip">目录树</span><span class="chip">全文搜索</span><span class="chip">Mermaid 图表</span>
    </div>
  </div></body></html>`;
}

/* ------------------------------- 主流程 ------------------------------- */

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!fs.existsSync(CHROME)) {
    console.error('找不到 Chromium：' + CHROME);
    process.exit(2);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'md-store-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: CHROME,
    args: [
      '--disable-extensions-except=' + EXT_DIR,
      '--load-extension=' + EXT_DIR,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=DialMediaRouteProvider',
      '--force-device-scale-factor=1'
    ],
    viewport: { width: SHOT_W, height: SHOT_H },
    deviceScaleFactor: 1,
    locale: 'zh-CN'
  });

  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const readerUrl = `chrome-extension://${extId}/src/reader.html`;

  const page = await context.newPage();
  await page.goto(readerUrl);
  await page.waitForTimeout(900);

  // 截图前清场：提示气泡、拖放蒙层、悬停态都别留进图里
  async function snap(name) {
    await page.evaluate(() => {
      ['toast', 'dropHint'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) { el.hidden = true; el.classList.remove('show'); }
      });
      document.querySelectorAll('.md-code-copy, .md-diagram-btn').forEach((b) => {
        b.textContent = b.hasAttribute('data-diagram-src') ? '源码' : '复制';
        b.classList.remove('done');
        b.removeAttribute('aria-pressed');
      });
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(OUT_DIR, name) });
    console.log(name);
  }

  // 1. 欢迎页（干净状态）
  await snap('shot-05-welcome.png');

  // 2. 灌一份示例笔记，按「商店展示顺序」出图
  await seed(page, buildPayload());
  await page.reload();
  await page.waitForTimeout(1400);
  await snap('shot-01-reading.png');

  // Mermaid（浅色，从文档顶部开始，标题和图一起入镜）
  await page.locator('.node.file[data-path="快速上手/图表渲染.md"]').click();
  await page.waitForTimeout(2600);
  await page.evaluate(() => { document.getElementById('articleWrap').scrollTop = 0; });
  await snap('shot-02-mermaid.png');

  // 深色
  await page.locator('#btnTheme').click();
  await page.waitForTimeout(2800);   // 等 Mermaid 按暗色重画
  await snap('shot-03-dark.png');

  await page.locator('#btnTheme').click();   // 回浅色
  await page.waitForTimeout(2000);

  // 搜索
  await page.locator('.node.file[data-path="快速上手/使用说明.md"]').click();
  await page.waitForTimeout(600);
  await page.click('#searchInput');
  await page.fill('#searchInput', '笔记');
  await page.waitForTimeout(800);
  await snap('shot-04-search.png');

  // 3. 图形素材：新开空白页画 HTML 再截
  async function renderAsset(name, w, h, html, opts) {
    const p = await context.newPage();
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(html, { waitUntil: 'load' });
    await p.waitForTimeout(220);
    await p.screenshot({
      path: path.join(OUT_DIR, name),
      omitBackground: !!(opts && opts.omitBackground)   // 透明底必须显式开，否则会被填白
    });
    await p.close();
    console.log(name);
  }

  await renderAsset('logo-300.png', 300, 300, logoTile(300, '#ffffff', 68));
  await renderAsset('logo-300-transparent.png', 300, 300, logoTile(300, 'transparent', 68),
    { omitBackground: true });
  await renderAsset('tile-440x280.png', 440, 280, tileSmall(440, 280));

  const shotB64 = fs.readFileSync(path.join(OUT_DIR, 'shot-01-reading.png')).toString('base64');
  await renderAsset('tile-1400x560.png', 1400, 560, tileHtml(1400, 560, { withShot: true, shotB64 }));

  await context.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }

  // 4. 自检：尺寸不符合商店规格直接报错
  const want = {
    'logo-300.png': [300, 300],
    'logo-300-transparent.png': [300, 300],
    'tile-440x280.png': [440, 280],
    'tile-1400x560.png': [1400, 560],
    'shot-01-reading.png': [1280, 800],
    'shot-02-mermaid.png': [1280, 800],
    'shot-03-dark.png': [1280, 800],
    'shot-04-search.png': [1280, 800],
    'shot-05-welcome.png': [1280, 800]
  };
  let bad = 0;
  for (const [file, [w, h]] of Object.entries(want)) {
    const buf = fs.readFileSync(path.join(OUT_DIR, file));
    const fw = buf.readUInt32BE(16);
    const fh = buf.readUInt32BE(20);
    const okSize = fw === w && fh === h;
    if (!okSize) bad++;
    console.log(`${okSize ? '  OK  ' : '  BAD '} ${file}  ${fw}x${fh}  ${(buf.length / 1024).toFixed(0)} KB`);
  }
  console.log(bad === 0 ? '\nPASS 素材尺寸全部符合 Edge 商店要求' : `\nFAIL ${bad} 张尺寸不符`);
  process.exit(bad === 0 ? 0 : 1);
})().catch((e) => { console.error('生成失败', e); process.exit(3); });
