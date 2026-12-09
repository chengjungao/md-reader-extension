# Edge 插件市场上架手册 · 拾光 Markdown 阅读器 v1.2.0

> 面向：把 `D:\Works\md-reader-extension` 提交到 **Microsoft Edge Add-ons**
> 更新时间：2026-10-27　｜　审核时限：官方口径最长 **7 个工作日**
> 一句话结论：**素材、文案、安装包都已就绪，剩下 3 件事只能你本人做**（注册账号、挂隐私政策页、点提交）。

---

## 0. 一页速览

| 项目 | 结论 | 备注 |
|---|---|---|
| 注册费用 | **0 元** | 官方原文：*There is no registration fee*（与 Chrome 的 $5 不同） |
| 账号类型 | **必须个人 Microsoft 账号（MSA）** | Outlook / Live / Hotmail，或用 GitHub 登录换一个 MSA |
| 工作/学校账号 | **不支持** | 官方明确排除，别用公司账号注册 |
| 账号类型与地区 | **注册后不可更改** | 个人 ↔ 公司不可互转，地区只读。这一步想清楚再点 |
| 审核时长 | 最长 7 个工作日 | 首次与更新都算 |
| 安装包 | `dist/md-reader-edge-1.2.0.zip`，**0.99 MB / 19 个文件** | 已剥离 Chrome 专有键 |
| 描述长度 | 250 – 10,000 字符 | 少于 250 字符提交不了 |
| 截图 | 640×480 或 1280×800，最多 6 张 | 我们出满 **6 张 1280×800** |
| Logo | 1:1，建议 300×300，最小 128×128 | 我们出 300×300 |
| 促销图 | 小 440×280 / 大 1400×560（可选） | 都做了 |
| 搜索词 | 最多 7 个词，每个 ≤30 字符 | 已写好 7 个 |

---

## 1. 已经就绪的产物

| 文件 | 规格 | 用在哪 |
|---|---|---|
| `dist/md-reader-edge-1.2.0.zip` | 0.99 MB | 「Packages」页上传安装包 |
| `store/logo-300.png` | 300×300 | 「Extension logo」每个语言必填 |
| `store/logo-300-transparent.png` | 300×300 透明底 | 备用（商店可能压平透明通道） |
| `store/tile-440x280.png` | 440×280 | 「Small promotional tile」选填 |
| `store/tile-1400x560.png` | 1400×560 | 「Large promotional tile」选填 |
| `store/shot-01-reading.png` | 1280×800 | 截图 1：阅读视图 |
| `store/shot-02-mermaid.png` | 1280×800 | 截图 2：Mermaid 图表 |
| `store/shot-03-dark.png` | 1280×800 | 截图 3：深色主题 |
| `store/shot-04-search.png` | 1280×800 | 截图 4：全文搜索 |
| `store/shot-05-welcome.png` | 1280×800 | 截图 5：首次使用引导 |
| `store/shot-06-page.png` | 1280×800 | 截图 6：**浏览器直接打开 .md**（网页模式） |
| `docs/privacy-policy.html` / `.md` | 网页 | 隐私政策，待你挂到公网 |

素材**不是 P 的**：`tools/make-store-assets.js` 用 1280×800 视口真实加载扩展、真实灌入示例笔记后截图；`tools/make-page-shot.js` 另起一个本地 HTTP 服务拍网页模式那张。改文案或改 UI 后一条命令就能重出。

---

## 2. 上架前你必须做的 3 件事（P0）

### P0-1 注册 Partner Center 开发者账号

- 入口：<https://partner.microsoft.com/dashboard/microsoftedge/overview>
- 需要：个人 Microsoft 账号（没有就用 GitHub 登录，系统会替你建一个 MSA）
- 注册时要一次性定死两项，**之后改不了**：
  - **账户国家/地区**：中国
  - **账户类型**：`Individual`（个人）
- **发布者显示名称**（Publisher display name，≤50 字符，且不能与已有发布者重名）三选一：
  1. `拾光造物志` —— 你的品牌名，最有辨识度（推荐）
  2. `程军高` —— 个人作品，最稳
  3. 别的英文名（若以后要上 Chrome、Firefox，统一用一个名字更好）

