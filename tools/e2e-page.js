/**
 * 网页模式端到端测试：node tools/e2e-page.js
 * ------------------------------------------------------------------
 * 验证「用浏览器直接打开 .md」这条链路：
 *   - 起一个本地 HTTP 服务，用不同的 Content-Type / CSP 模拟真实站点
 *   - 真 Chromium 加载扩展，逐项断言渲染、工具栏、图表、锚点、记忆
 *   - 顺带确认「URL 以 .md 结尾的 HTML 页面」不会被误接管
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { chromium } = require('playwright-core');

const EXT_DIR = process.env.MD_READER_EXT_DIR
  ? path.resolve(process.env.MD_READER_EXT_DIR)
  : path.resolve(__dirname, '..');
const CHROME = process.env.MD_READER_CHROME ||
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe');
const SHOT_DIR = path.join(__dirname, '_shots');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  → ' + extra : '')); }
}

const NOTE = `# 网页模式测试

正文段落，包含 \`行内代码\`、[外链](https://example.com) 和 [跳到安装步骤](#安装步骤)。

## 安装步骤

- [x] 装好扩展
- [ ] 打开一个 md

| 参数 | 说明 |
|:--|:--|
| 主题 | 明暗 |
| 记忆 | 位置 |

\`\`\`js
const a = 1;
console.log(a);
\`\`\`

\`\`\`mermaid
graph LR
  A[打开 md] --> B[渲染]
  B --> C[继续阅读]
\`\`\`

![像素图](img/pixel.png)

## 结尾

最后一段，用来验证滚动位置记忆。
`;

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const HTML_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>这是个 HTML 页面</title></head>
<body><h1 id="real">这是一个 HTML 页面</h1><p>URL 以 .md 结尾，但 Content-Type 是 text/html，不该被接管。</p></body></html>`;

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const url = req.url.split('?')[0];

      if (url === '/notes.md') {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
        res.end(NOTE);
        return;
      }
      // 同一份内容，但服务器按纯文本发 —— 另一条检测分支
      if (url === '/plain.md') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(NOTE);
        return;
      }
      // 最严的 CSP：default-src 'none'。mermaid 只能走离屏渲染
      if (url === '/csp.md') {
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
        });
        res.end(NOTE);
        return;
      }
      if (url === '/fake.md') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(HTML_PAGE);
        return;
      }
      if (url === '/img/pixel.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG_1X1);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  if (!fs.existsSync(CHROME)) {
    console.error('找不到 Chromium：' + CHROME);
    process.exit(2);
  }

  const server = await startServer();
  const base = 'http://127.0.0.1:' + server.address().port;

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-page-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: CHROME,
    args: [
      '--disable-extensions-except=' + EXT_DIR,
      '--load-extension=' + EXT_DIR,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=DialMediaRouteProvider'
    ],
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN'
  });

  // 「复制」用例要读系统剪贴板才能真验证
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });

  const errors = [];
  context.on('page', (p) => {
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push('console.error: ' + m.text());
    });
  });

  try {
    console.log('\n[1] 扩展加载');
    let sw = context.serviceWorkers()[0];
    if (!sw) {
      try { sw = await context.waitForEvent('serviceworker', { timeout: 15000 }); } catch (e) { /* ignore */ }
    }
    check('service worker 已启动', !!sw, sw ? sw.url() : '没有 service worker');
    const extId = sw ? new URL(sw.url()).host : '';
    check('扩展 ID 可用', !!extId, extId);

    // 本地 file:// 的访问权限需要用户手动开，先探一下真实状态
    let fileAccess = null;
    if (extId) {
      const p = await context.newPage();
      await p.goto('chrome-extension://' + extId + '/src/reader.html');
      fileAccess = await p.evaluate(() => new Promise((r) => {
        try { chrome.extension.isAllowedFileSchemeAccess(r); }
        catch (e) { r(null); }
      }));
      await p.close();
    }

    console.log('\n[2] 打开 http 上的 .md（Content-Type: text/markdown）');
    const page = await context.newPage();
    const resp = await page.goto(base + '/notes.md', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#mdpv-root', { timeout: 10000 });
    check('响应状态 200', resp && resp.status() === 200, resp && String(resp.status()));

    check('页面被接管，生成了阅读容器', await page.locator('#mdpv-root').count() === 1);
    check('原来浏览器给的 <pre> 已被替换', await page.evaluate(() =>
      !document.querySelector('body > pre') && document.body.children.length === 1));

    const h1 = await page.locator('#mdpvArticle h1').first().textContent();
    check('标题渲染正确', (h1 || '').includes('网页模式测试'), String(h1));

    check('表格渲染', await page.locator('#mdpvArticle table.md-table').count() === 1);
    check('任务清单渲染', await page.locator('#mdpvArticle input.md-task').count() === 2);
    check('代码块渲染', await page.locator('#mdpvArticle .md-code-block code').count() === 1);
    check('顶栏显示文件名', (await page.locator('#mdpvName').textContent()) === 'notes.md',
      await page.locator('#mdpvName').textContent());

    await page.waitForFunction(() => {
      const img = document.querySelector('#mdpvArticle img.md-img');
      return !img || img.complete;
    }, { timeout: 5000 }).catch(() => {});
    const imgOk = await page.evaluate(() => {
      const img = document.querySelector('#mdpvArticle img.md-img');
      if (!img) return 'no-img';
      return img.complete && img.naturalWidth > 0
        ? true
        : 'w=' + img.naturalWidth + ' complete=' + img.complete + ' src=' + img.src;
    });
    check('相对路径图片按原 base 加载成功', imgOk === true, String(imgOk));

    await page.screenshot({ path: path.join(SHOT_DIR, '10-page-light.png') });

    console.log('\n[3] Mermaid 走离屏渲染');
    await page.waitForFunction(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return d && (d.classList.contains('ok') || d.classList.contains('error'));
    }, { timeout: 30000 });
    const dState = await page.evaluate(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return {
        ok: d.classList.contains('ok'),
        hasSvg: !!d.querySelector('.md-diagram-body svg'),
        err: (d.querySelector('.md-diagram-error span') || {}).textContent || ''
      };
    });
    check('图表渲染成功', dState.ok && dState.hasSvg, JSON.stringify(dState));
    // 这张是 1280x800，可以直接当商店截图（图表已渲染完）
    await page.screenshot({ path: path.join(SHOT_DIR, '16-page-store.png') });
    check('图表 SVG 有内容', await page.evaluate(() => {
      const s = document.querySelector('#mdpvArticle .md-diagram svg');
      return !!s && s.getBoundingClientRect().width > 20;
    }));

    console.log('\n[4] 工具栏：主题 / 字号 / 原文 / 复制');
    await page.click('[data-act="theme"]');
    await page.waitForTimeout(400);
    check('切到深色', await page.locator('#mdpv-root').getAttribute('data-theme') === 'dark');
    check('深色下图表按新配色重画', await page.waitForFunction(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return d && d.classList.contains('ok');
    }, { timeout: 30000 }).then(() => true).catch(() => false));
    await page.screenshot({ path: path.join(SHOT_DIR, '11-page-dark.png') });

    const before = await page.evaluate(() =>
      getComputedStyle(document.querySelector('#mdpv-root')).getPropertyValue('--font-size').trim());
    await page.click('[data-act="fontPlus"]');
    await page.waitForTimeout(300);
    const after = await page.evaluate(() =>
      getComputedStyle(document.querySelector('#mdpv-root')).getPropertyValue('--font-size').trim());
    check('字号能放大', before === '16px' && after === '17px', before + ' → ' + after);

    await page.click('[data-act="raw"]');
    await page.waitForTimeout(300);
    check('原文视图可见', await page.locator('#mdpvRaw').isVisible());
    check('渲染视图已隐藏', await page.locator('#mdpvArticle').isHidden());
    const rawText = await page.locator('#mdpvRaw').textContent();
    check('原文与服务器内容逐字一致', rawText === NOTE,
      rawText ? '长度 ' + rawText.length + ' vs ' + NOTE.length : 'null');
    await page.screenshot({ path: path.join(SHOT_DIR, '12-page-raw.png') });

    await page.click('[data-act="raw"]');
    await page.waitForTimeout(300);
    check('能切回渲染视图', await page.locator('#mdpvArticle').isVisible());

    // content script 跑在 isolated world，patch 页面里的 navigator.clipboard 抓不到它。
    // 直接读系统剪贴板才是真验证。
    await page.click('[data-act="copy"]');
    await page.waitForTimeout(600);
    const copied = await page.evaluate(() =>
      navigator.clipboard.readText().catch((e) => 'ERR:' + e.message));
    // Windows 剪贴板会把 \n 规范成 \r\n（系统级行为，粘贴到编辑器里就是普通换行），
    // 所以这里比的是内容一致，不是平台换行符。
    const normalized = typeof copied === 'string' ? copied.replace(/\r\n/g, '\n') : copied;
    let diffInfo = 'null';
    if (typeof normalized === 'string') {
      let i = 0;
      while (i < Math.min(normalized.length, NOTE.length) && normalized[i] === NOTE[i]) i++;
      diffInfo = '长度 ' + normalized.length + ' vs ' + NOTE.length + '，首个差异在 ' + i +
        '：' + JSON.stringify(normalized.slice(Math.max(0, i - 12), i + 12)) +
        ' ≠ ' + JSON.stringify(NOTE.slice(Math.max(0, i - 12), i + 12));
    }
    check('复制的是 Markdown 原文', normalized === NOTE, diffInfo);
    check('复制后有提示', /已复制/.test(await page.locator('#mdpvToast').textContent().catch(() => '')), '');

    console.log('\n[5] 站内锚点跳转');
    const jumped = await page.evaluate(async () => {
      const main = document.querySelector('#mdpvMain');
      main.scrollTop = 0;
      const link = document.querySelector('#mdpvArticle a.md-link[href^="#"]');
      if (!link) return 'no-link';
      link.click();
      await new Promise((r) => setTimeout(r, 700));
      const target = document.querySelector('#mdpvArticle [data-slug="安装步骤"]');
      return target ? main.scrollTop > 0 || window.location.hash.length > 1 : 'no-target';
    });
    check('中文标题锚点能跳', jumped === true, String(jumped));

    console.log('\n[6] 刷新后记得主题 / 字号 / 阅读位置');
    const scrollTarget = await page.evaluate(() => {
      const m = document.querySelector('#mdpvMain');
      const max = m.scrollHeight - m.clientHeight;
      const t = Math.max(0, Math.min(400, Math.round(max * 0.7)));
      m.scrollTop = t;
      return t;
    });
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#mdpv-root', { timeout: 10000 });
    await page.waitForTimeout(1200);

    check('刷新后仍是深色', await page.locator('#mdpv-root').getAttribute('data-theme') === 'dark');
    const fontAfterReload = await page.evaluate(() =>
      getComputedStyle(document.querySelector('#mdpv-root')).getPropertyValue('--font-size').trim());
    check('刷新后字号仍是 17px', fontAfterReload === '17px', fontAfterReload);
    const scrolled = await page.evaluate(() => document.querySelector('#mdpvMain').scrollTop);
    check('刷新后回到上次的阅读位置', Math.abs(scrolled - scrollTarget) < 60,
      '期望 ' + scrollTarget + '，实际 ' + scrolled);

    console.log('\n[7] 页面 CSP 为 default-src none 时照样能渲染');
    const cspPage = await context.newPage();
    await cspPage.goto(base + '/csp.md', { waitUntil: 'domcontentloaded' });
    await cspPage.waitForSelector('#mdpv-root', { timeout: 10000 });
    check('CSP 页面仍被接管', await cspPage.locator('#mdpv-root').count() === 1);
    await cspPage.waitForFunction(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return d && (d.classList.contains('ok') || d.classList.contains('error'));
    }, { timeout: 30000 });
    check('CSP 页面里图表也渲染出来了', await cspPage.evaluate(() => {
      const d = document.querySelector('#mdpvArticle .md-diagram');
      return d.classList.contains('ok') && !!d.querySelector('svg');
    }));
    await cspPage.screenshot({ path: path.join(SHOT_DIR, '13-page-csp.png') });
    await cspPage.close();

    console.log('\n[8] 服务器按 text/plain 发 .md（另一条检测分支）');
    const plainPage = await context.newPage();
    await plainPage.goto(base + '/plain.md', { waitUntil: 'domcontentloaded' });
    await plainPage.waitForSelector('#mdpv-root', { timeout: 10000 }).catch(() => {});
    check('text/plain 的 .md 也被接管', await plainPage.locator('#mdpv-root').count() === 1);
    check('正文照样渲染', (await plainPage.locator('#mdpvArticle h1').first().textContent() || '')
      .includes('网页模式测试'));
    await plainPage.close();

    console.log('\n[9] 不误伤：URL 以 .md 结尾的 HTML 页面');
    const fakePage = await context.newPage();
    await fakePage.goto(base + '/fake.md', { waitUntil: 'domcontentloaded' });
    await fakePage.waitForTimeout(900);
    check('没有生成阅读容器', await fakePage.locator('#mdpv-root').count() === 0);
    check('原页面 h1 还在', await fakePage.locator('#real').count() === 1);
    const bodyHtml = await fakePage.evaluate(() => document.body.innerHTML);
    check('原页面结构没被动过', bodyHtml.includes('不该被接管'));
    await fakePage.close();

    await page.close();

    console.log('\n[10] 本地 file:// 的 .md');
    if (fileAccess === true) {
      const tmp = path.join(os.tmpdir(), 'mdpv-local-test.md');
      fs.writeFileSync(tmp, NOTE, 'utf-8');
      const filePage = await context.newPage();
      await filePage.goto('file:///' + tmp.replace(/\\/g, '/'), { waitUntil: 'domcontentloaded' });
      const mounted = await filePage.waitForSelector('#mdpv-root', { timeout: 8000 })
        .then(() => true).catch(() => false);
      check('本地 .md 文件被接管', mounted);
      if (mounted) {
        check('本地文件正文渲染正确',
          (await filePage.locator('#mdpvArticle h1').first().textContent() || '').includes('网页模式测试'));
        await filePage.screenshot({ path: path.join(SHOT_DIR, '14-page-file.png') });
      }
      await filePage.close();
      try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
    } else {
      console.log('  · 跳过：chrome.extension.isAllowedFileSchemeAccess() = ' + fileAccess +
        '（这是浏览器级开关，需要用户在扩展详情里手动勾选，自动化环境改不了）');
    }

    console.log('\n[11] 没开文件访问权限时，阅读器里要给提示');
    const noAccess = await context.newPage();
    await noAccess.addInitScript(() => {
      // 把浏览器级开关伪造成「关着」，验证提示条真的会出现
      try {
        Object.defineProperty(chrome.extension, 'isAllowedFileSchemeAccess', {
          configurable: true,
          value: (cb) => cb(false)
        });
      } catch (e) { /* 改不了就跳过 */ }
    });
    await noAccess.goto('chrome-extension://' + extId + '/src/reader.html');
    const bannerShown = await noAccess.waitForSelector('#fileBanner:not([hidden])', { timeout: 4000 })
      .then(() => true).catch(() => false);
    check('未授权时显示「去开启」提示条', bannerShown);
    if (bannerShown) {
      const txt = await noAccess.locator('#fileText').textContent();
      check('提示文案说清了怎么解决', /允许访问文件网址/.test(txt), txt);
      await noAccess.screenshot({ path: path.join(SHOT_DIR, '15-file-banner.png') });
    }
    await noAccess.close();

    console.log('\n[12] 控制台干净');
    const realErrors = errors.filter((e) =>
      !/Failed to load resource|net::ERR_FILE_NOT_FOUND|ERR_INVALID_URL|Content Security Policy/.test(e));
    check('没有未预期错误', realErrors.length === 0, realErrors.slice(0, 4).join(' | '));

    console.log('\n' + (fail === 0 ? 'PASS' : 'FAIL') + '  ' + pass + ' passed, ' + fail + ' failed');
    console.log('截图目录：' + SHOT_DIR);
  } finally {
    await context.close();
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => {
  console.error('\n测试崩溃：', err);
  process.exit(3);
});
