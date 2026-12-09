/**
 * 出「网页模式」那张商店截图：node tools/make-page-shot.js
 * ------------------------------------------------------------------
 * 和 make-store-assets.js 分开，因为这条链路需要起一个 HTTP 服务
 * （网页模式只对 http/https/file 生效，chrome-extension:// 页面不触发）。
 *
 * 截图严格 1280×800 —— 商店只收 640×480 或 1280×800，不接受裁剪出来的图。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { chromium } = require('playwright-core');

const EXT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(EXT_DIR, 'store');
const DOCS_DIR = path.join(EXT_DIR, 'docs');
const CHROME = process.env.MD_READER_CHROME ||
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe');

const FILE_NAME = '阅读器重构笔记.md';

const NOTE = `# 阅读器重构笔记

> 把渲染、页面接管、图表三件事拆开，各管一段，互不知道对方存在。

## 为什么要拆

原来渲染逻辑和 DOM 操作混在一起，加任何一个功能都要改三处。

\`\`\`mermaid
graph LR
  A[Markdown 文本] --> B[渲染器]
  B --> C[HTML]
  C --> D[阅读视图]
  C --> E[原文视图]
\`\`\`

三个模块各管一段：**md-renderer** 把文本变成 HTML，**md-page** 只负责接管页面和顶栏，
**offscreen** 在扩展自己的环境里画图表，绕开网站的 CSP。互不知道对方存在。

`;

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      if (url === '/' + FILE_NAME) {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
        res.end(NOTE);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  if (!fs.existsSync(CHROME)) {
    console.error('找不到 Chromium：' + CHROME);
    process.exit(2);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await startServer();
  const base = 'http://127.0.0.1:' + server.address().port;

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-shot-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: CHROME,
    args: [
      '--disable-extensions-except=' + EXT_DIR,
      '--load-extension=' + EXT_DIR,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars'
    ],
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    locale: 'zh-CN'
  });

  try {
    const page = await context.newPage();
    await page.goto(base + '/' + encodeURIComponent(FILE_NAME), { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#mdpv-root', { timeout: 15000 });

    // 等图表画完 —— 截图里不能留「正在渲染图表…」
    await page.waitForFunction(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return d && (d.classList.contains('ok') || d.classList.contains('error'));
    }, { timeout: 30000 });
    await page.waitForTimeout(700);

    const h = await page.evaluate(() => {
      const m = document.querySelector('#mdpvMain');
      return { scroll: m.scrollHeight, client: m.clientHeight };
    });
    console.log('内容高 ' + h.scroll + 'px / 可视高 ' + h.client + 'px' +
      (h.scroll > h.client ? '  ← 会被裁，再精简' : '  ✓ 一屏放得下'));

    const out = path.join(OUT_DIR, 'shot-06-page.png');
    await page.screenshot({ path: out });
    console.log('store/shot-06-page.png');

    // README 里引用的那张（同图，换个位置）
    fs.copyFileSync(out, path.join(DOCS_DIR, 'screenshot-page.png'));
    console.log('docs/screenshot-page.png');
  } finally {
    await context.close();
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})().catch((err) => {
  console.error('失败：', err);
  process.exit(1);
});