> 你有个体工商户，但**不建议**这次就开公司账号：公司账号要求发布者名称必须是**营业执照注册名**，还要提交执照/账单等材料并由微软的验证伙伴**打电话**核实，周期几天到几周。个人账号只校验名字是否可用，当天就能提交。等这个扩展跑起来、真要长期运营了再考虑公司主体。

### P0-2 隐私政策页挂到公网（**审核硬门槛**）

商店要求：扩展只要访问、传输或收集任何个人信息，就必须提供**可公开访问、无登录墙**的隐私政策 URL。本扩展读本地文件，属于「访问信息」，**按需要提供来准备最稳**。

文本已经写好：`docs/privacy-policy.html`（自包含单文件，深色模式自适应，无外部依赖）。两条落地路线，选一条：

**路线 A：GitHub Pages（推荐，零风险，不动现有站点）**

```bash
# 在 D:\Works\md-reader-extension 下打开 Git Bash
mkdir -p privacy-page && cp docs/privacy-policy.html privacy-page/index.html
cd privacy-page
git init -b main
git add index.html
git commit -m "add privacy policy for md reader extension"
# 在 GitHub 建一个空仓库 md-reader-privacy（Public），然后：
git remote add origin https://github.com/chengjungao/md-reader-privacy.git
git push -u origin main
# 仓库 Settings → Pages → Source: Deploy from a branch → main / (root) → Save
```

1–2 分钟后得到地址：`https://chengjungao.github.io/md-reader-privacy/`
**先自己用无痕窗口打开确认能看**，再填进 Partner Center。

**路线 B：挂到 chengjungao.cn**

把 `docs/privacy-policy.html` 丢到站点静态目录（例如 `/privacy/md-reader.html`），CDN 记得刷新。注意你站上 `/admin/`、`/sitemap.xml` 之类设了 `no-store`，这个页面不必跟它们同策略，但**别被缓存成 404**——上传后用无痕窗口验证一次。

> 上线前替换文件里 3 处占位：`[填写你的联系邮箱]`、生效日期、项目主页。邮箱建议用你公众号/站点对外那个，别用私人常用邮箱。

### P0-3 确认三个文案口径

| 字段 | 我建议 | 需要你确认 |
|---|---|---|
| 扩展名称 | 拾光 Markdown 阅读器（取自 manifest，改就得重打包） | 是否去掉「拾光」做纯功能名？ |
| 发布者名称 | 拾光造物志 | 见 P0-1 |
| 描述口吻 | 讲「解决什么痛点」，不堆功能词 | 见第 4 节，可整段替换 |

---

## 3. 提交步骤（Partner Center 实填指引）

| 步骤 | 页面 | 填什么 |
|---|---|---|
| 1 | Extensions → **New extension** | 上传 `dist/md-reader-edge-1.2.0.zip`，等校验通过（会检查 manifest、图标、包结构） |
| 2 | **Packages** | 确认版本 `1.2.0`；以后每次更新都必须**递增版本号**再上传 |
| 3 | **Properties** | 类别 `Productivity`；网站 `https://www.chengjungao.cn`；支持链接同站点；成人内容 = 否 |
| 4 | **Availability** | 可见性 `Public`；市场默认全选（可只留中国 + 主要英语市场，见下方说明） |
| 5 | **Privacy** | 单用途、逐权限理由、远程代码、数据使用、隐私政策 URL —— 第 4.5–4.9 节可直接粘贴 |
| 6 | **Store listings** | 语言 `中文（简体）`；描述、logo、6 张截图、搜索词（第 4 节文案） |
| 7 | **Submit** → Notes for certification | 贴第 4.9 节的英文测试说明（**别留空**，审核员不知道怎么测就会拖） |
| 8 | 等审核 | 状态 `In review` → `In the Store`；被拒会给你具体条目和截图，改完重提 |

> 市场选择：本扩展纯离线、无语言限制，但界面是中文。**建议先只开中国市场**跑一轮审核；稳定后再逐步放开，避免一次性面对多语言用户的问题反馈。

---

## 4. 可直接粘贴的文案

### 4.1 名称与短描述（来自 manifest，改需重传包）

