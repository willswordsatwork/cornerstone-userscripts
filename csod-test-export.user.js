// ==UserScript==
// @name         Cornerstone Test Export
// @namespace    https://burnsmcd.csod.com/
// @version      1.2.4
// @description  Export Cornerstone Test Engine tests (questions, answer choices, correct answers) to JSON, Excel, HTML, CSV, the clipboard, Articulate Storyline 360, or a Cornerstone (CSOD) Edge Import workbook, from the Test Engine list or the Print (Questions and Answers) page.
// @author       Will Findlay
// @match        https://*.csod.com/Evaluations/Tests/NewUI/AdminTests.aspx*
// @match        https://*.csod.com/reports/TestQuestionsAnswers.aspx*
// @match        https://*.csod.com/Reports/TestQuestionsAnswers.aspx*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const SCRIPT_VERSION = '1.2.4';
  const BASKET_KEY = 'cteExportBasket.v1';
  const PRINT_PATH = '/reports/TestQuestionsAnswers.aspx?test=';
  const FETCH_DELAY_MS = 250;

  const isListPage = /\/Evaluations\/Tests\/NewUI\/AdminTests\.aspx/i.test(location.pathname);
  const isPrintPage = /\/reports\/TestQuestionsAnswers\.aspx/i.test(location.pathname);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const clean = (s) => (s || '').replace(/\u00a0/g, ' ').replace(/[ \t\r\n]+/g, ' ').trim();
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const stamp = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  };
  const safeName = (s) => (s || 'test').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    }
    return n;
  }

  function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename, style: 'display:none' });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  // ---------------------------------------------------------------------------
  // Basket (persists selections across grid page changes in this tab)
  // ---------------------------------------------------------------------------
  const basket = {
    load() {
      try { return JSON.parse(sessionStorage.getItem(BASKET_KEY)) || {}; } catch (e) { return {}; }
    },
    save(obj) { sessionStorage.setItem(BASKET_KEY, JSON.stringify(obj)); },
    add(meta) { const b = this.load(); b[meta.guid] = meta; this.save(b); },
    remove(guid) { const b = this.load(); delete b[guid]; this.save(b); },
    clear() { this.save({}); },
    has(guid) { return !!this.load()[guid]; },
    list() { return Object.values(this.load()); },
  };

  // ---------------------------------------------------------------------------
  // Parsing: Test Engine list rows
  // ---------------------------------------------------------------------------
  function metaFromRow(tr, hf) {
    hf = hf || tr.querySelector('input[type="hidden"][id$="_hfId"]');
    const guid = clean(hf && hf.value);
    if (!/^[0-9a-f-]{36}$/i.test(guid)) return null;
    const tds = Array.from(tr.querySelectorAll(':scope > td'));
    const txt = (i) => clean(tds[i] && tds[i].textContent);
    return {
      guid,
      title: txt(0),
      version: txt(1),
      effectiveDate: txt(2),
      createdBy: txt(3),
      languages: txt(4),
      questionsOnTest: txt(5),
      questionsInPool: txt(6),
    };
  }

  function readListRows(root) {
    const rows = [];
    (root || document).querySelectorAll('input[type="hidden"][id$="_hfId"]').forEach((hf) => {
      const tr = hf.closest('tr');
      const meta = tr && metaFromRow(tr, hf);
      if (meta) rows.push(meta);
    });
    return rows;
  }

  // ---------------------------------------------------------------------------
  // Parsing: TestQuestionsAnswers.aspx (Print page)
  // ---------------------------------------------------------------------------
  function inferType(answers) {
    const n = answers.length;
    const correct = answers.filter((a) => a.correct).length;
    if (n === 0) return 'No choices (possibly free-form)';
    if (n === 2 && /^true$/i.test(answers[0].text) && /^false$/i.test(answers[1].text)) return 'True/False';
    if (correct > 1) return 'Multiple Choice – MA';
    return 'Multiple Choice – SA';
  }

  function parseQADoc(doc) {
    const hdrSpan = doc.querySelector('span.rpthdr');
    if (!hdrSpan) throw new Error('Questions and Answers report not found in the response (session expired or no access?)');
    const title = clean(hdrSpan.textContent).replace(/\s*Questions and Answers\s*$/i, '');
    const questions = [];

    doc.querySelectorAll('td.tblcolhdr').forEach((hdr) => {
      const m = clean(hdr.textContent).match(/^ID:\s*(\d+)/i);
      if (!m) return;
      let row = hdr.closest('tr');
      let textRow = null;
      let answersTable = null;
      while ((row = row.nextElementSibling)) {
        if (row.querySelector('td.tblcolhdr')) break; // reached next question
        const bodyCells = row.querySelectorAll(':scope > td.body');
        if (!textRow && bodyCells.length >= 1 && !row.querySelector('table')) textRow = row;
        const t = row.querySelector('table');
        if (t) { answersTable = t; break; }
      }
      const cells = textRow ? textRow.querySelectorAll(':scope > td.body') : [];
      const qCell = cells[0];
      const catCell = cells[1];

      const answers = [];
      if (answersTable) {
        answersTable.querySelectorAll('tr').forEach((tr) => {
          const tds = tr.querySelectorAll(':scope > td');
          if (tds.length < 2) return;
          if (tds[0].classList.contains('bodybold')) return; // header row ("Answer Text" / "Correct Choice(s)")
          answers.push({
            order: answers.length + 1,
            text: clean(tds[0].textContent),
            html: tds[0].innerHTML.trim(),
            correct: !!tds[1].querySelector('span[id$="_lblSelect"]') || /\bX\b/.test(clean(tds[1].textContent)),
          });
        });
      }

      questions.push({
        order: questions.length + 1,
        id: Number(m[1]),
        text: clean(qCell && qCell.textContent),
        html: qCell ? qCell.innerHTML.replace(/(&nbsp;|\u00a0)\s*$/, '').trim() : '',
        category: clean(catCell && catCell.textContent),
        inferredType: inferType(answers),
        answers,
      });
    });

    return { title, questions };
  }

  async function fetchTest(meta) {
    const url = PRINT_PATH + encodeURIComponent(meta.guid);
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (/login|logout/i.test(res.url) && !/TestQuestionsAnswers/i.test(res.url)) {
      throw new Error('Redirected to login – your session may have expired');
    }
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const parsed = parseQADoc(doc);
    return buildTestRecord(meta, parsed);
  }

  function buildTestRecord(meta, parsed) {
    return {
      testGuid: meta.guid,
      title: parsed.title || meta.title || '',
      listTitle: meta.title || '',
      version: meta.version || '',
      effectiveDate: meta.effectiveDate || '',
      createdBy: meta.createdBy || '',
      languages: meta.languages || '',
      questionsOnTest: meta.questionsOnTest || '',
      questionsInPool: meta.questionsInPool || '',
      questionCount: parsed.questions.length,
      printUrl: location.origin + PRINT_PATH + meta.guid,
      questions: parsed.questions,
    };
  }

  function buildExport(tests, errors) {
    return {
      exportType: 'csod-test-questions-answers',
      schemaVersion: 1,
      scriptVersion: SCRIPT_VERSION,
      exportedAt: new Date().toISOString(),
      portal: location.host,
      source: 'TestQuestionsAnswers.aspx (Print report)',
      notes: [
        'inferredType is derived from answer choices; it is not read from Cornerstone.',
        'Sections, display/pool counts per section, weights, and test settings are not included in the Print report.',
      ],
      testCount: tests.length,
      tests,
      errors: errors || [],
    };
  }

  // ---------------------------------------------------------------------------
  // Output: HTML report
  // ---------------------------------------------------------------------------
  function renderReportBody(exp) {
    const parts = [];
    parts.push(`<div class="cte-r-meta">Portal: ${esc(exp.portal)} &middot; Exported ${esc(new Date(exp.exportedAt).toLocaleString())} &middot; ${exp.testCount} test(s)</div>`);
    if (exp.errors.length) {
      parts.push('<div class="cte-r-err"><strong>Could not export:</strong><ul>' +
        exp.errors.map((e) => `<li>${esc(e.title || e.guid)} – ${esc(e.error)}</li>`).join('') + '</ul></div>');
    }
    exp.tests.forEach((t) => {
      parts.push('<section class="cte-r-test">');
      parts.push(`<h2>${esc(t.title)}</h2>`);
      parts.push('<table class="cte-r-kv"><tbody>' +
        [['Test GUID', t.testGuid], ['Version', t.version], ['Effective Date', t.effectiveDate], ['Created By', t.createdBy],
          ['Available Languages', t.languages], ['Questions on Test', t.questionsOnTest], ['Questions in Pool', t.questionsInPool],
          ['Questions Exported', t.questionCount]]
          .filter(([, v]) => v !== '' && v != null)
          .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('') +
        '</tbody></table>');
      parts.push('<table class="cte-r-q"><thead><tr><th>Category</th><th>#</th><th>ID</th><th>Type (inferred)</th><th>Question</th><th>Answer Choices</th></tr></thead><tbody>');
      t.questions.forEach((q) => {
        const ans = q.answers.length
          ? '<ol>' + q.answers.map((a) => `<li class="${a.correct ? 'cte-r-correct' : ''}">${esc(a.text)}${a.correct ? ' <span class="cte-r-check">✔ correct</span>' : ''}</li>`).join('') + '</ol>'
          : '<em>No answer choices</em>';
        parts.push(`<tr><td>${esc(q.category)}</td><td>${q.order}</td><td>${q.id}</td><td>${esc(q.inferredType)}</td><td>${esc(q.text)}</td><td>${ans}</td></tr>`);
      });
      parts.push('</tbody></table></section>');
    });
    return parts.join('\n');
  }

  const REPORT_CSS = `
    .cte-report { font: 13px/1.4 Segoe UI, Arial, sans-serif; color: #1f2328; }
    .cte-report h2 { font-size: 16px; margin: 18px 0 6px; color: #1048ca; }
    .cte-r-meta { color: #555; margin-bottom: 8px; }
    .cte-r-err { background: #fff4f4; border: 1px solid #e0a0a0; padding: 6px 10px; margin: 8px 0; }
    .cte-r-kv { border-collapse: collapse; margin-bottom: 8px; }
    .cte-r-kv th { text-align: left; padding: 2px 12px 2px 0; color: #555; font-weight: 600; }
    .cte-r-kv td { padding: 2px 0; }
    .cte-r-q { border-collapse: collapse; width: 100%; }
    .cte-r-q th, .cte-r-q td { border: 1px solid #ccd; padding: 4px 6px; vertical-align: top; text-align: left; }
    .cte-r-q thead th { background: #eef2fb; }
    .cte-r-q ol { margin: 0; padding-left: 20px; }
    .cte-r-correct { font-weight: 600; background: #e7f6ea; }
    .cte-r-check { color: #1a7f37; font-size: 11px; }
  `;

  function buildHtmlFile(exp) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Cornerstone Test Export</title>
