(function defineReportExport(global) {
  'use strict';

  // A separate, browser-only PDF adapter. The HTML is the same frozen report
  // used by the preview; no network service receives report contents.
  var scriptUrl = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '';
  var fontUrl = scriptUrl ? new URL('../../assets/vendor/client2/NotoSansSC-Regular.ttf?v=20261218-cmap', scriptUrl).href : 'assets/vendor/client2/NotoSansSC-Regular.ttf?v=20261218-cmap';
  var fontPromise;
  var PAGE = { width: 595.28, height: 841.89, margin: 46, bottom: 51, top: 58 };

  function loadFont() {
    if (!fontPromise) fontPromise = fetch(fontUrl).then(function (response) {
      if (!response.ok) throw new Error('报告字体加载失败，请重试。');
      return response.arrayBuffer();
    }).catch(function (error) { fontPromise = null; throw error; });
    return fontPromise;
  }

  function safeUrl(value) {
    return /^(https?:\/\/|mailto:)/i.test(value || '') || /^#[^\s]+$/.test(value || '') ? value : '';
  }

  function tag(node) { return String(node.tagName || '').toLowerCase(); }
  function children(node) { return Array.prototype.slice.call(node.childNodes || []); }
  function skip(node) { return /^(script|style|svg|button|input|textarea|select|noscript)$/.test(tag(node)) || node.hidden; }

  function inlineRuns(node, style) {
    style = style || {};
    if (node.nodeType === 3) return [{ text: (node.nodeValue || '').replace(/\s+/g, ' '), href: style.href || '', bold: !!style.bold }];
    if (skip(node)) return [];
    var name = tag(node);
    if (name === 'br') return [{ text: '\n', href: '', bold: false }];
    var nextStyle = { href: name === 'a' ? safeUrl(node.getAttribute('href')) : style.href, bold: style.bold || /^(b|strong)$/.test(name) };
    return children(node).reduce(function (result, child) { return result.concat(inlineRuns(child, nextStyle)); }, []);
  }

  function parseBlocks(html) {
    var dom = new DOMParser().parseFromString(String(html || ''), 'text/html');
    var blocks = [];
    function visit(node, depth) {
      if (node.nodeType === 3) {
        if ((node.nodeValue || '').trim()) blocks.push({ type: 'text', runs: inlineRuns(node), depth: depth });
        return;
      }
      if (skip(node)) return;
      var name = tag(node);
      var id = node.getAttribute && node.getAttribute('id');
      if (id) blocks.push({ type: 'anchor', id: id });
      if (/^h[1-6]$/.test(name)) {
        blocks.push({ type: 'heading', level: Number(name.slice(1)), runs: inlineRuns(node), depth: depth });
      } else if (name === 'table') {
        var rows = Array.prototype.slice.call(node.querySelectorAll('tr')).map(function (row) {
          return Array.prototype.slice.call(row.children || []).filter(function (cell) { return /^(td|th)$/.test(tag(cell)); }).map(function (cell) { return inlineRuns(cell); });
        });
        if (rows.length) blocks.push({ type: 'table', rows: rows });
      } else if (name === 'ul' || name === 'ol') {
        var counter = 0;
        children(node).forEach(function (child) {
          if (tag(child) !== 'li') return;
          counter += 1;
          var childId = child.getAttribute('id');
          if (childId) blocks.push({ type: 'anchor', id: childId });
          var referenceCopy = child.querySelector('.report-reference-copy');
          if (referenceCopy) {
            var numberNode = child.querySelector('.report-reference-number');
            var parts = children(referenceCopy);
            var titleNode = parts.shift();
            var titleRuns = numberNode ? inlineRuns(numberNode).concat([{ text: ' ' }]) : [];
            if (titleNode) titleRuns = titleRuns.concat(inlineRuns(titleNode));
            blocks.push({ type: 'heading', level: 3, runs: titleRuns, depth: depth, keep: 145 });
            parts.forEach(function (part) { visit(part, depth); });
            blocks.push({ type: 'space', amount: 8 });
            return;
          }
          var nested = children(child).filter(function (part) { return /^(ul|ol)$/.test(tag(part)); });
          var complex = children(child).some(function (part) { return /^(div|section|article|blockquote|p|h[1-6]|table)$/.test(tag(part)); });
          if (complex) {
            children(child).forEach(function (part) { visit(part, depth); });
            blocks.push({ type: 'space', amount: 5 });
          } else {
            var runs = [{ text: name === 'ol' ? counter + '. ' : '• ', bold: false, href: '' }];
            children(child).forEach(function (part) { if (!/^(ul|ol)$/.test(tag(part))) runs = runs.concat(inlineRuns(part)); });
            blocks.push({ type: 'text', runs: runs, depth: depth, list: true });
            nested.forEach(function (part) { visit(part, depth + 1); });
          }
        });
      } else if (name === 'p' || name === 'blockquote' || name === 'pre' || name === 'figcaption') {
        blocks.push({ type: name === 'blockquote' ? 'quote' : 'text', runs: inlineRuns(node), depth: depth });
      } else if (name === 'hr') blocks.push({ type: 'rule' });
      else if (name === 'a' || name === 'span' || name === 'strong' || name === 'b' || name === 'small') {
        var runs = inlineRuns(node);
        if (runs.some(function (run) { return run.text.trim(); })) blocks.push({ type: 'text', runs: runs, depth: depth });
      } else children(node).forEach(function (child) { visit(child, depth); });
    }
    visit(dom.body, 0);
    return blocks;
  }

  async function create(options) {
    options = options || {};
    if (!global.PDFLib || !global.fontkit) throw new Error('报告导出组件未加载，请刷新后重试。');
    var lib = global.PDFLib;
    var pdf = await lib.PDFDocument.create();
    pdf.registerFontkit(global.fontkit);
    // Keep the complete TrueType face: fontkit's CJK subsetting can drop
    // composite glyph outlines even while the Unicode map remains correct.
    var font = await pdf.embedFont(await loadFont(), { subset: false });
    var supported = new Set(font.getCharacterSet());
    function clean(value) {
      return Array.from(value || '').map(function (character) {
        return character === '\n' || supported.has(character.codePointAt(0)) ? character : character === '✓' ? '√' : ' ';
      }).join('');
    }
    var title = clean(options.title || '铜采购签约决策分析报告').replace(/\.pdf$/i, '');
    pdf.setTitle(title); pdf.setAuthor('数据智能分析'); pdf.setCreator('数据智能分析 · 用户端 2');
    pdf.setSubject('分析结果与引用证据'); pdf.setLanguage('zh-CN');
    var pages = [], page, y, links = [], anchors = {}, pendingAnchors = [];
    var ink = lib.rgb(0.13, 0.18, 0.26), muted = lib.rgb(0.40, 0.46, 0.54), blue = lib.rgb(0.13, 0.36, 0.78), lineColor = lib.rgb(0.86, 0.89, 0.93);
    var contentWidth = PAGE.width - PAGE.margin * 2;
    function newPage() {
      page = pdf.addPage([PAGE.width, PAGE.height]); pages.push(page); y = PAGE.height - PAGE.top;
      page.drawText('数据智能分析  /  决策报告', { x: PAGE.margin, y: PAGE.height - 29, size: 8, font: font, color: muted });
      page.drawLine({ start: { x: PAGE.margin, y: PAGE.height - 39 }, end: { x: PAGE.width - PAGE.margin, y: PAGE.height - 39 }, thickness: 0.5, color: lineColor });
    }
    function ensure(height) { if (y - height < PAGE.bottom) newPage(); }
    function markAnchors() {
      pendingAnchors.forEach(function (id) { anchors[id] = { page: page, y: y + 5 }; }); pendingAnchors = [];
    }
    function breakLines(runs, size, width) {
      var result = [], current = [], used = 0;
      runs.forEach(function (run) {
        Array.from(clean(run.text)).forEach(function (character) {
          if (character === '\n') { result.push(current); current = []; used = 0; return; }
          var w = font.widthOfTextAtSize(character, size);
          if (used + w > width && current.length) { result.push(current); current = []; used = 0; }
          if (character === ' ' && !current.length) return;
          var last = current[current.length - 1];
          if (last && last.href === run.href && last.bold === run.bold) { last.text += character; last.width += w; }
          else current.push({ text: character, width: w, href: run.href || '', bold: !!run.bold });
          used += w;
        });
      });
      if (current.length) result.push(current);
      return result;
    }
    function drawLine(runs, x, baseline, size, color, bold) {
      runs.forEach(function (run) {
        page.drawText(run.text, { x: x, y: baseline, size: size, font: font, color: run.href ? blue : color });
        if (run.href) links.push({ page: page, x: x, y: baseline - 2, width: run.width, height: size + 4, href: run.href });
        x += run.width;
      });
    }
    function paragraph(block) {
      var heading = block.type === 'heading', quote = block.type === 'quote';
      var size = heading ? (block.level === 1 ? 20 : block.level === 2 ? 14 : 11.5) : 10;
      var leading = heading ? size * 1.6 : 16.5;
      var indent = (block.depth || 0) * 13 + (quote ? 10 : 0);
      var lines = breakLines(block.runs, size, contentWidth - indent - (quote ? 8 : 0));
      if (!lines.length) return;
      var before = heading ? (block.level === 1 ? 8 : 13) : 2;
      var after = heading ? 6 : block.list ? 3 : 7;
      var headingReserve = heading ? (block.level <= 2 ? 108 : 90) : 0;
      ensure(Math.max(block.keep || headingReserve, before + leading * Math.min(lines.length, heading ? lines.length : 2) + (heading ? 40 : 0)));
      y -= before; markAnchors();
      lines.forEach(function (runs) {
        ensure(leading);
        if (quote) {
          page.drawRectangle({ x: PAGE.margin, y: y - leading + 2, width: contentWidth, height: leading, color: lib.rgb(0.96, 0.97, 0.99) });
          page.drawRectangle({ x: PAGE.margin, y: y - leading + 2, width: 2, height: leading, color: lineColor });
        }
        drawLine(runs, PAGE.margin + indent, y - size, size, heading ? ink : quote ? muted : ink, heading);
        y -= leading;
      });
      y -= after;
    }
    function table(block) {
      var count = Math.max.apply(Math, block.rows.map(function (row) { return row.length; }));
      if (!count) return;
      var widths = Array.from({ length: count }, function () { return contentWidth / count; });
      if (count === 3) widths = [contentWidth * 0.25, contentWidth * 0.48, contentWidth * 0.27];
      var pad = 7, size = 9, leading = 14;
      var prepared = block.rows.map(function (row) { return widths.map(function (width, index) { return breakLines(row[index] || [], size, width - 2 * pad); }); });
      function renderRow(cells, header, start, length) {
        var height = length * leading + pad * 2;
        var x = PAGE.margin;
        widths.forEach(function (width, index) {
          page.drawRectangle({ x: x, y: y - height, width: width, height: height, color: header ? lib.rgb(0.93, 0.95, 0.98) : lib.rgb(1, 1, 1), borderColor: lineColor, borderWidth: 0.5 });
          cells[index].slice(start, start + length).forEach(function (runs, i) { drawLine(runs, x + pad, y - pad - size - i * leading, size, ink, header); });
          x += width;
        });
        y -= height;
      }
      function lengthOf(cells) { return Math.max(1, Math.max.apply(Math, cells.map(function (cell) { return cell.length; }))); }
      var header = prepared[0], headerLength = lengthOf(header);
      var firstRowHeight = prepared[1] ? Math.min(180, lengthOf(prepared[1]) * leading + pad * 2) : 0;
      ensure(headerLength * leading + pad * 2 + firstRowHeight); markAnchors();
      prepared.forEach(function (cells, index) {
        var remaining = lengthOf(cells), offset = 0;
        if (y - (remaining * leading + pad * 2) < PAGE.bottom && remaining * leading + pad * 2 < 500) {
          newPage();
          if (index) renderRow(header, true, 0, headerLength);
        }
        while (remaining > 0) {
          var fits = Math.floor((y - PAGE.bottom - pad * 2) / leading);
          if (fits < 1) { newPage(); if (index) renderRow(header, true, 0, headerLength); fits = Math.floor((y - PAGE.bottom - pad * 2) / leading); }
          var take = Math.min(remaining, fits);
          renderRow(cells, index === 0, offset, take); remaining -= take; offset += take;
          if (remaining) { newPage(); if (index) renderRow(header, true, 0, headerLength); }
        }
      });
      y -= 11;
    }
    newPage();
    var blocks = parseBlocks(options.html);
    if (!blocks.some(function (block) { return block.type === 'heading' && block.level === 1; })) paragraph({ type: 'heading', level: 1, runs: [{ text: title }] });
    blocks.forEach(function (block) {
      if (block.type === 'anchor') pendingAnchors.push(block.id);
      else if (block.type === 'table') table(block);
      else if (block.type === 'space') y -= block.amount;
      else if (block.type === 'rule') { ensure(17); y -= 8; page.drawLine({ start: { x: PAGE.margin, y: y }, end: { x: PAGE.width - PAGE.margin, y: y }, thickness: 0.5, color: lineColor }); y -= 9; }
      else paragraph(block);
    });
    pages.forEach(function (p, index) {
      var footer = (index + 1) + ' / ' + pages.length;
      p.drawLine({ start: { x: PAGE.margin, y: 38 }, end: { x: PAGE.width - PAGE.margin, y: 38 }, thickness: 0.5, color: lineColor });
      p.drawText('数据智能分析 · 本次分析与引用证据', { x: PAGE.margin, y: 24, size: 8, font: font, color: muted });
      p.drawText(footer, { x: PAGE.width - PAGE.margin - font.widthOfTextAtSize(footer, 8), y: 24, size: 8, font: font, color: muted });
    });
    links.forEach(function (link) {
      var annotation = { Type: 'Annot', Subtype: 'Link', Rect: [link.x, link.y, link.x + link.width, link.y + link.height], Border: [0, 0, 0] };
      if (link.href.charAt(0) === '#') {
        var target = anchors[link.href.slice(1)];
        if (!target) return;
        annotation.Dest = [target.page.ref, lib.PDFName.of('XYZ'), PAGE.margin, target.y, null];
      } else annotation.A = { Type: 'Action', S: 'URI', URI: lib.PDFString.of(link.href) };
      link.page.node.addAnnot(pdf.context.register(pdf.context.obj(annotation)));
    });
    return { bytes: await pdf.save(), pageCount: pages.length, filename: (options.filename || title + '.pdf').replace(/[\\/:*?"<>|]/g, '_') };
  }

  async function download(options) {
    var result = await create(options);
    var url = URL.createObjectURL(new Blob([result.bytes], { type: 'application/pdf' }));
    var anchor = document.createElement('a'); anchor.href = url; anchor.download = result.filename;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    global.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return { pageCount: result.pageCount, filename: result.filename };
  }

  global.Client2ReportExport = { download: download, create: create };
})(window);
