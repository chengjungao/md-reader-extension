# 拾光 Markdown 阅读器

一个 Chrome / Edge 扩展，用来**把整个本地目录的 Markdown 当作电子书来读**。
打开过的目录会被记住，下次点开图标直接续读——不用再找文件夹。

也可以什么都不点：**在浏览器里直接打开一个 `.md`，它会当场渲染成文章**（本地文件、网上的 raw 链接都行）。

![浅色主题](docs/screenshot-light.png)

<details>
<summary>深色主题</summary>

![深色主题](docs/screenshot-dark.png)

</details>

<details>
<summary>Mermaid 图表</summary>

![Mermaid 图表](docs/screenshot-mermaid.png)

</details>

---

## 一、核心需求

| 需求 | 实现方式 |
|---|---|
| **读本地文件或文件夹** | File System Access API：`showDirectoryPicker` 递归扫描整个目录；`showOpenFilePicker` 选单/多文件；也支持把文件夹或 `.md` 直接拖进窗口 |
| **直接用浏览器打开 .md 也能生效** | content script 按 `document.contentType` 判断是不是真的 Markdown 文档，是就把整页接管成阅读视图；图表走扩展的离屏文档渲染，不受网站 CSP 限制 |
| **有记忆，不用每次重开** | 目录句柄（`FileSystemDirectoryHandle`）和每篇文档的文本快照都写进 IndexedDB。重开自动恢复目录树、上次读的文件、滚动位置、折叠状态，甚至字号主题 |
| **浅色 / 深色** | 全程 CSS 变量驱动，点击工具栏月亮图标切换，`Shift+点击` 回到跟随系统 |

**关键点：权限掉了也能读。** 浏览器重新索要文件权限时，扩展先用 IndexedDB 里的内容快照把文档渲染出来，正文不会空白；点「重新连接」再同步磁盘最新内容。

---

## 二、安装

1. 打开 `chrome://extensions/`（Edge 是 `edge://extensions/`）
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选中本目录 `D:\Works\md-reader-extension`
4. 工具栏出现蓝色 `M` 图标，点击打开阅读器（或按 `Ctrl+Shift+M`）
5. 想用「双击本地 `.md` 直接渲染」的话，再在扩展详情页里打开「**允许访问文件网址**」（详见第三节）

> 要求 Chrome / Edge **109+**（离屏文档 API）。Firefox 不支持 File System Access API，用不了。

---

## 三、直接用浏览器打开 .md

不用点图标、不用进阅读器。在浏览器里打开一个 `.md`——本地文件双击、或网上的 raw 链接——扩展会把页面接管成阅读视图：

![网页模式](docs/screenshot-page.png)

| 场景 | 表现 |
|---|---|
| `file:///D:/notes/README.md` | 渲染成文章，相对图片照常显示 |
| `https://…/raw/main/README.md` | 同上；服务器发 `text/markdown` 或 `text/plain` 都认 |
| 页面带最严的 CSP（`default-src 'none'`） | 照样渲染，图表也能画出来 |
| URL 以 `.md` 结尾但内容是 HTML（例如 GitHub 的文件页） | **不接管**，原页面一个字节都不动 |

顶栏一排动作：`原文`（切回 Markdown 源码，`Ctrl+Shift+E`）、`A−` / `A+` 字号、主题、`复制`。
主题、字号、阅读位置和阅读器共用同一份偏好，两边永远一致。

### 本地文件要先开一个开关

浏览器默认不允许扩展碰 `file://`，这个开关只能你来勾：

1. 打开 `chrome://extensions/`（Edge 是 `edge://extensions/`）
2. 找到本扩展 →「详细信息」
3. 打开「**允许访问文件网址**」

没开的时候，阅读器页面上会有一条提示条，点「去开启」直接跳到这个开关。
网上的 `.md`（`http` / `https`）不需要这个授权。

### 图表为什么要绕一圈

网页模式的脚本跑在**别人的页面**上，CSP 由网站决定。`raw.githubusercontent.com` 发的是 `default-src 'none'`，
往页面里插 `<script src="mermaid.min.js">` 会被直接拦掉。