| 字段 | 当前值 | 长度 |
|---|---|---|
| name | `拾光 Markdown 阅读器` | 15 |
| description（即商店短描述） | `加载本地文件夹或文件，离线阅读 Markdown。目录树、全文搜索、大纲、Mermaid 图表、明暗主题、进度记忆。` | 58 |

### 4.2 长描述（中文，直接粘贴）

```
把一整个本地文件夹的 Markdown 笔记，变成一个安静的阅读器。

你有几十上百篇 .md 笔记散在硬盘里：用编辑器打开是代码，用记事本打开是符号。这个扩展只做一件事——把它渲染成能顺畅读下去的排版，并且记住你读到哪儿。

【核心功能】
· 双击 .md 直接看：不用点图标，在浏览器里打开本地 .md 文件、或网上的 raw Markdown 链接，页面当场变成阅读视图，顶部一排按钮可切原文、调字号、换主题、复制。网址以 .md 结尾但其实是网页（比如代码托管站的文件页）一律不接管，原页面原样不动。
· 打开文件夹：一次性递归扫描整个目录，自动跳过 node_modules、.git、dist 这类噪声目录，中文按拼音自然排序。
· 阅读记忆：目录授权、上次读的文件、滚动位置、折叠状态、字号与主题都会记住。下次点开图标直接续读，不用再翻文件夹。
· 全文搜索：Ctrl+K，文件名和正文一起搜，结果显示上下文片段，点进去自动高亮并滚到第一处。
· 大纲联动：从标题自动生成目录，滚动时高亮当前章节，点击跳转。
· Mermaid 图表：mermaid 代码块直接渲染成矢量图，配色跟随明暗主题重画，可随时切回源码、一键复制。
· 站内链接：Markdown 里的相对链接在本窗口直接跳转，支持 #锚点。
· 相对图片：从本地目录读取并显示；没授权时给出明确的占位提示，不会留一片空白。
· 一键复制原文：Ctrl+Shift+C，把当前文档的 Markdown 原文原样复制走，不做任何加工。
· 明暗主题：浅色 / 深色 / 跟随系统三态，字号与正文宽度可调；Ctrl+P 打印时只留正文。

【隐私】
全部在本机完成：不联网、不上传、不收集任何数据，不请求任何远程资源。文件只有在你主动选择目录并授权之后才会被读取；「双击 .md 直接看」也只读取你正在打开的那一篇。图表库 Mermaid 随扩展本地打包，断网照样能用。

【适合谁】
· 用 Obsidian、Typora 写笔记，但想要一个更纯粹的阅读模式；
· 需要通读别人给的 Markdown 文档目录（技术方案、课程资料、开源项目文档）；
· 想把资料拷到离线电脑上安静阅读。

【不适合谁】
本扩展不做编辑，也不同步或修改文件内容。它就是一台阅读器。
```

> 已避开一处审核雷区：描述里**不出现「Chrome」字样**（商店不允许扩展自称 Chrome 扩展）。

### 4.3 搜索词（7 个，≤30 字符/个）

```
markdown
markdown reader
md 阅读器
本地笔记
mermaid 图表
离线阅读
文档阅读器
```

### 4.4 类别与属性

| 字段 | 值 |
|---|---|
| Category | `Productivity`（效率） |
| Mature content | No |
| Website | https://www.chengjungao.cn |
| Support contact | https://www.chengjungao.cn （或你的邮箱） |

### 4.5 单用途说明（Single Purpose）

**中文：**

```
本扩展只有一个用途：把 Markdown 渲染成可阅读的视图。两种入口都服务于这一个用途——（1）用户自己选择的本地目录或文件，提供目录树、大纲、全文搜索、图表与进度记忆；（2）用户在浏览器里直接打开的 .md 文档（含网上链接），就地渲染并给出轻量工具栏。它不编辑文件、不上传数据，也不读取或修改普通网页：只有在页面本身确为纯 Markdown 文档时才会接管，其余页面一概不动。
```

**English：**

