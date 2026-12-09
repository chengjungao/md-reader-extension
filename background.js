/**
 * 拾光 Markdown 阅读器 —— Service Worker
 * 职责：
 *   1. 点击工具栏图标时打开（或聚焦）唯一的阅读器标签页；
 *   2. 为网页模式（直接打开的 .md）提供离屏图表渲染通道。
 */

const READER_PAGE = 'src/reader.html';
const OFFSCREEN_PAGE = 'src/offscreen.html';

async function openReader() {
  const url = chrome.runtime.getURL(READER_PAGE);
  try {
    const tabs = await chrome.tabs.query({ url });
    if (tabs && tabs.length) {
      const tab = tabs[0];
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return;
    }
  } catch (err) {
    console.warn('[md-reader] 查询标签页失败，直接新建：', err);
  }
  await chrome.tabs.create({ url });
}

chrome.action.onClicked.addListener(() => {
  openReader();
});

// 首次安装时自动打开一次，省得用户找图标
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') openReader();
});

/* ==================== 离屏图表渲染（网页模式用） ==================== */
// content script 跑在别人的页面上，CSP 由网站决定，插不进 3.5MB 的 mermaid。
// 所以把渲染放到扩展自己的离屏文档里，那边只受 script-src 'self' 约束。

let offscreenCreating = null;

async function ensureOffscreen() {
  if (!chrome.offscreen || typeof chrome.offscreen.createDocument !== 'function') {
    throw new Error('当前浏览器不支持离屏文档');
  }
  // hasDocument 是 Chrome 116+；老版本靠 createDocument 抛错来兜
  if (typeof chrome.offscreen.hasDocument === 'function') {
    try {
      if (await chrome.offscreen.hasDocument()) return;
    } catch (e) { /* 落到下面的创建 */ }
  }
  if (offscreenCreating) return offscreenCreating;

  offscreenCreating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PAGE,
    reasons: ['DOM_PARSER'],
    justification: '渲染 Markdown 文档中的 Mermaid 图表'
  }).catch((err) => {
    // 并发调用时可能报「已存在」，这不是错误
    if (!/already|exist/i.test(String(err && err.message))) throw err;
  }).finally(() => {
    offscreenCreating = null;
  });

  return offscreenCreating;
}

async function handleMermaidRender(msg) {
  await ensureOffscreen();
  let res;
  try {
    res = await chrome.runtime.sendMessage({
      type: 'mdpv:mermaid:run',
      items: Array.isArray(msg.items) ? msg.items : [],
      theme: msg.theme,
      fontFamily: msg.fontFamily
    });
  } catch (err) {
    throw new Error('离屏文档没有响应：' + (err && err.message ? err.message : err));
  }
  if (!res || !res.ok) throw new Error((res && res.error) || '离屏文档没有返回结果');
  return res;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'mdpv:mermaid') return;

  handleMermaidRender(msg)
    .then((res) => sendResponse(res))
    .catch((err) => {
      console.warn('[md-reader] 图表渲染失败', err);
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    });

  return true;   // 异步回复
});