所以图表渲染搬到了扩展自己的**离屏文档**（`chrome.offscreen`，属于扩展环境，只受 `script-src 'self'` 约束）：
页面把 mermaid 源码发过去，那边渲染完只回一个 SVG 字符串。这个离屏文档只在文档里真有 ` ```mermaid ` 时才创建。

同一套设计也解释了为什么**不需要** `host_permissions` —— content script 的匹配范围只有 `.md` 路径，
不是「所有网站」。

---

## 四、功能

| 能力 | 说明 |
|---|---|
| 目录树 | 按名称自然排序（中文按拼音），文件夹可折叠，空目录自动隐藏 |
| 全文搜索 | `Ctrl+K`，文件名和正文一起搜；结果带上下文片段，点进去正文里黄色高亮并自动滚到第一处 |
| 大纲 | 从标题自动生成，滚动时联动高亮，点击跳转 |
| 站内链接 | `[看这里](./另一篇.md)` 直接在当前窗口跳转，支持 `#锚点`（按标题文本模糊匹配） |
| 相对图片 | `![](./img/a.png)` 从磁盘读出来转成 blob URL 显示；读不到显示占位提示 |
| 代码块 | 语言标签 + 悬停出现「复制」按钮 |
| **Mermaid 图表** | ` ```mermaid ` 围栏渲染成真正的矢量图（流程图、时序图、类图等），跟随明暗主题自动重画；可一键切「源码」、复制原始定义 |
| **复制原文** | 工具栏按钮或 `Ctrl+Shift+C`，把当前文档的 Markdown 原文（含 front matter）原样写进剪贴板，不做任何加工 |
| 表格 | GFM 表格，支持 `:---:` 对齐 |
| 任务清单 | `- [x]` 渲染成勾选框 |
| Front matter | `---` 开头的元信息折叠成一个小卡片，不打断阅读 |
| 打印 | `Ctrl+P` 只留正文，隐藏全部界面 |
| 拖放导入 | 文件夹或文件拖进窗口即用 |
| **浏览器直开** | 双击本地 `.md` 或打开网上的 raw 链接，当场渲染，不用先进阅读器 |

### 快捷键

| 快捷键 | 作用 |
|---|---|
| `Ctrl+K` | 聚焦搜索 |
| `Ctrl+B` | 显示/隐藏文件列表 |
| `Ctrl+Shift+B` | 显示/隐藏大纲 |
| `Ctrl+Shift+L` | 切换主题 |
| `Ctrl+Shift+C` | 复制当前文档的 Markdown 原文 |
| `Ctrl+=` / `Ctrl+-` | 放大 / 缩小字号 |
| `Ctrl+Shift+M` | 全局唤起阅读器（可在 `chrome://extensions/shortcuts` 改） |
| `↑` `↓` `Enter` | 搜索结果里上下选、回车打开 |

### Mermaid 图表怎么做的

- **运行时在本地**：`vendor/mermaid.min.js`（v11，3.4 MB，MIT 许可）随扩展一起分发，**不走 CDN**——MV3 的 CSP 不允许远程脚本，同时也保证断网可用。
- **按需加载**：打开文档时如果正文里没有 ` ```mermaid ` 块，这个 3.4 MB 一个字节都不会解析。渲染器只吐出占位容器，真正的 SVG 由主逻辑异步补上，正文不会等图表。
- **跟随主题重画**：图表的配色是渲染时烤进 SVG 的，所以切明暗时会用新配置重画一遍；图表缩放到正文宽度，最多放大 1.45 倍（SVG 无损，不会糊）。
- **失败不影响阅读**：语法错时显示错误块并自动展开原始源码，可以复制到别处渲染；源码本身在 DOM 里始终保留一份，随时可切「源码」查看。

---

## 五、数据存在哪（隐私）

全部在本机，**不联网、不上传、不请求任何远程资源**：

- IndexedDB 数据库 `md-reader-db`
  - `kv`：偏好设置、工作区（含目录句柄）、上次阅读位置
  - `files`：每篇文档的 Markdown 文本快照
- 想清空：工具条上的「忘掉这个目录」按钮，或删掉扩展
- `chrome.storage.local`
  - `prefs`：主题 / 字号 / 正文宽度 / 视图（阅读器与网页模式共用）
  - `pageScroll`：网页模式下最近 80 个 `.md` 的滚动位置

**网页模式读了什么**：只有你正在看的那个 `.md` 页面本身的文本，而且要同时满足「`document.contentType` 是 markdown/纯文本」
和「URL 路径以 `.md` 结尾」才会读。其他页面一概不读——脚本在这些页面上检测不通过就直接返回。

代码里没有任何 `fetch` 到外部的调用，Manifest 也没申请 `host_permissions`。
Mermaid 图表库是本地的 `vendor/mermaid.min.js`，同样不联网。

**剪贴板**：只在你点「复制」或按 `Ctrl+Shift+C` 时写入，从不读取剪贴板内容。

---

## 六、目录结构

```
md-reader-extension/
├─ manifest.json            MV3 清单（权限：tabs / storage / unlimitedStorage / clipboardWrite / offscreen）
├─ background.js            打开阅读器 + 网页模式的离屏图表渲染通道
├─ icons/                   16 / 48 / 128 图标（脚本生成）
├─ vendor/
│  ├─ mermaid.min.js        Mermaid v11 运行时（本地，按需加载）
│  ├─ LICENSE-mermaid.txt   MIT 许可全文（分发合规）
│  └─ NOTICE.md             第三方组件声明
├─ src/
│  ├─ reader.html           界面骨架
│  ├─ reader.css            阅读器外壳样式（工具栏 / 侧栏 / 大纲）
│  ├─ markdown.css          正文排版（阅读器与网页模式共用的唯一来源）
│  ├─ md-renderer.js        零依赖 Markdown 渲染器（先转义再解析，天然防 XSS）
│  ├─ mermaid-setup.js      图表配置与尺寸测量（两边的 Mermaid 共用）
│  ├─ store.js              IndexedDB 封装 + 句柄工具
│  ├─ reader.js             阅读器主逻辑：扫描 / 树 / 渲染 / 图表 / 搜索 / 记忆
│  ├─ md-page.js            网页模式 content script：检测 / 接管 / 工具栏
│  ├─ md-page.css           网页模式外壳样式（全部收在 #mdpv-root 下）
│  ├─ offscreen.html        离屏文档（只为 Mermaid 而生）
│  └─ offscreen.js          离屏图表渲染器
├─ store/                   商店素材（logo、促销图、6 张 1280×800 截图）
├─ docs/                    上架手册、隐私政策、文档截图
├─ dist/                    打包产物（zip，脚本生成，不入库）
└─ tools/
   ├─ make_icons.py         纯标准库生成 PNG 图标
   ├─ make-store-assets.js  生成商店素材（1280×800 截图 + logo + 促销图）
   ├─ build-edge-package.py 打 Edge 上传包（剥离 Chrome 专有键 + 自检）
   ├─ test-renderer.js      渲染器单测（35 项）
   ├─ check.js              静态一致性校验（id 引用、资源存在、CSP 兼容、content_scripts 范围）
   ├─ e2e-smoke.js          阅读器端到端（78 项，真浏览器加载扩展）
   └─ e2e-page.js           网页模式端到端（38 项，自带 HTTP 服务模拟各种站点）
