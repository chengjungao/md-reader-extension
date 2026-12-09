/**
 * 拾光 Markdown 渲染器（零依赖）
 * ------------------------------------------------------------------
 * 设计要点：
 *  1. 先做 HTML 实体转义，再做语法解析 —— 因此任何 <script> / onerror
 *     都会被当纯文本呈现，不存在注入面；不需要额外引入 sanitizer。
 *  2. 不依赖任何第三方库（MV3 的 CSP 禁止远程脚本，内置最省心）。
 *  3. UMD：浏览器里挂 window.MDReader，Node 里可 require 做回归测试。
 *
 * 支持：ATX/Setext 标题、围栏与缩进代码块、引用（可嵌套）、
 *      有序/无序列表（多层嵌套 + 任务清单）、GFM 表格、分割线、
 *      行内代码、加粗、斜体、删除线、链接、图片、自动链接、硬换行。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MDReader = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }

  function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 只放行 http/https/mailto/tel 与相对路径；javascript:、data: 等一律丢弃 */
  function safeUrl(raw) {
    var s = String(raw == null ? '' : raw).trim().replace(/^<|>$/g, '');
    if (!s) return '';
    var m = /^([a-zA-Z][a-zA-Z0-9+.\-]*):/.exec(s);
    if (m) {
      var p = m[1].toLowerCase();
      if (p === 'http' || p === 'https' || p === 'mailto' || p === 'tel') return s;
      return '';
    }
    return s;
  }

  var RE = {
    fence: /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/,
    atx: /^\s{0,3}(#{1,6})\s+(.*?)\s*$/,
    hr: /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/,
    quote: /^\s{0,3}>\s?(.*)$/,
    listItem: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/,
    setext: /^\s{0,3}(=+|-{2,})\s*$/,
    tableSep: /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)+\|?\s*$/
  };

  /* ---------------------------------------------------------------- 行内 */

  function inline(src, ctx) {
    var text = escapeHtml(src);
    var tokens = [];

    function keep(html) {
      tokens.push(html);
      return '\u0000' + (tokens.length - 1) + '\u0000';
    }

    // 行内代码最先，避免内部内容被后续规则改写
    text = text.replace(/`([^`\n]+)`/g, function (_, code) {
      return keep('<code class="md-code-inline">' + code + '</code>');
    });

    // 图片 ![alt](src "title")
    text = text.replace(/!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+&quot;([^&]*)&quot;|\s+"([^"]*)")?\s*\)/g,
      function (whole, alt, url, t1, t2) {
        var u = safeUrl(url);
        if (!u) return escapeHtml(whole);
        var title = t1 || t2;
        return keep('<img class="md-img" src="' + escapeHtml(u) + '" alt="' + alt + '"' +
          (title ? ' title="' + title + '"' : '') + ' loading="lazy" decoding="async">');
      });

    // 链接 [text](href "title")
    text = text.replace(/\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+&quot;([^&]*)&quot;|\s+"([^"]*)")?\s*\)/g,
      function (whole, label, url, t1, t2) {
        var u = safeUrl(url);
        if (!u) return escapeHtml(whole);
        var title = t1 || t2;
        var isAnchor = u.charAt(0) === '#';
        var external = /^https?:/i.test(u);
        return keep('<a class="md-link' + (external ? ' md-link-external' : '') + '" href="' +
          escapeHtml(u) + '" data-href="' + escapeHtml(u) + '"' + (title ? ' title="' + title + '"' : '') +
          (external ? ' target="_blank" rel="noreferrer noopener"' : '') +
          (isAnchor ? ' data-anchor="1"' : '') + '>' + inline(label, ctx) + '</a>');
      });

    // 自动链接 <https://...>
    text = text.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, function (_, url) {
      return keep('<a class="md-link md-link-external" href="' + url +
        '" target="_blank" rel="noreferrer noopener">' + url + '</a>');
    });

    // 强调（顺序：粗体 → 删除线 → 斜体）
    text = text.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/~~([^\n]+?)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[^\*\\])\*([^\*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

    // 硬换行：段落里的单换行按中文笔记习惯保留
    text = text.replace(/\n/g, '<br>');

    return text.replace(/\u0000(\d+)\u0000/g, function (_, i) { return tokens[+i]; });
  }

  /* ---------------------------------------------------------------- 块级 */

  function heading(level, rawText, ctx) {
    var id = 'h-' + (++ctx.hIndex);
    var plain = String(rawText).replace(/[*_`~]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
    ctx.headings.push({ level: level, text: plain, id: id });
    return '<h' + level + ' id="' + id + '"><span class="md-h-text">' +
      inline(rawText, ctx) + '</span><a class="md-h-anchor" href="#' + id + '" aria-hidden="true">#</a></h' + level + '>';
  }

  function renderCode(code, lang) {
    if (/^mermaid$/i.test(String(lang || '').trim())) return renderMermaid(code);

    var safeLang = lang ? escapeHtml(lang) : '';
    return '<div class="md-code-block">' +
      (safeLang ? '<span class="md-code-lang">' + safeLang + '</span>' : '') +
      '<button type="button" class="md-code-copy" data-copy>复制</button>' +
      '<pre><code' + (safeLang ? ' class="language-' + safeLang + '"' : '') + '>' +
      escapeHtml(code) + '</code></pre></div>';
  }

  /* -------------------------------------------------------------- Mermaid */

  /** UTF-8 → base64（Node 与浏览器通用；图表源码塞进 data 属性，避免转义地狱） */
  function b64encode(str) {
    var bytes = new TextEncoder().encode(String(str));
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64decode(b64) {
    var bin = atob(String(b64 || ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /**
   * 图表只输出「占位容器」，真正的 SVG 由 reader.js 异步渲染。
   * 这样渲染器保持零依赖，Mermaid 那 3.5MB 也能按需加载。
   * 源码同时以 <pre> 形式留存在 DOM 里 —— 一键切换源码、复制都能用。
   */
  function renderMermaid(code) {
    var src = String(code == null ? '' : code).replace(/^\n+|\s+$/g, '');
    return '<div class="md-diagram" data-diagram="mermaid" data-src="' + b64encode(src) + '">' +
      '<div class="md-diagram-head">' +
        '<span class="md-code-lang">mermaid</span>' +
        '<span class="md-diagram-ops">' +
          '<button type="button" class="md-diagram-btn" data-diagram-src aria-pressed="false">源码</button>' +
          '<button type="button" class="md-code-copy" data-copy>复制</button>' +
        '</span>' +
      '</div>' +
      '<div class="md-diagram-body" data-diagram-body>' +
        '<div class="md-diagram-loading"><span class="md-diagram-spinner"></span>正在渲染图表…</div>' +
      '</div>' +
      '<pre class="md-diagram-src" hidden><code>' + escapeHtml(src) + '</code></pre>' +
      '</div>';
  }

  function splitRow(line) {
    var s = String(line).trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.slice(-1) === '|' && s.slice(-2) !== '\\|') s = s.slice(0, -1);
    var cells = [];
    var cur = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '\\' && s.charAt(i + 1) === '|') { cur += '|'; i++; continue; }
      if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTable(lines, start, ctx) {
    var header = splitRow(lines[start]);
    var seps = splitRow(lines[start + 1]);
    var aligns = seps.map(function (c) {
      var t = c.trim();
      var left = t.charAt(0) === ':';
      var right = t.charAt(t.length - 1) === ':';
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });

    var html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
    for (var i = 0; i < header.length; i++) {
      html += '<th' + (aligns[i] ? ' style="text-align:' + aligns[i] + '"' : '') + '>' +
        inline(header[i] || '', ctx) + '</th>';
    }
    html += '</tr></thead><tbody>';

    var i2 = start + 2;
    var rowCount = 0;
    while (i2 < lines.length) {
      var line = lines[i2];
      if (!line.trim() || line.indexOf('|') === -1) break;
      if (RE.listItem.test(line) && line.indexOf('|') === -1) break;
      var cells = splitRow(line);
      html += '<tr>';
      for (var c = 0; c < header.length; c++) {
        html += '<td' + (aligns[c] ? ' style="text-align:' + aligns[c] + '"' : '') + '>' +
          inline(cells[c] == null ? '' : cells[c], ctx) + '</td>';
      }
      html += '</tr>';
      rowCount++;
      i2++;
    }
    html += '</tbody></table></div>';
    return { html: html, next: i2, rows: rowCount };
  }

  function buildList(items, idx, indent, ctx) {
    var first = items[idx];
    var ordered = first.ordered;
    var startNum = ordered ? first.num : 1;
    var tag = ordered ? 'ol' : 'ul';
    var html = '<' + tag + (ordered && startNum > 1 ? ' start="' + startNum + '"' : '') + '>';
    var i = idx;

    while (i < items.length) {
      var it = items[i];
      if (it.indent < indent) break;

      if (it.indent > indent) {
        // 更深缩进 → 属于上一个 li 的子列表
        if (/<\/li>$/.test(html)) {
          var sub = buildList(items, i, it.indent, ctx);
          html = html.slice(0, -5) + sub.html + '</li>';
          i = sub.next;
          continue;
        }
        // 没有可挂载的父项（脏数据）→ 降级为同级
      }

      var content = it.text;
      var taskHtml = '';
      var tm = /^\[([ xX])\]\s+/.exec(content);
      if (tm) {
        taskHtml = '<input type="checkbox" class="md-task" disabled' +
          (tm[1].toLowerCase() === 'x' ? ' checked' : '') + '>';
        content = content.slice(tm[0].length);
      }

      var inner = (taskHtml ? '<span class="md-task-wrap">' + taskHtml + '</span>' : '') + inline(content, ctx);
      if (it.extra && it.extra.length) {
        inner += inline(it.extra.join('\n'), ctx);
      }
      html += '<li' + (taskHtml ? ' class="md-task-item"' : '') + '>' + inner + '</li>';
      i++;
    }

    html += '</' + tag + '>';
    return { html: html, next: i };
  }

  function parseList(lines, start, ctx) {
    var items = [];
    var i = start;
    var lastIndent = 0;

    while (i < lines.length) {
      var line = lines[i];
      var m = RE.listItem.exec(line);

      if (m) {
        var indent = m[1].replace(/\t/g, '    ').length;
        var marker = m[2];
        var ordered = /^\d/.test(marker);
        items.push({
          indent: indent,
          ordered: ordered,
          num: ordered ? parseInt(marker, 10) : 1,
          text: m[3],
          extra: []
        });
        lastIndent = indent;
        i++;
        continue;
      }

      if (!line.trim()) {
        var j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && (RE.listItem.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) {
          i = j;
          continue;
        }
        break;
      }

      var ind = (/^(\s*)/.exec(line)[1] || '').replace(/\t/g, '    ').length;
      if (ind >= lastIndent + 2 && items.length) {
        items[items.length - 1].extra.push(line.trim());
        i++;
        continue;
      }
      break;
    }

    if (!items.length) return { html: '', next: start + 1 };
    var built = buildList(items, 0, items[0].indent, ctx);
    return { html: built.html, next: i };
  }

  /* --------------------------------------------------------------- 主流程 */

  function splitFrontMatter(lines) {
    if (!lines.length || !/^---\s*$/.test(lines[0])) return { fm: null, body: lines };
    var limit = Math.min(lines.length, 300);
    for (var i = 1; i < limit; i++) {
      if (/^---\s*$/.test(lines[i])) {
        return { fm: lines.slice(1, i), body: lines.slice(i + 1) };
      }
    }
    return { fm: null, body: lines };
  }

  function renderFrontMatter(fm) {
    if (!fm || !fm.length) return '';
    var rows = fm.filter(function (l) { return l.trim(); }).map(function (l) {
      return '<div class="md-fm-row">' + escapeHtml(l) + '</div>';
    }).join('');
    return '<details class="md-front-matter"><summary>文档元信息 (' + fm.length + ' 行)</summary>' +
      rows + '</details>';
  }

  function renderBlocks(lines, ctx) {
    var out = [];
    var i = 0;
    var guard = 0;

    while (i < lines.length) {
      if (++guard > 200000) break; // 死循环兜底
      var line = lines[i];
      var m;

      if (!line.trim()) { i++; continue; }

      // 围栏代码块
      m = RE.fence.exec(line);
      if (m) {
        var markerChar = m[1].charAt(0);
        var lang = m[2] || '';
        var minLen = m[1].length;
        var closeRe = new RegExp('^\\s{0,3}' + escapeRe(markerChar) + '{' + minLen + ',}\\s*$');
        var buf = [];
        i++;
        while (i < lines.length) {
          if (closeRe.test(lines[i])) { i++; break; }
          buf.push(lines[i]);
          i++;
        }
        out.push(renderCode(buf.join('\n'), lang));
        continue;
      }

      // ATX 标题
      m = RE.atx.exec(line);
      if (m) {
        var rawTitle = m[2].replace(/\s+#+\s*$/, '');
        out.push(heading(m[1].length, rawTitle, ctx));
        i++;
        continue;
      }

      // 分割线（必须早于 setext 判断，因为 --- 两者都匹配）
      if (RE.hr.test(line)) { out.push('<hr>'); i++; continue; }

      // 表格
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
        var tb = parseTable(lines, i, ctx);
        out.push(tb.html);
        i = tb.next;
        continue;
      }

      // 引用（支持懒续行与嵌套）
      if (RE.quote.test(line)) {
        var qbuf = [];
        while (i < lines.length) {
          var qm = RE.quote.exec(lines[i]);
          if (qm) { qbuf.push(qm[1]); i++; continue; }
          if (!lines[i].trim()) {
            var k = i + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && RE.quote.test(lines[k])) { qbuf.push(''); i = k; continue; }
          }
          break;
        }
        out.push('<blockquote class="md-quote">' + renderBlocks(qbuf, ctx) + '</blockquote>');
        continue;
      }

      // 列表
      if (RE.listItem.test(line)) {
        var ls = parseList(lines, i, ctx);
        out.push(ls.html);
        i = ls.next;
        continue;
      }

      // 缩进代码块（4 空格）
      if (/^ {4,}\S/.test(line) && !RE.listItem.test(line)) {
        var ibuf = [];
        while (i < lines.length && (/^ {4,}/.test(lines[i]) || !lines[i].trim())) {
          if (!lines[i].trim() && !/^ {4,}/.test(lines[i + 1] || '')) break;
          ibuf.push(lines[i].replace(/^ {4}/, ''));
          i++;
        }
        if (ibuf.length) { out.push(renderCode(ibuf.join('\n'), '')); continue; }
      }

      // 段落
      var pbuf = [];
      while (i < lines.length) {
        var cur = lines[i];
        if (!cur.trim()) break;
        if (pbuf.length && (RE.fence.test(cur) || RE.atx.test(cur) || RE.hr.test(cur) ||
            RE.quote.test(cur) || RE.listItem.test(cur))) break;
        if (pbuf.length && RE.setext.test(cur)) break;
        if (pbuf.length && cur.indexOf('|') !== -1 && RE.tableSep.test(cur)) break;
        pbuf.push(cur);
        i++;
      }
      if (pbuf.length) {
        var text = pbuf.join('\n');
        if (i < lines.length && RE.setext.test(lines[i]) && pbuf.length === 1) {
          var lvl = lines[i].trim().charAt(0) === '=' ? 1 : 2;
          out.push(heading(lvl, text.trim(), ctx));
          i++;
        } else {
          out.push('<p>' + inline(text, ctx) + '</p>');
        }
      } else {
        i++;
      }
    }

    return out.join('\n');
  }

  /**
   * @param {string} markdown
   * @returns {{html: string, headings: Array<{level:number,text:string,id:string}>}}
   */
  function render(markdown) {
    var src = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
    var lines = src.split('\n');
    var split = splitFrontMatter(lines);
    var ctx = { headings: [], hIndex: 0 };
    var body = renderBlocks(split.body, ctx);
    var fmHtml = renderFrontMatter(split.fm);
    var empty = !body.trim();
    return {
      html: fmHtml + (empty ? '<p class="md-empty">（空白文档）</p>' : body),
      headings: ctx.headings
    };
  }

  /** 从 markdown 抽取纯文本，用于全文搜索摘要 */
  function toPlainText(markdown) {
    return String(markdown == null ? '' : markdown)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^[#>\-\*\+\s]+/gm, ' ')
      .replace(/[*_~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  return {
    render: render,
    renderInline: function (s) { return inline(s, { headings: [], hIndex: 0 }); },
    escapeHtml: escapeHtml,
    toPlainText: toPlainText,
    b64encode: b64encode,
    b64decode: b64decode,
    version: '1.1.0'
  };
});
