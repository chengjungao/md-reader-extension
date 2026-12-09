/**
 * 渲染器回归测试：node tools/test-renderer.js
 * 只依赖 assert，不引外部包，方便随时跑。
 */
const assert = require('assert');
const path = require('path');
const MD = require(path.join(__dirname, '..', 'src', 'md-renderer.js'));

const cases = [];
function t(name, fn) { cases.push({ name, fn }); }

/* ---------- 标题 ---------- */
t('ATX 标题 + 生成大纲 + 去尾井号', () => {
  const r = MD.render('# 一级标题\n\n## 二级 ##\n');
  assert.ok(r.html.includes('<h1 id="h-1">'));
  assert.ok(r.html.includes('一级标题</span>'));
  assert.strictEqual(r.headings.length, 2);
  assert.strictEqual(r.headings[1].level, 2);
  assert.strictEqual(r.headings[1].text, '二级');
});

t('Setext 标题', () => {
  const r = MD.render('标题甲\n===\n\n标题乙\n---\n');
  assert.strictEqual(r.headings[0].level, 1);
  assert.strictEqual(r.headings[1].level, 2);
  assert.strictEqual(r.headings[0].text, '标题甲');
});

/* ---------- 安全 ---------- */
t('XSS：script 标签被转义', () => {
  const r = MD.render('<script>alert(1)</script>');
  assert.ok(!r.html.includes('<script>'));
  assert.ok(r.html.includes('&lt;script&gt;'));
});

t('XSS：javascript: 链接被丢弃', () => {
  const r = MD.render('[点我](javascript:alert(1))');
  assert.ok(!r.html.includes('href="javascript'));
  assert.ok(r.html.includes('[点我](javascript:alert(1))'));
});

t('XSS：img onerror 被转义', () => {
  const r = MD.render('<img src=x onerror=alert(1)>');
  assert.ok(!/<img[^>]*onerror/i.test(r.html));
});

/* ---------- 代码 ---------- */
t('围栏代码块：语言标注 + 内容转义 + 复制按钮', () => {
  const r = MD.render('```java\nif (a < b && c > d) { }\n```');
  assert.ok(r.html.includes('class="language-java"'));
  assert.ok(r.html.includes('md-code-lang'));
  assert.ok(r.html.includes('data-copy'));
  assert.ok(r.html.includes('a &lt; b &amp;&amp; c &gt; d'));
});

t('围栏代码块：内部 markdown 不被解析', () => {
  const r = MD.render('```\n# 这不是标题\n**不加粗**\n```');
  assert.ok(!r.html.includes('<h1'));
  assert.ok(!r.html.includes('<strong>'));
});

t('波浪线围栏 + 未闭合也能渲染', () => {
  const r = MD.render('~~~python\nprint(1)\n~~~\n\n```\n未闭合');
  assert.ok(r.html.includes('language-python'));
  assert.ok(r.html.includes('未闭合'));
});

/* ---------- 列表 ---------- */
t('无序列表', () => {
  const r = MD.render('- 甲\n- 乙\n- 丙');
  assert.ok(r.html.includes('<ul>'));
  assert.strictEqual((r.html.match(/<li>/g) || []).length, 3);
});

t('有序列表 start', () => {
  const r = MD.render('3. 三\n4. 四');
  assert.ok(r.html.includes('<ol start="3">'));
});

t('嵌套列表', () => {
  const r = MD.render('- 父项\n  - 子项一\n  - 子项二\n- 第二个父项');
  assert.ok(/<li>父项\s*<ul>/.test(r.html), '子列表应嵌在父 li 内');
  assert.strictEqual((r.html.match(/<ul>/g) || []).length, 2);
  assert.strictEqual((r.html.match(/<li>/g) || []).length, 4);
});

t('三层嵌套列表', () => {
  const r = MD.render('- L1\n  - L2\n    - L3');
  assert.strictEqual((r.html.match(/<ul>/g) || []).length, 3);
});

t('任务列表', () => {
  const r = MD.render('- [x] 已完成\n- [ ] 待办');
  assert.ok(r.html.includes('type="checkbox"'));
  assert.strictEqual((r.html.match(/checked/g) || []).length, 1);
});

/* ---------- 表格 ---------- */
t('GFM 表格 + 对齐', () => {
  const r = MD.render('| 名称 | 数量 | 备注 |\n|:---|---:|:---:|\n| A | 1 | x |\n| B | 2 | y |');
  assert.ok(r.html.includes('<table'));
  assert.ok(r.html.includes('text-align:left'));
  assert.ok(r.html.includes('text-align:right'));
  assert.ok(r.html.includes('text-align:center'));
  assert.strictEqual((r.html.match(/<tr>/g) || []).length, 3);
  assert.strictEqual((r.html.match(/<td/g) || []).length, 6);
});

t('表格少于表头列数时补空', () => {
  const r = MD.render('| a | b | c |\n|---|---|---|\n| 1 |');
  assert.strictEqual((r.html.match(/<td/g) || []).length, 3);
});

/* ---------- 引用 / 其他块 ---------- */
t('引用块 + 嵌套引用', () => {
  const r = MD.render('> 外层\n> > 内层');
  assert.strictEqual((r.html.match(/<blockquote/g) || []).length, 2);
});

t('分割线', () => {
  const r = MD.render('上面\n\n***\n\n下面');
  assert.ok(r.html.includes('<hr>'));
});

t('缩进代码块', () => {
  const r = MD.render('正文\n\n    code line 1\n    code line 2');
  assert.ok(r.html.includes('code line 1'));
  assert.ok(r.html.includes('<pre>'));
});

