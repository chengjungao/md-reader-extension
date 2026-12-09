/**
 * 静态校验：node tools/check.js
 *  1) manifest.json 合法性
 *  2) 各 JS 文件能通过 node 语法检查（由外部 node --check 完成，这里做 ID 与文件存在性）
 *  3) reader.js 里引用的 DOM id 必须都在 reader.html 里
 *  4) manifest / html 引用的资源文件必须存在
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let errors = 0;

function fail(msg) { errors++; console.log('  \u2717 ' + msg); }
function ok(msg) { console.log('  \u2713 ' + msg); }

/* ---------- 1. manifest ---------- */
const manifestPath = path.join(root, 'manifest.json');
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  ok('manifest.json 是合法 JSON');
  if (manifest.manifest_version !== 3) fail('manifest_version 应为 3');
  else ok('manifest_version = 3');
} catch (e) {
  fail('manifest.json 解析失败：' + e.message);
}

/* ---------- 2. 资源存在性 ---------- */
const assets = [];
if (manifest) {
  if (manifest.background && manifest.background.service_worker) assets.push(manifest.background.service_worker);
  Object.values(manifest.icons || {}).forEach((p) => assets.push(p));
  Object.values((manifest.action && manifest.action.default_icon) || {}).forEach((p) => assets.push(p));
}
assets.push('src/reader.html');
[...new Set(assets)].forEach((rel) => {
  if (fs.existsSync(path.join(root, rel))) ok('存在 ' + rel);
  else fail('缺少文件 ' + rel);
});