```

---

## 七、上架 Edge 商店

完整流程、逐字段文案、权限理由、审核风险点都在 **[docs/EDGE-STORE-SUBMISSION.md](docs/EDGE-STORE-SUBMISSION.md)**。

```bash
# 1) 重出商店素材（截图按 1280×800 真实截，不是裁剪）
node tools/make-store-assets.js

# 2) 打上传包 → dist/md-reader-edge-<version>.zip
python tools/build-edge-package.py
```

隐私政策正文在 `docs/privacy-policy.md`，可直接上线的网页版在 `docs/privacy-policy.html`。

---

## 八、跑测试

```bash
# 渲染器单测（零依赖）
node tools/test-renderer.js

# 静态校验：manifest 合法性、DOM id 引用、资源存在、有无内联脚本
node tools/check.js

# 端到端：真 Chromium 加载扩展，验证渲染/记忆/主题/搜索/真实目录扫描
# 需要 playwright-core
node tools/e2e-smoke.js

# 网页模式：起本地 HTTP 服务，模拟 text/markdown、text/plain、CSP default-src none、
# 以及「URL 以 .md 结尾但内容是 HTML」四种站点
node tools/e2e-page.js

# 可选：改测「解压后的商店包」，确认剥离 manifest 键后仍然正常
MD_READER_EXT_DIR="$(pwd)/dist/_unpacked" node tools/e2e-smoke.js
MD_READER_EXT_DIR="$(pwd)/dist/_unpacked" node tools/e2e-page.js
```

端到端测试会在 Windows 上弹出一次浏览器窗口，跑完自动关闭，截图落在 `tools/_shots/`。
它用 OPFS 里的真实目录顶替系统选择框，所以「点打开文件夹 → 递归扫描 → 渲染 → 重开恢复」这条链路是**跑生产代码**验证的，不是 mock 数据。

---

## 九、已知限制

1. **最多 3000 篇**，单篇 >4 MB 不写内容快照（只记条目），>24 MB 打不开。
2. **拖放导入拿不到持久句柄**：浏览器只给一次性 `File` 对象，下次进来只能读缓存快照。想长期记住请用「打开文件夹」。
3. **相对图片需要目录权限**：缓存模式下（没授权）图片显示为占位提示。
4. **数学公式还没做**：`$...$` / `$$...$$` 会按普通文本显示（Mermaid 已支持）。
5. **不做编辑**：纯阅读器，误改文件的风险为零。
6. 隐藏目录（`.obsidian`、`.git` 等）和 `node_modules` / `dist` / `target` 一律跳过，避免噪声。
7. **网页模式只看单篇**：没有目录树、搜索、大纲——那些需要有整目录的句柄。想用就点图标进阅读器。
8. 浏览器把 `.md` 当附件下载的服务器（返回 `application/octet-stream`）拦不住，页面根本不会生成，扩展也无从介入。

---

## 十、版本

- **1.2.0** — 新增网页模式：浏览器直接打开本地或网上的 `.md` 就渲染，带顶栏（原文 / 字号 / 主题 / 复制）；Mermaid 改走离屏文档，页面 CSP 再严也能画；阅读器里提示「允许访问文件网址」开关。
- **1.1.0** — 新增 Mermaid 图表渲染（本地运行时、按需加载、跟随主题重画、源码切换）与一键复制 Markdown 原文（`Ctrl+Shift+C`）。
- **1.0.0** — 目录/文件加载、句柄+快照双记忆、明暗主题、字号与宽度调节、大纲、全文搜索、站内链接、相对图片、代码复制、打印样式。