/* ---------- 行内 ---------- */
t('加粗 / 斜体 / 删除线 / 行内代码', () => {
  const r = MD.render('**粗** 和 *斜* 和 ~~删~~ 和 `code`');
  assert.ok(r.html.includes('<strong>粗</strong>'));
  assert.ok(r.html.includes('<em>斜</em>'));
  assert.ok(r.html.includes('<del>删</del>'));
  assert.ok(r.html.includes('<code class="md-code-inline">code</code>'));
});

t('行内代码里的星号不被当成斜体', () => {
  const r = MD.render('`a * b * c`');
  assert.ok(r.html.includes('<code class="md-code-inline">a * b * c</code>'));
  assert.ok(!r.html.includes('<em>'));
});

t('链接 + 外链标记 + 锚点', () => {
  const r = MD.render('[外链](https://a.com) [内链](./b.md) [锚](#x)');
  assert.ok(r.html.includes('md-link-external'));
  assert.ok(r.html.includes('target="_blank"'));
  assert.ok(r.html.includes('data-anchor="1"'));
  assert.ok(r.html.includes('href="./b.md"'));
});

t('图片', () => {
  const r = MD.render('![示意图](./img/a.png)');
  assert.ok(r.html.includes('<img class="md-img"'));
  assert.ok(r.html.includes('alt="示意图"'));
});

t('自动链接', () => {
  const r = MD.render('见 <https://example.com/x>');
  assert.ok(r.html.includes('href="https://example.com/x"'));
});

t('段落内单换行保留为 <br>', () => {
  const r = MD.render('第一行\n第二行');
  assert.ok(r.html.includes('<br>'));
  assert.ok(r.html.includes('<p>'));
});

/* ---------- Front matter ---------- */
t('front matter 折叠展示', () => {
  const r = MD.render('---\ntitle: 测试\ndate: 2026-01-01\n---\n\n# 正文');
  assert.ok(r.html.includes('md-front-matter'));
  assert.ok(r.html.includes('title: 测试'));
  assert.ok(r.html.includes('<h1'));
});

t('正文中的水平线不被误判为 front matter', () => {
  const r = MD.render('# 标题\n\n---\n\n正文');
  assert.strictEqual(r.html.indexOf('md-front-matter'), -1);
});

/* ---------- 健壮性 ---------- */
t('空文档不炸', () => {
  const r = MD.render('');
  assert.ok(r.html.includes('md-empty'));
  assert.strictEqual(r.headings.length, 0);
});

t('null / undefined 不炸', () => {
  assert.ok(MD.render(null).html.length > 0);
  assert.ok(MD.render(undefined).html.length > 0);
});

t('CRLF 换行', () => {
  const r = MD.render('# 标题\r\n\r\n正文\r\n');
  assert.ok(r.html.includes('<h1'));
  assert.ok(r.html.includes('正文'));
});

t('toPlainText 去标记用于搜索摘要', () => {
  const p = MD.toPlainText('# 标题\n\n**重点**内容 [链接](http://a.b)\n\n```js\ncode()\n```');
  assert.ok(p.includes('标题'));
  assert.ok(p.includes('重点内容'));
  assert.ok(p.includes('链接'));
  assert.ok(!p.includes('code()'));
  assert.ok(!p.includes('**'));
});

/* ---------- Mermaid ---------- */
t('mermaid 围栏 → 占位容器 + base64 源码可还原', () => {
  const src = 'graph TD\n  A[开始] --> B{判断}\n  B -->|是| C[结束]';
  const r = MD.render('```mermaid\n' + src + '\n```\n');
  assert.ok(r.html.includes('data-diagram="mermaid"'), r.html);
  assert.ok(r.html.includes('class="md-diagram"'), r.html);
  assert.ok(r.html.includes('data-diagram-body'), '缺少渲染挂载点');
  assert.ok(r.html.includes('class="md-diagram-src" hidden'), '源码区应默认折叠');
  // 源码不得以明文形式出现在容器属性里（避免引号/尖括号破坏 HTML）
  const m = /data-src="([A-Za-z0-9+/=]*)"/.exec(r.html);
  assert.ok(m, '缺少 data-src');
  assert.strictEqual(MD.b64decode(m[1]), src);
  // 源码同时保留在 <pre> 里（用于切源码 + 复制）
  assert.ok(r.html.includes('B{判断}') || r.html.includes('B{判断}'.replace(/\{/g, '{')));
});

t('mermaid 大小写/带空格也能识别', () => {
  const r = MD.render('```Mermaid\nsequenceDiagram\n  A->>B: hi\n```\n');
  assert.ok(r.html.includes('data-diagram="mermaid"'));
  assert.ok(!r.html.includes('md-code-block'), '不应再走普通代码块');
});

t('普通代码块不受影响', () => {
  const r = MD.render('```js\nconst a = 1;\n```\n');
  assert.ok(r.html.includes('md-code-block'));
  assert.ok(!r.html.includes('md-diagram'));
});

t('mermaid 源码里的 HTML 被转义（防注入）', () => {
  const r = MD.render('```mermaid\ngraph TD\n  A["<img src=x onerror=alert(1)>"] --> B\n```\n');
  assert.ok(!r.html.includes('<img src=x'), '源码区不得注入真实标签');
  assert.ok(r.html.includes('&lt;img'));
});

t('base64 编解码支持中文与 emoji', () => {
  const s = '图表示例 🎯\n节点["中文标签"]';
  assert.strictEqual(MD.b64decode(MD.b64encode(s)), s);
});

/* ---------- 执行 ---------- */
let pass = 0, fail = 0;
for (const c of cases) {
  try {
    c.fn();
    pass++;
    console.log('  \u2713 ' + c.name);
  } catch (err) {
    fail++;
    console.log('  \u2717 ' + c.name + '\n      ' + err.message);
  }
}
console.log('\n' + (fail === 0 ? 'PASS' : 'FAIL') + '  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