/* ---------- 3. HTML 内引用的脚本/样式 ---------- */
const html = fs.readFileSync(path.join(root, 'src', 'reader.html'), 'utf8');
const srcRefs = [...html.matchAll(/<(?:script|link)[^>]*(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
srcRefs.forEach((rel) => {
  const p = path.join(root, 'src', rel);
  if (fs.existsSync(p)) ok('HTML 引用存在 ' + rel);
  else fail('HTML 引用了不存在的 ' + rel);
});

/* ---------- 4. DOM id 一致性 ---------- */
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const js = fs.readFileSync(path.join(root, 'src', 'reader.js'), 'utf8');
const refs = new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
const missing = [...refs].filter((r) => !ids.has(r));
if (missing.length) {
  missing.forEach((m) => fail('reader.js 引用了 HTML 中不存在的 id: #' + m));
} else {
  ok('reader.js 的 ' + refs.size + ' 个 id 引用全部命中');
}

// CSS 里出现的关键 class 是否在 HTML/JS 中有产出（抽样检查首屏结构类）
const css = fs.readFileSync(path.join(root, 'src', 'reader.css'), 'utf8');
const mustHave = ['.toolbar', '.layout', '.sidebar', '.markdown', '.node', '.toc-item', '.sp-item',
  '.welcome', '.banner', '.toast', '.drop-hint'];
mustHave.forEach((cls) => {
  const name = cls.slice(1);
  if (!css.includes(cls)) { fail('CSS 缺少 ' + cls); return; }
  if (!html.includes(name) && !js.includes(name)) fail('样式类 ' + cls + ' 在 HTML/JS 中未使用');
});
ok('样式关键类齐全');

/* ---------- 5. Mermaid 本地依赖 ---------- */
const mm = /const MERMAID_SRC = '([^']+)'/.exec(js);
if (!mm) fail('reader.js 里找不到 MERMAID_SRC 常量');
else {
  const p = path.resolve(root, 'src', mm[1]);
  if (!fs.existsSync(p)) fail('缺少 Mermaid 运行时：' + path.relative(root, p));
  else {
    const size = fs.statSync(p).size;
    if (size < 500 * 1024) fail('Mermaid 运行时体积异常（' + size + ' 字节），可能下载不完整');
    else ok('Mermaid 运行时就位 ' + (size / 1024 / 1024).toFixed(1) + ' MB');
  }
}

/* ---------- 6. 网页模式：content_scripts 与离屏文档 ---------- */
const pageJs = fs.readFileSync(path.join(root, 'src', 'md-page.js'), 'utf8');

if (!Array.isArray(manifest && manifest.content_scripts) || !manifest.content_scripts.length) {
  fail('manifest 里没有 content_scripts，网页模式不会生效');
} else {
  const cs = manifest.content_scripts[0];
  const badMatches = (cs.matches || []).filter((m) =>
    !/^(?:\*|https?|file):\/\//.test(m));
  if (badMatches.length) fail('content_scripts 里有非法 match pattern：' + badMatches.join(', '));
  else ok('content_scripts 的 match pattern 合法（' + cs.matches.length + ' 条）');

  // 匹配范围必须限定在 .md，不能是全站
  const tooWide = (cs.matches || []).filter((m) => !/\.md/i.test(m));
  if (tooWide.length) fail('content_scripts 匹配过宽（会接管非 markdown 页面）：' + tooWide.join(', '));
  else ok('content_scripts 只匹配 .md 路径');

  [...(cs.js || []), ...(cs.css || [])].forEach((rel) => {
    if (fs.existsSync(path.join(root, rel))) ok('content_scripts 资源存在 ' + rel);
    else fail('content_scripts 引用了不存在的 ' + rel);
  });

  const order = cs.js || [];
  const iRenderer = order.indexOf('src/md-renderer.js');
  const iPage = order.indexOf('src/md-page.js');
  if (iRenderer === -1 || iPage === -1 || iRenderer > iPage) {
    fail('content_scripts 里 md-renderer.js 必须排在 md-page.js 之前');
  } else {
    ok('脚本注入顺序正确（渲染器先于页面逻辑）');
  }
}

if (!(manifest.permissions || []).includes('offscreen')) {
  fail('缺少 offscreen 权限 —— 网页模式里的 Mermaid 会渲染不出来');
} else {
  ok('声明了 offscreen 权限');
  ['src/offscreen.html', 'src/offscreen.js'].forEach((rel) => {
    if (fs.existsSync(path.join(root, rel))) ok('存在 ' + rel);
    else fail('缺少 ' + rel);
  });
  const offHtml = fs.readFileSync(path.join(root, 'src', 'offscreen.html'), 'utf8');
  const offRefs = [...offHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  offRefs.forEach((rel) => {
    if (fs.existsSync(path.join(root, 'src', rel))) ok('offscreen.html 引用存在 ' + rel);
    else fail('offscreen.html 引用了不存在的 ' + rel);
  });
  if (offRefs.includes('mermaid-setup.js')) ok('离屏文档复用了 mermaid-setup.js');
  else fail('offscreen.html 没引 mermaid-setup.js，配色会和阅读器不一致');
}

// md-page.js 动态建 DOM，它引用的 id 必须自己创建出来
const pageIds = new Set([...pageJs.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
const pageRefs = new Set([...pageJs.matchAll(/querySelector\('#([\w-]+)'\)/g)].map((m) => m[1]));
const pageMissing = [...pageRefs].filter((r) => !pageIds.has(r));
if (pageMissing.length) {
  pageMissing.forEach((m) => fail('md-page.js 引用了自己没创建的 id: #' + m));
} else {
  ok('md-page.js 的 ' + pageRefs.size + ' 个 id 引用自洽');
}

const pageCss = path.join(root, 'src', 'md-page.css');
if (!fs.existsSync(pageCss)) fail('缺少 src/md-page.css');
else {
  const pc = fs.readFileSync(pageCss, 'utf8');
  const need = ['#mdpv-root', '.mdpv-bar', '.mdpv-btn', '.mdpv-raw', '.mdpv-toast'];
  const miss = need.filter((s) => !pc.includes(s));
  if (miss.length) fail('md-page.css 缺少关键选择器：' + miss.join(', '));
  else ok('md-page.css 的关键选择器齐全');
  // 样式必须收在根容器里，别泄漏到宿主页面。
  // 先剥掉变量声明（--font-sans 的值会跨行、以逗号结尾，误判成选择器）
  const pcRules = pc.replace(/--[\w-]+\s*:\s*[^;]*;/g, '');
  const leaked = pcRules.split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('/*') && !l.startsWith('@') && !l.startsWith('}') &&
      !/^[a-z-]+\s*:/.test(l) && !/^(from|to)\b/.test(l))
    .filter((l) => (l.endsWith('{') || l.endsWith(',')) && !l.startsWith('#mdpv-root'));
  if (leaked.length) fail('md-page.css 有未收在 #mdpv-root 下的规则：' + leaked.slice(0, 3).join(' | '));
  else ok('md-page.css 的规则全部收在 #mdpv-root 作用域内');
}

/* ---------- 7. CSP 兼容性（不能有内联脚本/内联事件） ---------- */
const inlineScript = /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.exec(html);
if (inlineScript) fail('HTML 里有内联 <script>，会被 MV3 CSP 拦截');
else ok('没有内联 <script>');

const inlineHandler = /\son(?:click|load|error|change|input|submit|mouseover)\s*=\s*"/i.exec(html);
if (inlineHandler) fail('HTML 里有内联事件处理器，会被 MV3 CSP 拦截');
else ok('没有内联事件处理器');

console.log('\n' + (errors === 0 ? 'PASS' : 'FAIL') + '  ' + errors + ' 个问题');
process.exit(errors === 0 ? 0 : 1);