```
This extension has a single purpose: render Markdown into a readable view. Both entry points serve that one purpose — (1) a folder or set of files the user picks from local disk, with file tree, outline, full-text search, diagrams and reading-position memory; (2) a .md document the user opens directly in the browser (local file or URL), rendered in place with a small toolbar. It never edits files, never sends data anywhere, and never reads or modifies ordinary web pages: it only takes over a page when that page is itself a plain Markdown document, and leaves everything else untouched.
```

### 4.6 权限理由（逐条，中英并列）

> Partner Center 的权限理由栏通常按权限逐条填。**英文优先**（审核团队多为英文），中文留着备查。

**tabs**

```
EN: Used only to check whether the reader tab is already open, so clicking the toolbar icon focuses the existing tab instead of opening duplicate tabs. The query is limited to the extension's own page URL; no data about other tabs is read or stored.
中文：仅用于判断阅读器标签页是否已打开，点击图标时聚焦已有标签页，避免重复开窗。查询范围限定为本扩展自己的页面地址，不读取其他标签页信息。
```

**storage**

```
EN: Saves user preferences (theme, font size, content width, sidebar visibility) and the reading state (last opened file, scroll position, expanded folders) locally.
中文：在本机保存偏好设置（主题、字号、宽度、侧栏状态）与阅读状态（上次文件、滚动位置、展开的目录）。
```

**unlimitedStorage**

```
EN: The extension caches Markdown text snapshots in IndexedDB so the user can keep reading when the browser revokes folder permission. A large notes folder can exceed the default storage quota, so unlimitedStorage prevents the cache from failing silently.
中文：把 Markdown 文本快照缓存到 IndexedDB，浏览器收回目录权限时用户仍能继续阅读。大型笔记目录会超出默认配额，因此需要 unlimitedStorage 避免缓存静默失败。
```

**clipboardWrite**

```
EN: Only writes to the clipboard when the user explicitly clicks "Copy" (copy the original Markdown, or copy a code block). The extension never reads clipboard content.
中文：仅在用户主动点「复制」时写入剪贴板（复制原文或复制代码块）。扩展从不读取剪贴板内容。
```

**offscreen**（1.2.0 新增）

```
EN: Used only to render Mermaid diagrams for Markdown files opened directly in the browser. The offscreen document loads the bundled Mermaid library (no network), renders diagram source into an SVG string, and hands it back to the page. No page content is stored or transmitted.
中文：仅用于「网页模式」下渲染 Mermaid 图表。离屏文档只加载包内的 Mermaid 库（不联网），把图表源码渲染成 SVG 字符串回传给页面，不存储、不外传任何页面内容。
```

**Site access / content script 范围**（1.2.0 新增，Partner Center 里对应 "Site access" 一栏）

```
EN: The content script matches only URLs whose path ends in .md, and it activates only when the page itself is a plain Markdown document — detected via document.contentType (text/markdown), or text/plain combined with a single <pre> element (how the browser renders a plain text file). HTML pages that merely happen to end with .md, such as a GitHub file view, are never touched: the script returns immediately and the page stays byte-for-byte unchanged. No content from other sites is read or collected.
中文：content script 只匹配路径以 .md 结尾的 URL，且仅当页面本身是纯 Markdown 文档时才接管——判据是 document.contentType，或 text/plain + body 里只有一个 <pre>（浏览器渲染纯文本文件的标准结构）。只是 URL 以 .md 结尾、内容其实是 HTML 的页面（例如 GitHub 的文件页）一律不动，脚本直接返回，页面保持原样。不读取、不收集其他站点的任何内容。
```

> ⚠️ 安装时浏览器可能提示「读取和更改您在所有网站上的数据」。这是因为匹配模式的 host 部分是通配符，即使路径限定在 `.md`，Chrome/Edge 的权限提示仍按 host 归类。上面这段说明就是给这种情况准备的——**主动写进 Site access 的说明框**。

### 4.7 是否使用远程代码（Remote code）

选 **No**，理由栏填：

```
EN: No remote code. All executable code, including the Mermaid diagram library in vendor/mermaid.min.js, is bundled inside the extension package. The extension makes no network requests at runtime and loads no scripts from the web. Diagram rendering for browser-opened .md files runs in an offscreen document that loads the same bundled file; nothing is fetched from the internet.
```

### 4.8 数据使用声明（Data usage）

