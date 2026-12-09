/**
 * Mermaid 配置与测量 —— 阅读器（reader.js）与离屏渲染器（offscreen.js）共用。
 * ------------------------------------------------------------------
 * 只负责「怎么初始化」和「怎么摆尺寸」，不负责加载 ——
 * 3.5MB 的 mermaid.min.js 由各宿主自己按需加载。
 */
(function (root) {
  'use strict';

  /**
   * Mermaid 自带的 dark 主题是灰褐色调，和阅读器的深蓝灰不是一个色系。
   * 只覆盖「底色 / 边框 / 文字 / 连线」这几项，其余交给它自己的主题。
   */
  var DARK_VARS = {
    background: '#15181d',
    primaryColor: '#1e2635',
    primaryBorderColor: '#3c4a63',
    primaryTextColor: '#e6eaf2',
    secondaryColor: '#232b3a',
    tertiaryColor: '#1a2029',
    mainBkg: '#1e2635',
    nodeBorder: '#3c4a63',
    textColor: '#dfe4ec',
    lineColor: '#8993a6',
    clusterBkg: '#1a2029',
    clusterBorder: '#333a47',
    edgeLabelBackground: '#15181d',
    actorBkg: '#1e2635',
    actorBorder: '#3c4a63',
    actorTextColor: '#e6eaf2',
    actorLineColor: '#3c4a63',
    signalColor: '#8993a6',
    signalTextColor: '#dfe4ec',
    labelBoxBkgColor: '#1e2635',
    labelBoxBorderColor: '#3c4a63',
    labelTextColor: '#dfe4ec',
    loopTextColor: '#dfe4ec',
    noteBkgColor: '#2a3140',
    noteBorderColor: '#3c4a63',
    noteTextColor: '#dfe4ec'
  };

  function config(dark, fontFamily) {
    return {
      startOnLoad: false,
      securityLevel: 'strict',        // 图里的 HTML 标签会被过滤，防注入
      suppressErrorRendering: true,   // 失败时别往页面里塞它自己的红色错误图
      theme: dark ? 'dark' : 'default',
      fontFamily: fontFamily || 'sans-serif',
      themeVariables: dark ? DARK_VARS : undefined,
      flowchart: { htmlLabels: true, useMaxWidth: true },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true }
    };
  }

  /**
   * 把渲染出来的 SVG 摆正。
   * 注意：不要覆盖 mermaid 自己写的 style="max-width:Npx" —— 它配合
   * width="100%" 正好是「窄了就缩、宽了不放大」。但完全不放大时，竖排
   * 小图在宽正文里字会很小，所以允许少量放大（SVG 缩放无损）。
   * 倍数压在 1.22：再大节点里的字就比正文字号还粗，看着笨。
   */
  function fit(host) {
    var svg = host.querySelector('svg');
    if (!svg) return;
    var vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width) {
      var hostW = host.clientWidth || 0;
      var cap = hostW ? Math.min(vb.width * 1.22, hostW) : vb.width * 1.22;
      svg.style.maxWidth = Math.round(Math.max(vb.width, cap)) + 'px';
    }
    svg.style.height = 'auto';
    svg.style.display = 'block';
    svg.style.margin = '0 auto';
  }

  /** 把 mermaid 的英文异常翻成一句能看懂的话（原始信息保留在后面） */
  function humanizeError(msg) {
    var raw = String(msg || '未知错误').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (/parse error|lexical error/i.test(raw)) {
      var brief = raw.split(/\s*-{3,}\^/)[0].split(/Expecting\b/i)[0].trim().slice(0, 90);
      return '语法有误 · ' + brief;
    }
    if (/no diagram type detected/i.test(raw)) {
      return '认不出图表类型：第一行应该是 graph / sequenceDiagram / classDiagram 之类 · ' + raw;
    }
    if (/unknown diagram|diagram not found/i.test(raw)) {
      return '不支持的图表类型 · ' + raw;
    }
    if (/getBBox|measureText/i.test(raw)) {
      return '图表测量失败，可能是文档在隐藏状态下渲染 · ' + raw;
    }
    return raw.slice(0, 160);
  }

  root.MDPMermaid = {
    config: config,
    fit: fit,
    humanizeError: humanizeError,
    DARK_VARS: DARK_VARS
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