<style>${REPORT_CSS} body{margin:20px;}</style></head>
<body><div class="cte-report"><h1 style="font-size:20px;margin:0 0 4px;">Cornerstone Test Export</h1>${renderReportBody(exp)}</div></body></html>`;
  }

  // ---------------------------------------------------------------------------
  // Output: minimal XLSX writer (no external libraries; stored ZIP)
  // ---------------------------------------------------------------------------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // Current local date/time in MS-DOS format (used for ZIP entry timestamps)
  function dosDateTime(d) {
    d = d || new Date();
    const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
    return {
      time: ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff,
      date: (((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff,
    };
  }
  function zipStore(files, mime) {
    const enc = new TextEncoder();
    const { time: dosTime, date: dosDate } = dosDateTime();
    const chunks = [];
    const central = [];
    let offset = 0;
    files.forEach(({ name, data }) => {
      const nameBytes = enc.encode(name);
      const dataBytes = typeof data === 'string' ? enc.encode(data) : data;
      const crc = crc32(dataBytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, 0, true); // stored
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, dataBytes.length, true);
      local.setUint32(22, dataBytes.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, dataBytes);

      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, dosTime, true);
      cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, dataBytes.length, true);
      cen.setUint32(24, dataBytes.length, true);
      cen.setUint16(28, nameBytes.length, true);
      cen.setUint16(30, 0, true);
      cen.setUint16(32, 0, true);
      cen.setUint16(34, 0, true);
      cen.setUint16(36, 0, true);
      cen.setUint32(38, 0, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), nameBytes);
      offset += 30 + nameBytes.length + dataBytes.length;
    });
    const centralSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], {
      type: mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  }

  const xmlEsc = (s) => String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function colName(i) {
    let s = '';
    i += 1;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  // sheet: { name, columns: [{header, width}], rows: [[...]], highlight?: (row)=>bool, plain?: bool }
  // plain sheets have no styling, filter, or frozen header (for import templates such as Storyline / CSOD Edge)
  function sheetXml(sheet) {
    const plain = !!sheet.plain;
    const lastCol = colName(Math.max(sheet.columns.length - 1, 0));
    const cols = '<cols>' + sheet.columns.map((c, i) =>
      `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('') + '</cols>';
    const cell = (v, r, c, style) => {
      const ref = colName(c) + r;
      const s = style ? ` s="${style}"` : '';
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
      if (v === '' || v == null) return style ? `<c r="${ref}"${s}/>` : '';
      return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    };
    const rowsXml = [];
    rowsXml.push(`<row r="1">${sheet.columns.map((c, i) => cell(c.header, 1, i, plain ? 0 : 1)).join('')}</row>`);
    sheet.rows.forEach((row, ri) => {
      const r = ri + 2;
      const style = plain ? 0 : (sheet.highlight && sheet.highlight(row) ? 3 : 2);
      rowsXml.push(`<row r="${r}">${row.map((v, ci) => cell(v, r, ci, style)).join('')}</row>`);
    });
    const lastRow = sheet.rows.length + 1;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${plain ? '' : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'}
${cols}<sheetData>${rowsXml.join('')}</sheetData>
${plain ? '' : `<autoFilter ref="A1:${lastCol}${lastRow}"/>`}</worksheet>`;
  }

  function buildXlsx(sheets) {
    const files = [];
    files.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>` });
    files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>` });
    files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
${sheets.some((s) => !s.plain) ? '<definedNames>' : ''}${sheets.map((s, i) => s.plain ? '' : `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlEsc(s.name.slice(0, 31))}'!$A$1:$${colName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`).join('')}${sheets.some((s) => !s.plain) ? '</definedNames>' : ''}
</workbook>` });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>` });
    // Styles: 0 default, 1 header (bold, blue fill, wrap), 2 body (wrap, top), 3 body highlighted (green fill)
    files.push({ name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1048CA"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE2F4E5"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>` });
    sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }));
    return zipStore(files);
  }

  function buildExcel(exp) {
    const num = (v) => (v !== '' && v != null && !isNaN(Number(v)) ? Number(v) : v);
    const maxAnswers = Math.max(0, ...exp.tests.flatMap((t) => t.questions.map((q) => q.answers.length)));

    const testsSheet = {
      name: 'Tests',
      columns: [
        { header: 'Test Title', width: 45 }, { header: 'Test GUID', width: 38 }, { header: 'Version', width: 9 },
        { header: 'Effective Date', width: 13 }, { header: 'Created By', width: 20 }, { header: 'Available Languages', width: 18 },
        { header: 'Questions on Test', width: 11 }, { header: 'Questions in Pool', width: 11 }, { header: 'Questions Exported', width: 11 },
      ],
      rows: exp.tests.map((t) => [t.title, t.testGuid, t.version, t.effectiveDate, t.createdBy, t.languages,
        num(t.questionsOnTest), num(t.questionsInPool), t.questionCount]),
    };

    const qCols = [
      { header: 'Test Title', width: 32 }, { header: 'Test GUID', width: 20 }, { header: 'Q #', width: 6 },
      { header: 'Question ID', width: 10 }, { header: 'Question', width: 55 }, { header: 'Category', width: 28 },
      { header: 'Type (inferred)', width: 20 }, { header: 'Correct Answer(s)', width: 40 },
    ];
    for (let i = 1; i <= maxAnswers; i++) qCols.push({ header: `Answer ${i}`, width: 30 });
    const questionsSheet = {
      name: 'Questions',
      columns: qCols,
      rows: exp.tests.flatMap((t) => t.questions.map((q) => {
        const row = [t.title, t.testGuid, q.order, q.id, q.text, q.category, q.inferredType,
          q.answers.filter((a) => a.correct).map((a) => a.text).join(' | ')];
        for (let i = 0; i < maxAnswers; i++) row.push(q.answers[i] ? q.answers[i].text : '');
        return row;
      })),
    };

    const answersSheet = {
      name: 'Answers',
      columns: [
        { header: 'Test Title', width: 32 }, { header: 'Q #', width: 6 }, { header: 'Question ID', width: 10 },
        { header: 'Question', width: 50 }, { header: 'Answer #', width: 9 }, { header: 'Answer Text', width: 50 }, { header: 'Correct', width: 9 },
      ],
      rows: exp.tests.flatMap((t) => t.questions.flatMap((q) => q.answers.map((a) =>
        [t.title, q.order, q.id, q.text, a.order, a.text, a.correct ? 'Yes' : '']))),
      highlight: (row) => row[6] === 'Yes',
    };

    const sheets = [testsSheet, questionsSheet, answersSheet];
    if (exp.errors.length) {
      sheets.push({
        name: 'Errors',
        columns: [{ header: 'Test Title', width: 45 }, { header: 'Test GUID', width: 38 }, { header: 'Error', width: 60 }],
        rows: exp.errors.map((e) => [e.title, e.guid, e.error]),
      });
    }
    return buildXlsx(sheets);
  }

  // ---------------------------------------------------------------------------
  // Additional formats (same layouts as the Microsoft Forms Quiz Exporter)
  // ---------------------------------------------------------------------------
  const lc = (s) => String(s || '').trim().toLowerCase();
  const correctIdxOf = (q) => q.answers.map((a, i) => (a.correct ? i + 1 : 0)).filter(Boolean);
  const isPair = (q, a, b) => q.answers.length === 2 &&
    q.answers.map((x) => lc(x.text)).sort().join('|') === [a, b].sort().join('|');
  const isMulti = (q) => correctIdxOf(q).length > 1 || /MA$/.test(q.inferredType || '');

  // --- CSV / clipboard: QuizBuilder Pro CSV import layout
  // Order Number | Question Type | Question Text | Information Content | Answer Explanation | Answer 1..N | Correct Answer
  function quizBuilderType(q) {
    if (!q.answers.length) return '';
    const c = q.answers.map((x) => lc(x.text));
    if (c.length === 2 && c[0] === 'true' && c[1] === 'false') return 'True / False';
    return isMulti(q) ? 'Multiple Answer' : 'Single Answer';
  }

  function quizTable(tests) {
    const multi = tests.length > 1;
    const maxC = Math.max(0, ...tests.flatMap((t) => t.questions.map((q) => q.answers.length)));
    const header = (multi ? ['Test Title'] : []).concat(['Order Number', 'Question Type', 'Question Text', 'Information Content', 'Answer Explanation']);
    for (let i = 1; i <= maxC; i++) header.push('Answer ' + i);
    header.push('Correct Answer');
    const body = tests.flatMap((t) => t.questions.map((q, i) => {
      const row = (multi ? [t.title] : []).concat([i + 1, quizBuilderType(q), q.text, '', '']);
      for (let k = 0; k < maxC; k++) row.push(q.answers[k] ? q.answers[k].text : '');
      row.push(correctIdxOf(q).join(','));
      return row;
    }));
    return [header, ...body];
  }

  const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const toCsv = (table) => '\ufeff' + table.map((r) => r.map(csvCell).join(',')).join('\r\n');

  async function copyTsv(exp) {
    const tsv = quizTable(exp.tests).map((r) => r.map((v) => String(v == null ? '' : v).replace(/\t/g, ' '))
      .map((v) => (/["\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)).join('\t')).join('\n');
    try { await navigator.clipboard.writeText(tsv); }
    catch (e) {
      const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      ta.value = tsv; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
  }

  // --- Articulate Storyline 360 question import (Excel or text file)
  // Question Type, Points, Question Text, then up to 10 answer choices; * marks correct; // starts a comment.
  const SL_MAX_CHOICES = 10;
  const SL_DEFAULT_POINTS = 10;            // Storyline's own default (the Print report has no point values)
  const SL_GRADED = new Set(['TF', 'MC', 'MR']);
  function slText(s, notes) {
    let t = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (t.includes('//')) { t = t.replace(/\/\/+/g, (m) => m.split('').join(' ')); notes.slashes = true; }
    return t;
  }
  function slPart(s, notes) {
    let t = slText(s, notes);
    if (t.includes('|')) { t = t.replace(/\|/g, '/'); notes.pipes = true; }
    return t.replace(/^\*+\s*/, '');
  }

  function storylineQuestions(t) {
    const out = [], warnings = [], notes = {};
    t.questions.forEach((q) => {
      const label = `Q${q.order}`;
      const correct = new Set(correctIdxOf(q));
      let code, choices;
      if (!q.answers.length) {
        code = 'ESS';
        choices = [];
        warnings.push(`${label}: has no answer choices, so it was exported as an Essay question (not graded).`);
      } else if (isPair(q, 'true', 'false')) {
        // Storyline expects Answer Choice 1 = True, 2 = False, whatever the order in Cornerstone
        const c = q.answers.map((x) => lc(x.text));
        const isC = (w) => correct.has(c.indexOf(w) + 1);
        code = 'TF';
        choices = [(isC('true') ? '*' : '') + 'True', (isC('false') ? '*' : '') + 'False'];
      } else {
        const multi = isMulti(q);
        code = correct.size ? (multi ? 'MR' : 'MC') : (multi ? 'PM' : 'PO');
        choices = q.answers.map((a, i) => (correct.has(i + 1) ? '*' : '') + slPart(a.text, notes));
        if (!correct.size) warnings.push(`${label}: no correct answer is marked, so it was exported as an ungraded survey question.`);
      }
      if (choices.length > SL_MAX_CHOICES) {
        const lost = choices.slice(SL_MAX_CHOICES).some((x) => x.startsWith('*'));
        warnings.push(`${label}: Storyline imports at most ${SL_MAX_CHOICES} answer choices; ${choices.length - SL_MAX_CHOICES} were dropped${lost ? ' (including a correct answer)' : ''}.`);
        choices = choices.slice(0, SL_MAX_CHOICES);
      }
      out.push({ code, points: SL_GRADED.has(code) ? SL_DEFAULT_POINTS : '', text: slText(q.text, notes), choices });
    });
    if (notes.slashes) warnings.push('"//" in the text was changed to "/ /" because Storyline treats // as the start of a comment.');
    if (notes.pipes) warnings.push('"|" in answer text was changed to "/" because Storyline uses | to separate feedback.');
    return { questions: out, warnings };
  }

  function storylineXlsx(t) {
    const { questions, warnings } = storylineQuestions(t);
    const columns = [{ header: '//Question Type', width: 16 }, { header: '//Points', width: 9 }, { header: '//Question Text', width: 60 }];
    for (let i = 1; i <= SL_MAX_CHOICES; i++) columns.push({ header: '//Answer Choice ' + i, width: 35 });
    const rows = questions.map((q) => {
      const row = [q.code, q.points, q.text];
      for (let i = 0; i < SL_MAX_CHOICES; i++) row.push(q.choices[i] == null ? '' : q.choices[i]);
      return row;
    });
    // Storyline only reads the first worksheet
    return { blob: buildXlsx([{ name: 'QUESTIONS', columns, rows, plain: true }]), count: questions.length, warnings };
  }

  function storylineTxt(t) {
    const { questions, warnings } = storylineQuestions(t);
    const lines = [
      `// Storyline 360 question import — exported from Cornerstone: ${slText(t.title, {})}`,
      '// Format: Question Type, Points, Question Text, then one answer choice per line (* = correct)',
      '',
    ];
    questions.forEach((q, i) => {
      if (i) lines.push('');
      lines.push(q.code, String(q.points === '' ? 0 : q.points), q.text, ...q.choices);
    });
    return { text: '\ufeff' + lines.map((l) => l.replace(/\s+$/, '')).join('\r\n'), count: questions.length, warnings };
  }

  // --- Cornerstone (CSOD) Edge Import workbook: Test / Question Category / Questions + Mapping
  const CSOD_ENUMS = {
    providerType: ['ILT', 'ONLINE'],
    yesNo: ['yes', 'no'],
    reviewLevel: ['Questions Only', 'Question and Answers', 'Question Category and Answer'],
    recurrence: [
      ['0', '0 – None'],
      ['1', '1 – Can be assigned to the same user more than once'],
      ['2', '2 – Users can request more than once'],
      ['3', '3 – Request more than once AND assign more than once'],
      ['5', '5 – Assign more than once AND later instances use original approval'],
      ['6', '6 – Request more than once AND later instances use original approval'],
      ['7', '7 – All three options'],
    ],
    categoryMode: [
      ['question', 'Use each question\'s Cornerstone category'],
      ['test', 'One category named after the test'],
    ],
  };
  // Defaults follow the LMS-Test template guide "Default Value" row
  const CSOD_DEFAULTS = {
    testInstructions: '', subject: '', subjectIds: '', vendor: '', providerType: 'ILT', active: 'yes',
    attemptsAllowed: '0', viewScoreManager: 'no', viewScoreUser: 'no', reviewManager: 'no', reviewUser: 'no',
    reviewAfterEveryAttempt: 'no', passingScore: '80', recurrence: '0', trainingHours: '0000:00:00',
    reviewLevel: 'Questions Only', author: '', parentCategoryId: '', categoryMode: 'question',
  };
  const CSOD_FIXED = { categoryActive: 'Y', questionActive: 'yes', randomizeAnswers: 'no' };
  const CSOD_STORE_KEY = 'cteCsodSettings';
  const CSOD_NUM_KEY = 'cteCsodLastTestNumber';
  const loadCsod = () => {
    let v = {};
    try { v = JSON.parse(localStorage.getItem(CSOD_STORE_KEY) || '{}') || {}; } catch (e) { /* ignore */ }
    const out = Object.assign({}, CSOD_DEFAULTS);
    Object.keys(CSOD_DEFAULTS).forEach((k) => { if (v[k] != null) out[k] = String(v[k]); });
    return out;
  };
  const saveCsod = (v) => {
    const keep = {};
    Object.keys(CSOD_DEFAULTS).forEach((k) => { if (v[k] !== undefined) keep[k] = v[k]; });
    try { localStorage.setItem(CSOD_STORE_KEY, JSON.stringify(keep)); } catch (e) { /* ignore */ }
  };
  const loadLastTestNumber = () => { try { return localStorage.getItem(CSOD_NUM_KEY) || ''; } catch (e) { return ''; } };
  const saveLastTestNumber = (n) => { try { localStorage.setItem(CSOD_NUM_KEY, String(n)); } catch (e) { /* ignore */ } };

  const refSafe = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '');
  const csodIdxPad = (count) => Math.max(2, String(Math.max(0, count - 1)).length);
  const csodRef = (prefix, num, i, pad) => `${prefix}-${String(num).padStart(3, '0')}-${String(i).padStart(pad, '0')}`;

  // Per-test values worked out from the Cornerstone test
  function csodDerived(t, subject, num) {
    const topic = String(t.title || 'Test').trim().slice(0, 100);
    return {
      topic,
      fileName: Number.isInteger(num) && num > 0 ? `${num}-${topic}` : topic,
      testDescription: '',
      testId: subject && String(subject).trim() ? `${String(subject).trim()} - ${topic}` : topic,
      testTitle: topic,
      refPrefix: (refSafe(topic) || 'Test').slice(0, 40),
    };
  }

  function csodQuestionType(q) {
    if (!q.answers.length) return 'Free Form(Essay)';
    if (isPair(q, 'true', 'false')) return 'True / False';
    if (isPair(q, 'yes', 'no')) return 'Yes / No';
    return isMulti(q) ? 'Multiple Choice / Multiple Answer' : 'Multiple Choice / Single Answer';
  }

  function csodValidate(o, questionCount) {
    const errs = [];
    const len = (k, label, min, max) => {
      const v = String(o[k] == null ? '' : o[k]);
      if (v.length < min) errs.push(`${label} is required.`);
      else if (v.length > max) errs.push(`${label} must be ${max} characters or fewer (now ${v.length}).`);
    };
    const n = Number(o.testNumber);
    if (!Number.isInteger(n) || n < 1) errs.push('Test Number must be a whole number of 1 or more.');
    len('topic', 'Topic', 1, 100);
    len('fileName', 'Filename', 1, 150);
    if (/[\\/:*?"<>|]/.test(o.fileName || '')) errs.push('Filename cannot contain \\ / : * ? " < > |');
    len('testDescription', 'Test Description', 0, 5000);
    len('testInstructions', 'Test Instructions', 0, 2000);
    len('testId', 'Test ID', 1, 100);
    len('testTitle', 'Test Title', 1, 500);
    if (!/^[A-Za-z0-9_-]+$/.test(o.refPrefix || '')) errs.push('Reference prefix may only use letters, numbers, - and _.');
    else {
      const ref = csodRef(o.refPrefix, Number.isInteger(n) ? n : 0, 0, csodIdxPad(questionCount));
      if (ref.length > 50) errs.push(`Question Reference Number "${ref}" is over 50 characters; shorten the Reference prefix by ${ref.length - 50}.`);
    }
    len('vendor', 'Vendor/Provider (must match a provider in CSOD)', 1, 100);
    if (!CSOD_ENUMS.providerType.includes(o.providerType)) errs.push('Provider Type is required: choose ILT or ONLINE.');
    len('subject', 'Subject', 0, 100);
    const ids = String(o.subjectIds || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    const bad = ids.filter((id) => !/^-?\d{1,10}$/.test(id));
    if (bad.length) errs.push(`Subject IDs must be numeric IDs from your CSOD portal, separated by ; (check: ${bad.join(', ')}).`);
    if (String(o.subjectIds || '').length > 200) errs.push('Subject IDs must be 200 characters or fewer.');
    ['active', 'viewScoreManager', 'viewScoreUser', 'reviewManager', 'reviewUser', 'reviewAfterEveryAttempt']
      .forEach((k) => { if (!CSOD_ENUMS.yesNo.includes(o[k])) errs.push(`${k} must be yes or no.`); });
    const att = String(o.attemptsAllowed == null ? '' : o.attemptsAllowed).trim();
    if (att !== '' && !(/^\d+$/.test(att) && Number(att) <= 9999)) errs.push('Attempts Allowed must be a whole number from 0 to 9999, or blank for unlimited.');
    if (!(/^\d+$/.test(String(o.passingScore).trim()) && Number(o.passingScore) <= 100)) errs.push('Passing Score Percentage must be a whole number from 0 to 100.');
    if (!CSOD_ENUMS.recurrence.some((r) => r[0] === String(o.recurrence))) errs.push('Recurrence must be 0, 1, 2, 3, 5, 6 or 7.');
    if (!/^\d{1,6}:[0-5]\d:[0-5]\d$/.test(o.trainingHours || '')) errs.push('Training Hours must look like HHHH:MM:SS, e.g. 0000:05:00.');
    if (!CSOD_ENUMS.reviewLevel.includes(o.reviewLevel)) errs.push('Review Level is not a valid choice.');
    len('author', 'Author user ID', 0, 128);
    len('parentCategoryId', 'Parent Category Id', 0, 10);
    return errs;
  }

  function buildCsodWorkbook(t, o) {
    const num = Number(o.testNumber);
    const topic = o.topic.trim();
    const testId = o.testId.trim();
    const warnings = [];
    const pad = csodIdxPad(t.questions.length);
    const refOf = (i) => csodRef(o.refPrefix, num, i, pad);
    const blankOrNum = (v) => (String(v == null ? '' : v).trim() === '' ? '' : Number(v));

    // Question categories
    const catRef = new Map();               // category name -> ref
    const catName = (q) => (o.categoryMode === 'question' ? (clean(q.category) || topic).slice(0, 100) : topic);
    if (o.categoryMode === 'question') {
      const used = new Set();
      t.questions.forEach((q) => {
        const name = catName(q);
        if (catRef.has(name)) return;
        const base = (refSafe(name) || 'Category').slice(0, 40);
        let ref = base, k = 2;
        while (used.has(ref.toLowerCase())) ref = base.slice(0, 36) + '-' + k++;
        used.add(ref.toLowerCase());
        catRef.set(name, ref);
      });
    } else {
      catRef.set(topic, o.refPrefix);
    }

    const testHeader = ['Subject', 'Subject IDs', 'Test Number', 'Topic', 'Filename', 'Test Description', 'Test Instructions', 'Test ID', 'Test Title',
      'Question Reference Number', 'Vendor/Provider', 'Provider Type', 'Active', 'Attempts Allowed', 'View Test Score - Manager', 'View Test Score - User',
      'Allow Test Review - Manager', 'Allow Test Review - User', 'Allow Review After Every Attempt', 'Passing Score Percentage', 'Recurrence',
      'Training Hours', 'Review Level'];
    const testRow = [String(o.subject || '').trim(), String(o.subjectIds || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean).join(';'),
      num, topic, o.fileName.trim(), String(o.testDescription || '').trim(), String(o.testInstructions || '').trim(), testId, o.testTitle.trim(),
      t.questions.length ? refOf(0) : '', o.vendor.trim(), o.providerType, o.active, blankOrNum(o.attemptsAllowed), o.viewScoreManager, o.viewScoreUser,
      o.reviewManager, o.reviewUser, o.reviewAfterEveryAttempt, Number(o.passingScore), Number(o.recurrence), o.trainingHours, o.reviewLevel];

    const catHeader = ['Category Name', 'Category Ref', 'Active', 'Parent Category Id'];
    const catRows = [...catRef.entries()].map(([name, ref]) => [name, ref, CSOD_FIXED.categoryActive, String(o.parentCategoryId || '')]);

    const qHeader = ['Test', 'Category Ref', 'Question Reference Number', 'Question Type', 'Question Text', 'Information Content', 'Answer Explanation',
      'Answer 1', 'Answer 2', 'Answer 3', 'Answer 4', 'Correct Answer', 'Default Language', 'Active', 'Randomize Answer Choices', '# of Answer Choices',
      'All of the Above', 'None of the Above', 'Author', 'Test ID', 'Order Number', 'Section Number', 'Section Name', 'Section Description',
      'Answer 5', 'Answer 6', 'Answer 7', 'Answer 8', 'Answer 9', 'Answer 10', 'Image Filename', 'Answer Coordinates', 'Apply partial scoring'];
    const AOTA = /^\s*all\s+of\s+the\s+above\.?\s*$/i;
    const NOTA = /^\s*none\s+of\s+the\s+above\.?\s*$/i;
    const qRows = t.questions.map((q, i) => {
      const Q = `Q${i + 1}`;
      const qt = csodQuestionType(q);
      const choices = q.answers.map((a) => a.text);
      const keyIdx = correctIdxOf(q);
      let ans = [], correct = '', aota = '', nota = '';
      if (qt === 'True / False' || qt === 'Yes / No') {
        // Fixed answers in CSOD: Answer columns stay blank; 1 = True/Yes, 2 = False/No
        const first = qt === 'True / False' ? 'true' : 'yes';
        const keys = keyIdx.map((n) => lc(choices[n - 1]));
        if (keys.length === 1) correct = keys[0] === first ? 1 : 2;
        else warnings.push(`${Q} (${qt}) needs exactly one correct answer; Correct Answer left blank.`);
      } else if (/^Multiple Choice/.test(qt)) {
        // "All of the above" / "None of the above" become CSOD settings, not answer choices
        const kept = [];
        let aotaKey = false, notaKey = false;
        choices.forEach((txt, k) => {
          const isKey = keyIdx.includes(k + 1);
          if (AOTA.test(txt)) { aota = 'yes'; aotaKey = aotaKey || isKey; }
          else if (NOTA.test(txt)) { nota = 'yes'; notaKey = notaKey || isKey; }
          else kept.push({ txt, isKey });
        });
        if (kept.length > 10) warnings.push(`${Q} has more than 10 choices; only the first 10 were kept.`);
        ans = kept.slice(0, 10).map((x) => x.txt);
        const nums = kept.slice(0, 10).map((x, k) => (x.isKey ? k + 1 : 0)).filter(Boolean);
        if (aotaKey && notaKey) warnings.push(`${Q} marks both "All of the above" and "None of the above" as correct; used A.`);
        if (aotaKey) correct = 'A';
        else if (notaKey) correct = 'N';
        else if (nums.length) correct = qt.endsWith('Single Answer') ? nums[0] : nums.join(';');
        if (!correct) warnings.push(`${Q} has no correct answer set.`);
        if (ans.some((x) => x.length > 500)) warnings.push(`${Q} has an answer over 500 characters.`);
      } else {
        warnings.push(`${Q} has no answer choices, so it was exported as Free Form(Essay).`);
      }
      if ((q.text || '').length > 2000) warnings.push(`${Q} question text is over 2000 characters.`);
      const a = (k) => (ans[k] == null ? '' : ans[k]);
      const isMC = /^Multiple Choice/.test(qt);
      return [topic, catRef.get(catName(q)), refOf(i), qt, q.text || '', '', '',
        a(0), a(1), a(2), a(3), correct, '', CSOD_FIXED.questionActive, isMC ? CSOD_FIXED.randomizeAnswers : '', '',
        aota, nota, String(o.author || ''), testId, i + 1, 1, '', '',
        a(4), a(5), a(6), a(7), a(8), a(9), '', '', ''];
    });

    const cols = (headers, widths) => headers.map((h, i) => ({ header: h, width: widths[i] || 20 }));
    const blob = buildXlsx([
      { name: 'Test-Worksheet', plain: true, rows: [testRow],
        columns: cols(testHeader, [21, 12, 12, 39, 40, 55, 65, 40, 40, 32, 24, 12, 8, 16, 24, 22, 26, 24, 30, 24, 12, 14, 16]) },
      { name: 'Question-Category-Worksheet', plain: true, rows: catRows, columns: cols(catHeader, [40, 40, 8, 18]) },
      { name: 'Questions-Mapping-Worksheet', plain: true, rows: qRows,
        columns: cols(qHeader, [30, 28, 32, 32, 70, 20, 20, 40, 40, 40, 40, 14, 16, 8, 24, 18, 16, 18, 10, 40, 12, 14, 30, 60, 40, 40, 40, 40, 40, 40, 16, 18, 20]) },
    ]);
    return { blob, fileName: safeName(o.fileName.trim()) + '.xlsx', count: t.questions.length, categories: catRows.length, warnings };
  }

  // Save one file, or several in a .zip
  async function saveFiles(files, zipBase) {
    if (files.length === 1) { download(files[0].name, files[0].data, files[0].mime || 'text/plain;charset=utf-8'); return; }
    const used = new Set();
    const entries = [];
    for (const f of files) {
      let name = f.name, k = 2;
      while (used.has(name.toLowerCase())) name = f.name.replace(/(\.[^.]+)$/, ` (${k++})$1`);
      used.add(name.toLowerCase());
      entries.push({ name, data: f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data });
    }
    download(zipBase + '.zip', zipStore(entries, 'application/zip'));
  }

  const warnText = (list) => (list.length ? '\n⚠ ' + list.join('\n⚠ ') : '');

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------
  const UI_CSS = `
    .cte-btn { font: 600 13px Segoe UI, Arial, sans-serif; padding: 6px 12px; border-radius: 4px; border: 1px solid #1048ca;
      background: #1048ca; color: #fff; cursor: pointer; }
    .cte-btn:hover { background: #0c39a3; }
    .cte-btn:focus-visible { outline: 2px solid #f0a500; outline-offset: 2px; }
    .cte-btn.cte-secondary { background: #fff; color: #1048ca; }
    .cte-btn.cte-secondary:hover { background: #eef2fb; }
    .cte-btn[disabled] { opacity: .5; cursor: default; }
    .cte-launcher { position: fixed; left: 18px; bottom: 18px; z-index: 99998; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    .cte-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.4); z-index: 99999; display: flex; align-items: center; justify-content: center; }
    .cte-dialog { background: #fff; color: #1f2328; width: min(1000px, 94vw); max-height: 90vh; display: flex; flex-direction: column;
      border-radius: 6px; box-shadow: 0 6px 30px rgba(0,0,0,.35); font: 13px/1.4 Segoe UI, Arial, sans-serif; }
    .cte-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid #dde; }
    .cte-head h2 { margin: 0; font-size: 17px; color: #1f2328; }
    .cte-x { background: none; border: 0; font-size: 22px; cursor: pointer; color: #555; line-height: 1; }
    .cte-body { padding: 12px 16px; overflow: auto; flex: 1; }
    .cte-foot { padding: 10px 16px; border-top: 1px solid #dde; display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
    .cte-foot .cte-spacer { flex: 1; color: #555; }
    .cte-desc { margin: 0 0 10px; color: #444; }
    .cte-tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
    .cte-tools input[type=search] { flex: 1; min-width: 200px; padding: 5px 8px; border: 1px solid #bbc; border-radius: 4px; }
    .cte-list { width: 100%; border-collapse: collapse; }
    .cte-list th, .cte-list td { border-bottom: 1px solid #eee; padding: 5px 6px; text-align: left; vertical-align: top; }
    .cte-list thead th { background: #eef2fb; position: sticky; top: 0; }
    .cte-list td.num { text-align: right; white-space: nowrap; }
    .cte-progress { margin: 6px 0; }
    .cte-progress progress { width: 100%; height: 14px; }
    .cte-log { font-family: Consolas, monospace; font-size: 12px; background: #f6f8fa; border: 1px solid #e1e4e8; padding: 6px; max-height: 200px; overflow: auto; white-space: pre-wrap; }
    .cte-other { margin-top: 10px; padding: 8px; background: #f6f8fa; border: 1px dashed #ccd; }
    .cte-select { font: 13px Segoe UI, Arial, sans-serif; padding: 5px 6px; border: 1px solid #bbc; border-radius: 4px; max-width: 260px; }
    .cte-status { flex-basis: 100%; white-space: pre-wrap; font-size: 12px; color: #1a7f37; max-height: 140px; overflow: auto; }
    .cte-status.cte-warn { color: #8a5300; }
    .cte-form label { display: block; margin: 6px 0; }
    .cte-form label > span { display: block; font-weight: 600; margin-bottom: 2px; color: #333; }
    .cte-form input, .cte-form select, .cte-form textarea { width: 100%; box-sizing: border-box; padding: 5px 7px; border: 1px solid #bbc;
      border-radius: 4px; font: 13px Segoe UI, Arial, sans-serif; background: #fff; }
    .cte-form .cte-ro { background: #f3f3f3; color: #555; }
    .cte-form small { display: block; color: #666; font-size: 11px; margin-top: 1px; }
    .cte-form h4 { margin: 12px 0 2px; font-size: 13px; color: #1048ca; }
    .cte-form summary { cursor: pointer; color: #1048ca; font-weight: 600; margin-top: 8px; }
    .cte-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
    .cte-grid .wide { grid-column: 1 / -1; }
    .cte-err { color: #b00020; white-space: pre-wrap; margin-top: 6px; }
    ${REPORT_CSS}
  `;

  function injectCss() {
    if (document.getElementById('cte-style')) return;
    document.head.appendChild(el('style', { id: 'cte-style', text: UI_CSS }));
  }

  function openDialog(title) {
    closeDialog();
    const body = el('div', { class: 'cte-body' });
    const foot = el('div', { class: 'cte-foot' });
    const dialog = el('div', { class: 'cte-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div', { class: 'cte-head' }, el('h2', { text: title }),
        el('button', { class: 'cte-x', type: 'button', 'aria-label': 'Close', onclick: closeDialog }, '×')),
      body, foot);
    const overlay = el('div', { class: 'cte-overlay', id: 'cte-overlay' }, dialog);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDialog(); });
    document.addEventListener('keydown', escHandler);
    document.body.appendChild(overlay);
    return { body, foot, dialog };
  }
  function escHandler(e) { if (e.key === 'Escape') closeDialog(); }
  function closeDialog() {
    const o = document.getElementById('cte-overlay');
    if (o) o.remove();
    document.removeEventListener('keydown', escHandler);
  }

  // --- Preview step (shared) ---
  const FORMAT_KEY = 'cteLastFormat';
  const FORMATS = [
    ['json', 'JSON (.json)'],
    ['excel', 'Excel summary (.xlsx)'],
    ['html', 'HTML report (.html)'],
    ['csv', 'CSV – quiz import layout (.csv)'],
    ['csod', 'CSOD Edge Import workbook (.xlsx)…'],
    ['slx', 'Storyline 360 import (.xlsx)'],
    ['slt', 'Storyline 360 import (.txt)'],
  ];

  function showPreview(exp, onBack, message) {
    const { body, foot } = openDialog('Preview Test Export');
    body.appendChild(el('p', { class: 'cte-desc', text: 'Review the export below, then choose a format to download. Correct answers are highlighted.' }));
    const report = el('div', { class: 'cte-report' });
    report.innerHTML = renderReportBody(exp);
    body.appendChild(report);

    const status = el('div', { class: 'cte-status', 'aria-live': 'polite' });
    const setStatus = (txt) => {
      status.textContent = txt || '';
      status.classList.toggle('cte-warn', /⚠/.test(txt || ''));
      status.style.display = txt ? '' : 'none';
    };
    setStatus(message);

    const fmtSel = el('select', { class: 'cte-select', 'aria-label': 'Export format' });
    FORMATS.forEach(([v, t]) => fmtSel.appendChild(el('option', { value: v, text: t })));
    try { const last = localStorage.getItem(FORMAT_KEY); if (last && FORMATS.some((f) => f[0] === last)) fmtSel.value = last; } catch (e) { /* ignore */ }

    const dlBtn = el('button', { class: 'cte-btn', type: 'button' }, 'Download');
    dlBtn.addEventListener('click', async () => {
      const fmt = fmtSel.value;
      try { localStorage.setItem(FORMAT_KEY, fmt); } catch (e) { /* ignore */ }
      dlBtn.disabled = true;
      try {
        const note = await runFormat(exp, fmt, onBack);
        if (note != null) setStatus(note);
      } catch (e) {
        console.error('[Test Export]', e);
        setStatus('⚠ Error: ' + (e && e.message || e));
      } finally { dlBtn.disabled = false; }
    });
    const copyBtn = el('button', { class: 'cte-btn cte-secondary', type: 'button', title: 'Copy the questions as a table (quiz import layout) to paste into Excel' }, 'Copy to Clipboard');
    copyBtn.addEventListener('click', async () => {
      await copyTsv(exp);
      setStatus('Copied — paste into Excel or Sheets.');
    });

    foot.append(...[
      status,
      el('span', { class: 'cte-spacer', text: `${exp.tests.length} test(s), ${exp.tests.reduce((s, t) => s + t.questionCount, 0)} question(s)` + (exp.errors.length ? `, ${exp.errors.length} error(s)` : '') }),
      onBack ? el('button', { class: 'cte-btn cte-secondary', type: 'button', onclick: onBack }, 'Back') : null,
      copyBtn, fmtSel, dlBtn,
    ].filter(Boolean));
  }

  // Returns a status message, or null when another dialog takes over
  async function runFormat(exp, fmt, onBack) {
    const multi = exp.tests.length > 1;
    const base = multi ? `Tests_${exp.tests.length}_${stamp()}` : `Test_${safeName(exp.tests[0].title)}_${stamp()}`;
    const inZip = multi ? ' in a .zip (one file per test)' : '';
    const prefixed = (t, list) => list.map((w) => (multi ? `${t.title}: ${w}` : w));
    switch (fmt) {
      case 'json':
        download(base + '.json', JSON.stringify(exp, null, 2), 'application/json');
        return 'Saved JSON.';
      case 'excel':
        download(base + '.xlsx', buildExcel(exp));
        return 'Saved Excel summary.';
      case 'html':
        download(base + '.html', buildHtmlFile(exp), 'text/html');
        return 'Saved HTML report.';
      case 'csv': {
        const files = exp.tests.map((t) => ({ name: safeName(t.title) + '.csv', data: toCsv(quizTable([t])), mime: 'text/csv;charset=utf-8' }));
        await saveFiles(files, base + '_CSV');
        return `Saved ${files.length} CSV file(s)${inZip}.`;
      }
      case 'slx':
      case 'slt': {
        const files = [], warnings = [];
        let count = 0;
        exp.tests.forEach((t) => {
          if (fmt === 'slx') {
            const r = storylineXlsx(t);
            files.push({ name: safeName(t.title) + ' - Storyline.xlsx', data: r.blob });
            count += r.count; warnings.push(...prefixed(t, r.warnings));
          } else {
            const r = storylineTxt(t);
            files.push({ name: safeName(t.title) + ' - Storyline.txt', data: r.text, mime: 'text/plain;charset=utf-8' });
            count += r.count; warnings.push(...prefixed(t, r.warnings));
          }
        });
        await saveFiles(files, base + '_Storyline');
        return `Saved ${count} question(s) for Storyline 360 (${fmt === 'slx' ? 'Excel' : 'text file'})${inZip}. ` +
          `Points are set to Storyline's default of ${SL_DEFAULT_POINTS} because the Print report has no point values.` + warnText(warnings);
      }
      case 'csod':
        showCsodDialog(exp, onBack);
        return null;
      default:
        return 'Unknown format.';
    }
  }

  // --- CSOD Edge Import settings dialog ---
  function showCsodDialog(exp, onBack) {
    const tests = exp.tests;
    const multi = tests.length > 1;
    const saved = loadCsod();
    const lastNum = loadLastTestNumber();
    const backToPreview = (msg) => showPreview(exp, onBack, msg);
    const { body, foot } = openDialog('CSOD Edge Import Workbook');

    const form = el('form', { class: 'cte-form', novalidate: true });
    body.appendChild(form);

    const field = (label, input, hint, wide) => el('label', { class: wide ? 'wide' : null },
      el('span', { text: label }), input, hint ? el('small', { text: hint }) : null);
    const inp = (name, value, attrs) => { const i = el('input', Object.assign({ name, type: 'text' }, attrs || {})); i.value = value == null ? '' : String(value); return i; };
    const area = (name, value, attrs) => { const t = el('textarea', Object.assign({ name, rows: '3' }, attrs || {})); t.value = value || ''; return t; };
    const sel = (name, value, options) => {
      const s = el('select', { name });
      options.forEach((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; s.appendChild(el('option', { value: v, text: t })); });
      s.value = String(value);
      return s;
    };
    const yn = (name, value) => sel(name, value, CSOD_ENUMS.yesNo);

    const nextNum = /^\d+$/.test(lastNum) ? String(Number(lastNum) + 1) : '';
    const numIn = inp('testNumber', nextNum, { type: 'number', min: '1', step: '1', placeholder: 'e.g. 10' });
    const s = saved;
    const I = {
      testInstructions: area('testInstructions', s.testInstructions, { maxlength: '2000', placeholder: 'Leave blank for no instructions' }),
      vendor: inp('vendor', s.vendor, { maxlength: '100', placeholder: 'Required' }),
      categoryMode: sel('categoryMode', s.categoryMode, CSOD_ENUMS.categoryMode),
      subject: inp('subject', s.subject, { maxlength: '100', placeholder: 'Optional' }),
      subjectIds: inp('subjectIds', s.subjectIds, { maxlength: '200', placeholder: 'Optional' }),
      providerType: sel('providerType', s.providerType, CSOD_ENUMS.providerType),
      active: yn('active', s.active),
      attemptsAllowed: inp('attemptsAllowed', s.attemptsAllowed, { type: 'number', min: '0', max: '9999', step: '1', placeholder: 'blank = unlimited' }),
      passingScore: inp('passingScore', s.passingScore, { type: 'number', min: '0', max: '100', step: '1' }),
      trainingHours: inp('trainingHours', s.trainingHours, { maxlength: '12', placeholder: 'HHHH:MM:SS' }),
      viewScoreManager: yn('viewScoreManager', s.viewScoreManager),
      viewScoreUser: yn('viewScoreUser', s.viewScoreUser),
      reviewManager: yn('reviewManager', s.reviewManager),
      reviewUser: yn('reviewUser', s.reviewUser),
      reviewAfterEveryAttempt: yn('reviewAfterEveryAttempt', s.reviewAfterEveryAttempt),
      reviewLevel: sel('reviewLevel', s.reviewLevel, CSOD_ENUMS.reviewLevel),
      recurrence: sel('recurrence', s.recurrence, CSOD_ENUMS.recurrence),
      author: inp('author', s.author, { maxlength: '128' }),
      parentCategoryId: inp('parentCategoryId', s.parentCategoryId, { maxlength: '10' }),
    };

    // Per-test fields (single test only; editable, not remembered)
    const derivedInputs = {};
    let refPreview = null;
    if (!multi) {
      const d0 = csodDerived(tests[0], s.subject, Number(nextNum));
      derivedInputs.topic = inp('topic', d0.topic, { maxlength: '100' });
      derivedInputs.testTitle = inp('testTitle', d0.testTitle, { maxlength: '500' });
      derivedInputs.testId = inp('testId', d0.testId, { maxlength: '100' });
      derivedInputs.fileName = inp('fileName', d0.fileName, { maxlength: '150' });
      derivedInputs.testDescription = area('testDescription', d0.testDescription, { maxlength: '5000', placeholder: 'Not in the Print report; optional' });
      derivedInputs.refPrefix = inp('refPrefix', d0.refPrefix, { maxlength: '40' });
      refPreview = el('input', { type: 'text', readonly: true, tabindex: '-1', class: 'cte-ro' });
      Object.values(derivedInputs).forEach((i) => i.addEventListener('input', () => { i.dataset.edited = '1'; }));
    }

    const values = () => {
      const v = {};
      Array.from(form.elements).forEach((x) => { if (x.name) v[x.name] = x.value; });
      return v;
    };

    function refresh() {
      if (multi) return;
      const v = values();
      const t = Object.assign({}, tests[0], { title: derivedInputs.topic.value });
      const d = csodDerived(t, v.subject, Number(v.testNumber));
      Object.entries(derivedInputs).forEach(([k, i]) => { if (!i.dataset.edited && k !== 'topic' && k !== 'testDescription') i.value = d[k]; });
      const n = Number(v.testNumber);
      const qc = tests[0].questions.length;
      refPreview.value = derivedInputs.refPrefix.value && Number.isInteger(n) && n > 0
        ? csodRef(derivedInputs.refPrefix.value, n, 0, csodIdxPad(qc)) + (qc > 1 ? '  …  ' + csodRef(derivedInputs.refPrefix.value, n, qc - 1, csodIdxPad(qc)) : '')
        : '(enter a Test Number)';
    }
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);

    const err = el('div', { class: 'cte-err', role: 'alert' });
    form.addEventListener('input', () => { err.textContent = ''; });
    const more = el('details', null, el('summary', { text: 'More settings' }),
      multi ? el('p', { class: 'cte-desc', text: `Topic, Test Title, Test ID, Filename and the question reference prefix are filled in from each test's name. Test Numbers count up from the starting number (${tests.length} tests).` }) : null,
      multi ? null : el('h4', { text: 'This test — filled in from Cornerstone (not remembered)' }),
      multi ? null : el('div', { class: 'cte-grid' },
        field('Topic (also "Test" on the Questions sheet)', derivedInputs.topic, '1–100 characters', true),
        field('Test Title', derivedInputs.testTitle, '1–500 characters', true),
        field('Test ID', derivedInputs.testId, '1–100 characters', true),
        field('Filename (also the download name)', derivedInputs.fileName, 'Up to 150 characters', true),
        field('Test Description', derivedInputs.testDescription, 'Up to 5000 characters', true),
        field('Reference prefix', derivedInputs.refPrefix, 'Letters, numbers, - and _'),
        field('Question Reference Numbers', refPreview, 'Max 50 characters each')),
      el('h4', { text: 'Test settings — remembered for next time' }),
      el('div', { class: 'cte-grid' },
        field('Subject', I.subject, 'Optional; also starts the Test ID'),
        field('Subject IDs', I.subjectIds, 'Optional; numeric ID(s) from your portal; separate with ;'),
        field('Provider Type', I.providerType, 'Usually ILT, even for a test'),
        field('Active', I.active),
        field('Attempts Allowed', I.attemptsAllowed, '0–9999; blank = unlimited'),
        field('Passing Score Percentage', I.passingScore, '0–100 (not in the Print report)'),
        field('Training Hours', I.trainingHours, 'HHHH:MM:SS, e.g. 0000:05:00'),
        field('Review Level', I.reviewLevel),
        field('View Test Score – Manager', I.viewScoreManager),
        field('View Test Score – User', I.viewScoreUser),
        field('Allow Test Review – Manager', I.reviewManager),
        field('Allow Test Review – User', I.reviewUser),
        field('Allow Review After Every Attempt', I.reviewAfterEveryAttempt),
        field('Recurrence', I.recurrence, '', true)),
      el('h4', { text: 'Question bank — remembered for next time' }),
      el('div', { class: 'cte-grid' },
        field('Author user ID', I.author, 'Optional; blank = person doing the load'),
        field('Parent Category Id', I.parentCategoryId, 'Optional; up to 10 characters')));

    form.append(
      el('p', { class: 'cte-desc', text: 'Builds the Test, Question Category and Questions + Mapping worksheets for Cornerstone Edge Import. ' +
        'Settings that are not in the Print report (passing score, attempts, and so on) use the values below.' }),
      el('div', { class: 'cte-grid' },
        field(multi ? 'Starting Test Number' : 'Test Number', numIn, (lastNum ? `Last used: ${lastNum}. ` : '') + (multi ? 'Each test gets the next number.' : 'Serial number for this test.')),
        field('Vendor/Provider *', I.vendor, 'Required; must match a provider in your portal'),
        field('Question categories', I.categoryMode, 'Category Ref is built from each category name', true),
        field('Test Instructions (remembered)', I.testInstructions, 'Up to 2000 characters', true)),
      more, err);

    const submit = () => {
      refresh();
      const v = values();
      const start = Number(v.testNumber);
      const problems = new Set();
      const jobs = tests.map((t, i) => {
        const num = Number.isInteger(start) ? start + i : NaN;
        const o = Object.assign({}, CSOD_DEFAULTS, csodDerived(t, v.subject, num), v, { testNumber: num });
        csodValidate(o, t.questions.length).forEach((p) => {
          const perTest = /^(Topic|Filename|Test ID|Test Title|Reference prefix|Question Reference|Test Description)/.test(p);
          problems.add(multi && perTest ? `${t.title}: ${p}` : p);
        });
        return { t, o };
      });
      if (problems.size) {
        err.textContent = [...problems].join('\n');
        if ([...problems].some((p) => !/^(Test Number|Vendor)/.test(p))) more.open = true;
        return;
      }
      const files = [], warnings = [];
      let count = 0, cats = 0;
      jobs.forEach(({ t, o }) => {
        const r = buildCsodWorkbook(t, o);
        files.push({ name: r.fileName, data: r.blob });
        count += r.count; cats += r.categories;
        warnings.push(...r.warnings.map((w) => (multi ? `${t.title}: ${w}` : w)));
      });
      saveLastTestNumber(start + tests.length - 1);
      saveCsod(v);
      const zipBase = `CSOD_Edge_Tests_${start}-${start + tests.length - 1}_${stamp()}`;
      saveFiles(files, zipBase).then(() => {
        backToPreview(`Saved ${files.length === 1 ? files[0].name : files.length + ' CSOD Edge workbooks in a .zip'} — ${count} question(s), ${cats} question categor${cats === 1 ? 'y' : 'ies'}.` +
          ' Answer explanations and sections are not in the Print report, so they are blank.' + warnText(warnings));
      });
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });

    foot.append(
      el('span', { class: 'cte-spacer', text: `${tests.length} test(s)` }),
      el('button', { class: 'cte-btn cte-secondary', type: 'button', onclick: () => backToPreview('') }, 'Back'),
      el('button', { class: 'cte-btn', type: 'button', onclick: submit }, 'Export'));
    refresh();
    setTimeout(() => numIn.focus(), 30);
  }

  // --- List page: selection dialog ---
  function showSelectDialog() {
    const pageRows = readListRows();
    const { body, foot } = openDialog('Export Tests');

    body.appendChild(el('p', { class: 'cte-desc' },
      'Select tests to export. Each test\'s questions, answer choices, and correct answers are read from its Print (Questions and Answers) report. ',
      'Selections are remembered in this tab, so you can change pages in the Test Engine list and add more tests.'));

    const search = el('input', { type: 'search', placeholder: 'Filter tests on this page…', 'aria-label': 'Filter tests' });
    const selectAll = el('button', { class: 'cte-btn cte-secondary', type: 'button' }, 'Select All Shown');
    const clearAll = el('button', { class: 'cte-btn cte-secondary', type: 'button' }, 'Clear Selection');
    body.appendChild(el('div', { class: 'cte-tools' }, search, selectAll, clearAll));

    const tbody = el('tbody');
    body.appendChild(el('table', { class: 'cte-list' },
      el('thead', null, el('tr', null, el('th', { style: 'width:28px' }, ''), el('th', { text: 'Test Name' }), el('th', { text: 'Version' }),
        el('th', { text: 'Created By' }), el('th', { text: 'On Test' }), el('th', { text: 'In Pool' }))),
      tbody));

    const otherBox = el('div', { class: 'cte-other' });
    body.appendChild(otherBox);

    const countLbl = el('span', { class: 'cte-spacer' });
    const exportBtn = el('button', { class: 'cte-btn', type: 'button' }, 'Export Selected');
    foot.append(countLbl, el('button', { class: 'cte-btn cte-secondary', type: 'button', onclick: closeDialog }, 'Cancel'), exportBtn);

    const pageGuids = new Set(pageRows.map((r) => r.guid));

    function refreshCounts() {
      const all = basket.list();
      countLbl.textContent = `${all.length} test(s) selected`;
      exportBtn.disabled = all.length === 0;
      const others = all.filter((m) => !pageGuids.has(m.guid));
      otherBox.innerHTML = '';
      if (!others.length) { otherBox.style.display = 'none'; return; }
      otherBox.style.display = '';
      otherBox.appendChild(el('strong', { text: `Also selected from other pages (${others.length}):` }));
      const ul = el('ul', { style: 'margin:4px 0 0;padding-left:20px' });
      others.forEach((m) => ul.appendChild(el('li', null, m.title + ' ',
        el('button', { class: 'cte-x', type: 'button', style: 'font-size:14px', 'aria-label': `Remove ${m.title}`,
          onclick: () => { basket.remove(m.guid); refreshCounts(); } }, '×'))));
      otherBox.appendChild(ul);
    }

    function renderRows() {
      const q = search.value.trim().toLowerCase();
      tbody.innerHTML = '';
      const shown = pageRows.filter((r) => !q || r.title.toLowerCase().includes(q));
      if (!pageRows.length) {
        tbody.appendChild(el('tr', null, el('td', { colspan: '6', text: 'No tests found on this page.' })));
      }
      shown.forEach((r) => {
        const cb = el('input', { type: 'checkbox', 'aria-label': `Select ${r.title}` });
        cb.checked = basket.has(r.guid);
        cb.addEventListener('change', () => { cb.checked ? basket.add(r) : basket.remove(r.guid); refreshCounts(); });
        const label = el('label', { style: 'cursor:pointer' }, r.title);
        label.addEventListener('click', () => { cb.click(); });
        tbody.appendChild(el('tr', null, el('td', null, cb), el('td', null, label), el('td', { text: r.version }),
          el('td', { text: r.createdBy }), el('td', { class: 'num', text: r.questionsOnTest }), el('td', { class: 'num', text: r.questionsInPool })));
      });
      return shown;
    }

    search.addEventListener('input', renderRows);
    selectAll.addEventListener('click', () => {
      const q = search.value.trim().toLowerCase();
      pageRows.filter((r) => !q || r.title.toLowerCase().includes(q)).forEach((r) => basket.add(r));
      renderRows(); refreshCounts();
    });
    clearAll.addEventListener('click', () => { basket.clear(); renderRows(); refreshCounts(); });
    exportBtn.addEventListener('click', () => runExport(basket.list(), showSelectDialog));

    renderRows();
    refreshCounts();
    search.focus();
  }

  // onBack: function for the Back button on the preview/failure step, or null for none
  async function runExport(metas, onBack) {
    const { body, foot } = openDialog('Exporting Tests…');
    const bar = el('progress', { max: String(metas.length), value: '0' });
    const status = el('div', { 'aria-live': 'polite' });
    const log = el('div', { class: 'cte-log' });
    body.append(el('div', { class: 'cte-progress' }, bar), status, log);
    let cancelled = false;
    const cancelBtn = el('button', { class: 'cte-btn cte-secondary', type: 'button', onclick: () => { cancelled = true; cancelBtn.disabled = true; } }, 'Stop');
    foot.append(cancelBtn);

    const tests = [];
    const errors = [];
    for (let i = 0; i < metas.length; i++) {
      if (cancelled) { log.textContent += 'Stopped by user.\n'; break; }
      const m = metas[i];
      status.textContent = `(${i + 1}/${metas.length}) ${m.title}`;
      try {
        const t = await fetchTest(m);
        tests.push(t);
        log.textContent += `✔ ${t.title} – ${t.questionCount} question(s)\n`;
      } catch (e) {
        errors.push({ guid: m.guid, title: m.title, error: String(e && e.message || e) });
        log.textContent += `✖ ${m.title} – ${e && e.message || e}\n`;
      }
      bar.value = i + 1;
      log.scrollTop = log.scrollHeight;
      if (i < metas.length - 1) await sleep(FETCH_DELAY_MS);
    }

    const exp = buildExport(tests, errors);
    if (!tests.length) {
      status.textContent = 'No tests could be exported.';
      foot.innerHTML = '';
      foot.append(...[onBack ? el('button', { class: 'cte-btn cte-secondary', type: 'button', onclick: onBack }, 'Back') : null,
        el('button', { class: 'cte-btn', type: 'button', onclick: closeDialog }, 'Close')].filter(Boolean));
      return;
    }
    showPreview(exp, onBack);
  }

  // --- List page: "Export" item in each row's ellipsis (⋯) Options menu ---
  function addRowMenuItems() {
    document.querySelectorAll('input[type="hidden"][id$="_hfId"]').forEach((hf) => {
      const tr = hf.closest('tr');
      if (!tr) return;
      const menu = tr.querySelector('div.hiddenOptions[role="menu"], div.hiddenOptions');
      if (!menu || menu.querySelector('a[data-tag="cteExport"]')) return;

      const item = el('a', {
        'data-tag': 'cteExport',
        class: 'dropdown-popup-text',
        role: 'menuitem',
        href: '#',
        tabindex: '-1',
        title: 'Export this test\'s questions and answers to JSON, Excel, or HTML',
      }, 'Export');
      item.addEventListener('click', (e) => {
        e.preventDefault();
        menu.style.display = 'none';
        const meta = metaFromRow(tr, hf);
        if (meta) runExport([meta], null);
      });
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); item.click(); }
      });

      // Place directly after "Print" when present; otherwise append to the end of the menu.
      const print = menu.querySelector('a[id$="_printLink"]');
      if (print && print.nextSibling) menu.insertBefore(item, print.nextSibling);
      else if (print) menu.appendChild(item);
      else menu.appendChild(item);
    });
  }

  function initListPage() {
    injectCss();
    const ensureUi = () => {
      if (!document.querySelector('input[id$="_hfId"]')) return;
      if (!document.getElementById('cte-launcher')) {
        document.body.appendChild(el('button', {
          id: 'cte-launcher', class: 'cte-btn cte-launcher', type: 'button',
          title: 'Export tests (questions and answers) to JSON, Excel, or HTML',
          onclick: showSelectDialog,
        }, 'Export Tests'));
      }
      addRowMenuItems();
    };
    ensureUi();
    // The grid pages via postback / UpdatePanel; re-add the launcher and row menu items as needed.
    let pending = false;
    new MutationObserver(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => { pending = false; ensureUi(); }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  }

  // --- Print page: export the open test ---
  function initPrintPage() {
    injectCss();
    let parsed;
    try { parsed = parseQADoc(document); } catch (e) { return; }
    const guid = (new URLSearchParams(location.search).get('test') || '').trim();
    const btn = el('button', {
      id: 'cte-launcher', class: 'cte-btn cte-launcher', type: 'button', title: 'Export this test to JSON, Excel, or HTML',
      onclick: () => {
        const exp = buildExport([buildTestRecord({ guid, title: parsed.title }, parsed)], []);
        showPreview(exp, null);
      },
    }, 'Export This Test');
    document.body.appendChild(btn);
  }

  if (isListPage) initListPage();
  else if (isPrintPage) initPrintPage();

  // Exposed for console testing
  window.__cteTestExport = { parseQADoc, readListRows, buildExcel, buildHtmlFile, buildExport, version: SCRIPT_VERSION };
})();