| 问题 | 答案 |
|---|---|
| 是否收集个人数据 | **否** |
| 是否出售/共享给第三方 | 否 |
| 是否用于广告或画像 | 否 |
| 是否使用分析/遥测 | 否 |
| 网络请求 | **无**（未申请任何 host_permissions） |

补充说明（若表单有自由文本栏）：

```
EN: The extension collects nothing. File contents are read only after the user explicitly picks a folder through the browser's directory picker, and stay in the browser's local IndexedDB. There is no account system, no server, and no telemetry.
```

### 4.9 认证测试说明（Notes for certification，英文，直接粘贴）

```
Hi, thanks for reviewing.

Single purpose: read local Markdown files the user selects. No account, no credentials, no network access required.

Quick test path (about 1 minute):
1. Click the extension icon in the toolbar. A reader tab opens with a welcome screen.
2. Click "打开文件夹" (Open folder) and pick any folder that contains .md files. When the browser asks for folder access, allow it. The left pane shows a file tree.
3. Click any file — the right pane renders the Markdown (headings, tables, task lists, code blocks).
4. To verify Mermaid: create a .md file containing a fenced code block:

   ```mermaid
   graph LR
     A[One] --> B[Two]
   ```

   Open it — the block renders as an SVG diagram instead of code. The "源码" button toggles the original source.
5. Click the moon icon (or press Ctrl+Shift+L) to switch between light and dark theme. Mermaid diagrams are redrawn with the matching palette.
6. Click the copy icon in the toolbar (or Ctrl+Shift+C) to copy the original Markdown of the current file. Search box: Ctrl+K.

Browser-open mode (v1.2.0) — no need to open the reader:
7. Save any .md file to disk, then open it with the browser (drag it into a tab, or File > Open). The page turns into a reading view with a thin toolbar (原文 / A- / A+ / theme / copy).
   - For local files you must enable "Allow access to file URLs" in the extension details page. The extension never enables this silently; when it is off, the reader shows a banner with a button that jumps straight to that setting.
   - An http(s) .md URL works without that toggle (e.g. a raw Markdown URL).
8. Note that an HTML page whose URL merely ends with .md (for example GitHub's file view) is intentionally left untouched — the extension only takes over pages whose content type is actually Markdown. Both cases are covered by our automated tests.

Implementation notes:
- The extension works fully offline, requests no host permissions and performs zero network requests.
- vendor/mermaid.min.js is the upstream MIT-licensed Mermaid 11 browser build (https://github.com/mermaid-js/mermaid), included so diagram rendering works offline. It is a standard minified release build, not obfuscated code; vendor/NOTICE.md and vendor/LICENSE-mermaid.txt are included in the package for this reason.
- Markdown rendering is implemented in-house (src/md-renderer.js) and escapes HTML before parsing, so document content cannot inject scripts.
- No remote code, no eval, no dynamically fetched scripts.
- In browser-open mode the diagram renderer runs in an offscreen document (chrome.offscreen, reason DOM_PARSER). Reason: the host page's CSP may be as strict as default-src 'none', which would block injecting the Mermaid script into that page. The offscreen document exists only while diagrams are being rendered, loads the bundled vendor/mermaid.min.js, and returns plain SVG markup.
- The content script only matches URLs ending in .md and only proceeds when document.contentType confirms a Markdown/plain-text document; otherwise it returns immediately.

Happy to provide anything else you need.
```

### 4.10 英文长描述（若以后加 en-US listing，可用）

