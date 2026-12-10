// ==UserScript==
// @name         Cornerstone - Export learning assignment details
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.3.1
// @description  Adds an "Export assignment details" button to Learning Assignment Tool pages. On an Assignment Summary it exports that assignment; on Manage Learning Assignments it exports every assignment you tick. Saves a JSON file, a readable HTML document, or both, describing each assignment's training, options, schedule, user criteria (with each group's own criteria), removal and re-assignment settings and modification history. On a group's page it adds "Export group criteria" for that group alone.
// @match        https://*.csod.com/phnx/driver.aspx*
// @match        https://*.csod.com/ui/acl-admin-ui/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * How it works
 * ------------
 * The Learning Assignment Tool pages (/phnx/driver.aspx?routename=Learning/
 * EnrollTraining/...) are rendered on the server. The Assignment Summary
 * page shows the header (ID, dates, counts, removal and re-assignment
 * settings), but the details of Setup (training), Options, Schedule, Users
 * (user criteria) and Modification History load only when you expand each
 * section, and Setup lists its training six at a time.
 *
 * So the script opens each Assignment Summary in a hidden frame, clicks each
 * section's expand link, waits for it to load, pages through the training,
 * and reads what is on screen. It only reads: it never clicks Copy, Edit,
 * Save or any toggle, and it leaves the page you are on as it was.
 *
 * For each group in the Users criteria, it finds the group (by its Group ID,
 * through the group app's own search) and reads the group's page the same
 * way, opening each "View N selected" list. On a group's page it reads that
 * group alone.
 *
 * Learners are not exported, only the counts on the summary.
 *
 * Reading is driven by the page's own markers (data-tag="et-summary-..."),
 * with labels and values taken as Cornerstone shows them, so settings it
 * adds later still come through.
 */

(function () {
  'use strict';

  const FORMAT = 'csod-learning-assignment-details';
  const FORMAT_VERSION = 1;
  const SCRIPT_VERSION = '1.3.1';   // keep in step with @version; shown in exports to spot an old copy
  const SEL_KEY = 'csod-la-selected';

  const ROUTE_LIST = 'learning/enrolltraining/enrolltrainingmanagement';
  const ROUTE_SUMMARY = 'learning/enrolltraining/assignmentsummary';

  const SECTIONS = [
    { key: 'setup', title: 'Setup', endHeading: 'Options', paged: true },
    { key: 'options', title: 'Options', endHeading: 'Schedule' },
    { key: 'schedule', title: 'Schedule', endHeading: 'Users' },
    { key: 'users', title: 'Users', endTag: 'et-summary-assignmenthistory', paged: true },
    { key: 'modifications', title: 'Modification History', list: true }
  ];

  // ---------------------------------------------------------------- helpers

  const clean = s => (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const tag = (doc, name) => doc.querySelector('[data-tag="' + name + '"]');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const routeOf = loc => (new URLSearchParams(loc.search).get('routename') || '').toLowerCase();

  // Text of the element's own text nodes (not its children's).
  function ownText(el) {
    return clean(Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.nodeValue).join(' '));
  }

  // true when a follows b in the document
  const after = (a, b) => !!(b.compareDocumentPosition(a) & 4) && !b.contains(a);

  async function waitFor(ctx, test, ms, stop) {
    const end = Date.now() + (ms || 30000);
    for (;;) {
      if (stop && stop.cancelled) throw cancelled();
      let d = null;
      try { d = ctx.doc(); } catch (e) { /* frame between pages */ }
      if (d && d.body) {
        const r = test(d);
        if (r) return r;
      }
      if (Date.now() > end) return null;
      await sleep(200);
    }
  }

  function cancelled() { const e = new Error('Cancelled.'); e.cancelled = true; return e; }

  // ---------------------------------------------------------------- reading

  // .c-popover-pop: the inline-edit form (a "Title" label and a text box) some portals put next to the title and description.
  const SKIP = '.csod-la-bar,.csod-la-ov,script,style,noscript,select,option,.text-white,.cso-paging,.cso-txtr,.scrollup,a.cso-action,.dotdotdotDottedCon,' +
    '[data-tag$="-collapse"],[data-tag$="-expand"],.cso-dropdown-cont,.csod-dropdown-cont,.cso-dislocate,.c-popover-pop';

  const TITLE_SEL = 'a.clsHyperlink.cso-text-large, span.cso-text-large.cso-text-bold';

  // A training item or user criterion is drawn as a bordered card with a title.
  // A bordered box around the whole section (it holds the section's own link) is not a card.
  function cardOf(el, start) {
    let c = el.closest('.c-bdr-solid');
    while (c && ((start && c.contains(start)) || !c.querySelector(TITLE_SEL))) {
      c = c.parentElement ? c.parentElement.closest('.c-bdr-solid') : null;
    }
    return c;
  }

  // The text and checkboxes between start (after its own content) and end, in page order,
  // each marked heading / title / label / value / check, with the card it sits in.
  function tokens(doc, start, end, root) {
    const out = [];
    const w = doc.createTreeWalker(root || doc.body, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
    let pendingCheck = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (start && !after(n, start)) continue;
      if (end && (n === end || end.contains(n) || after(n, end))) break;
      const el = n.nodeType === 3 ? n.parentElement : n;
      if (!el || el.closest(SKIP)) continue;
      if (n.nodeType === 1) {
        if (n.tagName === 'INPUT' && n.type === 'checkbox' && !/\bcb-toggle\b/.test(n.className)) {
          pendingCheck = n.checked || n.hasAttribute('checked');
        }
        continue;
      }
      const text = clean(n.nodeValue);
      if (!text || text === ':' || text === ',') continue;
      const card = cardOf(el, start);
      let kind;
      if (pendingCheck !== null) { out.push({ kind: 'check', text, checked: pendingCheck, card }); pendingCheck = null; continue; }
      if (el.closest('h1,h2')) kind = 'heading';
      else if (card && el.matches(TITLE_SEL)) kind = 'title';
      else if (/\bcso-text-x{1,2}large\b/.test(el.className)) kind = 'heading';
      else if (/\bcso-text-bold\b/.test(el.className)) kind = 'label';
      else kind = 'value';
      out.push({ kind, text, el, card });
    }
    return out;
  }

  // Turn tokens into { fields: [{group, label, value}], items: [{title, type, link, description, fields}], notes: [] }.
  function build(toks) {
    const sec = { fields: [], items: [], notes: [] };
    let group = '';
    let item = null;
    let cardEl = null;
    let last = null;          // the field values attach to
    let lastIn = null;        // the list `last` lives in
    let lastBox = null;       // the label's own label-and-value box, when it has one
    const fieldList = () => item ? item.fields : sec.fields;
    const dropEmpty = () => {
      // A label with no value is a heading for what follows ("Curricula with Auto-Registration").
      if (last && !last.value) {
        lastIn.splice(lastIn.indexOf(last), 1);
        if (!item) group = last.label;
      }
      last = null;
      lastBox = null;
    };
    for (const t of toks) {
      if (t.card !== cardEl) {
        dropEmpty();
        if (cardEl && !t.card) group = '';   // past the cards: the heading over them no longer applies
        cardEl = t.card;
        if (cardEl) {
          const img = cardEl.querySelector('img[alt]');
          const link = cardEl.querySelector('a.clsHyperlink[href]');
          const desc = cardEl.querySelector('.dotdotdotDottedCon');
          item = { title: '', type: img ? clean(img.getAttribute('alt')) : '', link: link ? link.href : '', description: desc ? clean(desc.textContent) : '', fields: [] };
          sec.items.push(item);
        } else item = null;
      }
      if (t.kind === 'heading') { dropEmpty(); if (!item) group = t.text; continue; }
      if (t.kind === 'title') {
        dropEmpty();
        if (item && !item.title) item.title = t.text;
        else if (item) item.fields.push({ group: '', label: 'Name', value: t.text });
        else { group = t.text; }
        continue;
      }
      if (t.kind === 'check') {
        dropEmpty();
        fieldList().push({ group: item ? '' : group, label: t.text, value: t.checked ? 'Yes' : 'No' });
        continue;
      }
      if (t.kind === 'label') {
        dropEmpty();
        last = { group: item ? '' : group, label: t.text, value: '' };
        lastIn = fieldList();
        lastIn.push(last);
        lastBox = t.el.closest('.c-text-item');
        continue;
      }
      // value. A label and its value share a box; text outside it is not that label's.
      if (last && lastBox && !lastBox.contains(t.el)) {
        if (last.value) { last = null; lastBox = null; } else dropEmpty();
      }
      // In a card, loose text after the fields is the card's description (a group's, say).
      if (!last && item && item.title && !item.description && !t.el.closest('.c-text-item')) { item.description = t.text; continue; }
      if (last) { last.value = last.value ? last.value + ' — ' + t.text : t.text; continue; }
      if (!item && group) {
        last = { group, label: group, value: t.text };
        lastIn = sec.fields;
        lastIn.push(last);
        continue;
      }
      if (item) item.fields.push({ group: '', label: '', value: t.text });
      else sec.notes.push(t.text);
    }
    dropEmpty();
    for (const it of sec.items) if (it.type && it.title && it.type === it.title) it.type = '';
    return sec;
  }

  function sectionsStart(doc) { return tag(doc, 'et-summary-sections-assignment-summary-header'); }

  function sectionHeading(doc, text) {
    const start = sectionsStart(doc);
    return Array.from(doc.querySelectorAll('h2')).find(h => clean(h.textContent) === text && (!start || after(h, start))) || null;
  }

  function sectionEnd(doc, s) {
    if (s.endHeading) return sectionHeading(doc, s.endHeading);
    if (s.endTag) return tag(doc, s.endTag);
    return doc.querySelector('a.scrollup');
  }

  function pagerOf(doc, s) {
    const start = tag(doc, 'et-summary-sections-' + s.key + '-collapse');
    const end = sectionEnd(doc, s);
    if (!start) return null;
    const inRange = el => after(el, start) && (!end || after(end, el));
    const txt = Array.from(doc.querySelectorAll('.cso-txtr')).find(el => inRange(el) && /^\d[\d,]* to \d[\d,]* of \d[\d,]*$/.test(clean(el.textContent)));
    if (!txt) return null;
    const m = clean(txt.textContent).replace(/,/g, '').match(/^(\d+) to (\d+) of (\d+)$/);
    const paging = Array.from(doc.querySelectorAll('.cso-paging')).find(inRange);
    const next = paging && Array.from(paging.querySelectorAll('a')).find(a => clean(a.textContent) === 'Next');
    return { text: clean(txt.textContent), to: +m[2], of: +m[3], next };
  }

  // The text a reader sees in el: no scripts, no hidden edit forms.
  const textOf = el => tokens(el.ownerDocument, null, null, el).map(t => t.text).join(' ');

  // The assignment's title. Most portals tag it "et-summary-header". Where the viewer can edit the
  // assignment, some portals draw it as an untagged h1 that opens an inline-edit box: then it is
  // the last h1 with text before the Assignment ID.
  function summaryTitleEl(doc) {
    const t = tag(doc, 'et-summary-header');
    if (t) return t;
    const id = tag(doc, 'et-summary-assignmentid');
    if (!id) return null;
    const hs = Array.from(doc.querySelectorAll('h1')).filter(h => after(id, h) && textOf(h));
    return hs[hs.length - 1] || null;
  }

  function readHeader(doc) {
    const h1 = summaryTitleEl(doc);
    const idEl = tag(doc, 'et-summary-assignmentid');
    const a = {
      title: h1 ? textOf(h1) : '',
      id: '', status: '', description: '', createdDate: '', createdBy: '',
      facts: [], progress: [], trainingList: [], settings: null
    };
    // Between the title and the ID: the Active toggle and the description.
    if (h1 && idEl) {
      for (const t of tokens(doc, h1, idEl)) {
        if (t.el.closest('.cso-checkbox-label')) a.status = a.status || t.text;
        else a.description = a.description ? a.description + ' ' + t.text : t.text;
      }
    }
    const pairValue = el => {
      const item = el && (el.closest('.c-text-item') || el.parentElement);
      if (!item) return '';
      return clean(Array.from(item.querySelectorAll('span')).filter(s => s !== el && !s.querySelector('span') && !/\bcso-text-bold\b/.test(s.className)).map(s => s.textContent).join(' '));
    };
    a.id = pairValue(idEl);
    a.createdDate = pairValue(tag(doc, 'et-summary-createdate'));
    a.createdBy = pairValue(tag(doc, 'et-summary-createdby'));
    const big = [['et-summary-numtrainings', 'Training'], ['et-summary-numusers', 'Assigned Users'], ['et-summary-assignmenttype', 'Type'],
      ['et-summary-assignmentstatus', 'Status'], ['et-summary-recurrence', 'Recurrence']];
    for (const [name, label] of big) {
      const el = tag(doc, name);
      if (el) a.facts.push({ label, value: ownText(el) || clean(el.textContent).replace(new RegExp(label + '$'), '').trim() });
    }
    if (!a.status) { const st = a.facts.find(f => f.label === 'Status'); if (st) a.status = st.value; }

    const list = tag(doc, 'et-summary-trainingslist');
    if (list) {
      a.trainingList = Array.from(list.querySelectorAll('li')).map(li => clean(li.textContent)).filter(t => t && t !== 'All Training');
    }

    // Training Progress counts, then Removal and Re-assignment Settings.
    const total = tag(doc, 'et-summary-charttotal');
    const secStart = sectionsStart(doc);
    const progH = Array.from(doc.querySelectorAll('h2')).find(h => clean(h.textContent) === 'Training Progress' && (!secStart || after(secStart, h)));
    if (total || list || progH) {
      const from = list || progH || total;
      const all = tokens(doc, from, secStart);
      const texts = all.map(t => t.text);
      const stopAt = texts.findIndex(t => /Settings$/.test(t));
      const prog = stopAt < 0 ? texts : texts.slice(0, stopAt);
      for (let i = 0; i < prog.length - 1; i++) {
        if (/^[\d,]+$/.test(prog[i]) && !/^[\d,]+$/.test(prog[i + 1]) && prog[i + 1] !== 'Training Progress') {
          a.progress.push({ label: prog[i + 1], value: prog[i] });
          if (prog[i + 1] === 'Total') break;
        }
      }
      a.settings = build(stopAt < 0 ? [] : all.slice(stopAt));
    }
    return a;
  }

  // Expand one section (if it is not open), read it, and page through it.
  async function readSection(ctx, s, stop, progress) {
    let doc = ctx.doc();
    if (!tag(doc, 'et-summary-sections-' + s.key + '-collapse')) {
      const link = tag(doc, 'et-summary-sections-' + s.key + '-expand');
      if (!link) return { missing: true };
      progress(s.title);
      link.click();
      const ok = await waitFor(ctx, d => tag(d, 'et-summary-sections-' + s.key + '-collapse'), 30000, stop);
      if (!ok) return { error: 'did not open' };
    }
    await settle(ctx, s, stop);
    doc = ctx.doc();
    const read = () => {
      const d = ctx.doc();
      const start = tag(d, 'et-summary-sections-' + s.key + '-collapse');
      const end = sectionEnd(d, s);
      const toks = tokens(d, start, end);
      if (s.list) {
        const out = [];
        for (const t of toks) { if (/^Version: \d/.test(t.text)) break; out.push(t.text); }
        return { fields: [], items: [], notes: out };
      }
      return build(toks);
    };
    const result = read();
    if (!s.paged) return result;
    // Page through: Setup shows six training items at a time.
    const seen = new Set(result.items.map(i => i.link + '|' + i.title));
    for (let guard = 0; guard < 200; guard++) {
      const p = pagerOf(ctx.doc(), s);
      if (!p || p.to >= p.of || !p.next) break;
      progress(s.title + ' (' + p.text + ')');
      p.next.click();
      const moved = await waitFor(ctx, d => { const q = pagerOf(d, s); return q && q.text !== p.text; }, 30000, stop);
      if (!moved) { result.notes.push('Stopped reading at ' + p.text + ': the next page did not load.'); break; }
      await settle(ctx, s, stop);
      const more = read();
      for (const it of more.items) {
        const k = it.link + '|' + it.title;
        if (!seen.has(k)) { seen.add(k); result.items.push(it); }
      }
    }
    const p = pagerOf(ctx.doc(), s);
    if (p) result.count = p.of;
    return result;
  }

  // Wait until the section's text stops changing (the page fills it in after the link flips).
  async function settle(ctx, s, stop) {
    let prev = -1;
    for (let i = 0; i < 25; i++) {
      if (stop && stop.cancelled) throw cancelled();
      const d = ctx.doc();
      const start = tag(d, 'et-summary-sections-' + s.key + '-collapse');
      const end = sectionEnd(d, s);
      const len = start ? tokens(d, start, end).length : 0;
      if (len > 0 && len === prev) return;
      prev = len;
      await sleep(250);
    }
  }

  async function readAssignment(ctx, stop, progress) {
    const a = readHeader(ctx.doc());
    a.url = ctx.url;
    a.sections = {};
    a.warnings = [];
    for (const s of SECTIONS) {
      const r = await readSection(ctx, s, stop, t => progress(t));
      if (r.missing) continue;
      if (r.error) { a.warnings.push(s.title + ': ' + r.error + '.'); continue; }
      a.sections[s.key] = r;
    }
    // The progress list names each version ("Title - 2.0"); compare training names.
    const names = new Set(a.trainingList.map(t => t.replace(/\s+-\s+[\d.]+$/, '')));
    const setup = a.sections.setup;
    if (setup && setup.count && setup.items.length < setup.count) {
      a.warnings.push('Setup: read ' + setup.items.length + ' of ' + setup.count + ' training items.');
    } else if (setup && !setup.count && names.size > setup.items.length) {
      a.warnings.push('Setup lists ' + setup.items.length + ' training items; the progress list names ' + names.size + '.');
    }
    return a;
  }

  // ---------------------------------------------------------------- loading pages

  // Open a page in a hidden frame so the page you are on is left alone.
  // ready(doc) says when the page has drawn; by default, an Assignment Summary.
  async function openFrame(url, stop, ready, what) {
    ready = ready || (d => summaryTitleEl(d) && d.readyState === 'complete');
    const f = document.createElement('iframe');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:-20000px;top:0;width:1280px;height:1000px;border:0;visibility:hidden';
    let loaded = false;
    f.addEventListener('load', () => { loaded = true; }, { once: true });
    f.src = url;
    document.body.append(f);
    const ctx = { url, doc: () => f.contentDocument, frame: f, close: () => f.remove() };
    try {
      for (const end = Date.now() + 60000; !loaded && Date.now() < end;) {   // Cancel and Skip work while it loads
        if (stop && stop.cancelled) throw cancelled();
        await sleep(200);
      }
      const ok = await waitFor(ctx, ready, 45000, stop);
      if (!ok) throw new Error('The ' + (what || 'assignment') + ' page did not open in the background.');
      await sleep(400);   // let the page attach its click handlers
      return ctx;
    } catch (e) {
      f.remove();
      throw e;
    }
  }

  // Fallback when the page cannot be framed: the header only, from the page as served.
  async function fetchHeader(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Cornerstone answered ' + res.status + '.');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    if (!summaryTitleEl(doc)) throw new Error('Cornerstone sent back a different page (signed out?).');
    const a = readHeader(doc);
    a.url = url;
    a.sections = {};
    a.warnings = ['Only the summary was read: the page could not be opened in the background to expand its sections.'];
    return a;
  }

  // ---------------------------------------------------------------- groups
  //
  // A group's page (/ui/acl-admin-ui/app/groups/<id>) is a separate app. Its
  // dynamic criteria sit in the "View members" panel, one row per criterion
  // (field, operator, value). A criterion with several values shows a
  // "View N selected" button that opens a side panel listing them; the script
  // opens each one, reads it and closes it again.

  const GROUP_FORMAT = 'csod-group-criteria';
  const GROUP_PATH = /^\/ui\/acl-admin-ui\/app\/groups\/(\d+)\/?$/i;
  const VIEW_SELECTED = /^View [\d,]+ selected$/;

  const byTestId = (root, id) => root.querySelector('[data-testid="' + id + '"]');
  const outermost = els => els.filter(e => !els.some(o => o !== e && o.contains(e)));

  function viewGroupH1(doc) { return Array.from(doc.querySelectorAll('h1')).find(h => clean(h.textContent) === 'View Group') || null; }

  function groupTitleEl(doc) {
    const h1 = viewGroupH1(doc);
    return h1 ? Array.from(doc.querySelectorAll('h2')).find(h => after(h, h1) && clean(h.textContent)) || null : null;
  }

  function switchOn(doc, id) {
    const sw = doc.querySelector('[role="switch"][aria-labelledby="' + id + '"]');
    return sw ? sw.getAttribute('aria-checked') === 'true' : null;
  }

  const groupSections = doc => Array.from(doc.querySelectorAll('[data-testid^="section-"]')).filter(s => /^section-\d+$/.test(s.getAttribute('data-testid')));
  const criteriaCountEl = doc => Array.from(doc.querySelectorAll('p')).find(p => /^[\d,]+ of [\d,]+ dynamic criteria$/.test(clean(p.textContent))) || null;
  // A group with no dynamic criteria (say, only manually added members) shows this instead.
  const noCriteriaEl = doc => Array.from(doc.querySelectorAll('h2')).find(h => clean(h.textContent) === 'No criteria added') || null;
  const criteriaLoaded = doc => !!(criteriaCountEl(doc) || groupSections(doc).length || noCriteriaEl(doc));

  function readGroup(doc, url) {
    const m = url ? new URL(url, location.href).pathname.match(GROUP_PATH) : null;
    const titleEl = groupTitleEl(doc);
    const g = {
      title: titleEl ? clean(titleEl.textContent) : '', groupId: m ? m[1] : '', url: url || '',
      active: switchOn(doc, 'active-switch'), frozen: switchOn(doc, 'freeze-switch'),
      description: '', fields: [], members: '', lastProcessed: '', criteriaCount: '',
      sections: [], excludeAbsentMembers: switchOn(doc, 'absent-toggle-selected'), notes: [], warnings: []
    };
    const desc = doc.getElementById('group-description');
    if (desc) g.description = clean(desc.textContent);
    // Group ID, Parent, Owner, Creator, Created: read-only text boxes, each with its label.
    for (const lab of doc.querySelectorAll('label[for]')) {
      const inp = doc.getElementById(lab.htmlFor);
      if (!inp || inp.tagName !== 'INPUT' || inp.type === 'checkbox') continue;
      const value = clean(inp.value || inp.getAttribute('value'));
      if (value) g.fields.push({ label: clean(lab.textContent), value });
    }
    for (const n of doc.querySelectorAll('label, p')) {
      const t = clean(n.textContent);
      if (!g.members && /^[\d,]+ Members?$/.test(t)) g.members = t;
      else if (!g.lastProcessed && /^Last processed /.test(t)) g.lastProcessed = t.replace(/^Last processed /, '');
    }
    const cc = criteriaCountEl(doc);
    if (cc) g.criteriaCount = clean(cc.textContent);
    const excl = Array.from(doc.querySelectorAll('p')).find(p => clean(p.textContent) === 'Dynamic excluded members');
    for (const sec of groupSections(doc)) {
      const n = sec.getAttribute('data-testid').slice(8);
      const titleDiv = Array.from(sec.querySelectorAll('div')).find(d => /^Section\b/.test(ownText(d)));
      const idEl = byTestId(sec, 'section-id');
      const s = { title: titleDiv ? ownText(titleDiv) : 'Section ' + (+n + 1), id: idEl ? clean(idEl.textContent).replace(/^ID\s*/, '') : '', criteria: [] };
      if (excl && after(sec, excl)) s.exclusion = true;
      const list = byTestId(sec, 'criteria-list-' + n) || sec;
      const rows = Array.from(list.querySelectorAll('[data-testid^="criteria-"]')).filter(c => /^criteria-\d+$/.test(c.getAttribute('data-testid')));
      for (const row of rows) {
        const id = row.getAttribute('data-testid').slice(9);
        const left = byTestId(row, 'criteria-' + id + '-left') || row;
        const right = byTestId(row, 'criteria-' + id + '-right');
        // Skip the criterion's own values panel (the whole list may itself sit inside the members panel).
        const inPanel = e => { const p = e.closest('[data-testid^="flare$flyout"]'); return !!p && row.contains(p); };
        const parts = Array.from(left.querySelectorAll('p.labelSection')).filter(p => !inPanel(p)).map(p => clean(p.textContent)).filter(Boolean);
        const c = { id, field: parts[0] || '', operator: parts[1] || '', values: parts.slice(2), joinedBy: right ? clean(right.textContent) : '' };
        const btn = Array.from(left.querySelectorAll('button')).find(b => !inPanel(b) && VIEW_SELECTED.test(clean(b.textContent)));
        if (btn) { c.valueCount = +clean(btn.textContent).replace(/,/g, '').match(/\d+/)[0]; c.valuesHidden = true; }
        s.criteria.push(c);
      }
      g.sections.push(s);
    }
    for (const h of doc.querySelectorAll('h2')) {
      const t = clean(h.textContent);
      if (/^No Manually (Added|Excluded) Members$/.test(t)) g.notes.push('No ' + t.slice(3).toLowerCase() + '.');
    }
    return g;
  }

  // Wait until the group's criteria have loaded and the page stops changing.
  async function groupSettle(ctx, stop) {
    let prev = -1;
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      if (stop && stop.cancelled) throw cancelled();
      const d = ctx.doc();
      const loaded = groupTitleEl(d) && criteriaLoaded(d);
      const len = d.body ? d.body.textContent.length : 0;
      if (loaded && len === prev) return true;
      prev = len;
      await sleep(400);
    }
    return false;
  }

  function closeButtonIn(root) {
    return root && (root.querySelector('button[data-testid="flare$flyout__header--closeButton"]') ||
      Array.from(root.querySelectorAll('button')).find(b => /^close$/i.test(b.getAttribute('aria-label') || '')));
  }

  // Rows in a "View N selected" panel: a list of values (custom fields and the like), or a card
  // per organizational unit or user, with its name, then "ID :", "Parent :", "Owner :", "Status :" pairs.
  const VALUE_ROW = '[data-testid^="multiCheckContainer-"], [data-testid^="ouUserContainer-"]';

  function rowValue(r) {
    if (!/^ouUserContainer-/.test(r.getAttribute('data-testid'))) return { text: clean(r.textContent) };
    const ps = Array.from(r.querySelectorAll('p'));
    const detail = { name: '' };
    for (let i = 0; i < ps.length; i++) {
      const t = clean(ps[i].textContent);
      const m = t.match(/^(.+?)\s*:$/);
      if (m) { const v = ps[i + 1] ? clean(ps[i + 1].textContent) : ''; if (v && !/:$/.test(v)) { detail[m[1].toLowerCase()] = v; i++; } }
      else if (!detail.name && t) detail.name = t;
    }
    // As Cornerstone writes a single value: "Name (ID)", or the name alone when they are the same.
    const text = detail.name && detail.id && detail.id !== detail.name ? detail.name + ' (' + detail.id + ')' : detail.name || detail.id || '';
    return { text, detail };
  }

  // Open each "View N selected" panel and read the values in it.
  async function readHiddenValues(ctx, g, stop, progress) {
    const todo = [];
    // Sections by their own title ("Section 2"): the page lists them newest first, so the position differs.
    g.sections.forEach((s, si) => s.criteria.forEach(c => { if (c.valuesHidden) todo.push({ c, sec: s.title || 'Section ' + (si + 1) }); }));
    let k = 0;
    for (const { c, sec } of todo) {
      k++;
      if (stop && stop.cancelled) throw cancelled();
      if (progress) progress('values of ' + (c.field || 'a criterion') + (g.sections.length > 1 ? ' in ' + sec : '') + ' (' + k + ' of ' + todo.length + ')');
      const box = () => byTestId(ctx.doc(), 'criteria-' + c.id);
      const btn = box() && Array.from(box().querySelectorAll('button')).find(b => VIEW_SELECTED.test(clean(b.textContent)));
      if (!btn) { g.warnings.push((c.field || 'A criterion') + ': could not open its list of ' + c.valueCount + ' values.'); continue; }
      btn.click();
      // Rows of an open panel only: a closed panel can stay in the page, marked aria-hidden.
      const open = r => { const p = r.closest('[data-testid^="flare$flyout__"]'); return !p || p.getAttribute('aria-hidden') !== 'true'; };
      const rowsNow = () => {
        const b = box();
        const rows = b ? Array.from(b.querySelectorAll(VALUE_ROW)).filter(open) : [];
        return outermost(rows.length ? rows : Array.from(ctx.doc().querySelectorAll(VALUE_ROW)).filter(open));
      };
      // A long list may draw only the rows in view: scroll it down to bring in the rest.
      const scrollMore = () => {
        const rows = rowsNow();
        if (!rows.length) return false;
        const win = ctx.doc().defaultView;
        let s = rows[rows.length - 1].parentElement;
        while (s && s !== ctx.doc().body && !(s.scrollHeight > s.clientHeight + 4 && /auto|scroll/.test(win.getComputedStyle(s).overflowY))) s = s.parentElement;
        if (!s || s === ctx.doc().body) return false;
        const before = s.scrollTop;
        s.scrollTop = before + Math.max(20, Math.floor(s.clientHeight * 0.75));   // overlap, so no row is skipped
        // A frame out of view gets no scroll events, so the list would not draw the next rows: send one.
        s.dispatchEvent(new win.Event('scroll'));
        return s.scrollTop > before;
      };
      // A list of more than ten shows ten to a page, with "1 of 2" and a Next button under it.
      const pagerOf = () => {
        const rows = rowsNow();
        const panel = rows.length && (rows[0].closest('[data-testid="flare$flyout__main"]') || rows[0].closest('[role="dialog"]'));
        return panel ? panel.querySelector('[data-testid="rcl$pagination__display"]') : null;
      };
      const pageText = () => { const p = pagerOf(), cur = p && p.querySelector('[aria-current]'); return cur ? clean(cur.textContent) : ''; };
      const rowKeys = () => rowsNow().map(r => r.getAttribute('data-testid')).join('|');
      const nextPage = async () => {
        const p = pagerOf(), pt = pageText(), pm = pt.match(/^(\d+) of (\d+)$/);
        if (!p || !pm || +pm[1] >= +pm[2]) return false;
        const next = p.querySelector('button[aria-label="Next"]');
        if (!next || next.disabled || next.getAttribute('aria-disabled') === 'true') return false;
        if (progress) progress('values of ' + (c.field || 'a criterion') + ' (page ' + (+pm[1] + 1) + ' of ' + pm[2] + ')');
        const before = rowKeys();
        next.click();
        return !!(await waitFor(ctx, () => pageText() !== pt && rowsNow().length && rowKeys() !== before, 15000, stop));
      };
      // The names arrive after a lookup. Collect rows (by their marker, in order) until all
      // N are named, or the list has stopped changing and neither scrolling nor the next page brings anything new.
      const seen = new Map();
      let page = 1;   // rows are kept per page: a page may reuse the markers of the one before
      let prev = null, since = Date.now(), quiet = 1500;   // after the first lookup, rows drawn by scrolling come quickly
      let start = Date.now();
      const panelOpen = () => { const b = box(); return !!b && Array.from(b.querySelectorAll('[data-testid="flare$flyout__main"]')).some(f => f.getAttribute('aria-hidden') !== 'true' && clean(f.textContent)); };
      let opened = false;
      while (Date.now() - start < 20000) {
        if (stop && stop.cancelled) throw cancelled();
        opened = opened || panelOpen();
        for (const r of rowsNow()) {
          const key = page + ':' + r.getAttribute('data-testid'), v = rowValue(r);
          if (v.text || !seen.has(key)) seen.set(key, v);
        }
        const vals = Array.from(seen.values(), v => v.text);
        const named = vals.length > 0 && vals.every(Boolean);
        if (named && vals.length >= c.valueCount) break;
        const sig = vals.join('|');
        if (sig !== prev) { prev = sig; since = Date.now(); }
        else if (named && Date.now() - since > quiet) {
          if (!scrollMore()) {
            if (!(await nextPage())) break;
            page++;
            start = Date.now();   // each page gets its own time
            quiet = 1500;         // its names come from a new lookup
          }
          since = Date.now();
          quiet = Math.min(quiet, page > 1 ? 1500 : 600);
        } else if (!vals.length && Date.now() - start > 8000) break;   // the list never appeared
        await sleep(250);
      }
      if (seen.size) {
        c.values = Array.from(seen, ([key, v]) => v.text || key.replace(/^\d+:\w+Container-/, ''));
        const details = Array.from(seen.values(), v => v.detail).filter(Boolean);
        if (details.length) c.valueDetails = details;   // organizational units and users: ID, parent, owner, status
      }
      if (c.values.length < c.valueCount) {
        const where = (c.field || 'A criterion') + (g.sections.length > 1 ? ' (' + sec + ')' : '');
        g.warnings.push(where + (!seen.size && !opened ? ': its "View ' + c.valueCount + ' selected" list did not open.'
          : !seen.size ? ': its list opened, but its ' + c.valueCount + ' values were not in a form the script recognizes.'
          : ': read ' + c.values.length + ' of ' + c.valueCount + ' values.'));
      }
      delete c.valuesHidden;
      // Close the panel again.
      const close = closeButtonIn(box());
      if (close) close.click();
      else ctx.doc().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await waitFor(ctx, () => !rowsNow().length, 3000, stop);
    }
  }

  // Read the group shown in ctx (the page you are on, or a hidden frame).
  // The "View members" panel holds the criteria and the member tabs. Closed, it stays in the page
  // but ignores clicks, so it is opened before anything in it is clicked.
  const membersPanel = d => { const w = byTestId(d, 'add-members-flyout'); return w && w.querySelector('[data-testid="flare$flyout__main"]'); };
  const membersShut = d => { const p = membersPanel(d); return !!p && (p.getAttribute('aria-hidden') === 'true' || !!p.closest('[inert]')); };

  // Manually added or manually excluded members: one card per person (name, then "ID:",
  // "Manager:", "User Name:", "Status:"), ten to a page with a Next button.
  function peopleRegion(d, which) {
    if (which === 'added') {
      const tab = Array.from(d.querySelectorAll('[role="tab"]')).find(t => /^Manually Added Members/.test(clean(t.textContent)));
      return { tab, region: tab && d.getElementById(tab.getAttribute('aria-controls')) };
    }
    const tab = Array.from(d.querySelectorAll('[role="tab"]')).find(t => /^Excluded Members/.test(clean(t.textContent)));
    const p = Array.from(d.querySelectorAll('p')).find(x => clean(x.textContent) === 'Manually excluded members');
    return { tab, region: p && p.parentElement && p.parentElement.parentElement };
  }

  function personOf(card) {
    const v = rowValue(card).detail || {};
    return { name: v.name || '', id: v.id || '', userName: v['user name'] || '', manager: v.manager || '', status: v.status || '' };
  }

  async function readPeople(ctx, which, stop, progress) {
    const label = which === 'added' ? 'manually added members' : 'manually excluded members';
    let { tab, region } = peopleRegion(ctx.doc(), which);
    if (!region || Array.from(region.querySelectorAll('h2')).some(h => /^No Manually/.test(clean(h.textContent)))) return null;
    const m = tab && clean(tab.textContent).match(/\(([\d,]+)\)/);
    const expected = m && which === 'added' ? +m[1].replace(/,/g, '') : null;
    if (tab && tab.getAttribute('aria-selected') !== 'true') {
      tab.click();
      await sleep(400);
      region = peopleRegion(ctx.doc(), which).region || region;
    }
    const cards = () => outermost(Array.from((peopleRegion(ctx.doc(), which).region || region).querySelectorAll('[data-testid^="ouUserContainer-"]')));
    const pagerText = () => {
      const r = peopleRegion(ctx.doc(), which).region || region;
      const cur = r.querySelector('[data-testid="rcl$pagination__display"] [aria-current]');
      return cur ? clean(cur.textContent) : '';
    };
    await waitFor(ctx, () => cards().length, 10000, stop);
    const seen = new Map();
    for (let guard = 0; guard < 500; guard++) {
      if (stop && stop.cancelled) throw cancelled();
      for (const c of cards()) seen.set(c.getAttribute('data-testid'), personOf(c));
      const pt = pagerText();
      const pm = pt.match(/^(\d+) of (\d+)$/);
      if (!pm || +pm[1] >= +pm[2]) break;
      const r = peopleRegion(ctx.doc(), which).region || region;
      const next = r.querySelector('[data-testid="rcl$pagination__display"] button[aria-label="Next"]');
      if (!next || next.disabled || next.getAttribute('aria-disabled') === 'true') break;
      if (progress) progress(label + ' (page ' + (+pm[1] + 1) + ' of ' + pm[2] + ')');
      const before = cards().map(c => c.getAttribute('data-testid')).join('|');
      next.click();
      const moved = await waitFor(ctx, () => pagerText() !== pt && cards().length && cards().map(c => c.getAttribute('data-testid')).join('|') !== before, 15000, stop);
      if (!moved) break;
      await sleep(200);
    }
    return { count: expected, members: Array.from(seen.values()) };
  }

  // Read the group shown in ctx (the page you are on, or a hidden frame).
  async function readGroupIn(ctx, stop, progress) {
    let ok = await groupSettle(ctx, stop);
    let opened = false;
    const openMembers = async () => {
      if (opened || !membersShut(ctx.doc())) return;
      const vm = Array.from(ctx.doc().querySelectorAll('button')).find(b => clean(b.textContent) === 'View members');
      if (!vm) return;
      if (progress) progress('opening View members');
      vm.click();
      opened = true;
      await waitFor(ctx, d => !membersShut(d), 5000, stop);
      await sleep(400);
    };
    if (!criteriaLoaded(ctx.doc())) {
      // The criteria are drawn in the "View members" panel: open it if they are not there yet.
      await openMembers();
      ok = await groupSettle(ctx, stop);
    }
    const g = readGroup(ctx.doc(), ctx.url);
    if (!ok && !g.sections.length) g.warnings.push('The criteria did not finish loading; the export may be missing some.');
    if (g.sections.some(s => s.criteria.some(c => c.valuesHidden))) await openMembers();
    await readHiddenValues(ctx, g, stop, progress);
    // Members added or excluded by hand are part of how the group is defined: list them.
    for (const which of ['added', 'excluded']) {
      const { region } = peopleRegion(ctx.doc(), which);
      if (!region || Array.from(region.querySelectorAll('h2')).some(h => /^No Manually/.test(clean(h.textContent)))) continue;
      await openMembers();
      if (progress) progress(which === 'added' ? 'manually added members' : 'manually excluded members');
      const list = await readPeople(ctx, which, stop, progress);
      if (!list) continue;
      g[which === 'added' ? 'manuallyAdded' : 'manuallyExcluded'] = list;
      if (list.count != null && list.members.length < list.count) {
        g.warnings.push('Manually ' + which + ' members: read ' + list.members.length + ' of ' + list.count + '.');
      }
    }
    // Leave the page as it was: the first tab, and the panel closed if the script opened it.
    const firstTab = ctx.doc().querySelector('[data-testid="rcl$tabs__tab-0"]');
    if (firstTab && firstTab.getAttribute('aria-selected') !== 'true') firstTab.click();
    if (opened) {
      const close = closeButtonIn(byTestId(ctx.doc(), 'add-members-flyout'));
      if (close) close.click();
    }
    return g;
  }

  async function readGroupAt(url, stop, progress) {
    const ctx = await openFrame(url, stop, d => d.readyState === 'complete' && groupTitleEl(d), 'group');
    try { return await readGroupIn(ctx, stop, progress); } finally { ctx.close(); }
  }

  // The group app's own API finds a group by its Group ID. It needs the
  // sign-in token the group app gets from its page; it is used only for these
  // searches and is never saved.
  let apiCtx = null;
  async function groupApi(stop) {
    const own = window.csod && window.csod.context;
    if (own && own.token && own.endpoints) return own;
    // One attempt serves the whole export: a failure is not retried for each group.
    if (apiCtx && apiCtx.until > Date.now()) return apiCtx.p;
    const p = (async () => {
      const ctx = await openFrame(location.origin + '/ui/acl-admin-ui/app', stop, d => {
        const c = d.defaultView && d.defaultView.csod && d.defaultView.csod.context;
        return c && c.token && c.endpoints;
      }, 'Manage Groups');
      try {
        const c = ctx.doc().defaultView.csod.context;
        return { token: c.token, endpoints: { cloud: c.endpoints.cloud } };
      } finally { ctx.close(); }
    })();
    apiCtx = { p, until: Date.now() + 10 * 60000 };
    p.catch(e => { if (e.cancelled) apiCtx = null; else apiCtx.until = Date.now() + 2 * 60000; });
    return p;
  }

  async function findGroupId(ref, title, stop) {
    const c = await groupApi(stop);
    const base = String(c.endpoints.cloud || '').replace(/\/?$/, '/') + 'core-group-ui-bff/v1/';
    const norm = s => clean(s).toLowerCase();
    const search = async keyword => {
      const q = new URLSearchParams({ Keyword: keyword, IncludeInactive: 'true', PageNumber: '1', PageSize: '50' });
      const res = await fetch(base + 'groups?' + q, { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' } });
      if (!res.ok) throw new Error('the group search answered ' + res.status);
      const j = await res.json();
      const d = j && (j.data || j);
      return (d && (d.groups || d.items)) || (Array.isArray(d) ? d : []);
    };
    const titleOf = g => g.title || ((g.localizedTitles || [])[0] || {}).value || '';
    for (const kw of [ref, title].filter(Boolean)) {
      const list = await search(kw);
      const hit = list.find(g => ref && norm(g.ref) === norm(ref)) || list.find(g => title && norm(titleOf(g)) === norm(title));
      if (hit) return String(hit.groupId || hit.id);
    }
    return '';
  }

  // Users section: each "All users in Group" criterion gets that group's details and criteria.
  function groupItems(a) {
    const users = a.sections && a.sections.users;
    if (!users) return [];
    return users.items.filter(it => it.type === 'Group' || /^All users in Group:/i.test(it.title) ||
      it.fields.some(f => f.label === 'Type' && f.value === 'Group'));
  }

  async function addGroups(a, cache, stop, progress) {
    for (const it of groupItems(a)) {
      const idField = it.fields.find(f => f.label === 'ID');
      const ref = idField ? idField.value : '';
      const title = it.title.replace(/^All users in Group:\s*/i, '');
      const key = (ref || title).toLowerCase();
      if (!cache.has(key)) {
        cache.set(key, (async () => {
          progress('group ' + (ref || title));
          const id = await findGroupId(ref, title, stop);
          if (!id) throw new Error('No group with Group ID "' + (ref || title) + '" was found.');
          return readGroupAt((window.__CSOD_LA_GROUP_URL || location.origin + '/ui/acl-admin-ui/app/groups/') + id, stop, part => progress('group ' + (ref || title) + ' · ' + part));
        })());
      }
      try { it.group = await cache.get(key); } catch (e) {
        if (e.cancelled) { cache.delete(key); throw e; }   // a later assignment with this group reads it again
        it.groupError = 'Could not read this group\'s criteria: ' + String(e.message || e).replace(/\.?$/, '.');
      }
    }
  }

  // opts.groups: false leaves out the criteria of groups in the user criteria.
  // stop.cancelled ends the export; stop.skip (the Skip button) ends only the assignment being read.
  async function exportAssignments(targets, stop, progress, opts) {
    const withGroups = !opts || opts.groups !== false;
    const file = { format: FORMAT, version: FORMAT_VERSION, script: SCRIPT_VERSION, exportedAt: new Date().toISOString(), portal: location.hostname, groupCriteria: withGroups, assignments: [] };
    const groups = new Map();   // a group used by several assignments is read once
    const halt = () => { file.stopped = { done: file.assignments.length, total: targets.length }; };
    let i = 0;
    for (const t of targets) {
      if (stop.cancelled) { halt(); break; }
      i++;
      stop.skip = false;
      const one = { get cancelled() { return !!(stop.cancelled || stop.skip); } };   // this assignment only
      const label = 'Reading ' + i + ' of ' + targets.length + ': ' + (t.title || 'assignment');
      progress(label);
      let a;
      try {
        const ctx = await openFrame(t.url, one);
        try { a = await readAssignment(ctx, one, part => progress(label + ' · ' + part)); } finally { ctx.close(); }
      } catch (e) {
        if (e.cancelled && stop.cancelled) { halt(); break; }
        if (e.cancelled) {
          a = { title: t.title || '', id: (t.listed && t.listed.assignmentID) || '', url: t.url, sections: {}, facts: [], progress: [], trainingList: [], skipped: true,
            warnings: ['Skipped: you clicked Skip while this assignment was being read, so its details are not in the export.'] };
        } else {
          try { a = await fetchHeader(t.url); } catch (e2) {
            a = { title: t.title || '', url: t.url, sections: {}, facts: [], progress: [], trainingList: [], warnings: ['Could not read this assignment: ' + (e2.message || e.message)] };
          }
        }
      }
      if (t.listed) a.listed = t.listed;
      file.assignments.push(a);
      if (!withGroups || a.skipped) continue;
      try {
        await addGroups(a, groups, one, part => progress(label + ' · ' + part));
      } catch (e) {
        if (!e.cancelled) throw e;
        if (stop.cancelled) {
          a.warnings.push('Export cancelled while reading group criteria.');
          halt();
          break;
        }
        a.groupsSkipped = true;
        a.warnings.push('Group criteria skipped: you clicked Skip while the groups were being read, so groups not read by then are left out.');
      }
    }
    return file;
  }

  // ---------------------------------------------------------------- HTML document

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function fieldsTable(fields) {
    if (!fields || !fields.length) return '';
    let html = '<table class="kv"><tbody>';
    let g = null;
    for (const f of fields) {
      if (f.group && f.group !== g && f.group !== f.label) html += '<tr class="grp"><th colspan="2">' + esc(f.group) + '</th></tr>';
      g = f.group;
      html += '<tr><th>' + esc(f.label) + '</th><td>' + esc(f.value) + '</td></tr>';
    }
    return html + '</tbody></table>';
  }

  function itemsTable(items, first) {
    if (!items || !items.length) return '';
    const labels = [];
    for (const it of items) for (const f of it.fields) if (f.label && !labels.includes(f.label)) labels.push(f.label);
    const hasType = items.some(i => i.type);
    let html = '<table class="grid"><thead><tr><th>#</th><th>' + esc(first) + '</th>' + (hasType ? '<th>Type</th>' : '') +
      labels.map(l => '<th>' + esc(l) + '</th>').join('') + '</tr></thead><tbody>';
    items.forEach((it, n) => {
      const extra = it.fields.filter(f => !f.label).map(f => f.value);
      html += '<tr><td>' + (n + 1) + '</td><td><b>' + esc(it.title) + '</b>' +
        (it.description ? '<div class="desc">' + esc(it.description) + '</div>' : '') +
        (extra.length ? '<div class="desc">' + esc(extra.join(' · ')) + '</div>' : '') + '</td>' +
        (hasType ? '<td>' + esc(it.type) + '</td>' : '') +
        labels.map(l => { const f = it.fields.find(x => x.label === l); return '<td>' + esc(f ? f.value : '') + '</td>'; }).join('') + '</tr>';
    });
    return html + '</tbody></table>';
  }

  function sectionHtml(title, sec, itemWord) {
    if (!sec) return '';
    let html = '<h3>' + esc(title) + '</h3>';
    if (sec.items && sec.items.length) html += itemsTable(sec.items, itemWord);
    if (sec.count && sec.items && sec.count > sec.items.length) html += '<p class="warn">Read ' + sec.items.length + ' of ' + sec.count + '.</p>';
    html += fieldsTable(sec.fields);
    if (sec.notes && sec.notes.length) html += '<ul>' + sec.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>';
    return html;
  }

  function assignmentHtml(a, n) {
    const facts = [
      { label: 'Assignment ID', value: a.id },
      { label: 'Status', value: a.status },
      ...a.facts.filter(f => f.label !== 'Status'),
      { label: 'Created', value: [a.createdDate, a.createdBy && 'by ' + a.createdBy].filter(Boolean).join(' ') }
    ];
    if (a.listed && a.listed.source) facts.push({ label: 'Source', value: a.listed.source });
    let html = '<section class="la" id="a' + n + '"><h2>' + esc(a.title || 'Untitled assignment') + '</h2>';
    if (a.description) html += '<p class="lead">' + esc(a.description) + '</p>';
    html += fieldsTable(facts.filter(f => f.value));
    if (a.url) html += '<p class="small"><a href="' + esc(a.url) + '">Open in Cornerstone</a></p>';
    if (a.warnings && a.warnings.length) html += a.warnings.map(w => '<p class="warn">' + esc(w) + '</p>').join('');
    if (a.progress && a.progress.length) {
      html += '<h3>Training progress</h3><table class="grid"><thead><tr>' + a.progress.map(p => '<th>' + esc(p.label) + '</th>').join('') +
        '</tr></thead><tbody><tr>' + a.progress.map(p => '<td>' + esc(p.value) + '</td>').join('') + '</tr></tbody></table>';
      html += '<p class="small">Counts on ' + esc(new Date().toLocaleDateString()) + '.</p>';
    }
    const s = a.sections || {};
    if (s.setup) html += sectionHtml('Setup: training', s.setup, 'Training');
    else if (a.trainingList && a.trainingList.length) html += '<h3>Training</h3><ol>' + a.trainingList.map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>';
    if (s.options) html += sectionHtml('Options', s.options, 'Item');
    if (a.settings && a.settings.fields.length) html += '<h3>Removal and re-assignment</h3>' + fieldsTable(a.settings.fields);
    if (s.schedule) html += sectionHtml('Schedule', s.schedule, 'Item');
    if (s.users) {
      html += sectionHtml('Users: user criteria', s.users, 'Criteria');
      for (const it of s.users.items) {
        if (!it.group && !it.groupError) continue;
        const name = it.group ? it.group.title : it.title.replace(/^All users in Group:\s*/i, '');
        html += '<div class="grpbox"><h4>Group criteria: ' + esc(name) + '</h4>' +
          (it.group ? groupHtml(it.group, 5) : '<p class="warn">' + esc(it.groupError) + '</p>') + '</div>';
      }
    }
    if (s.modifications && s.modifications.notes.length) {
      html += '<h3>Modification history</h3><ol class="mods">' + s.modifications.notes.filter(x => !/^\d+$/.test(x) && x !== 'Modifications').map(m => '<li>' + esc(m) + '</li>').join('') + '</ol>';
    }
    return html + '</section>';
  }

  const yesNo = v => v == null ? '' : v ? 'Yes' : 'No';

  // A group's details and criteria. level is the heading level for its parts.
  function groupHtml(g, level) {
    const h = t => '<h' + level + '>' + t + '</h' + level + '>';
    let html = '';
    if (g.description) html += '<p class="lead">' + esc(g.description) + '</p>';
    const facts = [
      { label: 'Status', value: g.active == null ? '' : g.active ? 'Active' : 'Inactive' },
      { label: 'Freeze group processing', value: yesNo(g.frozen) },
      ...g.fields,
      { label: 'Members', value: [g.members, g.lastProcessed && 'last processed ' + g.lastProcessed].filter(Boolean).join(', ') },
      { label: 'Exclude absent members', value: yesNo(g.excludeAbsentMembers) }
    ];
    html += fieldsTable(facts.filter(f => f.value));
    if (g.url) html += '<p class="small"><a href="' + esc(g.url) + '">Open the group in Cornerstone</a></p>';
    if (g.warnings && g.warnings.length) html += g.warnings.map(w => '<p class="warn">' + esc(w) + '</p>').join('');
    html += h('Dynamic criteria' + (g.criteriaCount ? ' <span class="small">(' + esc(g.criteriaCount) + ')</span>' : ''));
    if (!g.sections.length) html += '<p>No dynamic criteria.</p>';
    if (g.sections.length > 1) html += '<p class="small">A user who matches every criterion in any one section is a member: criteria are joined by AND within a section, and the sections by OR.</p>';
    for (const s of g.sections) {
      html += '<p class="sec"><b>' + esc(s.title) + '</b>' + (s.id ? ' <span class="small">ID ' + esc(s.id) + '</span>' : '') + (s.exclusion ? ' (excludes members)' : '') + '</p>';
      html += '<table class="grid crit"><thead><tr><th>#</th><th>Field</th><th>Operator</th><th>Value</th><th></th></tr></thead><tbody>';
      s.criteria.forEach((c, n) => {
        const vals = c.values.length > 1 ? '<ul>' + c.values.map(v => '<li>' + esc(v) + '</li>').join('') + '</ul>' : esc(c.values[0] || '');
        const join = n < s.criteria.length - 1 ? esc(c.joinedBy) : '';
        html += '<tr><td>' + (n + 1) + '</td><td><b>' + esc(c.field) + '</b></td><td>' + esc(c.operator) + '</td><td>' + vals + '</td><td class="join">' + join + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    const people = (title, list) => {
      if (!list || !list.members.length) return '';
      return h(esc(title) + ' <span class="small">(' + list.members.length + (list.count != null && list.count !== list.members.length ? ' of ' + list.count : '') + ')</span>') +
        '<table class="grid"><thead><tr><th>#</th><th>Name</th><th>User ID</th><th>User name</th><th>Manager</th><th>Status</th></tr></thead><tbody>' +
        list.members.map((p, n) => '<tr><td>' + (n + 1) + '</td><td>' + esc(p.name) + '</td><td>' + esc(p.id) + '</td><td>' + esc(p.userName) + '</td><td>' + esc(p.manager) + '</td><td>' + esc(p.status) + '</td></tr>').join('') +
        '</tbody></table>';
    };
    html += people('Manually added members', g.manuallyAdded);
    html += people('Manually excluded members', g.manuallyExcluded);
    if (g.notes && g.notes.length) html += '<ul class="small">' + g.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>';
    return html;
  }

  const DOC_CSS = 'body{font:14px/1.45 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;max-width:72rem;margin:2rem auto;padding:0 1rem}' +
    'h1{font-size:24px;margin:0 0 4px}h2{font-size:20px;margin:32px 0 6px;padding-top:12px;border-top:2px solid #0f62fe}' +
    'h3{font-size:15px;margin:18px 0 6px}h4{font-size:14px;margin:14px 0 4px}h5{font-size:13px;margin:10px 0 4px}table{border-collapse:collapse;margin:4px 0 8px}' +
    'th,td{border:1px solid #c6c6c6;padding:4px 8px;text-align:left;vertical-align:top}' +
    '.kv th{background:#f4f4f4;font-weight:600;width:16rem}.grid th{background:#f4f4f4}.grp th{background:#e0e0e0}' +
    '.desc{color:#525252;font-size:12px;margin-top:2px}.lead{font-size:15px}.small{color:#525252;font-size:12px}' +
    '.warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:4px 8px}.toc{columns:2}.mods li{margin:2px 0}' +
    '.grpbox{border-left:3px solid #a6c8ff;padding-left:12px;margin:12px 0}.crit ul{margin:0;padding-left:18px}.crit .join{color:#525252;font-size:12px}.sec{margin:10px 0 2px}' +
    '@media print{body{margin:0;max-width:none}section.la{break-before:page}section.la:first-of-type{break-before:auto}a{color:inherit;text-decoration:none}.toc{display:none}.grpbox{break-inside:avoid}}';

  function renderGroupHtml(file) {
    const g = file.groups[0];
    const title = file.groups.length === 1 ? 'Group: ' + (g.title || 'untitled') : 'Group criteria (' + file.groups.length + ' groups)';
    let body = '<h1>' + esc(title) + '</h1><p class="small">Exported ' + esc(new Date(file.exportedAt).toLocaleString()) + ' from ' + esc(file.portal) + (file.script ? ' (script ' + esc(file.script) + ')' : '') + '.</p>';
    body += file.groups.map(x => '<section class="la">' + (file.groups.length > 1 ? '<h2>' + esc(x.title) + '</h2>' : '') + groupHtml(x, 3) + '</section>').join('\n');
    return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + DOC_CSS + '</style></head><body>\n' + body + '\n</body></html>\n';
  }

  function renderHtml(file) {
    const list = file.assignments;
    const title = list.length === 1 ? 'Learning assignment details' : 'Learning assignment details (' + list.length + ' assignments)';
    const css = DOC_CSS;
    let body = '<h1>' + esc(title) + '</h1><p class="small">Exported ' + esc(new Date(file.exportedAt).toLocaleString()) + ' from ' + esc(file.portal) + (file.script ? ' (script ' + esc(file.script) + ')' : '') + '.' +
      (file.stopped ? ' Export cancelled after ' + file.stopped.done + ' of ' + file.stopped.total + ' assignments.' : '') +
      (file.groupCriteria === false ? ' Group criteria were not included.' : '') + '</p>';
    const skipped = list.filter(a => a.skipped).length;
    if (skipped) body += '<p class="warn">' + skipped + ' of ' + list.length + ' assignment' + (list.length === 1 ? ' was' : 's were') + ' skipped while being read; ' + (skipped === 1 ? 'it is' : 'they are') + ' listed without details.</p>';
    if (list.length > 1) body += '<ol class="toc">' + list.map((a, i) => '<li><a target="_self" href="#a' + i + '">' + esc(a.title || 'Untitled') + '</a>' + (a.id ? ' (' + esc(a.id) + ')' : '') + (a.skipped ? ' <i>skipped</i>' : '') + '</li>').join('') + '</ol>';
    body += list.map(assignmentHtml).join('\n');
    const docTitle = list.length === 1 ? (list[0].title || title) : title;
    return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(docTitle) + '</title><style>' + css + '</style></head><body>\n' + body + '\n</body></html>\n';
  }

  // ---------------------------------------------------------------- test hook

  if (typeof window !== 'undefined' && window.__CSOD_LA_TEST) {
    window.__CSOD_LA = { tokens, build, readHeader, readSection, readAssignment, renderHtml, pagerOf, SECTIONS, exportAssignments, openFrame,
      readGroup, readGroupIn, readGroupAt, renderGroupHtml, groupItems, addGroups };
  }

  // ---------------------------------------------------------------- UI

  const CSS = `
  .csod-la-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0 12px;font:14px/1.4 Arial,sans-serif}
  .csod-la-btn{background:#1048ca;color:#fff;border:0;border-radius:4px;padding:6px 12px;cursor:pointer;font:inherit}
  .csod-la-btn.sec{background:#fff;color:#1048ca;border:1px solid #1048ca}
  .csod-la-btn:disabled{opacity:.5;cursor:default}
  .csod-la-status{color:#525252}
  .csod-la-row{display:flex !important;align-items:center;gap:10px}
  .csod-la-row > a{min-width:0;flex:0 1 auto}
  .csod-la-pick{display:inline-flex;align-items:center;flex:none;margin:0;vertical-align:middle;cursor:pointer}
  .csod-la-pick input{width:18px;height:18px;margin:0;cursor:pointer}
  .csod-la-ov{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100000;display:flex;align-items:center;justify-content:center;font:14px/1.45 Arial,sans-serif}
  .csod-la-dlg{background:#fff;border-radius:6px;max-width:620px;width:92vw;max-height:86vh;display:flex;flex-direction:column;box-shadow:0 8px 30px rgba(0,0,0,.3)}
  .csod-la-dlg h2{margin:0;padding:16px 20px 8px;font-size:18px}
  .csod-la-body{padding:4px 20px 12px;overflow:auto}
  .csod-la-body label{display:flex;gap:8px;align-items:flex-start;padding:4px 0}
  .csod-la-body small{color:#6f6f6f;display:block}
  .csod-la-foot{display:flex;gap:8px;justify-content:flex-end;padding:12px 20px;border-top:1px solid #e0e0e0}
  .csod-la-warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:6px 10px;margin:6px 0}
  .csod-la-dlg.wide{max-width:1100px;height:90vh;max-height:90vh}
  .csod-la-dlg.wide .csod-la-body{flex:1;display:flex;flex-direction:column;gap:8px;overflow:hidden}
  .csod-la-dlg.wide p{margin:0}
  .csod-la-frame{flex:1;width:100%;min-height:240px;border:1px solid #8d8d8d;background:#fff}`;

  function el(t, props, ...kids) {
    const e = document.createElement(t);
    Object.assign(e, props || {});
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }

  function dialog(title, nodes, buttons, wide) {
    const foot = el('div', { className: 'csod-la-foot' });
    const box = el('div', { className: 'csod-la-dlg' + (wide ? ' wide' : ''), role: 'dialog' }, el('h2', { textContent: title }), el('div', { className: 'csod-la-body' }, ...nodes), foot);
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    const ov = el('div', { className: 'csod-la-ov' }, box);
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
    document.addEventListener('keydown', onKey, true);
    for (const b of buttons) {
      const btn = el('button', { type: 'button', className: 'csod-la-btn' + (b.secondary ? ' sec' : ''), textContent: b.text });
      btn.addEventListener('click', () => b.onClick ? b.onClick(close) : close());
      foot.append(btn);
    }
    document.body.append(ov);
    return close;
  }

  function download(name, text, type) {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function saveFiles(file, fmt) {
    const stamp = new Date().toISOString().slice(0, 10);
    let base;
    if (file.groups) {
      const g = file.groups[0];
      const ref = (g.fields.find(f => f.label === 'Group ID') || {}).value;
      base = 'group ' + (ref || g.title || g.groupId);
    } else {
      const one = file.assignments.length === 1 ? file.assignments[0] : null;
      base = 'learning-assignment' + (one ? ' ' + (one.id || '') + ' ' + (one.title || '') : 's ' + file.assignments.length);
    }
    const safe = s => s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const name = safe(base) + ' ' + stamp;
    const json = () => JSON.stringify(file, null, 2);
    if (fmt.html && splits(file, fmt)) {
      // One zip: the whole document as previewed, then each assignment on its own, and the JSON file if chosen.
      const files = [{ name: name + '.html', text: renderHtml(file) }].concat(splitHtml(file, safe));
      if (fmt.json) files.push({ name: name + '.json', text: json() });
      download(name + '.zip', zipFiles(files), 'application/zip');
      return;
    }
    if (fmt.html) download(name + '.html', file.groups ? renderGroupHtml(file) : renderHtml(file), 'text/html');
    if (fmt.json) setTimeout(() => download(name + '.json', json(), 'application/json'), fmt.html ? 400 : 0);
  }

  // One HTML file per assignment goes in a zip; one assignment, or a group, stays a single file.
  const splits = (file, fmt) => !!(fmt.split && !file.groups && file.assignments.length > 1);

  // Each assignment as its own document, named "<ID> <title>.html" (numbered when two names match).
  function splitHtml(file, safe) {
    const used = new Set();
    return file.assignments.map((a, i) => {
      let n = safe([a.id, a.title].filter(Boolean).join(' ') || 'assignment ' + (i + 1)) || 'assignment ' + (i + 1);
      for (let k = 2; used.has(n.toLowerCase()); k++) n = n.replace(/ \(\d+\)$/, '') + ' (' + k + ')';
      used.add(n.toLowerCase());
      return { name: n + '.html', text: renderHtml(Object.assign({}, file, { assignments: [a], stopped: null })) };
    });
  }

  // A zip of text files, stored without compression (no library needed). Names are UTF-8.
  const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipFiles(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const head = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]
        .forEach(([at, v, n]) => n === 4 ? head.setUint32(at, v, true) : head.setUint16(at, v, true));
      const cen = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4],
        [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]
        .forEach(([at, v, n]) => n === 4 ? cen.setUint32(at, v, true) : cen.setUint16(at, v, true));
      parts.push(head, name, data);
      central.push(cen, name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]]
      .forEach(([at, v, n]) => n === 4 ? end.setUint32(at, v, true) : end.setUint16(at, v, true));
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  // Shows the HTML document before anything is saved. The frame is sandboxed: no scripts run in it, and links open in a new tab.
  // A srcdoc page resolves "#a1" against this page's address, so the contents links would load Cornerstone in the frame:
  // this page scrolls the frame to the section instead (allow-same-origin lets it reach the frame; the frame still runs nothing).
  function previewFiles(file, fmt) {
    const html = file.groups ? renderGroupHtml(file) : renderHtml(file);
    const frame = el('iframe', { className: 'csod-la-frame', title: 'Preview of the HTML document' });
    frame.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    frame.addEventListener('load', () => {
      const d = frame.contentDocument;
      if (!d) return;
      d.addEventListener('click', e => {
        const a = e.target.closest && e.target.closest('a[href^="#"]');
        if (!a) return;
        e.preventDefault();
        const to = d.getElementById(a.getAttribute('href').slice(1));
        if (to) to.scrollIntoView({ block: 'start' });
      });
    });
    frame.srcdoc = html.replace('<head>', '<head><base target="_blank">');
    const split = fmt.html && splits(file, fmt);
    const what = split ? 'zip file' : fmt.html && fmt.json ? 'HTML and JSON' : fmt.html ? 'HTML' : 'JSON';
    const n = file.groups ? 0 : file.assignments.length;
    dialog('Preview', [
      el('p', { textContent: (n ? (n === 1 ? 'The assignment' : 'The ' + n + ' assignments') : 'The group') +
        ' as the HTML document shows ' + (n === 1 || !n ? 'it' : 'them') + '. Check it, then save.' +
        (split ? ' One zip file holds this document, each assignment as its own HTML file' + (fmt.json ? ', and the JSON file.' : '.') : '') +
        (fmt.html ? '' : ' Only the JSON file will be saved, as you chose.') }),
      frame
    ], [
      { text: 'Close without saving', secondary: true },
      { text: 'Save ' + what, onClick: close => { close(); saveFiles(file, fmt); } }
    ], true);
  }

  const FMT_KEY = 'csod-la-format';
  // count: number of assignments, or 0 for the group on the page.
  function chooseFormat(count, onGo) {
    let saved = { html: true, json: false, split: false };
    try { saved = Object.assign(saved, JSON.parse(localStorage.getItem(FMT_KEY) || '{}')); } catch (e) { /* default */ }
    const html = el('input', { type: 'checkbox', checked: saved.html });
    const json = el('input', { type: 'checkbox', checked: saved.json });
    const split = el('input', { type: 'checkbox', checked: !!saved.split, disabled: !saved.html });
    html.addEventListener('change', () => { split.disabled = !html.checked; });
    const splitRow = count > 1 ? el('label', { style: 'padding-left:26px' }, split, el('span', {}, el('b', { textContent: 'One file per assignment, in a zip' }),
      el('small', { textContent: 'Saves one zip file with each assignment as its own HTML file, plus the whole document and the JSON file if ticked. The preview still shows them together.' }))) : null;
    const groups = el('input', { type: 'checkbox', checked: true });   // on every time
    const intro = !count
      ? 'Export this group\'s details and dynamic criteria. To read criteria with several values, the script opens each "View selected" list and closes it again. It changes nothing.'
      : (count === 1 ? 'Export this assignment. The script opens it' : 'Export ' + count + ' assignments. The script opens each one') +
        ' in the background and expands Setup, Options, Schedule, Users and Modification History to read them. It changes nothing.';
    const head = t => el('p', { style: 'margin:10px 0 0;font-weight:600', textContent: t });
    dialog(count ? 'Export assignment details' : 'Export group criteria', [
      el('p', { textContent: intro }),
      count ? head('Include') : null,
      count ? el('label', {}, groups, el('span', {}, el('b', { textContent: 'Group criteria' }),
        el('small', { textContent: 'For each group in the user criteria, also open the group and read its details, dynamic criteria and manually added or excluded members.' }),
        el('small', { textContent: 'Needs "Groups Redesign" turned on in your portal. The old groups pages can\'t be read, so with them, turn this off.' }))) : null,
      count ? head('Save as') : null,
      el('label', {}, html, el('span', {}, el('b', { textContent: 'HTML document' }), el('small', { textContent: count ? 'Readable, and prints with one assignment per page.' : 'Readable and printable.' }))),
      splitRow,
      el('label', {}, json, el('span', {}, el('b', { textContent: 'JSON file' }), el('small', { textContent: 'Every value, for comparing or processing.' }))),
      el('p', { className: 'small', style: 'color:#525252;margin:6px 0 0', textContent: 'You see a preview before anything is saved.' }),
      count > 15 ? el('div', { className: 'csod-la-warn', textContent: 'Each assignment takes a few seconds. While it runs, you can skip an assignment that takes too long, or cancel.' }) : null
    ].filter(Boolean), [
      { text: 'Cancel', secondary: true },
      { text: 'Export', onClick: close => {
        // split is remembered even when this dialog doesn't show it (one assignment), and used only for several.
        const fmt = { html: html.checked, json: json.checked, groups: groups.checked, split: splitRow ? split.checked : !!saved.split };
        if (!fmt.html && !fmt.json) return;
        localStorage.setItem(FMT_KEY, JSON.stringify({ html: fmt.html, json: fmt.json, split: fmt.split }));
        close();
        onGo(fmt);
      } }
    ]);
  }

  let busy = false, statusEl, cancelBtn, skipBtn = null, buttons = [], stopFlag = null;
  const SKIP_TEXT = 'Skip this assignment';

  // canSkip: show Skip (only on the list page, when there is a next assignment to move on to).
  async function run(task, canSkip) {
    if (busy) return;
    busy = true;
    buttons.forEach(b => { b.disabled = true; });
    const stop = { cancelled: false, skip: false };
    stopFlag = stop;
    cancelBtn.disabled = false;
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.display = '';
    const skipping = canSkip && skipBtn && skipBtn.isConnected;
    if (skipping) { skipBtn.disabled = false; skipBtn.textContent = SKIP_TEXT; skipBtn.style.display = ''; }
    const progress = t => {
      statusEl.textContent = t;
      // The export clears stop.skip when it moves on to the next assignment.
      if (skipping && !stop.skip && !stop.cancelled && skipBtn.disabled) { skipBtn.disabled = false; skipBtn.textContent = SKIP_TEXT; }
    };
    try {
      await task(progress, stop);
      progress('');
    } catch (e) {
      progress('');
      dialog('Something went wrong', [el('p', { textContent: e.message || String(e) })], [{ text: 'Close' }]);
    } finally {
      cancelBtn.style.display = 'none';
      if (skipBtn) skipBtn.style.display = 'none';
      stopFlag = null;
      busy = false;
      buttons.forEach(b => { b.disabled = false; });
      refreshCount();
    }
  }

  function cancelRun() {
    if (!stopFlag || stopFlag.cancelled) return;
    stopFlag.cancelled = true;
    cancelBtn.disabled = true;
    cancelBtn.textContent = 'Stopping…';
    if (skipBtn) skipBtn.disabled = true;
  }

  function skipOne() {
    if (!stopFlag || stopFlag.cancelled || stopFlag.skip) return;
    stopFlag.skip = true;
    skipBtn.disabled = true;
    skipBtn.textContent = 'Skipping…';
  }

  function doExport(targets) {
    chooseFormat(targets.length, fmt => run(async (progress, stop) => {
      const file = await exportAssignments(targets, stop, progress, { groups: fmt.groups });
      if (!file.stopped) { previewFiles(file, fmt); return; }
      const { done, total } = file.stopped;
      if (!done) { dialog('Export cancelled', [el('p', { textContent: 'No assignments were read, so there is nothing to save.' })], [{ text: 'Close' }]); return; }
      dialog('Export cancelled', [el('p', { textContent: 'Stopped after reading ' + done + ' of ' + total + ' assignments. Preview and save the ' + done + ' read so far?' })], [
        { text: 'Discard', secondary: true },
        { text: 'Preview the ' + done, onClick: close => { close(); previewFiles(file, fmt); } }
      ]);
    }, targets.length > 1));
  }

  // ----- Manage Learning Assignments: tick boxes on each result

  function selection() {
    try { return JSON.parse(sessionStorage.getItem(SEL_KEY) || '{}'); } catch (e) { return {}; }
  }
  function setSelection(sel) { sessionStorage.setItem(SEL_KEY, JSON.stringify(sel)); refreshCount(); }

  let countEl = null;
  function refreshCount() {
    if (!countEl) return;
    const n = Object.keys(selection()).length;
    countEl.textContent = n ? n + ' selected' : 'Tick the assignments to export';
  }

  function rowInfo(a) {
    const li = a.closest('li') || a.parentElement;
    const info = { url: a.href, title: clean(a.textContent), listed: {} };
    for (const item of li.querySelectorAll('.c-text-item')) {
      const parts = Array.from(item.querySelectorAll('span')).map(s => clean(s.textContent)).filter(t => t && t !== ':');
      if (parts.length >= 2) info.listed[parts[0].replace(/\s+(\w)/g, (m, c) => c.toUpperCase()).replace(/^\w/, c => c.toLowerCase())] = parts.slice(1).join(' ');
    }
    return info;
  }

  function decorateRows() {
    const sel = selection();
    for (const a of document.querySelectorAll('a[data-tag="at-manage-result-url"]')) {
      if (a.parentElement.querySelector('.csod-la-pick')) continue;
      const box = el('input', { type: 'checkbox', checked: !!sel[a.href] });
      box.setAttribute('aria-label', 'Select ' + clean(a.textContent) + ' to export');
      box.addEventListener('change', () => {
        const s = selection();
        if (box.checked) s[a.href] = rowInfo(a); else delete s[a.href];
        setSelection(s);
      });
      a.parentElement.classList.add('csod-la-row');   // the title is a block, so lay the box and it out in a row
      a.parentElement.insertBefore(el('label', { className: 'csod-la-pick' }, box), a);
    }
  }

  function initList() {
    const first = document.querySelector('a[data-tag="at-manage-result-url"]');
    const anchorTo = (first && first.closest('ul')) || tag(document, 'at-manage-sortoptions') || tag(document, 'at-manage-pagename');
    if (!anchorTo || document.querySelector('.csod-la-bar')) { decorateRows(); return; }
    const exp = el('button', { type: 'button', className: 'csod-la-btn', textContent: 'Export assignment details' });
    const all = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Select all on this page' });
    const none = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Clear selection' });
    countEl = el('span', { className: 'csod-la-status' });
    statusEl = el('span', { className: 'csod-la-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    skipBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: SKIP_TEXT, title: 'Stop reading this assignment and go on to the next one' });
    skipBtn.style.display = 'none';
    skipBtn.addEventListener('click', skipOne);
    buttons = [exp, all, none];
    exp.addEventListener('click', () => {
      if (busy) return;
      const sel = Object.values(selection());
      if (!sel.length) {
        dialog('Export assignment details', [el('p', { textContent: 'Tick the box next to each assignment you want, then click Export assignment details. Ticks are kept when you search, filter or change page.' })], [{ text: 'Close' }]);
        return;
      }
      doExport(sel);
    });
    all.addEventListener('click', () => {
      const s = selection();
      for (const a of document.querySelectorAll('a[data-tag="at-manage-result-url"]')) s[a.href] = rowInfo(a);
      setSelection(s);
      document.querySelectorAll('.csod-la-pick input').forEach(b => { b.checked = true; });
    });
    none.addEventListener('click', () => {
      setSelection({});
      document.querySelectorAll('.csod-la-pick input').forEach(b => { b.checked = false; });
    });
    const bar = el('div', { className: 'csod-la-bar' }, exp, all, none, countEl, statusEl, skipBtn, cancelBtn);
    anchorTo.parentNode.insertBefore(bar, anchorTo);
    refreshCount();
    decorateRows();
  }

  // ----- Assignment Summary: export this one

  function initSummary() {
    const h1 = summaryTitleEl(document);
    if (!h1 || document.querySelector('.csod-la-bar')) return;
    const exp = el('button', { type: 'button', className: 'csod-la-btn', textContent: 'Export assignment details' });
    statusEl = el('span', { className: 'csod-la-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    buttons = [exp];
    exp.addEventListener('click', () => {
      if (busy) return;
      doExport([{ url: location.href, title: textOf(h1) }]);
    });
    const bar = el('div', { className: 'csod-la-bar' }, exp, statusEl, cancelBtn);
    // An editable title sits in a popover box inside a flex row: put the bar under that box, not beside the row's column.
    const holder = h1.closest('.c-popover-container') || h1.closest('.cr-flexcol-xs-12, .cr-flexcol-xs-fill') || h1.parentElement;
    holder.parentNode.insertBefore(bar, holder.nextSibling);
  }

  // ----- View Group: export this group's criteria

  function initGroup(id) {
    const old = document.querySelector('.csod-la-bar');
    if (old && old.dataset.gid === id && old.isConnected) return;
    if (busy) return;
    const h1 = viewGroupH1(document);
    if (!h1 || !groupTitleEl(document)) { if (old) old.remove(); return; }
    if (old) old.remove();
    const exp = el('button', { type: 'button', className: 'csod-la-btn', textContent: 'Export group criteria' });
    statusEl = el('span', { className: 'csod-la-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    buttons = [exp];
    exp.addEventListener('click', () => {
      if (busy) return;
      chooseFormat(0, fmt => run(async (progress, stop) => {
        progress('Reading the group…');
        const ctx = { url: location.href, doc: () => document, close() {} };
        const g = await readGroupIn(ctx, stop, part => progress('Reading ' + part + '…'));
        previewFiles({ format: GROUP_FORMAT, version: FORMAT_VERSION, script: SCRIPT_VERSION, exportedAt: new Date().toISOString(), portal: location.hostname, groups: [g] }, fmt);
      }));
    });
    const bar = el('div', { className: 'csod-la-bar' }, exp, statusEl, cancelBtn);
    bar.dataset.gid = id;
    h1.parentNode.insertBefore(bar, h1.nextSibling);
  }

  function addCss() {
    if (document.querySelector('style[data-csod-la]')) return;
    const st = el('style', { textContent: CSS });
    st.setAttribute('data-csod-la', '');
    document.head.append(st);
  }

  function init() {
    if (window.top !== window) return;   // never inside the hidden frames the export opens
    const gm = location.pathname.match(GROUP_PATH);
    if (gm) { addCss(); initGroup(gm[1]); return; }
    if (/^\/ui\/acl-admin-ui\//i.test(location.pathname)) {   // another groups page: no button
      const old = document.querySelector('.csod-la-bar');
      if (old && !busy) old.remove();
      return;
    }
    const r = routeOf(location);
    if (r !== ROUTE_LIST && r !== ROUTE_SUMMARY) return;
    addCss();
    if (r === ROUTE_LIST) initList(); else initSummary();
  }

  if (typeof window !== 'undefined' && window.__CSOD_LA_TEST && window.__CSOD_LA_TEST !== 'ui') return;

  init();
  // The page redraws parts of itself (search, filters, paging): put the boxes and bar back.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; init(); }, 300);
  }).observe(document.body, { childList: true, subtree: true });
})();
