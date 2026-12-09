/**
 * 端到端冒烟测试：node tools/e2e-smoke.js
 *
 * 做三件事：
 *  1) 用本机 Chromium 真正加载扩展（MV3），确认 manifest / service worker 能起来
 *  2) 往 IndexedDB 注入一份「上次的工作区快照」，reload 后验证记忆恢复链路
 *  3) 逐项点主题、字号、宽度、大纲、搜索、文档切换，并截图
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright-core');

// 默认测源码目录；设 MD_READER_EXT_DIR 可以改测「解压后的商店包」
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

const SAMPLE_README = `---
title: 入门指南
tags: [markdown, reader]
---

# 拾光阅读器

这是一个**测试文档**，用来验证渲染管线。

## 二级标题

段落里包含 \`行内代码\`、[外链](https://example.com)、[站内链接](./安装.md) 和 *斜体*。

### 三级标题

- 列表项一
- 列表项二
  - 嵌套项 A
  - 嵌套项 B
- [x] 已完成的任务
- [ ] 待办的任务

| 列一 | 列二 | 右对齐 |
|:--|:--:|--:|
| a | b | 1 |
| c | d | 22 |

> 引用块第一行
> > 嵌套引用

\`\`\`javascript
const x = 1;
if (x < 2 && x > 0) console.log('hi');
\`\`\`

![示意图](./img/demo.png)

---

结尾段落。
`;

const SAMPLE_INSTALL = `# 安装说明

## 依赖

1. Chrome 102+
2. 无需联网

## 步骤

- 打开扩展管理页
- 开启开发者模式
- 加载已解压的扩展
`;

const SAMPLE_ARCH = `# 架构设计

## 分层

正文内容，用于验证搜索定位。

## 数据流

文件系统 → 渲染 → 展示。

## 流程图

\`\`\`mermaid
graph TD
  A[选择目录] --> B{有权限?}
  B -->|是| C[扫描磁盘]
  B -->|否| D[读缓存快照]
  C --> E[渲染 Markdown]
  D --> E
\`\`\`

## 时序图

\`\`\`mermaid
sequenceDiagram
  participant U as 用户
  participant R as 阅读器
  U->>R: 打开文档
  R-->>U: 渲染结果
\`\`\`
`;

const SAMPLE_DRAFT = `# 未完成的草稿

只有一段话，用来测试空标题的大纲行为。
`;

// 真实目录（OPFS）里那篇架构文档的内容，复制原文用例要逐字节比对
const DISK_ARCH = '# 架构\n\n分层说明。\n';

// 语法错误的图表：验证降级不拖垮整篇文档
const BAD_MERMAID = '# 坏图\n\n```mermaid\ngraph TD\n  A[ --> ) 语法乱写\n```\n\n结尾段落仍应可读。\n';

/** 拦下 navigator.clipboard.writeText 实际写入的文本，供复制类断言使用 */
async function spyClipboard(page) {
  await page.evaluate(() => {
    window.__copied = null;
    const orig = navigator.clipboard && navigator.clipboard.writeText
      ? navigator.clipboard.writeText.bind(navigator.clipboard) : null;
    if (orig) {
      navigator.clipboard.writeText = async (t) => {
        window.__copied = t;
        try { await orig(t); } catch (e) { /* 系统剪贴板被拒不影响断言 */ }
      };
    }
  });
}