```
Turn an entire local folder of Markdown notes into a quiet reading app.

Your notes are scattered across dozens of .md files: open them in an editor and you see code, open them in Notepad and you see punctuation. This extension does one thing — render them into comfortable typography and remember where you stopped reading.

Highlights
- Open a .md straight in the browser: local files or raw URLs render as a reading view, with a thin toolbar for source / font size / theme / copy. Pages that only happen to end in .md (a code host's file view) are never touched.
- Open a folder: recursively scans the whole directory, skips noise like node_modules/.git/dist, sorts Chinese names by pinyin.
- Reading memory: folder grant, last file, scroll position, collapsed folders, font size and theme are all remembered. Reopen and continue.
- Full-text search (Ctrl+K): file names and bodies, with context snippets; clicking a hit highlights and scrolls to the first match.
- Outline: generated from headings, highlights the current section while scrolling.
- Mermaid diagrams: fenced mermaid blocks render as vector diagrams that follow the light/dark theme; toggle back to source any time.
- Relative links and images: in-app navigation for .md links; local images loaded from disk with a clear placeholder when permission is missing.
- Copy original (Ctrl+Shift+C): copies the current file's Markdown verbatim.
- Light / dark / system theme, adjustable font size and content width, print-friendly.

Privacy
Everything happens locally. No network requests, no uploads, no data collection, no telemetry. Files are read only after you explicitly pick a folder. The Mermaid library ships inside the package, so diagrams work offline.

Not for editing — this is a reader.
```

---

## 5. 审核视角：这个包最可能被追问的 5 件事

按「被问到的概率」排序，每条都给好了应答口径：

| # | 风险点 | 为什么会被问 | 我们的应答 |
|---|---|---|---|
| 1 | 包内 3.4 MB 的 `mermaid.min.js` | 开发者政策 **1.1.7 禁止混淆代码**，审核员看到压缩大文件会怀疑 | 主动在认证说明里点明：上游 MIT 发布构建、非混淆、源码仓库链接、包内带 `LICENSE-mermaid.txt` 与 `NOTICE.md` |
| 2 | `tabs` 权限 | 阅读器不操作其他标签页，为什么需要 `tabs`？ | 用英语说明「仅查询本扩展自己的 URL 以去重」。若被追问，可走 P1 精简（见下） |
| 3 | `unlimitedStorage` | 一个阅读器要无限存储？ | 说明大型笔记目录会超出默认配额，缓存失败会导致「权限失效就看不了旧内容」 |
| 4 | 描述里出现「笔记/文档」等泛词 | 单用途政策 1.1.1 要求功能单一 | 明确一句：不做编辑、不同步、不联网，只渲染用户选中的文件 |
| 5 | 首次运行空白 | 审核员可能没意识到要先选文件夹 | 认证说明第 1–3 步写清「点图标 → 打开文件夹 → 自动打开首个文件」，并说明首次安装会自动弹出阅读器 |
| 6 | 1.2.0 新增的 `*://*/*.md*` content script | 安装提示是「读取和更改您在所有网站上的数据」，看起来范围过大 | Site access 栏主动写清判据：只匹配路径以 .md 结尾、且 `document.contentType` 确认是 Markdown 的页面；HTML 页一律不动。认证说明第 8 步给了对照用例，测试里也有对应用例 |
| 7 | `offscreen` 权限（1.2.0 新增） | 离屏文档容易被理解成后台偷偷跑东西 | 说明用途单一（只为图表渲染）、生命周期短（有图才创建）、不联网、不存储 |

**P1 可选精简（这次不建议动）**：把 `tabs` 换成 `chrome.runtime.getContexts()`，权限可降到 4 个，审核阻力更小。代价是要把最低版本再抬到 116、改 `background.js` 的查重逻辑，并回归一遍端到端测试。**先把 1.2.0 过审拿到商品 ID，再考虑做这个优化**——一次只改一件事。

---

## 6. 版本与更新流程

| 规则 | 说明 |
|---|---|
| 每次上传必须递增 `version` | `1.2.0` → `1.2.1`（修 bug）或 `1.3.0`（加功能）。同版本号重传会被拒 |
| 改 `name` / `description` 要重传包 | 这两个字段的源头在 manifest，商店页是只读回显 |
| 审核中再次提交会重排审核 | 别在 review 期间反复上传，等结果 |
| Chrome 专用的键不要带 | 打包脚本已自动剥离 `minimum_chrome_version`、`update_url` |

一条命令重出安装包（自动校验并打印包内清单）：

```bash
cd /d/Works/md-reader-extension
python tools/build-edge-package.py          # → dist/md-reader-edge-1.2.0.zip
```

发版前建议跑一遍「像商店那样加载」的回归：解压 zip 后把它当扩展加载，跑 78 项端到端测试。

