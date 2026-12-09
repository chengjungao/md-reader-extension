/**
 * 离屏图表渲染器
 * ------------------------------------------------------------------
 * 为什么要有这个文件：用浏览器直接打开 .md 的网页模式里，页面是被我们
 * 接管的一个「文本文件」，而不是扩展页面。那边的 CSP 由网站决定
 * （例如 raw.githubusercontent.com 发的是 default-src 'none'），
 * 直接插 <script src="mermaid.min.js"> 会被拦掉。
 *
 * 于是把渲染搬到扩展自己的离屏文档里：这里是 script-src 'self'，
 * 加载本地 mermaid 不受任何限制，渲染完只把 SVG 字符串递回去插进页面。
 *
 * 只在文档里真的出现 mermaid 块时才会被创建，读完就关，3.5MB 不常驻。
 */

const MERMAID_SRC = '../vendor/mermaid.min.js';
const STAGE = document.getElementById('stage');

let mermaidPromise = null;
let configuredTheme = '';
let seq = 0;

function loadMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (mermaidPromise) return mermaidPromise;

  mermaidPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = MERMAID_SRC;
    s.async = true;
    s.onload = () => {
      if (window.mermaid) resolve(window.mermaid);
      else reject(new Error('脚本已加载，但没有导出 mermaid'));
    };
    s.onerror = () => reject(new Error('无法加载 ' + MERMAID_SRC));
    document.head.appendChild(s);
  }).catch((err) => {
    mermaidPromise = null;   // 允许下次重试
    throw err;
  });

  return mermaidPromise;
}

function configure(theme, fontFamily) {
  const key = theme + '|' + fontFamily;
  if (configuredTheme === key) return;
  window.mermaid.initialize(MDPMermaid.config(theme === 'dark', fontFamily));
  configuredTheme = key;
}

/** mermaid 失败时会在 body 里留下临时节点，顺手清掉 */
function cleanup(id) {
  [id, 'd' + id].forEach((x) => {
    const n = document.getElementById(x);
    if (n && !STAGE.contains(n)) n.remove();
  });
  document.querySelectorAll('body > svg[id^="mdpv-"]').forEach((n) => n.remove());
}

async function renderAll(items, theme, fontFamily) {
  await loadMermaid();
  configure(theme, fontFamily);

  const results = [];
  for (const item of items) {
    const id = 'mdpv-' + (++seq);
    try {
      // mermaid.render 返回 { svg, bindFunctions }；SVG 字符串跨文档传输没有损耗
      const out = await window.mermaid.render(id, String(item.code || ''));
      results.push({ id: item.id, ok: true, svg: out.svg });
    } catch (err) {
      results.push({
        id: item.id,
        ok: false,
        error: err && err.message ? err.message : String(err)
      });
    }
    cleanup(id);
  }
  return results;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'mdpv:mermaid:run') return;

  renderAll(msg.items || [], msg.theme === 'dark' ? 'dark' : 'light', msg.fontFamily)
    .then((results) => sendResponse({ ok: true, results }))
    .catch((err) => {
      console.warn('[md-reader] 离屏渲染失败', err);
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    });

  return true;   // 异步回复
});