function buildPayload() {
  const files = [
    { path: '入门/README.md', text: SAMPLE_README, size: SAMPLE_README.length, mtime: 1761200000000 },
    { path: '入门/安装.md', text: SAMPLE_INSTALL, size: SAMPLE_INSTALL.length, mtime: 1761200100000 },
    { path: '进阶/架构.md', text: SAMPLE_ARCH, size: SAMPLE_ARCH.length, mtime: 1761200200000 },
    { path: '草稿/未完成.md', text: SAMPLE_DRAFT, size: SAMPLE_DRAFT.length, mtime: 1761200300000 }
  ];

  const tree = {
    kind: 'dir',
    name: '我的笔记',
    path: '',
    children: [
      {
        kind: 'dir', name: '入门', path: '入门/', children: [
          { kind: 'file', name: 'README.md', path: '入门/README.md', size: 1234, mtime: 1761200000000 },
          { kind: 'file', name: '安装.md', path: '入门/安装.md', size: 260, mtime: 1761200100000 }
        ]
      },
      {
        kind: 'dir', name: '进阶', path: '进阶/', children: [
          { kind: 'file', name: '架构.md', path: '进阶/架构.md', size: 180, mtime: 1761200200000 }
        ]
      },
      {
        kind: 'dir', name: '草稿', path: '草稿/', children: [
          { kind: 'file', name: '未完成.md', path: '草稿/未完成.md', size: 90, mtime: 1761200300000 }
        ]
      }
    ]
  };

  return {
    files,
    workspace: {
      source: 'dir',
      rootName: '我的笔记',
      handle: null,
      handles: null,
      tree,
      expanded: ['入门/', '进阶/'],
      scrolls: {},
      lastPath: '入门/README.md',
      savedAt: Date.now()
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
      const fsos = t.objectStore('files');
      p.files.forEach((f) => fsos.put(f));
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    db.close();
  }, payload);
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  if (!fs.existsSync(CHROME)) {
    console.error('找不到 Chromium：' + CHROME);
    process.exit(2);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'md-reader-profile-'));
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
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN'
  });

  const errors = [];
  context.on('page', (p) => {
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push('console.error: ' + m.text());
    });
  });

  console.log('\n[1] 扩展加载');
  let sw = context.serviceWorkers()[0];
  if (!sw) {
    try { sw = await context.waitForEvent('serviceworker', { timeout: 15000 }); } catch (e) { /* ignore */ }
  }
  check('Service Worker 已注册', !!sw);

  const extId = sw ? new URL(sw.url()).host : null;
  check('拿到扩展 ID', !!extId, extId || '');
  if (!extId) { await context.close(); process.exit(1); }

  const readerUrl = `chrome-extension://${extId}/src/reader.html`;
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console.error: ' + m.text());
  });

  console.log('\n[2] 首次打开（空工作区）');
  await page.goto(readerUrl);
  await page.waitForTimeout(600);
  check('页面标题正确', (await page.title()).includes('Markdown'));
  check('无 JavaScript 运行时错误', errors.length === 0, errors.join(' | '));
  check('欢迎页可见', await page.locator('#welcome').isVisible());
  await page.screenshot({ path: path.join(SHOT_DIR, '01-welcome-light.png') });

  console.log('\n[2b] 浏览器能力探测（记忆功能的地基）');
  const caps = await page.evaluate(async () => {
    const r = {
      showDirectoryPicker: typeof window.showDirectoryPicker === 'function',
      showOpenFilePicker: typeof window.showOpenFilePicker === 'function',
      opfs: !!(navigator.storage && navigator.storage.getDirectory),
      handleRoundTrip: false,
      handleName: null,
      error: null
    };
    try {
      const root = await navigator.storage.getDirectory();
      const db = await new Promise((res, rej) => {
        const q = indexedDB.open('md-reader-db', 1);
        q.onupgradeneeded = () => {
          const d = q.result;
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
          if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'path' });
        };
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      await new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').put(root, 'handleProbe');
        t.oncomplete = res;
        t.onerror = () => rej(t.error);
      });
      const back = await new Promise((res, rej) => {
        const t = db.transaction('kv', 'readonly');
        const rq = t.objectStore('kv').get('handleProbe');
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
      });
      r.handleRoundTrip = back instanceof FileSystemDirectoryHandle;
      r.handleName = back && back.name;
      await new Promise((res) => {
        const t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').delete('handleProbe');
        t.oncomplete = res;
      });
      db.close();
    } catch (e) {
      r.error = String((e && e.message) || e);
    }
    return r;
  });

  check('扩展页可用 showDirectoryPicker', caps.showDirectoryPicker);
  check('扩展页可用 showOpenFilePicker', caps.showOpenFilePicker);
  check('文件句柄能存进 IndexedDB 再读回', caps.handleRoundTrip,
    caps.error || ('name=' + caps.handleName));

  console.log('\n[3] 注入工作区快照 → 重新打开，验证「记忆」');
  await seed(page, buildPayload());
  await page.reload();
  await page.waitForTimeout(900);

  const rootName = await page.locator('#rootName').textContent();
  check('恢复了上次的目录名', rootName.includes('我的笔记'), rootName);

  const fileNodes = await page.locator('.node.file').count();
  // 入门/ 和 进阶/ 是展开的（各 2 + 1 篇），草稿/ 折叠不渲染子项
  check('文件树渲染出 3 个可见文件节点', fileNodes === 3, '实际 ' + fileNodes);

  const dirNodes = await page.locator('.node.dir').count();
  check('渲染出 3 个目录节点', dirNodes === 3, '实际 ' + dirNodes);

  const activePath = await page.locator('.node.file.active').getAttribute('data-path');
  check('自动打开了上次阅读的文件', activePath === '入门/README.md', String(activePath));

  console.log('\n[4] Markdown 渲染');
  const h1 = await page.locator('#article h1').first().textContent();
  check('H1 渲染正常', h1.includes('拾光阅读器'), h1);
  check('加粗', await page.locator('#article strong').count() > 0);
  check('行内代码', await page.locator('#article code.md-code-inline').count() > 0);
  check('代码块 + 语言标注', await page.locator('#article .md-code-lang').count() > 0);
  check('表格', await page.locator('#article table.md-table').count() === 1);
  check('嵌套列表', await page.locator('#article ul ul').count() > 0);
  check('任务列表勾选框', await page.locator('#article input.md-task').count() === 2);
  const bq = await page.locator('#article blockquote').count();
  check('引用块 + 嵌套引用（2 层）', bq === 2, '实际 ' + bq);
  check('front matter 折叠块', await page.locator('#article .md-front-matter').count() === 1);
  check('图片相对路径被标为未找到（无磁盘权限）',
    await page.locator('#article .md-img-broken').count() === 1);
  check('外链带 target=_blank', await page.locator('#article a.md-link-external').count() > 0);

  console.log('\n[4b] Mermaid 图表');
  await page.locator('.node.file[data-path="进阶/架构.md"]').click();
  await page.waitForTimeout(400);
  check('mermaid 围栏变成了图表容器',
    await page.locator('#article .md-diagram[data-diagram="mermaid"]').count() === 2,
    '实际 ' + await page.locator('#article .md-diagram').count());

  // 3.5MB 的 mermaid 是点开文档才按需加载的，给足时间
  await page.locator('#article .md-diagram svg').first()
    .waitFor({ state: 'attached', timeout: 25000 }).catch(() => {});
  const svgCount = await page.locator('#article .md-diagram svg').count();
  check('两张图都渲染出 SVG', svgCount === 2, '实际 ' + svgCount);

  const diagramText = svgCount
    ? await page.locator('#article .md-diagram svg').first().evaluate((n) => n.textContent || '')
    : '';
  check('图内中文标签渲染正确', diagramText.includes('选择目录'), JSON.stringify(diagramText.slice(0, 80)));
  check('loading 占位已清除', await page.locator('#article .md-diagram-loading').count() === 0);
  check('容器标记为渲染成功', await page.locator('#article .md-diagram.ok').count() === 2);
  check('渲染失败提示未出现', await page.locator('#article .md-diagram-error').count() === 0);
  check('SVG 宽度自适应容器', await page.evaluate(() => {
    const s = document.querySelector('#article .md-diagram svg');
    if (!s) return false;
    const w = s.getBoundingClientRect().width;
    const box = s.closest('.md-diagram').getBoundingClientRect().width;
    return w > 0 && w <= box + 1;
  }));
  check('图表缩放克制（不超过自然宽 1.5 倍）', await page.evaluate(() => {
    const s = document.querySelector('#article .md-diagram svg');
    if (!s || !s.viewBox || !s.viewBox.baseVal.width) return false;
    const nat = s.viewBox.baseVal.width;
    const box = s.closest('.md-diagram').getBoundingClientRect().width;
    const w = s.getBoundingClientRect().width;
    return w <= Math.min(nat * 1.5, box) + 2;
  }));

  // 源码 / 图表切换
  const firstDiagram = page.locator('#article .md-diagram').first();
  await firstDiagram.locator('[data-diagram-src]').click();
  await page.waitForTimeout(120);
  check('点「源码」展开原始 mermaid',
    await firstDiagram.locator('.md-diagram-src').isVisible());
  const srcText = await firstDiagram.locator('.md-diagram-src code').textContent();
  check('源码是原始 mermaid 文本', srcText.includes('graph TD') && srcText.includes('选择目录'), srcText.slice(0, 40));
  check('SVG 仍留在页面上（切源码不销毁图表）',
    await firstDiagram.locator('.md-diagram-body svg').count() === 1);
  await firstDiagram.locator('[data-diagram-src]').click();
  await page.waitForTimeout(120);
  check('再点一次收起源码', await firstDiagram.locator('.md-diagram-src').isHidden());

  // 图表块右上角的「复制」复制的应该是 mermaid 源码
  await spyClipboard(page);
  await firstDiagram.locator('[data-copy]').click();
  await page.waitForTimeout(300);
  const diagramCopied = await page.evaluate(() => window.__copied);
  check('图表块的复制按钮复制 mermaid 源码',
    !!diagramCopied && diagramCopied.includes('graph TD') && diagramCopied.includes('选择目录'),
    diagramCopied ? JSON.stringify(diagramCopied.slice(0, 30)) : 'null');

  await page.screenshot({ path: path.join(SHOT_DIR, '07-mermaid-light.png') });

  // 明暗切换后图表要按新配色重画
  const svgBefore = await page.locator('#article .md-diagram svg').first().evaluate((n) => n.outerHTML.length + '|' + n.outerHTML.slice(0, 300));
  await page.click('#btnTheme');
  await page.waitForTimeout(2500);
  const svgAfter = await page.locator('#article .md-diagram svg').first().evaluate((n) => n.outerHTML.length + '|' + n.outerHTML.slice(0, 300));
  check('切深色后图表被重画（配色变化）', svgBefore !== svgAfter,
    svgBefore.slice(0, 40) + ' vs ' + svgAfter.slice(0, 40));
  check('重画后仍是 2 张 SVG', await page.locator('#article .md-diagram svg').count() === 2);
  check('重画后没有报错块', await page.locator('#article .md-diagram-error').count() === 0);
  await page.screenshot({ path: path.join(SHOT_DIR, '08-mermaid-dark.png') });

  await page.click('#btnTheme');   // 回到浅色
  await page.waitForTimeout(2000);
  await page.locator('.node.file[data-path="入门/README.md"]').click();
  await page.waitForTimeout(400);

  console.log('\n[5] 大纲');
  const tocItems = await page.locator('#tocList .toc-item').count();
  check('大纲条目数 = 3（h1 + h2 + h3）', tocItems === 3, '实际 ' + tocItems);
  await page.locator('#tocList .toc-item').nth(1).click();
  await page.waitForTimeout(500);
  const scrolled = await page.evaluate(() => document.getElementById('articleWrap').scrollTop);
  check('点大纲能滚动正文', scrolled > 0, 'scrollTop=' + scrolled);

  console.log('\n[6] 主题 / 字号 / 宽度');
  const themeBefore = await page.getAttribute('html', 'data-theme');
  await page.click('#btnTheme');
  await page.waitForTimeout(150);
  const themeAfter = await page.getAttribute('html', 'data-theme');
  check('主题按钮切换生效', themeBefore !== themeAfter, themeBefore + ' → ' + themeAfter);

  const bgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('深色模式背景变深', bgDark !== 'rgb(255, 255, 255)', bgDark);
  await page.screenshot({ path: path.join(SHOT_DIR, '02-reader-dark.png') });

  const fsBefore = await page.evaluate(() => document.getElementById('article').style.fontSize ||
    getComputedStyle(document.getElementById('article')).fontSize);
  await page.click('#btnFontPlus');
  await page.waitForTimeout(120);
  const fsAfter = await page.evaluate(() => getComputedStyle(document.getElementById('article')).fontSize);
  check('字号 + 生效', parseFloat(fsAfter) > parseFloat(fsBefore), fsBefore + ' → ' + fsAfter);

  await page.click('#btnWidth');
  await page.waitForTimeout(150);
  const cw = await page.evaluate(() => getComputedStyle(document.getElementById('article')).maxWidth);
  check('正文宽度切换生效', cw !== '880px', cw);

  // 回到浅色再截图
  await page.click('#btnTheme');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOT_DIR, '03-reader-light.png') });

  console.log('\n[7] 搜索');
  await page.click('#searchInput');
  await page.fill('#searchInput', '安装');
  await page.waitForTimeout(400);
  check('搜索结果面板出现', await page.locator('#searchPanel').isVisible());
  const spItems = await page.locator('.sp-item').count();
  check('搜索命中 ≥1 篇', spItems >= 1, '实际 ' + spItems);
  await page.locator('.sp-item').first().click();
  await page.waitForTimeout(500);
  const nowPath = await page.locator('.node.file.active').getAttribute('data-path');
  check('点搜索结果切换了文档', !!nowPath, String(nowPath));
  check('搜索词在正文高亮', await page.locator('#article mark').count() > 0);
  await page.screenshot({ path: path.join(SHOT_DIR, '04-search.png') });

  console.log('\n[8] 目录折叠 / 文档切换');
  await page.click('#searchClear').catch(() => {});
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const before = await page.locator('.node.file').count();
  await page.locator('.node.dir[data-path="草稿/"]').click();
  await page.waitForTimeout(250);
  const after = await page.locator('.node.file').count();
  check('展开目录后文件数增加', after > before, before + ' → ' + after);

  await page.locator('.node.file[data-path="进阶/架构.md"]').click();
  await page.waitForTimeout(400);
  const archH1 = await page.locator('#article h1').first().textContent();
  check('切换文档渲染正确', archH1.includes('架构设计'), archH1);

  console.log('\n[9] 侧栏 / 大纲开关');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(300);
  check('Ctrl+B 隐藏侧栏', await page.evaluate(() => document.getElementById('layout').classList.contains('hide-sidebar')));
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(300);
  check('Ctrl+B 再按下恢复侧栏', await page.evaluate(() => !document.getElementById('layout').classList.contains('hide-sidebar')));

  console.log('\n[10] 刷新后仍记得当前文件');
  await page.reload();
  await page.waitForTimeout(900);
  const afterReload = await page.locator('.node.file.active').getAttribute('data-path');
  check('重开仍是上次的文件', afterReload === '进阶/架构.md', String(afterReload));

  console.log('\n[11] 真实目录扫描（用 OPFS 句柄顶替系统选择框，其余代码原样执行）');
  // 把原生目录选择框替换成 OPFS 里的真实目录：权限、递归扫描、并发读取、
  // 忽略规则、持久化、重开恢复 —— 全都走生产代码路径。
  await page.addInitScript((archText) => {
    try {
      FileSystemHandle.prototype.queryPermission = async () => 'granted';
      FileSystemHandle.prototype.requestPermission = async () => 'granted';
    } catch (e) { /* ignore */ }

    window.__mdSeed = (async () => {
      const root = await navigator.storage.getDirectory();
      const mkdirp = async (p) => {
        let cur = root;
        for (const seg of p.split('/').filter(Boolean)) {
          cur = await cur.getDirectoryHandle(seg, { create: true });
        }
        return cur;
      };
      const write = async (p, text) => {
        const i = p.lastIndexOf('/');
        const dir = await mkdirp(p.slice(0, i));
        const fh = await dir.getFileHandle(p.slice(i + 1), { create: true });
        const w = await fh.createWritable();
        await w.write(text);
        await w.close();
      };
      await write('我的笔记/入门/README.md', '# 从磁盘读到的标题\n\n这是真实文件内容。\n\n## 小节\n\n- 甲\n- 乙\n');
      await write('我的笔记/入门/安装.md', '# 安装\n\n步骤若干。\n');
      await write('我的笔记/进阶/架构.md', archText);
      await write('我的笔记/说明.txt', '纯 txt 也能读。\n');
      await write('我的笔记/.git/config.md', '# 应被忽略\n');
      await write('我的笔记/node_modules/pkg/readme.md', '# 应被忽略\n');
      await write('我的笔记/图片.png', 'not an image');
      return true;
    })();

    window.showDirectoryPicker = async () => {
      await window.__mdSeed;
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle('我的笔记');
    };
  }, DISK_ARCH);

  await page.reload();
  await page.waitForTimeout(800);
  await page.click('#btnOpenDir');
  await page.waitForTimeout(2200);

  const realRoot = await page.locator('#rootName').textContent();
  check('目录名来自真实句柄', realRoot.includes('我的笔记'), realRoot);

  const paths = await page.$$eval('.node.file', (ns) => ns.map((n) => n.dataset.path));
  check('扫描到 4 篇（3 md + 1 txt）', paths.length === 4, JSON.stringify(paths));
  check('.git 被忽略', !paths.some((p) => p.includes('.git')), JSON.stringify(paths));
  check('node_modules 被忽略', !paths.some((p) => p.includes('node_modules')), JSON.stringify(paths));
  check('.png 未被当成文档', !paths.some((p) => p.endsWith('.png')), JSON.stringify(paths));
  check('.txt 被收录', paths.some((p) => p.endsWith('说明.txt')), JSON.stringify(paths));

  const activePathReal = await page.locator('.node.file.active').getAttribute('data-path');
  const firstVisible = await page.locator('.node.file').first().getAttribute('data-path');
  check('默认打开树里第一个文件', activePathReal === firstVisible, activePathReal + ' vs ' + firstVisible);

  const diskH1 = await page.locator('#article h1').first().textContent();
  const knownTitles = ['从磁盘读到的标题', '架构', '安装', '纯 txt 也能读'];
  check('正文来自磁盘真实内容', knownTitles.some((t) => diskH1.includes(t)), diskH1);

  const status = await page.locator('#statusText').textContent();
  check('状态栏已标记同步磁盘', /篇/.test(status) && !/缓存/.test(status), status);
  await page.screenshot({ path: path.join(SHOT_DIR, '06-real-dir.png') });

  console.log('\n[12] 关掉再开，目录和文件都还记得');
  await page.reload();
  await page.waitForTimeout(2500);
  const reopenedPath = await page.locator('.node.file.active').getAttribute('data-path');
  check('重开后自动打开上次文件', reopenedPath === activePathReal, reopenedPath + ' vs ' + activePathReal);
  const reopenedH1 = await page.locator('#article h1').first().textContent();
  check('重开后正文正确', knownTitles.some((t) => reopenedH1.includes(t)), reopenedH1);
  const reopenedStatus = await page.locator('#statusText').textContent();
  check('重开后已重新同步磁盘', /已同步磁盘/.test(reopenedStatus), reopenedStatus);

  console.log('\n[13] 一键复制 Markdown 原文');
  await page.locator('.node.file[data-path="进阶/架构.md"]').click();
  await page.waitForTimeout(500);

  check('复制按钮在有文档时可用', await page.locator('#btnCopySource').isEnabled());
  check('剪贴板写入 API 可用', await page.evaluate(() =>
    !!(navigator.clipboard && typeof navigator.clipboard.writeText === 'function')));

  await spyClipboard(page);
  await page.click('#btnCopySource');
  await page.waitForTimeout(400);
  const copied = await page.evaluate(() => window.__copied);
  check('复制内容非空', !!copied && copied.length > 0, String(copied && copied.length));
  check('与源文件逐字节一致（不做任何加工）', copied === DISK_ARCH,
    JSON.stringify(copied) + ' vs ' + JSON.stringify(DISK_ARCH));
  check('保留 Markdown 原始标记', !!copied && copied.includes('# 架构') && copied.includes('分层说明'),
    copied ? JSON.stringify(copied.slice(0, 24)) : 'null');

  const toastText = await page.locator('#toast').textContent().catch(() => '');
  check('弹出的提示说明已复制', /已复制/.test(toastText), toastText);

  // 快捷键 Ctrl+Shift+C 走同一条路
  await page.evaluate(() => { window.__copied = null; });
  await page.keyboard.press('Control+Shift+C');
  await page.waitForTimeout(400);
  const copiedByKey = await page.evaluate(() => window.__copied);
  check('Ctrl+Shift+C 也能复制原文', copiedByKey === DISK_ARCH,
    copiedByKey ? '长度 ' + copiedByKey.length : 'null');

  console.log('\n[13b] 图表语法错误时的降级');
  await seed(page, {
    files: [{ path: '坏图.md', text: BAD_MERMAID, size: BAD_MERMAID.length, mtime: Date.now() }],
    workspace: {
      source: 'dir',
      rootName: '探针',
      handle: null,
      handles: null,
      tree: {
        kind: 'dir', name: '探针', path: '',
        children: [{ kind: 'file', name: '坏图.md', path: '坏图.md', size: BAD_MERMAID.length, mtime: Date.now() }]
      },
      expanded: [],
      scrolls: {},
      lastPath: '坏图.md',
      savedAt: Date.now()
    }
  });
  await page.reload();
  await page.waitForTimeout(3000);

  check('坏图显示错误块', await page.locator('#article .md-diagram-error').count() === 1);
  check('失败时自动展开原始源码', await page.locator('#article .md-diagram-src').isVisible());
  const errMsg = await page.locator('#article .md-diagram-error span').first().textContent();
  check('错误提示有中文归因', /语法有误/.test(errMsg), errMsg.slice(0, 60));
  check('错误块没有吞掉整篇文档', (await page.locator('#article p').last().textContent()).includes('结尾段落'),
    await page.locator('#article p').last().textContent());
  await page.screenshot({ path: path.join(SHOT_DIR, '09-mermaid-error.png') });

  console.log('\n[14] 控制台干净');
  const realErrors = errors.filter((e) =>
    !/Failed to load resource|net::ERR_FILE_NOT_FOUND|ERR_INVALID_URL/.test(e));
  check('没有未预期错误', realErrors.length === 0, realErrors.slice(0, 4).join(' | '));

  await page.screenshot({ path: path.join(SHOT_DIR, '05-final.png') });

  console.log('\n' + (fail === 0 ? 'PASS' : 'FAIL') + '  ' + pass + ' passed, ' + fail + ' failed');
  console.log('截图目录：' + SHOT_DIR);

  await context.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => {
  console.error('\n测试崩溃：', err);
  process.exit(3);
});