```bash
rm -rf dist/_unpacked && python -c "import zipfile;zipfile.ZipFile('dist/md-reader-edge-1.2.0.zip').extractall('dist/_unpacked')"
MD_READER_EXT_DIR="D:/Works/md-reader-extension/dist/_unpacked" node tools/e2e-smoke.js
```

> 这一步不是形式主义：它能证明「剥离 manifest 键之后的包」在浏览器里启动、Mermaid 加载、复制剪贴板、主题重画全部正常。本次已验证 **78/78 通过**。

### 可选：用 Publish API 自动发版

首次必须手工提交，之后可用 API。Partner Center → **Publish API** 页生成 `Client ID` + `API Key`（有有效期，记进日历）。

```bash
PRODUCT_ID="<商品 ID，Extension overview 页面 URL 里 microsoftedge 与 packages 之间那段 GUID>"
curl -X POST \
  -H "Authorization: ApiKey $API_KEY" \
  -H "X-ClientID: $CLIENT_ID" \
  -H "Content-Type: application/zip" \
  -T dist/md-reader-edge-1.2.0.zip \
  "https://api.addons.microsoftedge.microsoft.com/v1/products/$PRODUCT_ID/submissions/draft/package"
# 202 返回 Location 头里的 operation id，轮询到 Status=Succeeded
curl -H "Authorization: ApiKey $API_KEY" -H "X-ClientID: $CLIENT_ID" \
  "https://api.addons.microsoftedge.microsoft.com/v1/products/$PRODUCT_ID/submissions/draft/package/operations/$OP_ID"
# 最后提交审核
curl -X POST -H "Authorization: ApiKey $API_KEY" -H "X-ClientID: $CLIENT_ID" \
  -H "Content-Type: application/json" -d '{"notes":"维护更新：修复 XX"}' \
  "https://api.addons.microsoftedge.microsoft.com/v1/products/$PRODUCT_ID/submissions"
```

注意：API 只能传包 / 查状态 / 发布，**不能改描述、截图、促销图**——那些还得在后台点。

---

## 7. 上架之后

1. **首周盯评价**：前 5 条评价决定转化率，差评优先回「能不能加个功能」，别争辩。
2. **别急着扩市场**：先中国区稳定 2 周，再开英语市场；否则中英混杂的反馈会把节奏打散。
3. **同步上 Chrome Web Store**：同一份代码，`minimum_chrome_version` 只对 Chrome 有意义（打包脚本默认剥离，Chrome 那边用源码目录打包即可），注册费 $5 一次性，覆盖人群更大。差异对照：

| 项目 | Edge Add-ons | Chrome Web Store |
|---|---|---|
| 开发者费用 | 0 元 | $5 一次性 |
| 账号 | Microsoft 账号（MSA） | Google 账号 |
| 截图规格 | 640×480 或 **1280×800** | 1280×800 或 640×400 |
| 描述长度 | 250–10,000 字符 | 无硬下限（有 132 字符短描述） |
| 审核 | 最长 7 个工作日 | 通常几天，偶尔数周 |
| 上架后 | 商店内可搜索 | 商店内可搜索 |

> 我们出的 1280×800 截图**两个商店通用**，这点已经省了一次返工。

---

## 8. 提交前最后核对清单

- [ ] Partner Center 账号已注册，账号类型 = Individual，地区 = 中国
- [ ] 发布者显示名称已确认（`拾光造物志` / 本名）
- [ ] 隐私政策页已上线，**无痕窗口能直接打开**，邮箱占位已替换
- [ ] `dist/md-reader-edge-1.2.0.zip` 已生成（0.99 MB / 19 文件）
- [ ] 6 张 1280×800 截图按顺序上传（阅读 → **网页直开** → 图表 → 深色 → 搜索 → 引导）
- [ ] logo 300×300 已上传；两张促销图已上传（选填但强烈建议）
- [ ] 长描述 ≥250 字符，且**不含「Chrome」字样**
- [ ] 7 个搜索词已填
- [ ] 5 条权限理由（含 `offscreen`）+ Site access 说明 + 单用途说明、远程代码 = No、数据使用 = 全否
- [ ] Notes for certification 已粘贴英文测试步骤
- [ ] 提交后截图留档（含提交时间），等待期不再改动包
