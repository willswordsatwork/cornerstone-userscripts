// ==UserScript==
// @name         Cornerstone - Export learning assignment details
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.19.1
// @description  Adds an "Export assignment details" button to Learning Assignment Tool pages. On an Assignment Summary or a draft assignment editor page it exports that assignment; on Manage Learning Assignments it exports every published or draft assignment you tick. Saves a JSON file, a readable HTML document, an Excel summary, or any of them, compares two saved exports, and shows which assignments use each group; describing each assignment's training, options, schedule, user criteria (with each group's own criteria), removal and re-assignment settings and modification history. On a group's page it adds "Export Group" for that group alone. On Manage Groups, each row's Row Actions menu gets "Export Group", "Export Groups" exports several groups at once, and "Import Group(s)" saves a new group from an exported file as a draft through the Groups API.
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
 * Draft assignments open on the editor page (EnrollTrainingDetail) instead of
 * Assignment Summary. For a draft, the script opens it in a hidden frame,
 * reads the training cards on Setup and the user criteria cards on Users, and
 * steps through the wizard with Next to the Confirm screen to read Options,
 * Schedule and the training and user counts. It never clicks Save as Draft,
 * Submit, Edit or any toggle, and leaves the open editor untouched.
 *
 * For each group in the Users criteria, it finds the group (by its Group ID,
 * through the group app's own search) and reads the group's page the same
 * way, opening each "View N selected" list. On a group's page it reads that
 * group alone.
 *
 * Learners are not exported, only the counts on the summary or Confirm step.
 *
 * Group criteria are read through the Groups API when it can describe the group
 * fully (organizational-unit criteria; manually added and excluded members, owner
 * and parent included, with their IDs);
 * otherwise from the group's page, as before. API reads also save Cornerstone's
 * IDs for each criterion (c.api), which the import uses directly.
 *
 * A file with several groups can be imported in one go: each is checked the
 * same way, then the ones that pass are saved as drafts.
 *
 * Import, through the API: on Manage Groups, "Import Group(s)" picks a
 * group export (or an assignment export with group criteria), looks up the IDs
 * of its fields, operators and values through the Groups API (the values from
 * the source group, checked by name against the file), shows the member count,
 * and saves the new group as a draft in one request. It never publishes. If
 * something cannot be matched, nothing is saved.
 *
 * Reading is driven by the page's own markers (data-tag="et-summary-..." and
 * the draft wizard's step and Confirm markers), with labels and values taken
 * as Cornerstone shows them, so settings it adds later still come through.
 */


(function () {
  'use strict';

  const FORMAT = 'csod-learning-assignment-details';
  const FORMAT_VERSION = 1;
  const SCRIPT_VERSION = '1.19.1' // keep in step with @version; shown in exports to spot an old copy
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

    const ROUTE_DETAIL = 'learning/enrolltraining/enrolltrainingdetail';

  const CONFIRM_SECTIONS = [
    { key: 'setup', title: 'Setup', editTag: 'et-confirm-setup-edit', endHeading: 'Options', paged: true },
    { key: 'options', title: 'Options', editTag: 'et-confirm-option-edit', endHeading: 'Schedule' },
    { key: 'schedule', title: 'Schedule', editTag: 'et-confirm-schedule-edit', endHeading: 'Users' },
    { key: 'users', title: 'Users', editTag: 'et-confirm-users-edit', endTag: 'et-confirm-submit', paged: true }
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
    '[data-tag$="-collapse"],[data-tag$="-expand"],[data-tag^="et-confirm-"][data-tag$="-edit"],.cso-dropdown-cont,.csod-dropdown-cont,.cso-dislocate,.c-popover-pop';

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

  const wizardNextBtn = doc => {
    if (!doc) return null;
    const byTag = doc.querySelector('[data-tag^="et-"][data-tag$="-next"], [data-tag$="-next"]');
    if (byTag && !byTag.closest('.cso-paging')) return byTag;
    return Array.from(doc.querySelectorAll('a.cso-btn, button.cso-btn, a[ct="Button"], button'))
      .find(b => !b.closest('.cso-paging, .csod-la-bar, .csod-la-ov') && /^Next$/i.test(clean(b.textContent))) || null;
  };


  const wizardSubmitBtn = doc => {
    if (!doc) return null;
    return tag(doc, 'et-confirm-submit') ||
      Array.from(doc.querySelectorAll('a.cso-btn, a[ct="Button"], button'))
        .find(b => !b.closest('.csod-la-bar, .csod-la-ov') && /^Submit$/i.test(clean(b.textContent))) || null;
  };

  const isDetailPage = doc =>
    !!(doc && (
      (doc.body && doc.body.classList.contains('page-layer-enrolltrainingdetail')) ||
      wizardNextBtn(doc) ||
      wizardSubmitBtn(doc) ||
      tag(doc, 'et-confirm-setup-edit')
    ));

  const isConfirmStep = doc =>
    !!(doc && (
      tag(doc, 'et-confirm-setup-edit') ||
      tag(doc, 'et-confirm-option-edit') ||
      wizardSubmitBtn(doc)
    ));

  function confirmStartEl(doc, s) {
    return tag(doc, s.editTag) ||
      Array.from(doc.querySelectorAll('h2')).find(h => clean(h.textContent) === s.title) || null;
  }

  function confirmEndEl(doc, s) {
    if (s.endHeading) {
      return Array.from(doc.querySelectorAll('h2')).find(h => clean(h.textContent) === s.endHeading) || null;
    }
    const prevBtn = tag(doc, 'et-confirm-previous') ||
      Array.from(doc.querySelectorAll('a.cso-btn, a[ct="Button"], button'))
        .find(b => !b.closest('.csod-la-bar, .csod-la-ov') && /^Previous$/i.test(clean(b.textContent)));
    return prevBtn || wizardSubmitBtn(doc) || tag(doc, 'et-confirm-save-as-draft') || doc.querySelector('a.scrollup');
  }



  function rangePager(doc, start, end) {
    if (!start) return null;
    const inRange = el => after(el, start) && (!end || after(end, el));
    const txt = Array.from(doc.querySelectorAll('.cso-txtr')).find(el => inRange(el) && /^\d[\d,]* to \d[\d,]* of \d[\d,]*$/.test(clean(el.textContent)));
    if (!txt) return null;
    const m = clean(txt.textContent).replace(/,/g, '').match(/^(\d+) to (\d+) of (\d+)$/);
    const paging = Array.from(doc.querySelectorAll('.cso-paging')).find(inRange);
    const next = paging && Array.from(paging.querySelectorAll('a')).find(a => clean(a.textContent) === 'Next');
    return { text: clean(txt.textContent), to: +m[2], of: +m[3], next };
  }

  async function readConfirmSection(ctx, s, stop, progress) {
    const read = () => {
      const d = ctx.doc();
      const start = confirmStartEl(d, s);
      if (!start) return null;
      return build(tokens(d, start, confirmEndEl(d, s)));
    };
    const result = read();
    if (!result) return { missing: true };
    if (!s.paged) return result;
    const seen = new Set(result.items.map(i => i.link + '|' + i.title));
    for (let guard = 0; guard < 200; guard++) {
      const d = ctx.doc();
      const p = rangePager(d, confirmStartEl(d, s), confirmEndEl(d, s));
      if (!p || p.to >= p.of || !p.next) break;
      progress(s.title + ' (' + p.text + ')');
      p.next.click();
      const moved = await waitFor(ctx, doc => {
        const q = rangePager(doc, confirmStartEl(doc, s), confirmEndEl(doc, s));
        return q && q.text !== p.text;
      }, 30000, stop);
      if (!moved) { result.notes.push('Stopped reading at ' + p.text + ': the next page did not load.'); break; }
      await sleep(400);
      const more = read();
      if (more) {
        for (const it of more.items) {
          const k = it.link + '|' + it.title;
          if (!seen.has(k)) { seen.add(k); result.items.push(it); }
        }
      }
    }
    const p = rangePager(ctx.doc(), confirmStartEl(ctx.doc(), s), confirmEndEl(ctx.doc(), s));
    if (p) result.count = p.of;
    return result;
  }

    // Read bordered item cards on a draft wizard step (Setup training cards or Users criteria cards),
  // paging through if the step shows more than one page.
  async function readWizardItems(ctx, label, stop, progress) {
    const rootOf = d => d.querySelector('.cr-page-content, .csod-page-container') || d.body;
    const read = () => {
      const d = ctx.doc();
      const end = wizardNextBtn(d) || d.querySelector('a.scrollup');
      const sec = build(tokens(d, null, end, rootOf(d)));
      const CARD_LABEL = /^(ID|Type|Username|Status|Manager|Provider|Current Version|Training Hours|Price|Parent|Owner|Include Subordinates)$/i;
      const realLink = it => !!(it.link && !/^javascript:/i.test(it.link));
      return (sec.items || []).filter(it =>
        it.title && (realLink(it) || it.fields.some(f => CARD_LABEL.test(f.label))));
    };
    const items = read();
    const seen = new Set(items.map(i => i.link + '|' + i.title));
    for (let guard = 0; guard < 200; guard++) {
      const d = ctx.doc();
      const root = rootOf(d);
      const txt = Array.from(root.querySelectorAll('.cso-txtr'))
        .find(el => /^\d[\d,]* to \d[\d,]* of \d[\d,]*$/.test(clean(el.textContent)));
      if (!txt) break;
      const m = clean(txt.textContent).replace(/,/g, '').match(/^(\d+) to (\d+) of (\d+)$/);
      const paging = root.querySelector('.cso-paging');
      const next = paging && Array.from(paging.querySelectorAll('a')).find(a => clean(a.textContent) === 'Next');
      if (!m || +m[2] >= +m[3] || !next) break;
      const before = clean(txt.textContent);
      progress(label + ' (' + before + ')');
      next.click();
      const moved = await waitFor(ctx, doc => {
        const t = Array.from(rootOf(doc).querySelectorAll('.cso-txtr'))
          .find(el => /^\d[\d,]* to \d[\d,]* of \d[\d,]*$/.test(clean(el.textContent)));
        return t && clean(t.textContent) !== before;
      }, 20000, stop);
      if (!moved) break;
      await sleep(400);
      for (const it of read()) {
        const k = it.link + '|' + it.title;
        if (!seen.has(k)) { seen.add(k); items.push(it); }
      }
    }
    return items;
  }


  // Walk Setup -> Options -> Schedule -> Users -> Confirm in the hidden frame without saving or submitting,
  // capturing training cards on Step 1 and user/group criteria cards on Step 4 along the way.
  async function advanceToConfirm(ctx, stop, progress, captured) {
    for (let step = 1; step <= 5; step++) {
      const ready = await waitFor(ctx, doc =>
        doc.readyState === 'complete' && (isConfirmStep(doc) || wizardNextBtn(doc)), 20000, stop);
      if (!ready) return false;
      const d = ctx.doc();
      if (isConfirmStep(d)) return true;
      const nextBtn = wizardNextBtn(d);
      if (!nextBtn) return false;
      const prevTag = nextBtn.getAttribute('data-tag') || '';

      // Capture Setup training items on Step 1 (and Title/Description inputs if present).
      if (step === 1 && captured) {
        progress('Reading draft Setup');
        captured.setupItems = await readWizardItems(ctx, 'Setup', stop, progress);
        const titleInp = d.querySelector('input[type="text"][aria-label*="Title" i], input[type="text"][placeholder*="Title" i]');
        const descInp = d.querySelector('textarea');
        if (titleInp && clean(titleInp.value)) captured.title = clean(titleInp.value);
        if (descInp && clean(descInp.value)) captured.description = clean(descInp.value);
      }

      // Capture Users criteria cards (including Groups) on Step 4.
      const onUsers = prevTag === 'et-users-next' || step === 4 ||
        Array.from(d.querySelectorAll('h2')).some(h => /\bUsers?\b/i.test(clean(h.textContent)));
      if (step > 1 && onUsers && captured && !captured.usersRead) {
        progress('Reading draft Users');
        captured.userItems = await readWizardItems(ctx, 'Users', stop, progress);
        captured.usersRead = true;
      }

      progress('Advancing draft (step ' + step + ' of 4)');
      nextBtn.click();
      const moved = await waitFor(ctx, doc => {
        if (doc.readyState !== 'complete') return false;
        if (isConfirmStep(doc)) return true;
        const cur = wizardNextBtn(doc);
        if (!cur) return false;
        const curTag = cur.getAttribute('data-tag') || '';
        return (prevTag && curTag && curTag !== prevTag) || cur !== nextBtn;
      }, 20000, stop);
      if (!moved) return false;
      await sleep(400);
    }
    return isConfirmStep(ctx.doc());
  }

  async function readDraftAssignment(ctx, stop, progress, listed) {
    const a = {
      title: (listed && listed.title) || '',
      id: (listed && listed.assignmentID) || '',
      status: 'Draft',
      description: '',
      createdDate: (listed && listed.createdDate) || '',
      createdBy: (listed && listed.createdBy) || '',
      facts: [],
      progress: [],
      trainingList: [],
      settings: null,
      url: ctx.url,
      sections: {},
      warnings: []
    };
    const captured = { setupItems: [], userItems: [], title: '', description: '', usersRead: false };
    const reached = await advanceToConfirm(ctx, stop, progress, captured);
    if (!reached) {
      const d = ctx.doc();
      const btns = Array.from(d.querySelectorAll('a.cso-btn, a[ct="Button"], button'))
        .map(b => clean(b.textContent) + (b.getAttribute('data-tag') ? '[' + b.getAttribute('data-tag') + ']' : ''))
        .filter(Boolean).slice(0, 8).join(', ');
      const checkedType = d.querySelector('input[name="enrollmentType"]:checked');
      if (checkedType) a.facts.push({ label: 'Type', value: clean(checkedType.getAttribute('aria-label')) });
      a.warnings.push('Could not reach the Confirm step for this draft (buttons seen: ' + (btns || 'none') + ').');
      return a;
    }
    for (const s of CONFIRM_SECTIONS) {
      progress(s.title);
      const r = await readConfirmSection(ctx, s, stop, progress);
      if (!r.missing) a.sections[s.key] = r;
    }
    if ((!a.title || a.title === 'Create Assignment') && captured.title) a.title = captured.title;
    if (!a.description && captured.description) a.description = captured.description;

    // Move Confirm's "1 | Training" and "144 | Users" summary counts into header facts,
    // and attach the actual training and user/group cards captured from Setup and Users.
    const popCount = (sec, word) => {
      if (!sec || !sec.fields) return '';
      const idx = sec.fields.findIndex(f => /^[\d,]+$/.test(clean(f.label)) && new RegExp('^' + word + 's?$', 'i').test(clean(f.value)));
      return idx < 0 ? '' : sec.fields.splice(idx, 1)[0].label;
    };
    const setup = a.sections.setup || (a.sections.setup = { fields: [], items: [], notes: [] });
    const trainingCount = popCount(setup, 'Training');
    if (captured.setupItems.length) setup.items = captured.setupItems;
    if (trainingCount || setup.items.length) a.facts.push({ label: 'Training', value: trainingCount || String(setup.items.length) });

    const users = a.sections.users || (a.sections.users = { fields: [], items: [], notes: [] });
    const usersCount = popCount(users, 'User');
    if (captured.userItems.length) users.items = captured.userItems;
    if (usersCount) a.facts.push({ label: 'Assigned Users', value: usersCount });

    const opts = a.sections.options;
    if (opts && opts.fields) {
      const typeF = opts.fields.find(f => f.label.toLowerCase() === 'type');
      if (typeF && typeF.value) a.facts.push({ label: 'Type', value: typeF.value });
    }
    const sched = a.sections.schedule;
    if (sched && sched.fields) {
      const rec = sched.fields.find(f => f.label.toLowerCase() === 'recurrence');
      if (rec && rec.value) a.facts.push({ label: 'Recurrence', value: rec.value });
    }
    a.warnings.push('Draft assignment: not yet submitted.');
    return a;
  }

  // ---------------------------------------------------------------- Import assignment (as draft)

  const DETAIL_NEW_URL = '/phnx/driver.aspx?routename=Learning/EnrollTraining/EnrollTrainingDetail';

  function isCornerstoneBusy(d) {
    const w = d && d.querySelector('.modal_wait');
    if (!w) return false;
    const cs = d.defaultView && d.defaultView.getComputedStyle(w);
    return !!(cs && cs.display !== 'none' && cs.visibility !== 'hidden');
  }

  // Wait for Cornerstone's "Please Wait" overlay (.modal_wait) to finish after an autopostback.
  async function waitIdle(ctx, stop, ms) {
    await sleep(250);
    await waitFor(ctx, d => d.readyState === 'complete' && !isCornerstoneBusy(d), ms || 30000, stop);
    await sleep(300);
  }

  function setInputVal(inp, val) {
    if (!inp) return;
    const doc = inp.ownerDocument;
    const win = doc.defaultView || window;
    if (win.jQuery) {
      try {
        win.jQuery(inp).trigger('focus').val(val).trigger('input').trigger('keyup').trigger('change').trigger('blur');
      } catch (e) { /* fallback below */ }
    } else {
      const proto = inp.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      inp.focus();
      if (setter && setter.set) setter.set.call(inp, val);
      else inp.value = val;
      inp.dispatchEvent(new win.Event('input', { bubbles: true }));
      inp.dispatchEvent(new win.Event('change', { bubbles: true }));
      inp.dispatchEvent(new win.Event('blur', { bubbles: true }));
    }
    const buf = win.pageHandler && win.pageHandler.ChangeBuffer;
    if (buf && typeof buf.add === 'function') {
      const div5 = inp.closest('div5[id]');
      const ctlId = (div5 && div5.id) || (inp.id ? inp.id.replace(/(_508|_inp)$/, '') : '');
      const hasIt = Array.isArray(buf.items) && buf.items.some(x => x && x.id === ctlId && x.value === val);
      if (ctlId && !hasIt) {
        try { buf.add(ctlId, 'V', val, false); } catch (e) { /* ignore */ }
      }
    }
  }

  async function clickNextWizardStep(ctx, stop, progress, stepLabel, targetTest) {
    const d = ctx.doc();
    const nextBtn = wizardNextBtn(d);
    if (!nextBtn) throw new Error('Could not find the Next button on ' + stepLabel + '.');
    progress('Moving past ' + stepLabel + '…');
    nextBtn.click();
    const moved = await waitFor(ctx, doc => {
      if (doc.readyState !== 'complete') return false;
      if (isCornerstoneBusy(doc)) return false;
      return targetTest(doc);
    }, 25000, stop);
    if (!moved) throw new Error('Cornerstone did not advance past ' + stepLabel + ' (a required field may be missing).');
    await sleep(400);
  }

  function openFlyoutEl(doc) {
    return doc && doc.querySelector('.cr-flyout-wrapper.open .cr-flyout.active, .cr-flyout.active');
  }

  async function selectTrainingInWizard(ctx, items, stop, progress, log) {
    if (!items || !items.length) return;
    const d = ctx.doc();
    const openBtn = Array.from(d.querySelectorAll('a[ct="Button"], button.cso-btn, a.cso-btn'))
      .find(b => /^(Select|Add) Training$/i.test(clean(b.textContent) || clean(b.getAttribute('title'))));
    if (!openBtn) {
      log.todo.push('Add training by hand (could not find the Select/Add Training button): ' + items.map(i => i.title).join(', '));
      return;
    }
    openBtn.click();
    const fly = await waitFor(ctx, doc => openFlyoutEl(doc), 15000, stop);
    if (!fly) {
      log.todo.push('Add training by hand (the Training picker did not open): ' + items.map(i => i.title).join(', '));
      return;
    }
    await waitIdle(ctx, stop);

    const norm = s => clean(s).toLowerCase();
    const loIdOf = url => ((String(url || '').match(/[?&]loId=([^&]+)/i) || [])[1] || '').toLowerCase();
    let picked = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.title) continue;
      const wantId = loIdOf(it.link);
      progress('Searching training ' + (i + 1) + ' of ' + items.length + ': ' + it.title);
      const findTrSearch = doc => {
        const b = openFlyoutEl(doc);
        if (!b) return { inp: null, go: null };
        const inp = b.querySelector('input[data-tag="et-training-searchbox"], input[ct="SearchBox"], input[data-tag*="Search" i], .cso-input-outer.search input');
        const go = b.querySelector('[data-tag="searchbox-icon-et-training-searchbox"], a.c-srch-lnk, [data-tag*="searchbox-icon" i]');
        return { inp, go };
      };
      await waitFor(ctx, doc => !isCornerstoneBusy(doc) && !!findTrSearch(doc).inp, 15000, stop);
      const { inp, go } = findTrSearch(ctx.doc());
      if (!inp) {
        log.todo.push('Add training by hand (search box not recognized): ' + it.title);
        continue;
      }
      setInputVal(inp, it.title);
      await sleep(200);
      const win = inp.ownerDocument.defaultView || window;
      if (go) {
        if (win.jQuery) win.jQuery(go).trigger('click');
        else go.click();
      } else {
        if (win.jQuery) win.jQuery(inp).trigger(win.jQuery.Event('keypress', { which: 13, keyCode: 13 }));
        else inp.dispatchEvent(new win.KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      }
      await sleep(600);
      await waitIdle(ctx, stop, 20000);
      await waitFor(ctx, doc => {
        const b = openFlyoutEl(doc);
        if (!b || isCornerstoneBusy(doc)) return false;
        const txt = norm(b.textContent);
        return txt.includes(norm(it.title)) || /no (results|training|records) found/i.test(txt);
      }, 15000, stop);




      const curBox = openFlyoutEl(ctx.doc());
      const cbs = curBox ? Array.from(curBox.querySelectorAll('input[type="checkbox"]'))
        .filter(cb => !cb.disabled && !cb.closest('.cso-dropdown-cont, .csod-dropdown-cont')) : [];
      const rowOf = cb => cb.closest('li, tr, .c-bdr-solid') || cb.parentElement;
      const rows = cbs.map(cb => ({ cb, row: rowOf(cb) })).filter(x => x.row);

      let hit = null;
      if (wantId) {
        hit = rows.find(x => Array.from(x.row.querySelectorAll('a[href]')).some(a => loIdOf(a.href) === wantId)) || null;
      }
      if (!hit) {
        const titleHits = rows.filter(x => {
          const aria = clean(x.cb.getAttribute('aria-label') || '');
          const nameEl = x.row.querySelector('[data-tag*="Title" i], [data-tag*="Name" i], a.clsHyperlink, .cso-text-large, .cso-text-bold');
          const t = nameEl ? clean(nameEl.textContent) : '';
          return norm(aria) === norm(it.title) || norm(t) === norm(it.title) || norm(x.row.textContent).includes(norm(it.title));
        });
        hit = titleHits.length === 1 ? titleHits[0]
          : (titleHits.find(x => it.type && norm(x.row.textContent).includes(norm(it.type))) || titleHits[0] || null);
      }
      if (!hit) {
        const sample = rows.slice(0, 3).map(x => clean(x.cb.getAttribute('aria-label') || x.row.textContent).slice(0, 35)).join(' | ');
        log.todo.push('Add training by hand (not found; ' + rows.length + ' checkbox(es): ' + sample + '): ' + it.title);
        continue;
      }

      if (!hit.cb.checked) {
        hit.cb.click();
        await sleep(500);
        await waitIdle(ctx, stop, 20000);
      }
      picked++;
      log.done.push('Training: ' + it.title);
    }

    const finalBox = openFlyoutEl(ctx.doc());
    const selBtn = finalBox && Array.from(finalBox.querySelectorAll('a[ct="Button"], button.cso-btn, a.cso-btn'))
      .find(b => /^(Select|Add|Done)$/i.test(clean(b.textContent) || clean(b.getAttribute('title'))));
    const cancelLink = finalBox && Array.from(finalBox.querySelectorAll('a.cso-hyper-link')).find(a => /^Cancel$/i.test(clean(a.textContent)));
    if (picked && selBtn) {
      selBtn.click();
      await waitFor(ctx, doc => !openFlyoutEl(doc), 15000, stop);
      await waitFor(ctx, doc => {
        if (isCornerstoneBusy(doc)) return false;
        const root = doc.querySelector('.cr-page-content, .csod-page-container') || doc.body;
        return Array.from(root.querySelectorAll('.c-bdr-solid a.clsHyperlink, .c-bdr-solid span.cso-text-large.cso-text-bold'))
          .some(el => !el.closest('.cr-flyout-wrapper'));
      }, 15000, stop);
      await waitIdle(ctx, stop);
    } else if (cancelLink) {

      cancelLink.click();
      await waitFor(ctx, doc => !openFlyoutEl(doc), 10000, stop);
    }
  }


  function parseUserCriterion(it) {
    const rawType = clean(it.type || fieldVal(it.fields, 'Type'));
    const ref = clean(fieldVal(it.fields, 'ID'));
    const username = clean(fieldVal(it.fields, 'Username'));
    let name = clean(it.title || '');
    let ouType = rawType;
    const m = name.match(/^All users in ([^:]+):\s*(.+)$/i);
    if (m) {
      if (!ouType) ouType = clean(m[1]);
      name = clean(m[2]);
    }
    if (/^user$/i.test(ouType)) ouType = 'Users';
    return {
      ouType: ouType || 'Group',
      name,
      ref: ref && ref !== 'N/A' ? ref : '',
      username: username && username !== 'N/A' ? username : ''
    };
  }

  async function selectUsersInWizard(ctx, items, stop, progress, log) {
    if (!items || !items.length) return;
    const d = ctx.doc();
    const openBtn = d.querySelector('a[title="Select Users"]') ||
      Array.from(d.querySelectorAll('a[ct="Button"], button.cso-btn')).find(b => /^Select Users$/i.test(clean(b.textContent)));
    if (!openBtn) {
      log.todo.push('Add user criteria by hand (could not find Select Users button).');
      return;
    }
    openBtn.click();
    const fly = await waitFor(ctx, doc => openFlyoutEl(doc) && tag(doc, 'OUTypeDropdown'), 15000, stop);
    if (!fly) {
      log.todo.push('Add user criteria by hand (Select Users picker did not open).');
      return;
    }
    await waitIdle(ctx, stop);

    const parsed = items.map(parseUserCriterion);
    const byType = new Map();
    parsed.forEach(c => {
      if (!byType.has(c.ouType)) byType.set(c.ouType, []);
      byType.get(c.ouType).push(c);
    });

    let picked = 0;
    const norm = s => clean(s).toLowerCase();
    const findSearch = (doc, isUsers) => {
      const b = openFlyoutEl(doc);
      if (!b) return { inp: null, go: null };
      if (isUsers) {
        const uInp = b.querySelector('[data-tag="SearchByNameSearchbox"]');
        const uGo = b.querySelector('[data-tag="searchbox-icon-SearchByNameSearchbox"]');
        if (uInp) return { inp: uInp, go: uGo };
      }
      const inp = b.querySelector('[data-tag="SearchByTitleSearchBox"], [data-tag="SearchByNameSearchbox"], input[ct="SearchBox"], input[data-tag*="Search" i], .cso-input-outer.search input, .search input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
      const go = b.querySelector('[data-tag="searchbox-icon-SearchByTitleSearchBox"], [data-tag="searchbox-icon-SearchByNameSearchbox"], a.c-srch-lnk, [data-tag*="searchbox-icon" i], button[aria-label*="Search" i]');
      return { inp, go };
    };

    const rowCheckbox = row => row.querySelector('[data-tag="SelectItemCheckbox"], input[type="checkbox"]');
    const getRows = doc => {
      const b = openFlyoutEl(doc);
      if (!b) return [];
      const ouRows = Array.from(b.querySelectorAll('ul li')).filter(li => li.querySelector('[data-tag="SelectItemCheckbox"]'));
      if (ouRows.length) return ouRows;
      return Array.from(b.querySelectorAll('input[type="checkbox"]'))
        .filter(cb => !cb.disabled && !cb.closest('.cso-dropdown-cont, .csod-dropdown-cont'))
        .map(cb => cb.closest('li, tr, .c-bdr-solid') || cb.parentElement)
        .filter((row, idx, arr) => row && arr.indexOf(row) === idx);
    };
    const rowName = row => {
      const el = row.querySelector('[data-tag="OrgUnitName"], [data-tag*="Name" i], .cso-text-large, .cso-text-bold');
      if (el) return clean(el.textContent);
      const cb = rowCheckbox(row);
      return clean((cb && cb.getAttribute('aria-label')) || row.textContent);
    };
    const matchRow = (rows, c) => {
      if (c.username) {
        const byUser = rows.find(r => norm(r.textContent).includes(norm(c.username)));
        if (byUser) return byUser;
      }
      if (c.ref) {
        const byId = rows.find(r => {
          const idEl = r.querySelector('[data-tag="OuIdValue"]');
          return idEl ? norm(idEl.textContent) === norm(c.ref) : norm(r.textContent).includes(norm(c.ref));
        });
        if (byId) return byId;
      }
      const byName = rows.filter(r => norm(rowName(r)) === norm(c.name));
      if (byName.length === 1) return byName[0];
      const byText = rows.filter(r => norm(r.textContent).includes(norm(c.name)));
      return byText.length === 1 ? byText[0] : null;
    };

    for (const [ouType, list] of byType) {
      const ddlBtn = tag(ctx.doc(), 'dropdownlist-OUTypeDropdown');
      const ddlMenu = tag(ctx.doc(), 'dropdownlist-items-outer-OUTypeDropdown');
      const curType = ddlBtn ? clean(ddlBtn.textContent) : '';
      if (norm(curType) !== norm(ouType)) {
        const opt = ddlMenu && Array.from(ddlMenu.querySelectorAll('a[role="option"]'))
          .find(a => norm(a.getAttribute('title') || a.textContent) === norm(ouType));
        if (!opt) {
          list.forEach(c => log.todo.push('Add user criterion by hand (type "' + ouType + '" not in picker): ' + c.name));
          continue;
        }
        if (ddlBtn) ddlBtn.click();
        await sleep(200);
        opt.click();
        await sleep(600);
        await waitIdle(ctx, stop);
        const isUsers = norm(ouType) === 'users';
        await waitFor(ctx, doc => {
          if (isCornerstoneBusy(doc)) return false;
          const b = tag(doc, 'dropdownlist-OUTypeDropdown');
          return b && norm(b.textContent) === norm(ouType) && !!findSearch(doc, isUsers).inp;
        }, 12000, stop);
        await sleep(300);
      }

      const isUsers = norm(ouType) === 'users';
      for (const c of list) {
        progress('Searching ' + ouType + ': ' + c.name);
        await waitFor(ctx, doc => !isCornerstoneBusy(doc) && !!findSearch(doc, isUsers).inp, 10000, stop);
        const { inp, go } = findSearch(ctx.doc(), isUsers);
        if (!inp) {
          log.todo.push('Add ' + ouType + ' by hand (search box missing): ' + c.name);
          continue;
        }
        const prevSig = getRows(ctx.doc()).map(rowName).join('|');
        setInputVal(inp, c.name);
        await sleep(150);
        const win = inp.ownerDocument.defaultView || window;
        if (go) {
          if (win.jQuery) win.jQuery(go).trigger('click');
          else go.click();
        } else {
          if (win.jQuery) win.jQuery(inp).trigger(win.jQuery.Event('keypress', { which: 13, keyCode: 13 }));
          else inp.dispatchEvent(new win.KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        }
        await sleep(600);
        await waitIdle(ctx, stop);
        await waitFor(ctx, doc => {
          if (isCornerstoneBusy(doc)) return false;
          const r = getRows(doc);
          if (matchRow(r, c)) return true;
          const sig = r.map(rowName).join('|');
          return sig !== prevSig && r.length > 0;
        }, 15000, stop);

        const rows = getRows(ctx.doc());
        const hit = matchRow(rows, c);
        if (!hit) {
          const sample = rows.slice(0, 2).map(rowName).filter(Boolean).join(' | ');
          log.todo.push('Add ' + ouType + ' by hand (not found or ambiguous; ' + rows.length + ' row(s)' +
            (sample ? ': ' + sample : '') + '): ' + c.name + (c.ref ? ' [' + c.ref + ']' : ''));
          continue;
        }
        const cb = rowCheckbox(hit);
        if (cb && !cb.checked) {
          cb.click();
          await sleep(400);
          await waitIdle(ctx, stop);
        }
        picked++;
        log.done.push(ouType + ': ' + c.name);
      }
    }


    const step4CardTitles = doc => {
      const root = doc.querySelector('.cr-page-content, .csod-page-container') || doc.body;
      return Array.from(root.querySelectorAll('.c-bdr-solid a.clsHyperlink.cso-text-large, .c-bdr-solid span.cso-text-large.cso-text-bold'))
        .filter(el => !el.closest('.cr-flyout-wrapper'))
        .map(el => clean(el.textContent))
        .filter(t => t && !/^(Select Users|Upload Users)$/i.test(t));
    };

    const finalBox = openFlyoutEl(ctx.doc());
    const selBtn = finalBox && (finalBox.querySelector('a[title="Select"]') ||
      Array.from(finalBox.querySelectorAll('a[ct="Button"], button.cso-btn, a.cso-btn')).find(b => /^Select$/i.test(clean(b.textContent))));
    const cancelLink = finalBox && Array.from(finalBox.querySelectorAll('a.cso-hyper-link')).find(a => /^Cancel$/i.test(clean(a.textContent)));
    if (picked && selBtn) {
      const beforeCards = step4CardTitles(ctx.doc()).length;
      selBtn.click();
      await waitFor(ctx, doc => !openFlyoutEl(doc), 15000, stop);
      const addedOnPage = await waitFor(ctx, doc => !isCornerstoneBusy(doc) && step4CardTitles(doc).length > beforeCards, 12000, stop);
      await waitIdle(ctx, stop);
      await sleep(600);
      if (!addedOnPage) {
        log.todo.push('Verify user criteria in the draft (selected in picker, but no user/group card appeared on Step 4 before Save Draft).');
      }
    } else if (cancelLink) {
      cancelLink.click();
      await waitFor(ctx, doc => !openFlyoutEl(doc), 10000, stop);
    }
  }


    async function setDueDateInWizard(ctx, due, stop, log) {
    const raw = clean(due);
    if (!raw || /^no due date$/i.test(raw)) return;

    const m = raw.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/);
    if (!m) {
      log.todo.push('Set Due Date in the draft (source: ' + raw + ').');
      return;
    }

    const dateStr = m[1];
    const parts = dateStr.split('/').map(Number);
    const parsed = new Date(parts[2], parts[0] - 1, parts[1]);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (!isNaN(parsed.getTime()) && parsed < today) {
      log.todo.push('Set a future Due Date in the draft (source date ' + dateStr + ' is in the past).');
      return;
    }

    const d = ctx.doc();
    const specRadio = Array.from(d.querySelectorAll('input[name="trainingDueTypeRadioGroup"]'))
      .find(r => /^specific date$/i.test(clean(r.getAttribute('aria-label'))));
    if (!specRadio) {
      log.todo.push('Set Due Date in the draft (could not find Specific date option; source: ' + raw + ').');
      return;
    }

    const findDateInput = doc => {
      const root = doc.querySelector('.cr-page-content, .csod-page-container') || doc.body;
      const radios = Array.from(root.querySelectorAll('input[name="trainingDueTypeRadioGroup"]'));
      const anchor = radios[radios.length - 1] || null;
      const vis = el => {
        if (!el || el.getClientRects().length === 0) return false;
        const cs = doc.defaultView && doc.defaultView.getComputedStyle(el);
        return !!(cs && cs.display !== 'none' && cs.visibility !== 'hidden');
      };
      const pickers = Array.from(root.querySelectorAll('input[rel="cso-datepicker"]')).filter(vis);
      if (anchor) {
        const afterAnchor = pickers.find(p => after(p, anchor));
        if (afterAnchor) return afterAnchor;
      }
      return pickers[pickers.length - 1] || null;
    };

    if (!specRadio.checked) {
      specRadio.click();
      await sleep(500);
      await waitIdle(ctx, stop);
    }

    const dateInp = await waitFor(ctx, doc => !isCornerstoneBusy(doc) && findDateInput(doc), 10000, stop);
    if (!dateInp) {
      log.todo.push('Set Due Date in the draft (date box did not appear; source: ' + dateStr + ').');
      return;
    }

    setInputVal(dateInp, dateStr);
    await sleep(300);
    log.done.push('Due Date: ' + dateStr);
  }


  // ----- Options step: prerequisites and email settings
  //
  // The export reads Options as label / value pairs, for example
  //   Enforce Prerequisites: No
  //   Email Settings: Training Specific Emails
  //   Send Assign Training emails: On, Send Register Training emails: Off
  //   (group "Curricula with Auto-Registration") Send Register Training emails: Off
  // The Options page draws the same choices as an "emailSettings" radio group and check
  // boxes named by their aria-label. "Send Register Training emails" appears twice: once
  // under Training Specific Emails and once under Curricula with Auto-Registration, so the
  // heading tells them apart. Every box posts back when clicked, so each is looked up again
  // after the one before it, and checked again after it is clicked.
  const onOff = v => {
    const t = clean(v).toLowerCase();
    return /^(on|yes|true|checked|enabled)$/.test(t) ? true : /^(off|no|false|unchecked|disabled)$/.test(t) ? false : null;
  };
  function optionValue(list, label, group) {
    const want = label.toLowerCase();
    const f = (list || []).find(x => clean(x.label).toLowerCase() === want &&
      (group === undefined ? !clean(x.group) || clean(x.group).toLowerCase() === want : clean(x.group).toLowerCase() === group.toLowerCase()));
    return f ? f.value : '';
  }
  const optionsRoot = d => d.querySelector('.cr-page-content, .csod-page-container') || d.body;
  const curriculaHeading = d => Array.from(optionsRoot(d).querySelectorAll('span, h2, h3, h4'))
    .find(s => /^Curricula with Auto-Registration$/i.test(clean(s.textContent)) && !s.querySelector('span')) || null;
  // where: 'main' (before the Curricula heading) or 'curricula' (after it).
  function optionCheckbox(d, re, where) {
    const head = curriculaHeading(d);
    return Array.from(optionsRoot(d).querySelectorAll('input[type="checkbox"]'))
      .filter(cb => !cb.closest('.cr-flyout-wrapper, .csod-la-bar, .csod-la-ov'))
      .find(cb => re.test(clean(cb.getAttribute('aria-label'))) &&
        (where === 'curricula' ? !!head && after(cb, head) : !(head && after(cb, head)))) || null;
  }
  async function setOptionCheckbox(ctx, stop, log, label, re, where, want) {
    if (want == null) return;
    const shown = label + ': ' + (want ? 'On' : 'Off');
    const cb = optionCheckbox(ctx.doc(), re, where);
    if (!cb) { log.todo.push('Set ' + shown + ' by hand (the option was not on the Options page).'); return; }
    if (cb.disabled) { if (!!cb.checked !== want) log.todo.push('Set ' + shown + ' by hand (the option is locked).'); return; }
    if (!!cb.checked !== want) {
      cb.click();
      await waitIdle(ctx, stop);
    }
    const now = optionCheckbox(ctx.doc(), re, where);
    if (now && !!now.checked === want) log.done.push(shown);
    else log.todo.push('Check ' + shown + ' in the draft (it did not change when clicked).');
  }
  async function setEmailOptions(ctx, optFields, stop, log) {
    await setOptionCheckbox(ctx, stop, log, 'Enforce Prerequisites', /^Enforce prerequisites\b/i, 'main',
      onOff(optionValue(optFields, 'Enforce Prerequisites')));
    const emails = clean(optionValue(optFields, 'Email Settings') || optionValue(optFields, 'Emails'));
    if (emails) {
      const radio = Array.from(optionsRoot(ctx.doc()).querySelectorAll('input[name="emailSettings"]'))
        .find(r => clean(r.getAttribute('aria-label')).toLowerCase() === emails.toLowerCase());
      if (!radio) {
        log.todo.push('Set Email Settings by hand: ' + emails + '.');
      } else {
        if (!radio.checked) { radio.click(); await waitIdle(ctx, stop); }
        log.done.push('Email Settings: ' + emails);
        if (/^custom emails$/i.test(emails)) log.todo.push('Set up the custom emails in the draft with Set Custom Emails (their text is not in the export).');
        else if (/^ad-hoc email$/i.test(emails)) log.todo.push('Write the ad-hoc email in the draft with Set Ad-Hoc Email (its text is not in the export).');
      }
      if (/^training specific emails$/i.test(emails)) {
        await setOptionCheckbox(ctx, stop, log, 'Send Assign Training emails', /^Send Assign Training emails$/i, 'main',
          onOff(optionValue(optFields, 'Send Assign Training emails')));
        await setOptionCheckbox(ctx, stop, log, 'Send Register Training emails', /^Send Register Training emails$/i, 'main',
          onOff(optionValue(optFields, 'Send Register Training emails')));
      }
    }
    const curReg = optionValue(optFields, 'Send Register Training emails', 'Curricula with Auto-Registration');
    if (curReg) {
      await setOptionCheckbox(ctx, stop, log, 'Curricula with Auto-Registration › Send Register Training emails',
        /^Send Register Training emails$/i, 'curricula', onOff(curReg));
    }
  }

  async function importAssignmentDraft(a, newTitle, stop, progress) {
    const log = { done: [], todo: [] };
    progress('Opening blank Create Assignment page…');
    const ctx = await openFrame(location.origin + DETAIL_NEW_URL, stop, d => isDetailPage(d) && d.readyState === 'complete', 'Create Assignment');
    try {
      // ----- Step 1: Setup
      progress('Filling Setup…');
      const d1 = ctx.doc();
      const srcType = factOf(a, 'Type') || fieldVal(a.sections && a.sections.options && a.sections.options.fields, 'Type');
      const isDynamic = /dynamic/i.test(srcType);
      if (isDynamic) {
        const dyn = Array.from(d1.querySelectorAll('input[name="enrollmentType"]'))
          .find(r => /dynamic/i.test(r.getAttribute('aria-label') || ''));
        if (dyn && !dyn.checked) { dyn.click(); await waitIdle(ctx, stop); }
        log.todo.push('Dynamic assignment: verify recurrence, processing frequency and removal/re-assignment settings in the draft.');
      }
      const setupItems = (a.sections && a.sections.setup && a.sections.setup.items) || [];
      await selectTrainingInWizard(ctx, setupItems, stop, progress, log);

      await sleep(700);
      await waitIdle(ctx, stop);
      const d1b = ctx.doc();
      const root1 = d1b.querySelector('.cr-page-content, .csod-page-container') || d1b.body;
      const inStep1 = el => !!(el && !el.closest('.cr-flyout-wrapper, .cso-dropdown-cont, .csod-dropdown-cont') && el.getClientRects().length > 0);
      const labelFor = re => {
        const lab = Array.from(root1.querySelectorAll('label[for]')).find(l => inStep1(l) && re.test(clean(l.textContent)));
        const target = lab ? d1b.getElementById(lab.htmlFor) : null;
        return inStep1(target) ? target : null;
      };
      const visTexts = Array.from(root1.querySelectorAll('input[type="text"], input:not([type])'))
        .filter(i => inStep1(i) && i.getAttribute('ct') !== 'SearchBox' && !i.closest('.search'));
      const titleInp = d1b.querySelector('input[aria-label="Assignment Title"]') ||
        labelFor(/assignment title/i) || labelFor(/^title\b/i) ||
        visTexts.find(i => /title/i.test((i.getAttribute('aria-label') || '') + ' ' + (i.getAttribute('placeholder') || ''))) ||
        visTexts[0] || null;
      if (titleInp) {
        setInputVal(titleInp, newTitle);
        log.done.push('Title: ' + newTitle);
      } else {
        log.todo.push('Set Assignment Title by hand: ' + newTitle);
      }

      if (a.description) {
        const descInp = labelFor(/description/i) || Array.from(root1.querySelectorAll('textarea')).find(inStep1) || null;
        if (descInp) { setInputVal(descInp, a.description); log.done.push('Description set'); }
        else log.todo.push('Set Description by hand.');
      }
      await sleep(300);

      // Verify Title is still in Cornerstone's ChangeBuffer right before clicking Next.
      const ph1 = d1b.defaultView && d1b.defaultView.pageHandler;
      const buf = ph1 && ph1.ChangeBuffer;
      if (titleInp && buf && typeof buf.add === 'function') {
        const div5 = titleInp.closest('div5[id]');
        const tId = (div5 && div5.id) || (titleInp.id ? titleInp.id.replace(/_508$/, '') : '');
        const hasTitle = Array.isArray(buf.items) && buf.items.some(x => x && x.id === tId);
        if (tId && !hasTitle) buf.add(tId, 'V', newTitle, false);
      }
      await clickNextWizardStep(ctx, stop, progress, 'Setup',
        doc => !!(doc.querySelector('input[name="transcriptStatus"]') || tag(doc, 'et-options-next')));



      // ----- Step 2: Options
      progress('Filling Options…');
      const d2 = ctx.doc();
      const optFields = (a.sections && a.sections.options && a.sections.options.fields) || [];
      const wf = fieldVal(optFields, 'Training Assignment Workflow') || fieldVal(optFields, 'Assignment Type');
      if (wf) {
        const radio = Array.from(d2.querySelectorAll('input[name="transcriptStatus"]'))
          .find(r => clean(r.getAttribute('aria-label')).toLowerCase() === wf.toLowerCase());
        if (radio) {
          if (!radio.checked) { radio.click(); await waitIdle(ctx, stop); }
          log.done.push('Workflow: ' + wf);
        } else {
          log.todo.push('Set Training Assignment Workflow by hand: ' + wf);
        }
      }
      await setEmailOptions(ctx, optFields, stop, log);
      await clickNextWizardStep(ctx, stop, progress, 'Options',
      doc => !!(doc.querySelector('input[name^="ProcessingSchedule"]') || tag(doc, 'et-schedule-next')));


      // ----- Step 3: Schedule
      progress('Filling Schedule…');
      const schedFields = (a.sections && a.sections.schedule && a.sections.schedule.fields) || [];
      const due = fieldVal(schedFields, 'Due Date') || fieldVal(schedFields, 'Training Due Date');
      const start = fieldVal(schedFields, 'Training Start Date');
      if (start) log.todo.push('Verify Training Start Date in the draft (source: ' + start + ').');
      await setDueDateInWizard(ctx, due, stop, log);
      await clickNextWizardStep(ctx, stop, progress, 'Schedule',
        doc => !!(doc.querySelector('a[title="Select Users"]') || tag(doc, 'et-users-next')));


      // ----- Step 4: Users
      progress('Filling Users…');
          const userItems = ((a.sections && a.sections.users && a.sections.users.items) || [])
      .filter(it => it.title && !/^(Select Users|Upload Users)$/i.test(clean(it.title)));
      await selectUsersInWizard(ctx, userItems, stop, progress, log);

      const userFields = (a.sections && a.sections.users && a.sections.users.fields) || [];
      const newOcc = fieldVal(userFields, 'Assign New Occurrence');
      if (/^(yes|on|true)$/i.test(newOcc)) {
        const occCb = ctx.doc().querySelector('input[aria-label="Enable Assign New Occurrence"]');
        if (occCb && !occCb.checked) { occCb.click(); await waitIdle(ctx, stop); log.done.push('Assign New Occurrence: On'); }
      }

      // ----- Save Draft (never Submit)
      progress('Saving Draft…');
      const saveDraft = Array.from(ctx.doc().querySelectorAll('a.cso-hyper-link, a[ct="Button"], button'))
        .find(el => /^Save Draft$/i.test(clean(el.textContent)));
      if (!saveDraft) throw new Error('Could not find the Save Draft button.');
      saveDraft.click();
      await waitIdle(ctx, stop, 30000);
      await sleep(1000);
      return log;
    } catch (e) {
      if (e.cancelled) throw e;
      const d = ctx.doc();
      const vis = x => {
        if (!x || x.getClientRects().length === 0) return false;
        const cs = d.defaultView && d.defaultView.getComputedStyle(x);
        return !!(cs && cs.display !== 'none' && cs.visibility !== 'hidden');
      };
      const errs = d ? Array.from(d.querySelectorAll('[role="alert"], .cso-error, .c-err, .text-danger, .c-color-red'))
        .filter(vis).map(x => clean(x.textContent)).filter(Boolean).slice(0, 4) : [];
      const curNext = d && wizardNextBtn(d);
      const stepTag = curNext ? (curNext.getAttribute('data-tag') || clean(curNext.textContent)) : 'none';
      const details = [
        e.message || String(e),
        'Current step button: ' + stepTag,
        errs.length ? 'Visible errors: ' + errs.join(' | ') : 'Visible errors: none',
        log.done.length ? 'Done: ' + log.done.join('; ') : '',
        log.todo.length ? 'Skipped: ' + log.todo.join('; ') : ''
      ].filter(Boolean).join('\n');
      throw new Error(details);
    } finally {
      ctx.close();
    }

  }

  async function importAssignmentDialog() {
    let file;
    try { file = await pickJsonFile(); } catch (e) {
      dialog('Could not use that file', [el('p', { textContent: e.message })], [{ text: 'Close' }]);
      return;
    }
    const d = file.data;
    if (!d || d.format !== FORMAT || !Array.isArray(d.assignments) || !d.assignments.length) {
      dialog('Could not use that file', [el('p', { textContent: 'Choose a JSON file saved by "Export assignment details".' })], [{ text: 'Close' }]);
      return;
    }
    const list = d.assignments;
    const sel = el('select', { style: 'width:100%;padding:4px' });
    list.forEach((a, i) => sel.append(el('option', { value: String(i), textContent: (a.title || 'Untitled') + (a.id ? ' [' + a.id + ']' : '') })));
    const title = el('input', { type: 'text', maxLength: 200, style: 'width:100%;padding:4px' });
    const summary = el('div', { className: 'small', style: 'color:#525252;margin-top:4px' });
    const warn = el('div', { className: 'csod-la-warn', style: 'display:none' });
    const fill = () => {
      const a = list[+sel.value];
      title.value = ((a.title || 'Imported Assignment') + ' (copy)').slice(0, 200);
      const tCount = ((a.sections && a.sections.setup && a.sections.setup.items) || []).length;
      const uCount = ((a.sections && a.sections.users && a.sections.users.items) || []).length;
      const type = factOf(a, 'Type') || 'Standard';
      summary.textContent = 'Type: ' + type + ' · ' + tCount + ' training item' + (tCount === 1 ? '' : 's') + ' · ' + uCount + ' user criteri' + (uCount === 1 ? 'on' : 'a') + '.';
      warn.style.display = 'none';
    };
    sel.addEventListener('change', fill);
    fill();
    const row = (label, input) => el('label', { style: 'display:block' }, el('b', { textContent: label }), input);
    dialog('Import assignment as draft', [
      el('p', { textContent: 'From "' + file.name + '". The script opens Create Assignment in the background, fills Setup, Options, Schedule and Users, and clicks Save Draft. It never submits the assignment.' }),
      list.length > 1 ? row('Assignment (' + list.length + ' in this file)', sel) : null,
      summary,
      row('New Assignment Title', title),
      warn
    ].filter(Boolean), [
      { text: 'Cancel', secondary: true },
      { text: 'Import as Draft', onClick: close => {
        const t = clean(title.value);
        if (!t) { warn.textContent = 'Enter a title for the new draft.'; warn.style.display = ''; return; }
        const chosen = list[+sel.value];
        close();
        run(async (progress, stop) => {
          const res = await importAssignmentDraft(chosen, t, stop, progress);
          const body = [
            el('p', { textContent: 'Saved draft "' + t + '". Reload Manage Learning Assignments to open, review and submit it.' })
          ];
          if (res.done.length) {
            body.push(el('p', { className: 'csod-la-ph', textContent: 'Set automatically' }),
              el('ul', { className: 'csod-la-todo' }, ...res.done.map(x => el('li', { textContent: x }))));
          }
          if (res.todo.length) {
            body.push(el('p', { className: 'csod-la-ph', textContent: 'Finish or verify in the draft' }),
              el('ul', { className: 'csod-la-todo' }, ...res.todo.map(x => el('li', { className: 'csod-la-mark warn', textContent: x }))));
          }
          dialog('Draft assignment created', body, [{ text: 'Close' }]);
        }, false);
      } }
    ]);
  }


  // ---------------------------------------------------------------- loading pages

  // Open a page in a hidden frame so the page you are on is left alone.
  // ready(doc) says when the page has drawn; by default, an Assignment Summary.
  async function openFrame(url, stop, ready, what) {
    ready = ready || (d => (summaryTitleEl(d) || isDetailPage(d)) && d.readyState === 'complete');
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
          const url = (window.__CSOD_LA_GROUP_URL || location.origin + '/ui/acl-admin-ui/app/groups/') + id;
          const p = part => progress('group ' + (ref || title) + ' · ' + part);
          return readGroupBest(id, url, stop, p, () => readGroupAt(url, stop, p));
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
        try {
          a = isDetailPage(ctx.doc())
            ? await readDraftAssignment(ctx, one, part => progress(label + ' · ' + part), Object.assign({ title: t.title }, t.listed))
            : await readAssignment(ctx, one, part => progress(label + ' · ' + part));
        } finally { ctx.close(); }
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
    window.__CSOD_LA = { setEmailOptions, optionValue, tokens, build, readHeader, readSection, readAssignment, renderHtml, pagerOf, SECTIONS, exportAssignments, openFrame,
      readGroup, readGroupIn, readGroupAt, renderGroupHtml, groupItems, addGroups,
      groupsInFile, splitValue,
      unwrap, groupUsage, renderUsageHtml, usageSheets, buildXlsxSheets, compareFiles, renderCompareHtml, summarySheets, buildXlsx, prepareImport, apiCreateAll, groupFromApi, apiDate, readGroupBest, resolvePeople, resolveOwner, resolveParent, matchApiCriteria, ouIdsToCheck, checkApiValues, buildDelta, buildPreviewBody, buildDraftBody, apiCreate };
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
  .csod-la-frame{flex:1;width:100%;min-height:240px;border:1px solid #8d8d8d;background:#fff}
  .csod-la-ph{margin:10px 0 4px;font-weight:600;border-bottom:1px solid #e0e0e0}
  .csod-la-todo{margin:0;padding-left:18px}
  .csod-la-todo li{margin:3px 0}
  .csod-la-mark{font-size:12px;margin-left:4px}
  .csod-la-improw{display:grid;grid-template-columns:auto 1fr 1fr;gap:8px;align-items:end;padding:6px 0;border-bottom:1px solid #f0f0f0}
  .csod-la-improw small,.csod-la-picklist summary small{color:#6f6f6f}
  .csod-la-picklist details{border-bottom:1px solid #f0f0f0;padding:6px 0}
  .csod-la-picklist summary{cursor:pointer}
  .csod-la-detail{padding:4px 0 4px 18px}
  @media (max-width:600px){.csod-la-improw{grid-template-columns:auto 1fr}}
  .csod-la-pickbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}
  .csod-la-picklist{flex:1;overflow:auto;border:1px solid #c6c6c6;border-radius:4px;padding:2px 8px;min-height:120px}
  .csod-la-picklist label{border-bottom:1px solid #f0f0f0}
  .csod-la-mark.ok{color:#198038}.csod-la-mark.warn{color:#8e6a00}.csod-la-mark.bad{color:#da1e28}.csod-la-mark.none{color:#6f6f6f}`;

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

  // ---------------------------------------------------------------- Excel summary
  //
  // A workbook made from the export file, one row per thing, for Excel, Power BI or a database.
  //   Assignments export: Assignments, Training, User Criteria, and (with group criteria)
  //                       Groups, Group Criteria, Group Members, each tied to its assignments.
  //   Groups export:      Groups, Group Criteria, Group Members.
  // Written as a plain .xlsx (Office Open XML, stored zip) with no library.

  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const fieldsText = list => (list || []).filter(f => f && (f.label || f.value))
    .map(f => (f.group && f.group !== f.label ? f.group + ' › ' : '') + (f.label ? f.label + (f.value ? ': ' + f.value : '') : f.value)).join('; ');
  const fieldVal = (list, label) => ((list || []).find(f => f.label === label) || {}).value || '';
  const factOf = (a, label) => ((a.facts || []).find(f => f.label === label) || {}).value || '';
  const groupRef = g => (((g && g.fields) || []).find(f => f.label === 'Group ID') || {}).value || '';
  const yn = v => v === true ? 'Yes' : v === false ? 'No' : '';
  const numOrText = v => /^-?[\d,]+(\.\d+)?$/.test(String(v).trim()) && String(v).replace(/,/g, '').length < 15 ? Number(String(v).replace(/,/g, '')) : v;

  // The rows of each sheet. Returns [{ name, columns: [header], rows: [[cell]] }].
  function summarySheets(file) {
    const sheets = [];
    const groupRows = [], critRows = [], memberRows = [];
    const groupSeen = new Map();   // key -> index in groupRows, so a group used by several assignments is listed once
    const addGroup = (g, usedBy) => {
      const key = (g.groupId || '') + '|' + (groupRef(g) || g.title);
      if (groupSeen.has(key)) {
        const row = groupRows[groupSeen.get(key)];
        if (usedBy && !row[row.length - 1].split('; ').includes(usedBy)) row[row.length - 1] = row[row.length - 1] ? row[row.length - 1] + '; ' + usedBy : usedBy;
        return;
      }
      const secs = (g.sections || []).slice().sort((a, b) => (+a.id || 0) - (+b.id || 0));
      const crits = secs.reduce((n, s) => n + (s.criteria || []).length, 0);
      const plain = secs.map((s, si) => '(' + (s.criteria || []).map(c => c.field + ' ' + c.operator + ' ' + (c.values || []).map(v => splitValue(v).name).join(', ')).join(' AND ') + ')').join(' OR ');
      groupSeen.set(key, groupRows.length);
      groupRows.push([g.groupId || '', g.title || '', groupRef(g), fieldVal(g.fields, 'Parent'), fieldVal(g.fields, 'Owner'), yn(g.active), yn(g.frozen),
        numOrText(String(g.members || '').replace(/\s*Members?$/i, '')), g.lastProcessed || '', yn(g.excludeAbsentMembers), secs.length, crits,
        g.manuallyAdded ? g.manuallyAdded.members.length : 0, g.manuallyExcluded ? g.manuallyExcluded.members.length : 0,
        plain, g.description || '', g.readFrom || '', (g.warnings || []).join(' '), g.url || '', usedBy || '']);
      secs.forEach((s, si) => (s.criteria || []).forEach((c, ci) => {
        const vals = (c.values || []).map((v, vi) => splitValue(v, c.valueDetails && c.valueDetails[vi]));
        critRows.push([g.groupId || '', g.title || '', groupRef(g), si + 1, ci + 1, c.field || '', c.operator || '',
          vals.map(v => v.name).join('; '), vals.map(v => v.id).join('; '), c.valueCount || vals.length]);
      }));
      [['Manually added', g.manuallyAdded], ['Manually excluded', g.manuallyExcluded]].forEach(([kind, list]) => ((list && list.members) || []).forEach(p => {
        memberRows.push([g.groupId || '', g.title || '', groupRef(g), kind, p.name || '', p.id || '', p.userName || '', p.manager || '', p.status || '']);
      }));
    };

    if (file.assignments) {
      const progressLabels = [];
      file.assignments.forEach(a => (a.progress || []).forEach(p => { if (!progressLabels.includes(p.label)) progressLabels.push(p.label); }));
      const aRows = [], tRows = [], uRows = [];
      for (const a of file.assignments) {
        const S = a.sections || {};
        const setup = S.setup, users = S.users;
        const training = setup && setup.items.length ? setup.items.map(i => i.title) : (a.trainingList || []);
        const groups = groupItems(a).map(it => it.title.replace(/^All users in Group:\s*/i, ''));
        const name = (a.id ? a.id + ' ' : '') + (a.title || '');
        aRows.push([a.id || '', a.title || '', a.status || '', factOf(a, 'Type'), factOf(a, 'Recurrence'), numOrText(factOf(a, 'Training')), numOrText(factOf(a, 'Assigned Users')),
          a.createdBy || '', a.createdDate || '', a.description || '',
          training.join('; '), users ? users.items.map(i => i.title).join('; ') : '', groups.join('; '),
          fieldsText(S.options && S.options.fields), fieldsText(S.schedule && S.schedule.fields), fieldsText(a.settings && a.settings.fields),
          ...progressLabels.map(l => numOrText(((a.progress || []).find(p => p.label === l) || {}).value || '')),
          (a.warnings || []).join(' '), a.url || '']);
        (setup ? setup.items : (a.trainingList || []).map(t => ({ title: t, fields: [] }))).forEach((it, i) => {
          tRows.push([a.id || '', a.title || '', i + 1, it.title || '', it.type || '', fieldsText(it.fields), it.description || '', it.link || '']);
        });
        (users ? users.items : []).forEach((it, i) => {
          uRows.push([a.id || '', a.title || '', i + 1, it.title || '', it.type || fieldVal(it.fields, 'Type'), fieldsText(it.fields), it.group ? 'Yes' : it.groupError ? 'No: ' + it.groupError : '']);
          if (it.group) addGroup(it.group, name);
        });
      }
      sheets.push({ name: 'Assignments', columns: ['Assignment ID', 'Title', 'Status', 'Type', 'Recurrence', 'Training Count', 'Assigned Users', 'Created By', 'Created',
        'Description', 'Training', 'User Criteria', 'Groups', 'Options', 'Schedule', 'Removal and Re-assignment', ...progressLabels.map(l => 'Progress: ' + l), 'Warnings', 'URL'], rows: aRows });
      sheets.push({ name: 'Training', columns: ['Assignment ID', 'Assignment', '#', 'Training', 'Type', 'Details', 'Description', 'Link'], rows: tRows });
      sheets.push({ name: 'User Criteria', columns: ['Assignment ID', 'Assignment', '#', 'Criterion', 'Type', 'Details', 'Group Criteria Read'], rows: uRows });
    } else {
      (file.groups || []).forEach(g => addGroup(g, ''));
    }
    if (groupRows.length || file.groups) {
      const cols = ['Internal ID', 'Title', 'Group ID', 'Parent', 'Owner', 'Active', 'Frozen', 'Members', 'Last Processed', 'Exclude Absent Members',
        'Sections', 'Criteria', 'Manually Added', 'Manually Excluded', 'Criteria (Plain Text)', 'Description', 'Read From', 'Warnings', 'URL', 'Used By Assignments'];
      if (!file.assignments) { cols.pop(); groupRows.forEach(r => r.pop()); }
      sheets.push({ name: 'Groups', columns: cols, rows: groupRows });
      sheets.push({ name: 'Group Criteria', columns: ['Internal ID', 'Group', 'Group ID', 'Section', '#', 'Field', 'Operator', 'Values', 'Value IDs', 'Value Count'], rows: critRows });
      sheets.push({ name: 'Group Members', columns: ['Internal ID', 'Group', 'Group ID', 'List', 'Name', 'User ID', 'User Name', 'Manager', 'Status'], rows: memberRows });
    }
    return sheets;
  }

  function xmlText(v) {
    return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function colName(n) { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }

  function sheetXml(sh) {
    const all = [sh.columns].concat(sh.rows);
    const width = sh.columns.map((c, i) => Math.min(60, Math.max(8, ...all.slice(0, 200).map(r => String(r[i] == null ? '' : r[i]).length + 2))));
    const cell = (v, r, c, head) => {
      const ref = colName(c) + (r + 1);
      if (v == null || v === '') return '';
      if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + (head ? ' s="1"' : '') + '><v>' + v + '</v></c>';
      let t = String(v);
      if (t.length > 32000) t = t.slice(0, 32000) + ' … (cut: Excel cells hold 32,767 characters)';
      return '<c r="' + ref + '" t="inlineStr"' + (head ? ' s="1"' : ' s="2"') + '><is><t xml:space="preserve">' + xmlText(t) + '</t></is></c>';
    };
    const rows = all.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => cell(v, ri, ci, ri === 0)).join('') + '</row>').join('');
    const last = colName(sh.columns.length - 1) + Math.max(1, all.length);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' + width.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' +
      '<sheetData>' + rows + '</sheetData><autoFilter ref="A1:' + last + '"/></worksheet>';
  }

  function buildXlsx(file) {
    return buildXlsxSheets(summarySheets(file), file.groups ? 'Group criteria' : 'Learning assignment details', file);
  }

  function buildXlsxSheets(sheets, title, file) {
    file = file || {};
    const names = sheets.map(s => s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 31));
    const files = [
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
      { name: 'docProps/core.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>' + xmlText(title) + '</dc:title><dc:creator>' + xmlText('Export script ' + (file.script || SCRIPT_VERSION)) + '</dc:creator>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + xmlText(file.exportedAt || new Date().toISOString()).replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>' },
      { name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        names.map((n, i) => '<sheet name="' + xmlText(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><definedNames>' +
        sheets.map((s, i) => '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlText(names[i]) + '\'!$A$1:$' + colName(s.columns.length - 1) + '$' + Math.max(1, s.rows.length + 1) + '</definedName>').join('') +
        '</definedNames></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE7F7"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' }
    ].concat(sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(s) })));
    return zipFiles(files);
  }

  // ---------------------------------------------------------------- Compare two exports
  //
  // Pick two JSON files this script saved (both group exports, or both assignment
  // exports) and get a report of what differs. It works on the files alone: nothing
  // is read from or changed in Cornerstone.
  //
  // What counts as a difference is what defines the group or assignment: settings,
  // criteria (in any order), values, members, training, options and schedule.
  // Things that change by themselves (member counts, last processed, progress) are
  // listed separately as "also changed", and history, notes and IDs are ignored.

  const cmpNorm = s => clean(s).toLowerCase();
  const valueName = (c, i) => splitValue(c.values[i], c.valueDetails && c.valueDetails[i]).name;
  const critValues = c => (c.values || []).map((v, i) => valueName(c, i));
  const critKey = c => cmpNorm(c.field) + '|' + cmpNorm(c.operator);
  const critSigOf = c => critKey(c) + '|' + critValues(c).map(cmpNorm).sort().join('\u0001');
  const critText = c => c.field + ' ' + c.operator + ' ' + critValues(c).join(', ');
  const personKey = p => cmpNorm(p.userName || p.id || p.name);

  // One file's items, keyed so the same group or assignment in the other file can be found.
  function compareItems(file) {
    if (file && file.format === GROUP_FORMAT && Array.isArray(file.groups)) {
      return { kind: 'group', items: file.groups.map(g => ({ obj: g, name: g.title || groupRef(g) || g.groupId, keys: [g.groupId && 'id:' + g.groupId, groupRef(g) && 'ref:' + cmpNorm(groupRef(g)), g.title && 'title:' + cmpNorm(g.title)].filter(Boolean) })) };
    }
    if (file && file.format === FORMAT && Array.isArray(file.assignments)) {
      return { kind: 'assignment', items: file.assignments.map(a => ({ obj: a, name: (a.id ? a.id + ' ' : '') + (a.title || ''), keys: [a.id && 'id:' + a.id, a.title && 'title:' + cmpNorm(a.title)].filter(Boolean) })) };
    }
    if (file && Array.isArray(file.sections) && 'title' in file) return compareItems({ format: GROUP_FORMAT, groups: [file] });
    throw new Error('This is not a group or assignment export from this script.');
  }

  // Pair the items of two files: by internal ID, then Group ID or assignment ID, then title.
  // Two files of one item each are paired even when nothing matches (an original and its copy).
  function pairItems(left, right) {
    const pairs = [], usedR = new Set();
    for (const l of left) {
      let hit = null;
      for (const k of l.keys) { hit = right.find(r => !usedR.has(r) && r.keys.includes(k)); if (hit) break; }
      if (hit) usedR.add(hit);
      pairs.push({ a: l, b: hit });
    }
    right.filter(r => !usedR.has(r)).forEach(r => pairs.push({ a: null, b: r }));
    if (left.length === 1 && right.length === 1 && pairs.length === 2) return [{ a: left[0], b: right[0], forced: true }];
    return pairs;
  }

  // Changes between two lists of "label: value" pairs.
  function fieldChanges(before, after, skip) {
    const key = f => cmpNorm((f.group && f.group !== f.label ? f.group + ' › ' : '') + f.label);
    const label = f => (f.group && f.group !== f.label ? f.group + ' › ' : '') + (f.label || '(no label)');
    const A = new Map(), B = new Map();
    (before || []).forEach(f => { if (f && (f.label || f.value) && !(skip || []).includes(f.label)) A.set(key(f), f); });
    (after || []).forEach(f => { if (f && (f.label || f.value) && !(skip || []).includes(f.label)) B.set(key(f), f); });
    const out = [];
    A.forEach((f, k) => {
      const g = B.get(k);
      if (!g) out.push({ what: label(f), before: f.value, after: null });
      else if (clean(f.value) !== clean(g.value)) out.push({ what: label(f), before: f.value, after: g.value });
    });
    B.forEach((g, k) => { if (!A.has(k)) out.push({ what: label(g), before: null, after: g.value }); });
    return out;
  }
  const change = (what, before, after) => clean(before) === clean(after) ? null : { what, before, after };

  // A group's definition, compared. Returns { settings, sections, members, also } (lists of changes).
  function diffGroup(a, b) {
    const yesNo2 = v => v === true ? 'Yes' : v === false ? 'No' : '';
    const settings = [
      change('Title', a.title, b.title),
      change('Group ID', groupRef(a), groupRef(b)),
      change('Description', a.description, b.description),
      change('Active', yesNo2(a.active), yesNo2(b.active)),
      change('Freeze group processing', yesNo2(a.frozen), yesNo2(b.frozen)),
      change('Exclude absent members', yesNo2(a.excludeAbsentMembers), yesNo2(b.excludeAbsentMembers))
    ].filter(Boolean).concat(fieldChanges(a.fields, b.fields, ['Group ID', 'Creator', 'Created']));

    // Sections in any order: identical ones first, then the closest remaining.
    const secsOf = g => (g.sections || []).slice().sort((x, y) => (+x.id || 0) - (+y.id || 0))
      .map((s, i) => ({ n: i + 1, s, sigs: (s.criteria || []).map(critSigOf).sort() }));
    const A = secsOf(a), B = secsOf(b);
    const pairs = [], usedB = new Set(), leftA = [];
    A.forEach(x => {
      const same = B.find(y => !usedB.has(y) && y.sigs.join('\u0002') === x.sigs.join('\u0002'));
      if (same) { usedB.add(same); pairs.push({ x, y: same, same: true }); } else leftA.push(x);
    });
    const score = (x, y) => x.s.criteria.filter(c => y.s.criteria.some(d => critKey(c) === critKey(d))).length;
    leftA.forEach(x => {
      let best = null, bestScore = 0;
      B.forEach(y => { if (!usedB.has(y)) { const sc = score(x, y); if (sc > bestScore) { best = y; bestScore = sc; } } });
      if (best) { usedB.add(best); pairs.push({ x, y: best }); } else pairs.push({ x, y: null });
    });
    B.filter(y => !usedB.has(y)).forEach(y => pairs.push({ x: null, y }));
    const sections = [];
    pairs.forEach(p => {
      if (p.same) return;
      if (!p.y) { sections.push({ what: 'Section ' + p.x.n + ' removed', items: p.x.s.criteria.map(c => ({ kind: 'removed', text: critText(c) })) }); return; }
      if (!p.x) { sections.push({ what: 'Section ' + p.y.n + ' added', items: p.y.s.criteria.map(c => ({ kind: 'added', text: critText(c) })) }); return; }
      const items = [], restB = p.y.s.criteria.slice();
      p.x.s.criteria.forEach(c => {
        const exact = restB.find(d => critSigOf(d) === critSigOf(c));
        if (exact) { restB.splice(restB.indexOf(exact), 1); return; }
        const sameField = restB.find(d => critKey(d) === critKey(c));
        if (sameField) {
          restB.splice(restB.indexOf(sameField), 1);
          const va = critValues(c), vb = critValues(sameField);
          const gone = va.filter(v => !vb.some(w => cmpNorm(w) === cmpNorm(v)));
          const added = vb.filter(v => !va.some(w => cmpNorm(w) === cmpNorm(v)));
          items.push({ kind: 'changed', text: c.field + ' ' + c.operator, gone, added });
          return;
        }
        const otherOp = restB.find(d => cmpNorm(d.field) === cmpNorm(c.field) && critValues(d).map(cmpNorm).sort().join() === critValues(c).map(cmpNorm).sort().join());
        if (otherOp) { restB.splice(restB.indexOf(otherOp), 1); items.push({ kind: 'changed', text: c.field + ': "' + c.operator + '" became "' + otherOp.operator + '" (' + critValues(c).join(', ') + ')' }); return; }
        items.push({ kind: 'removed', text: critText(c) });
      });
      restB.forEach(d => items.push({ kind: 'added', text: critText(d) }));
      sections.push({ what: 'Section ' + p.x.n + (p.x.n !== p.y.n ? ' (now section ' + p.y.n + ')' : ''), items });
    });

    const members = [];
    [['Manually added', 'manuallyAdded'], ['Manually excluded', 'manuallyExcluded']].forEach(([label, k]) => {
      const pa = (a[k] && a[k].members) || [], pb = (b[k] && b[k].members) || [];
      const ka = new Set(pa.map(personKey)), kb = new Set(pb.map(personKey));
      const who = p => p.name + (p.userName ? ' (' + p.userName + ')' : p.id ? ' (' + p.id + ')' : '');
      pa.filter(p => !kb.has(personKey(p))).forEach(p => members.push({ kind: 'removed', text: label + ': ' + who(p) }));
      pb.filter(p => !ka.has(personKey(p))).forEach(p => members.push({ kind: 'added', text: label + ': ' + who(p) }));
    });
    const also = [change('Members', a.members, b.members), change('Last processed', a.lastProcessed, b.lastProcessed)].filter(Boolean);
    return { settings, sections, members, also, same: !settings.length && !sections.length && !members.length };
  }

  const trainingOf = a => {
    const items = a.sections && a.sections.setup && a.sections.setup.items;
    return (items && items.length ? items.map(i => i.title) : (a.trainingList || []).map(t => t.replace(/\s+-\s+[\d.]+$/, ''))).filter(Boolean);
  };
  const userItemsOf = a => (a.sections && a.sections.users && a.sections.users.items) || [];

  // An assignment, compared. Groups that appear in both are compared too.
  function diffAssignment(a, b) {
    const settings = [
      change('Title', a.title, b.title),
      change('Status', a.status, b.status),
      change('Description', a.description, b.description)
    ].filter(Boolean).concat(fieldChanges(a.facts, b.facts, ['Assigned Users', 'Training', 'Status']));
    const listDiff = (la, lb) => {
      const ka = la.map(cmpNorm), kb = lb.map(cmpNorm);
      return la.filter((t, i) => !kb.includes(ka[i])).map(t => ({ kind: 'removed', text: t }))
        .concat(lb.filter((t, i) => !ka.includes(kb[i])).map(t => ({ kind: 'added', text: t })));
    };
    const training = listDiff(trainingOf(a), trainingOf(b));
    // Training details (version, due dates on the card) for training in both.
    const S = x => x.sections || {};
    const cards = x => new Map(((S(x).setup && S(x).setup.items) || []).map(i => [cmpNorm(i.title), i]));
    const ca = cards(a), cb = cards(b);
    ca.forEach((i, k) => { const j = cb.get(k); if (j) fieldChanges(i.fields, j.fields).forEach(c => training.push({ kind: 'changed', text: i.title + ' › ' + c.what, before: c.before, after: c.after })); });
    const users = listDiff(userItemsOf(a).map(i => i.title), userItemsOf(b).map(i => i.title));
    const options = fieldChanges(S(a).options && S(a).options.fields, S(b).options && S(b).options.fields);
    const schedule = fieldChanges(S(a).schedule && S(a).schedule.fields, S(b).schedule && S(b).schedule.fields);
    const removal = fieldChanges(a.settings && a.settings.fields, b.settings && b.settings.fields);
    // The groups in both assignments, compared by their criteria.
    const groups = [];
    const gOf = x => new Map(userItemsOf(x).filter(i => i.group).map(i => [cmpNorm(i.title), i.group]));
    const ga = gOf(a), gb = gOf(b);
    ga.forEach((g, k) => { const h = gb.get(k); if (h) { const d = diffGroup(g, h); if (!d.same) groups.push({ name: g.title, diff: d }); } });
    const also = fieldChanges(a.facts, b.facts).filter(c => ['Assigned Users', 'Training'].includes(c.what))
      .concat(fieldChanges(a.progress, b.progress).map(c => ({ what: 'Progress › ' + c.what, before: c.before, after: c.after })));
    const same = !settings.length && !training.length && !users.length && !options.length && !schedule.length && !removal.length && !groups.length;
    return { settings, training, users, options, schedule, removal, groups, also, same };
  }

  // The whole comparison, as data. Exposed for testing.
  function compareFiles(fa, fb) {
    const A = compareItems(fa), B = compareItems(fb);
    if (A.kind !== B.kind) throw new Error('One file is ' + (A.kind === 'group' ? 'a group' : 'an assignment') + ' export and the other ' + (B.kind === 'group' ? 'a group' : 'an assignment') + ' export: compare two of the same kind.');
    const pairs = pairItems(A.items, B.items).map(p => ({
      a: p.a, b: p.b, forced: !!p.forced,
      diff: p.a && p.b ? (A.kind === 'group' ? diffGroup(p.a.obj, p.b.obj) : diffAssignment(p.a.obj, p.b.obj)) : null
    }));
    return { kind: A.kind, pairs };
  }

  function renderCompareHtml(result, nameA, nameB) {
    const kind = result.kind, Kind = kind === 'group' ? 'Group' : 'Assignment';
    const v = x => x == null || x === '' ? '<span class="none">(none)</span>' : esc(x);
    const changeRow = c => '<tr><td>' + esc(c.what) + '</td><td class="was">' + v(c.before) + '</td><td class="now">' + v(c.after) + '</td></tr>';
    const table = (title, list) => list.length ? '<h4>' + esc(title) + '</h4><table><tr><th></th><th>Before</th><th>After</th></tr>' + list.map(changeRow).join('') + '</table>' : '';
    const item = i => {
      const mark = i.kind === 'added' ? '<b class="add">+</b> ' : i.kind === 'removed' ? '<b class="del">−</b> ' : '<b class="chg">~</b> ';
      let t = mark + esc(i.text);
      if (i.gone && i.gone.length) t += '<br><span class="del">removed:</span> ' + esc(i.gone.join(', '));
      if (i.added && i.added.length) t += '<br><span class="add">added:</span> ' + esc(i.added.join(', '));
      if (i.before != null || i.after != null) t += ': ' + v(i.before) + ' → ' + v(i.after);
      return '<li class="' + i.kind + '">' + t + '</li>';
    };
    const list = (title, items) => items.length ? '<h4>' + esc(title) + '</h4><ul>' + items.map(item).join('') + '</ul>' : '';
    const groupBody = d => table('Settings', d.settings) +
      d.sections.map(s => list(s.what, s.items.length ? s.items : [{ kind: 'changed', text: 'moved, otherwise the same' }])).join('') +
      list('Manually added and excluded members', d.members) +
      (d.also.length ? '<details><summary>Also changed (not part of the definition)</summary>' + table('', d.also) + '</details>' : '');
    const asgBody = d => table('Settings', d.settings) + list('Training', d.training) + list('User criteria', d.users) +
      table('Options', d.options) + table('Schedule', d.schedule) + table('Removal and re-assignment', d.removal) +
      d.groups.map(g => '<div class="sub"><h4>Group: ' + esc(g.name) + '</h4>' + groupBody(g.diff) + '</div>').join('') +
      (d.also.length ? '<details><summary>Also changed (counts and progress)</summary>' + table('', d.also) + '</details>' : '');
    const P = result.pairs;
    const changed = P.filter(p => p.diff && !p.diff.same), same = P.filter(p => p.diff && p.diff.same);
    const onlyA = P.filter(p => !p.b), onlyB = P.filter(p => !p.a);
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    let body = '<h1>Comparison of ' + kind + ' exports</h1><table class="files"><tr><th>Before</th><td>' + esc(nameA) + '</td></tr><tr><th>After</th><td>' + esc(nameB) + '</td></tr></table>' +
      '<p class="sum">' + [plural(changed.length, kind) + ' changed', same.length + ' the same', onlyA.length ? onlyA.length + ' only in Before' : '', onlyB.length ? onlyB.length + ' only in After' : ''].filter(Boolean).join(' · ') + '</p>';
    if (changed.length) body += changed.map(p => '<section><h2>' + esc(p.a.name) + (p.forced || cmpNorm(p.a.name) !== cmpNorm(p.b.name) ? ' <span class="vs">compared with</span> ' + esc(p.b.name) : '') + '</h2>' + (kind === 'group' ? groupBody(p.diff) : asgBody(p.diff)) + '</section>').join('');
    if (onlyA.length) body += '<section><h2>Only in Before</h2><ul>' + onlyA.map(p => '<li class="removed"><b class="del">−</b> ' + esc(p.a.name) + '</li>').join('') + '</ul></section>';
    if (onlyB.length) body += '<section><h2>Only in After</h2><ul>' + onlyB.map(p => '<li class="added"><b class="add">+</b> ' + esc(p.b.name) + '</li>').join('') + '</ul></section>';
    if (same.length) body += '<section><h2>The same</h2><ul>' + same.map(p => '<li>' + esc(p.a.name) + (p.forced || cmpNorm(p.a.name) !== cmpNorm(p.b.name) ? ' = ' + esc(p.b.name) : '') +
      (p.diff.also.length ? ' <span class="none">(' + p.diff.also.map(c => c.what.toLowerCase()).join(', ') + ' changed)</span>' : '') + '</li>').join('') + '</ul></section>';
    const css = 'body{font:14px/1.45 Arial,sans-serif;color:#161616;margin:24px;max-width:1000px}h1{font-size:22px}h2{font-size:17px;border-bottom:2px solid #1048ca;padding-bottom:3px;margin-top:28px}' +
      'h4{margin:14px 0 4px}table{border-collapse:collapse;margin:4px 0}td,th{border:1px solid #d0d0d0;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f2f4f8}' +
      'td.was{background:#fff1f1}td.now{background:#effaf1}.files th{width:70px}.sum{font-weight:600}.vs{font-weight:normal;color:#6f6f6f;font-size:14px}' +
      'ul{margin:2px 0;padding-left:20px;list-style:none}li{margin:3px 0}.add{color:#198038}.del{color:#da1e28}.chg{color:#8e6a00}.none{color:#6f6f6f;font-style:italic}' +
      '.sub{border-left:3px solid #c6c6c6;padding-left:12px;margin:10px 0}details{margin:10px 0;color:#525252}summary{cursor:pointer}@media print{details{display:none}}';
    return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>Comparison: ' + esc(nameA) + ' / ' + esc(nameB) + '</title><style>' + css + '</style></head><body>\n' + body + '\n</body></html>\n';
  }

  function pickOneFile(btn, label, onFile) {
    pickJsonFile().then(f => { btn.textContent = f.name; btn.title = f.name; onFile(f); label.textContent = ''; },
      e => { label.textContent = e.message; });
  }

  function compareDialog() {
    let fa = null, fb = null;
    const warn = el('div', { className: 'csod-la-warn', style: 'display:none' });
    const status = el('span', { className: 'csod-la-status' });
    const pickA = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Choose file…' });
    const pickB = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Choose file…' });
    pickA.addEventListener('click', () => pickOneFile(pickA, status, f => { fa = f; }));
    pickB.addEventListener('click', () => pickOneFile(pickB, status, f => { fb = f; }));
    dialog('Compare Exports', [
      el('p', { textContent: 'Choose two JSON files saved by this script: two group exports, or two assignment exports (for example before and after a change, or a group and its copy). The report lists what differs. It reads the files only: nothing in Cornerstone is read or changed.' }),
      el('div', { className: 'csod-la-pickbar' }, el('b', { textContent: 'Before:', style: 'width:60px' }), pickA),
      el('div', { className: 'csod-la-pickbar' }, el('b', { textContent: 'After:', style: 'width:60px' }), pickB),
      status, warn
    ], [
      { text: 'Cancel', secondary: true },
      { text: 'Compare', onClick: close => {
        if (!fa || !fb) { warn.textContent = 'Choose both files.'; warn.style.display = ''; return; }
        let result;
        try { result = compareFiles(fa.data, fb.data); } catch (e) { warn.textContent = e.message; warn.style.display = ''; return; }
        close();
        showCompare(result, fa.name, fb.name);
      } }
    ]);
  }

  function showCompare(result, nameA, nameB) {
    const html = renderCompareHtml(result, nameA, nameB);
    const frame = el('iframe', { className: 'csod-la-frame', title: 'Comparison report' });
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.srcdoc = html;
    const strip = n => n.replace(/\.json$/i, '');
    dialog('Comparison', [frame], [
      { text: 'Close', secondary: true },
      { text: 'Save report', onClick: () => download(('comparison ' + strip(nameA) + ' vs ' + strip(nameB)).replace(/[\\/:*?"<>|]+/g, '').slice(0, 150) + '.html', html, 'text/html') }
    ], true);
  }

  // ---------------------------------------------------------------- Group usage
  //
  // Which assignments use which group, worked out from assignment export files
  // (JSON saved by "Export assignment details"). Several files can be read at once.
  // A group counts as used when an assignment's user criteria include "All users in
  // Group: ...". The report is only as current as the files: each file's export date
  // is shown. Nothing in Cornerstone is read or changed.

  function pickJsonFiles() {
    return new Promise((resolve, reject) => {
      const inp = el('input', { type: 'file', accept: '.json,application/json', multiple: true });
      inp.style.display = 'none';
      inp.addEventListener('change', async () => {
        const list = Array.from(inp.files || []);
        inp.remove();
        if (!list.length) return;
        const out = [], bad = [];
        for (const f of list) {
          try { out.push({ name: f.name, data: JSON.parse(await f.text()) }); } catch (e) { bad.push(f.name); }
        }
        if (bad.length && !out.length) reject(new Error('Not valid JSON: ' + bad.join(', ') + '.'));
        else resolve({ files: out, bad });
      });
      document.body.append(inp);
      inp.click();
    });
  }

  // { groups: [{ key, title, ref, groupId, uses: [{ id, title, status, url, file }] }], files: [{ name, exportedAt, assignments }], skipped: [name], noGroups: n }
  function groupUsage(files) {
    const groups = new Map(), seenAsg = new Set(), fileInfo = [], skipped = [];
    let noGroups = 0;
    // Newest export first, so an assignment found in several files is taken from the newest.
    const stamp = f => (f.data && Date.parse(f.data.exportedAt)) || 0;
    files = files.slice().sort((x, y) => stamp(y) - stamp(x));
    for (const f of files) {
      const d = f.data;
      if (!d || d.format !== FORMAT || !Array.isArray(d.assignments)) { skipped.push(f.name); continue; }
      fileInfo.push({ name: f.name, exportedAt: d.exportedAt || '', assignments: d.assignments.length });
      for (const a of d.assignments) {
        const akey = a.id ? 'id:' + a.id : 'title:' + cmpNorm(a.title);
        if (seenAsg.has(akey)) continue;   // the same assignment in two files: count it once
        seenAsg.add(akey);
        const items = groupItems(a);
        if (!items.length) { noGroups++; continue; }
        for (const it of items) {
          const ref = clean(fieldVal(it.fields, 'ID'));
          const title = clean(it.title.replace(/^All users in Group:\s*/i, ''));
          const key = ref ? 'ref:' + cmpNorm(ref) : 'title:' + cmpNorm(title);
          if (!groups.has(key)) groups.set(key, { key, title, ref, groupId: (it.group && it.group.groupId) || '', uses: [] });
          const g = groups.get(key);
          if (!g.groupId && it.group && it.group.groupId) g.groupId = it.group.groupId;
          g.uses.push({ id: a.id || '', title: a.title || '', status: a.status || '', url: a.url || '', file: f.name });
        }
      }
    }
    const list = Array.from(groups.values()).sort((x, y) => cmpNorm(x.title).localeCompare(cmpNorm(y.title)));
    list.forEach(g => g.uses.sort((x, y) => cmpNorm(x.title).localeCompare(cmpNorm(y.title))));
    return { groups: list, files: fileInfo, skipped, noGroups, assignments: seenAsg.size };
  }

  // Does a usage entry describe this group (internal ID, Group ID, or title)?
  function usageMatches(g, focus) {
    if (!focus) return true;
    if (focus.groupId && g.groupId && String(focus.groupId) === String(g.groupId)) return true;
    if (focus.ref && g.ref && cmpNorm(focus.ref) === cmpNorm(g.ref)) return true;
    return !!(focus.title && cmpNorm(focus.title) === cmpNorm(g.title));
  }

  function renderUsageHtml(u, focus) {
    const shown = u.groups.filter(g => usageMatches(g, focus));
    if (focus && !focus.title && !focus.ref) focus = Object.assign({}, focus, { title: shown.length ? shown[0].title : 'this group' });
    const when = s => { const d = new Date(s); return s && !isNaN(d) ? d.toLocaleString('en-US') : 'unknown date'; };
    const asgLink = a => (a.url ? '<a href="' + esc(a.url) + '" target="_blank" rel="noopener">' + esc(a.title || a.id) + '</a>' : esc(a.title || a.id));
    let body = '<h1>' + (focus ? 'Where "' + esc(focus.title || focus.ref) + '" is used' : 'Group usage') + '</h1>';
    body += '<p class="src">From ' + u.files.length + ' assignment export file' + (u.files.length === 1 ? '' : 's') + ' (' + u.assignments + ' assignment' + (u.assignments === 1 ? '' : 's') + '): ' +
      u.files.map(f => esc(f.name) + ' <span class="none">(exported ' + esc(when(f.exportedAt)) + ')</span>').join('; ') +
      '. Assignments created or changed since then are not included.</p>';
    if (u.skipped.length) body += '<p class="warn">Not assignment exports, so skipped: ' + esc(u.skipped.join(', ')) + '.</p>';
    if (focus) {
      if (!shown.length) body += '<p class="sum">No assignment in these files uses this group.</p>';
      else shown.forEach(g => {
        body += '<p class="sum">' + g.uses.length + ' assignment' + (g.uses.length === 1 ? ' uses' : 's use') + ' it' + (g.ref ? ' (Group ID ' + esc(g.ref) + ')' : '') + '.</p>';
        body += '<table><tr><th>ID</th><th>Assignment</th><th>Status</th></tr>' + g.uses.map(a => '<tr><td>' + esc(a.id) + '</td><td>' + asgLink(a) + '</td><td>' + esc(a.status) + '</td></tr>').join('') + '</table>';
      });
    } else {
      body += '<p class="sum">' + shown.length + ' group' + (shown.length === 1 ? '' : 's') + ' used' + (u.noGroups ? ' · ' + u.noGroups + (u.noGroups === 1 ? ' assignment uses' : ' assignments use') + ' no group' : '') + '</p>';
      body += '<table><tr><th>Group</th><th>Group ID</th><th>Assignments</th><th>Used by</th></tr>' + shown.map(g => '<tr><td>' + esc(g.title) + '</td><td>' + esc(g.ref) + '</td><td class="n">' + g.uses.length + '</td><td>' +
        g.uses.map(a => (a.id ? esc(a.id) + ' ' : '') + asgLink(a) + (a.status && !/^active$/i.test(a.status) ? ' <span class="none">(' + esc(a.status) + ')</span>' : '')).join('<br>') + '</td></tr>').join('') + '</table>';
    }
    const css = 'body{font:14px/1.45 Arial,sans-serif;color:#161616;margin:24px;max-width:1100px}h1{font-size:22px}table{border-collapse:collapse;margin:8px 0;width:100%}' +
      'td,th{border:1px solid #d0d0d0;padding:5px 8px;text-align:left;vertical-align:top}th{background:#f2f4f8}td.n{text-align:right}.sum{font-weight:600}.src{color:#525252}' +
      '.none{color:#6f6f6f}.warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:6px 10px}a{color:#0f62fe}';
    return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + (focus ? 'Where used: ' + esc(focus.title || focus.ref) : 'Group usage') + '</title><style>' + css + '</style></head><body>\n' + body + '\n</body></html>\n';
  }

  function usageSheets(u) {
    const rows = [];
    u.groups.forEach(g => g.uses.forEach(a => rows.push([g.title, g.ref, g.groupId, a.id, a.title, a.status, a.url, a.file])));
    return [{ name: 'Group Usage', columns: ['Group', 'Group ID', 'Internal ID', 'Assignment ID', 'Assignment', 'Status', 'URL', 'From File'], rows }];
  }

  // focus: { groupId, ref, title } on a group's page; null for every group.
  async function groupUsageDialog(focus) {
    let picked;
    try { picked = await pickJsonFiles(); } catch (e) { dialog('Could not use those files', [el('p', { textContent: e.message })], [{ text: 'Close' }]); return; }
    const u = groupUsage(picked.files);
    if (picked.bad.length) u.skipped.push(...picked.bad.map(n => n + ' (not valid JSON)'));
    if (!u.files.length) {
      dialog('Could not use those files', [el('p', { textContent: 'None of them is an assignment export. Save one with "Export assignment details" on Manage Learning Assignments (tick the assignments, or Select all on each page), then choose that JSON file here.' })], [{ text: 'Close' }]);
      return;
    }
    const html = renderUsageHtml(u, focus);
    const frame = el('iframe', { className: 'csod-la-frame', title: 'Group usage report' });
    frame.setAttribute('sandbox', 'allow-same-origin allow-popups');
    frame.srcdoc = html;
    const base = (focus ? 'where used ' + (focus.ref || focus.title) : 'group usage') + ' ' + new Date().toISOString().slice(0, 10);
    const safe = base.replace(/[\\/:*?"<>|]+/g, '').slice(0, 150);
    const buttons = [{ text: 'Close', secondary: true }, { text: 'Save report', onClick: () => download(safe + '.html', html, 'text/html') }];
    if (!focus) buttons.splice(1, 0, { text: 'Save as Excel', secondary: true, onClick: () => download(safe + '.xlsx', buildXlsxSheets(usageSheets(u), 'Group usage'), XLSX_MIME) });
    dialog(focus ? 'Assignments Using This Group' : 'Group Usage', [frame], buttons, true);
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
    if (file.groups && file.groups.length > 1) {
      base = 'groups ' + file.groups.length;
    } else if (file.groups) {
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
      if (fmt.xlsx) saveXlsx(file, name, 400);
      return;
    }
    if (fmt.html) download(name + '.html', file.groups ? renderGroupHtml(file) : renderHtml(file), 'text/html');
    if (fmt.json) setTimeout(() => download(name + '.json', json(), 'application/json'), fmt.html ? 400 : 0);
    if (fmt.xlsx) saveXlsx(file, name, (fmt.html ? 400 : 0) + (fmt.json ? 400 : 0));
  }
  function saveXlsx(file, name, delay) {
    setTimeout(() => download(name + '.xlsx', buildXlsx(file), XLSX_MIME), delay);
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
    const kinds = [split ? 'zip file' : fmt.html ? 'HTML' : '', !split && fmt.json ? 'JSON' : '', fmt.xlsx ? 'Excel' : ''].filter(Boolean);
    const what = kinds.length > 1 ? kinds.slice(0, -1).join(', ') + ' and ' + kinds[kinds.length - 1] : kinds[0];
    const n = file.groups ? 0 : file.assignments.length;
    const gn = file.groups ? file.groups.length : 0;
    dialog('Preview', [
      el('p', { textContent: (n ? (n === 1 ? 'The assignment' : 'The ' + n + ' assignments') : gn > 1 ? 'The ' + gn + ' groups' : 'The group') +
        ' as the HTML document shows ' + (n > 1 || gn > 1 ? 'them' : 'it') + '. Check it, then save.' +
        (split ? ' One zip file holds this document, each assignment as its own HTML file' + (fmt.json ? ', and the JSON file.' : '.') : '') +
        (fmt.html ? '' : ' The HTML document will not be saved, as you chose.') +
        (fmt.xlsx ? ' The Excel summary has ' + summarySheets(file).map(sh => sh.name + ' (' + sh.rows.length + ' row' + (sh.rows.length === 1 ? '' : 's') + ')').join(', ') + '.' : '') }),
      frame
    ], [
      { text: 'Close without saving', secondary: true },
      { text: 'Save ' + what, onClick: close => { close(); saveFiles(file, fmt); } }
    ], true);
  }

  const FMT_KEY = 'csod-la-format';
  // count: number of assignments, or 0 for the group on the page.
  // count: assignments (0 for groups). groupCount: how many groups, when exporting groups.
  function chooseFormat(count, onGo, groupCount) {
    let saved = { html: true, json: false, split: false, xlsx: false };
    try { saved = Object.assign(saved, JSON.parse(localStorage.getItem(FMT_KEY) || '{}')); } catch (e) { /* default */ }
    const html = el('input', { type: 'checkbox', checked: saved.html });
    const json = el('input', { type: 'checkbox', checked: saved.json });
    const xlsx = el('input', { type: 'checkbox', checked: !!saved.xlsx });
    const split = el('input', { type: 'checkbox', checked: !!saved.split, disabled: !saved.html });
    html.addEventListener('change', () => { split.disabled = !html.checked; });
    const splitRow = count > 1 ? el('label', { style: 'padding-left:26px' }, split, el('span', {}, el('b', { textContent: 'One file per assignment, in a zip' }),
      el('small', { textContent: 'Saves one zip file with each assignment as its own HTML file, plus the whole document and the JSON file if ticked. The preview still shows them together.' }))) : null;
    const groups = el('input', { type: 'checkbox', checked: true });   // on every time
    const intro = !count && groupCount > 1
      ? 'Export ' + groupCount + ' groups: their details, dynamic criteria and manually added or excluded members. The script reads them through the Groups API (or, for a group it cannot read that way, opens its page in the background). It changes nothing.'
      : !count
      ? 'Export this group\'s details, dynamic criteria and manually added or excluded members. The script reads them through the Groups API (or, if it cannot read the group that way, from the group\'s page). It changes nothing.'
      : (count === 1 ? 'Export this assignment. The script opens it' : 'Export ' + count + ' assignments. The script opens each one') +
        ' in the background and expands Setup, Options, Schedule, Users and Modification History to read them. It changes nothing.';
    const head = t => el('p', { style: 'margin:10px 0 0;font-weight:600', textContent: t });
    dialog(count ? 'Export assignment details' : groupCount > 1 ? 'Export ' + groupCount + ' Groups' : 'Export Group', [
      el('p', { textContent: intro }),
      count ? head('Include') : null,
      count ? el('label', {}, groups, el('span', {}, el('b', { textContent: 'Group criteria' }),
        el('small', { textContent: 'For each group in the user criteria, also open the group and read its details, dynamic criteria and manually added or excluded members.' }),
        el('small', { textContent: 'Needs "Groups Redesign" turned on in your portal. The old groups pages can\'t be read, so with them, turn this off.' }))) : null,
      count ? head('Save as') : null,
      el('label', {}, html, el('span', {}, el('b', { textContent: 'HTML document' }), el('small', { textContent: count ? 'Readable, and prints with one assignment per page.' : 'Readable and printable.' }))),
      splitRow,
      el('label', {}, json, el('span', {}, el('b', { textContent: 'JSON file' }), el('small', { textContent: 'Every value, for comparing or processing.' }))),
      el('label', {}, xlsx, el('span', {}, el('b', { textContent: 'Excel summary' }), el('small', { textContent: count
        ? 'One row per assignment, plus sheets for training, user criteria and (with group criteria) groups, their criteria and members. For Excel, Power BI or a database.'
        : 'Sheets for the group' + (groupCount > 1 ? 's' : '') + ', their criteria and their members. For Excel, Power BI or a database.' }))),
      el('p', { className: 'small', style: 'color:#525252;margin:6px 0 0', textContent: 'You see a preview before anything is saved.' }),
      count > 15 ? el('div', { className: 'csod-la-warn', textContent: 'Each assignment takes a few seconds. While it runs, you can skip an assignment that takes too long, or cancel.' }) : null
    ].filter(Boolean), [
      { text: 'Cancel', secondary: true },
      { text: 'Export', onClick: close => {
        // split is remembered even when this dialog doesn't show it (one assignment), and used only for several.
        const fmt = { html: html.checked, json: json.checked, xlsx: xlsx.checked, groups: groups.checked, split: splitRow ? split.checked : !!saved.split };
        if (!fmt.html && !fmt.json && !fmt.xlsx) return;
        localStorage.setItem(FMT_KEY, JSON.stringify({ html: fmt.html, json: fmt.json, xlsx: fmt.xlsx, split: fmt.split }));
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

  // Where the bar goes: on its own line just above the list of assignments. Before the list
  // has drawn, it waits under the page heading, never inside the search / Filter / Sort row
  // (a flex row: a bar placed there pushes the search box down and stretches the sort list).
  function listAnchor() {
    const first = document.querySelector('a[data-tag="at-manage-result-url"]');
    const list = first && first.closest('ul');
    if (list) return { node: list, final: true };
    const name = tag(document, 'at-manage-pagename');
    const head = name && (name.closest('.c-popover-container') || name.closest('.cr-flexcol-xs-12, .cr-flexcol-xs-fill') || name.parentElement);
    return head ? { node: head.nextSibling || head, after: !head.nextSibling, final: false } : null;
  }

  function placeBar(bar) {
    const at = listAnchor();
    if (!at) return false;
    if (at.final && bar.nextElementSibling === at.node) return true;
    if (!at.final && bar.dataset.placed === 'head' && bar.isConnected) return true;
    if (at.after) at.node.parentNode.appendChild(bar); else at.node.parentNode.insertBefore(bar, at.node);
    bar.dataset.placed = at.final ? 'list' : 'head';
    return true;
  }

  function initList() {
    const existing = document.querySelector('.csod-la-bar');
    if (existing) { placeBar(existing); decorateRows(); return; }
    if (!listAnchor()) return;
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
    const imp = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Import Assignment' });
    imp.addEventListener('click', () => { if (!busy) importAssignmentDialog(); });
    const cmp = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Compare Exports' });
    cmp.addEventListener('click', () => { if (!busy) compareDialog(); });
    const use = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Group Usage' });
    use.addEventListener('click', () => { if (!busy) groupUsageDialog(null); });
    const bar = el('div', { className: 'csod-la-bar' }, exp, imp, all, none, cmp, use, countEl, statusEl, skipBtn, cancelBtn);
    placeBar(bar);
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

  function initDetail() {
    if (!isDetailPage(document) || document.querySelector('.csod-la-bar')) return;
    const root = document.querySelector('.cr-page-content, .csod-page-container') || document.body;
    const h1 = Array.from(root.querySelectorAll('h1')).find(h => clean(h.textContent));
    const anchor = h1 || root.querySelector('nav[aria-label="breadcrumb"]');
    if (!anchor) return;
    const exp = el('button', { type: 'button', className: 'csod-la-btn', textContent: 'Export assignment details' });
    statusEl = el('span', { className: 'csod-la-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    buttons = [exp];
    exp.addEventListener('click', () => {
      if (busy) return;
      doExport([{ url: location.href, title: clean(anchor.textContent) }]);
    });
    const bar = el('div', { className: 'csod-la-bar' }, statusEl, cancelBtn, exp);
    bar.style.margin = '0';
    bar.style.marginLeft = 'auto';
    bar.style.justifyContent = 'flex-end';
    if (h1) {
      const row = el('div', {
        className: 'csod-la-headrow',
        style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap'
      });
      h1.parentNode.insertBefore(row, h1);
      row.append(h1, bar);
    } else {
      anchor.parentNode.insertBefore(bar, anchor.nextSibling);
    }
  }



  // ----- View Group: export this group's criteria

  function initGroup(id) {
    const old = document.querySelector('.csod-la-bar');
    if (old && old.dataset.gid === id && old.isConnected) return;
    if (busy) return;
    const h1 = viewGroupH1(document);
    if (!h1 || !groupTitleEl(document)) { if (old) old.remove(); return; }
    if (old) old.remove();
    const exp = el('button', { type: 'button', className: 'csod-la-btn', textContent: 'Export Group' });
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
        const p = part => progress('Reading ' + part + '…');
        const g = await readGroupBest(id, location.origin + '/ui/acl-admin-ui/app/groups/' + id, stop, p, () => readGroupIn(ctx, stop, p));
        previewFiles({ format: GROUP_FORMAT, version: FORMAT_VERSION, script: SCRIPT_VERSION, exportedAt: new Date().toISOString(), portal: location.hostname, groups: [g] }, fmt);
      }));
    });
    const where = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Find Assignments Where Used' });
    where.title = 'Which assignments use this group, from assignment export files';
    where.addEventListener('click', () => {
      if (busy) return;
      let ref = '', title = '';
      try { const g = readGroup(document, location.href); ref = groupRef(g); title = g.title; } catch (e) { /* the page's own markers */ }
      groupUsageDialog({ groupId: id, ref, title: title || clean((groupTitleEl(document) || {}).textContent) });
    });
    const bar = el('div', { className: 'csod-la-bar' }, exp, where, statusEl, cancelBtn);
    bar.dataset.gid = id;
    h1.parentNode.insertBefore(bar, h1.nextSibling);
  }

  // ----- Import: create a new group from a JSON export
  //
  // On Manage Groups, "Import Group(s)" picks a file exported by this script
  // ("Export Group", or "Export assignment details" with group criteria)
  // and saves it as a new draft group through the Groups API (see apiCreate).
  // It never publishes.

  const MANAGE_PATH = /^\/ui\/acl-admin-ui\/app(\/groups\/manage)?\/?$/i;

  // Every group in a file this script saved: a group export, or the groups inside an assignment export.
  function groupsInFile(obj) {
    if (!obj || typeof obj !== 'object') throw new Error('The file is not a JSON export from this script.');
    let list = [];
    if (obj.format === GROUP_FORMAT && Array.isArray(obj.groups)) list = obj.groups;
    else if (obj.format === FORMAT && Array.isArray(obj.assignments)) {
      for (const a of obj.assignments) for (const it of groupItems(a)) if (it.group) list.push(it.group);
    } else if (Array.isArray(obj.sections) && 'title' in obj) list = [obj];   // a single group object
    else throw new Error('The file is not a group or assignment export from this script.');
    const seen = new Set();
    list = list.filter(g => {
      const k = (g.groupId || '') + '|' + (g.title || '');
      if (seen.has(k)) return false;
      seen.add(k);
      return Array.isArray(g.sections);
    });
    if (!list.length) throw new Error('The file has no group criteria in it.' + (obj.format === FORMAT ? ' (It was exported with "Group criteria" turned off, or its assignments use no groups.)' : ''));
    return list;
  }

  const fieldOf = (g, label) => ((g.fields || []).find(f => f.label === label) || {}).value || '';

  function pickJsonFile() {
    return new Promise((resolve, reject) => {
      const inp = el('input', { type: 'file', accept: '.json,application/json' });
      inp.className = 'csod-la-file';
      inp.style.display = 'none';
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0];
        inp.remove();
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          try { resolve({ name: f.name, data: JSON.parse(r.result) }); }
          catch (e) { reject(new Error('"' + f.name + '" is not valid JSON.')); }
        };
        r.onerror = () => reject(new Error('Could not read "' + f.name + '".'));
        r.readAsText(f);
      });
      document.body.append(inp);
      inp.click();
    });
  }

  // Is a Group ID already used in this portal? null when the search could not be run.
  async function groupRefExists(ref) {
    try {
      const c = await groupApi(null);
      const base = String(c.endpoints.cloud || '').replace(/\/?$/, '/') + 'core-group-ui-bff/v1/';
      const q = new URLSearchParams({ Keyword: ref, IncludeInactive: 'true', PageNumber: '1', PageSize: '50' });
      const res = await fetch(base + 'groups?' + q, { headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' } });
      if (!res.ok) return null;
      const j = await res.json();
      const d = j && (j.data || j);
      const list = (d && (d.groups || d.items)) || (Array.isArray(d) ? d : []);
      return list.some(x => clean(x.ref).toLowerCase() === clean(ref).toLowerCase());
    } catch (e) { return null; }
  }

  // Choose the group (when the file holds several) and its new title and Group ID.
  function importDialog(file, groups, onGo, onGoAll) {
    if (groups.length > 1 && onGoAll) { importChoice(file, groups, onGo, onGoAll); return; }
    const sel = el('select', { style: 'width:100%;padding:4px' });
    groups.forEach((g, i) => sel.append(el('option', { value: String(i), textContent: (g.title || 'Untitled') + (fieldOf(g, 'Group ID') ? ' [' + fieldOf(g, 'Group ID') + ']' : '') })));
    const title = el('input', { type: 'text', maxLength: 1000, style: 'width:100%;padding:4px' });
    const ref = el('input', { type: 'text', maxLength: 100, style: 'width:100%;padding:4px' });
    const summary = el('div', { className: 'small', style: 'color:#525252;margin-top:4px' });
    const warn = el('div', { className: 'csod-la-warn', style: 'display:none' });
    const fill = () => {
      const g = groups[+sel.value];
      title.value = g.title || '';
      ref.value = ((fieldOf(g, 'Group ID') || g.title || '') + ' (copy)').slice(0, 100);
      const n = g.sections.reduce((s, x) => s + x.criteria.length, 0);
      const added = g.manuallyAdded ? g.manuallyAdded.members.length : 0;
      const excluded = g.manuallyExcluded ? g.manuallyExcluded.members.length : 0;
      summary.textContent = g.sections.length + ' section' + (g.sections.length === 1 ? '' : 's') + ', ' + n + ' criteri' + (n === 1 ? 'on' : 'a') +
        (added ? ', ' + added + ' manually added' : '') + (excluded ? ', ' + excluded + ' manually excluded' : '') +
        '. Active: ' + yesNo(g.active) + '. Freeze group processing: ' + yesNo(g.frozen) + '.';
      warn.style.display = 'none';
    };
    sel.addEventListener('change', fill);
    fill();
    const row = (label, input) => el('label', { style: 'display:block' }, el('b', { textContent: label }), input);
    let checking = false;
    dialog('Create a group from JSON', [
      el('p', { textContent: 'From "' + file.name + '". The script looks up the IDs of the criteria and their values, checks them against the file and shows the member count. Then you can save the group as a draft. It does not publish it.' }),
      groups.length > 1 ? row('Group (' + groups.length + ' in this file)', sel) : null,
      summary,
      row('Title', title),
      row('Group ID (must be unique in this portal)', ref),
      warn
    ].filter(Boolean), [
      { text: 'Cancel', secondary: true },
      { text: 'Continue', onClick: async close => {
        if (checking) return;
        const t = clean(title.value), r = clean(ref.value);
        if (!t || !r) { warn.textContent = 'Enter a title and a Group ID.'; warn.style.display = ''; return; }
        checking = true;
        warn.textContent = 'Checking that the Group ID is free…';
        warn.style.display = '';
        const taken = await groupRefExists(r);
        checking = false;
        if (taken) {
          warn.textContent = 'A group with the Group ID "' + r + '" already exists in this portal. Enter a different Group ID (for example "' + (r + ' (copy)').slice(0, 100) + '").';
          return;
        }
        close();
        onGo(groups[+sel.value], { title: t, ref: r, source: file.name, refChecked: taken === false });
      } }
    ]);
  }

  // "WTR (WTR)" -> name WTR, id WTR. Values read from a "View N selected" list keep their details.
  function splitValue(v, detail) {
    if (detail) return { name: detail.name || v, id: detail.id || '' };
    const m = String(v).match(/^(.*\S)\s+\(([^()]+)\)$/);
    return m ? { name: m[1], id: m[2] } : { name: String(v), id: '' };
  }

  // ---- creating the group through the Groups API
  //
  // From a recorded "Save as Draft" on Create Group. The page saves a group with
  // one request, POST core-group-ui-bff/v1/drafts, after a member preview
  // (POST previews, then GET previews/{id}/status). Each criterion in it is
  //   { attribute: 'UserOu', subId: '524290', operator: 'OuHierarchyIs', values: ['2334'] }
  // so the names in the export file are turned into IDs first:
  //   GET attributes                  field name ("Global Practice") -> attribute + subId
  //   GET operators                   "is" for that kind of field -> OuHierarchyIs
  //   GET groups/{id}/criteria        the source group's criteria, with the IDs of their values
  //   GET ouDetails?ouIds=...         the name of each of those IDs, checked against the file
  // Nothing is saved unless every criterion and value matches. The group is saved
  // as a draft, never published.

  const API_CULTURE_ID = 1;          // what the page sent for the title (English)
  const API_DEFAULT_PARENT_ID = 1;   // what the page sent with Parent left as it was

  const lc = s => clean(s).toLowerCase();
  const groupIdOf = g => clean(g.groupId) || ((clean(g.url).match(/\/groups\/(\d+)/) || [])[1] || '');
  // The API's envelope is { status, data }; some lists wrap their data once more.
  function unwrap(json) {
    const d = json && typeof json === 'object' && 'data' in json ? json.data : json;
    return d && typeof d === 'object' && !Array.isArray(d) && 'data' in d && Object.keys(d).length === 1 ? d.data : d;
  }

  function attributeIndex(attrs) {
    const map = new Map();
    (attrs || []).forEach(a => {
      const k = lc(a.displayName);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push({ attribute: a.name, subId: a.subId == null ? '' : String(a.subId), dataType: a.attributeDataType });
    });
    return map;
  }
  function operatorName(operators, dataType, display) {
    const hit = ((operators || {})[dataType] || []).find(o => lc(o.displayName) === lc(display));
    return hit ? hit.name : null;
  }
  const critSig = (attribute, subId, operator) => attribute + '|' + (subId == null ? '' : String(subId)) + '|' + operator;
  const fileSections = g => g.sections.filter(s => !s.exclusion).slice().sort((a, b) => (+a.id || 0) - (+b.id || 0));

  // Pair each criterion in the file with the source group's criterion of the same field and operator.
  function matchApiCriteria(g, apiSets, attrs, operators) {
    const index = attributeIndex(attrs);
    const problems = [];
    const pool = (apiSets || []).map(s => ({ items: (s.criteriaItems || []).slice(), used: false }));
    const sets = fileSections(g).map((fs, si) => {
      const wants = fs.criteria.map(c => {
        const cands = index.get(lc(c.field)) || [];
        if (!cands.length) { problems.push('Section ' + (si + 1) + ': there is no field called "' + c.field + '" in this portal.'); return null; }
        const opts = cands.map(a => ({ a, op: operatorName(operators, a.dataType, c.operator) })).filter(x => x.op);
        if (!opts.length) { problems.push('Section ' + (si + 1) + ': "' + c.operator + '" is not an operator for "' + c.field + '".'); return null; }
        return { c, sigs: opts.map(x => critSig(x.a.attribute, x.a.subId, x.op)), dataType: opts[0].a.dataType };
      });
      let best = null, bestScore = -1;
      pool.forEach(p => {
        if (p.used) return;
        const score = wants.filter(w => w && p.items.some(it => w.sigs.includes(critSig(it.attribute, it.subId, it.operator)))).length;
        if (score > bestScore) { best = p; bestScore = score; }
      });
      if (best) best.used = true;
      const free = best ? best.items.slice() : [];
      const items = wants.map((w, ci) => {
        if (!w) return null;
        const n = w.c.valueCount || (w.c.values || []).length;
        const same = free.filter(it => w.sigs.includes(critSig(it.attribute, it.subId, it.operator)));
        const it = same.find(x => (x.values || []).length === n) || same[0];
        if (!it) { problems.push('Section ' + (si + 1) + ': "' + w.c.field + ' ' + w.c.operator + '" is not in the source group (it may have changed since the export).'); return null; }
        free.splice(free.indexOf(it), 1);
        return { file: w.c, api: it, dataType: w.dataType, where: 'Section ' + (si + 1) + ', criterion ' + (ci + 1) };
      });
      if (best && free.length) problems.push('Section ' + (si + 1) + ': the source group has ' + free.length + ' more criteri' + (free.length === 1 ? 'on' : 'a') + ' here than the file.');
      return { items };
    });
    const extra = pool.filter(p => !p.used).length;
    if (extra) problems.push('The source group has ' + extra + ' more section' + (extra === 1 ? '' : 's') + ' than the file.');
    return { sets, problems };
  }

  const isOuType = t => t === 'OuHierarchy' || t === 'Hierarchy';
  function ouIdsToCheck(matched) {
    const ids = new Set();
    matched.sets.forEach(s => s.items.forEach(it => { if (it && isOuType(it.dataType)) (it.api.values || []).forEach(v => ids.add(String(v))); }));
    return Array.from(ids);
  }
  function checkApiValues(matched, ous) {
    const problems = [], unchecked = [];
    matched.sets.forEach(s => s.items.forEach(it => {
      if (!it) return;
      const c = it.file;
      const want = (c.values || []).map((v, i) => splitValue(v, c.valueDetails && c.valueDetails[i]));
      const n = c.valueCount || want.length;
      const got = (it.api.values || []).map(String);
      const label = it.where + ' (' + c.field + ' ' + c.operator + ')';
      if (got.length !== n) { problems.push(label + ': the source group has ' + got.length + ' value' + (got.length === 1 ? '' : 's') + ', the file ' + n + '.'); return; }
      if (!isOuType(it.dataType)) { unchecked.push(label + ': its values are copied from the source group without checking them.'); return; }
      const names = got.map(id => ous.get(id));
      if (names.some(x => !x)) { problems.push(label + ': could not look up ' + got.filter(id => !ous.get(id)).join(', ') + '.'); return; }
      const missing = want.filter(w => !names.some(x => lc(x.name) === lc(w.name) || (w.id && lc(x.ref) === lc(w.id))));
      if (missing.length) problems.push(label + ': ' + missing.map(m => '"' + m.name + '"').join(', ') + ' not among the source group\'s values (' + names.map(x => x.name).join(', ') + ').');
    }));
    return { problems, unchecked };
  }

  // criteriaSubConditionsDelta, as the Create Group page builds it.
  function buildDelta(matched) {
    let next = -1;
    return matched.sets.map((s, si) => ({
      criteriaSetId: si, logicalOperator: 'AND', action: 'Add',
      criteriaItemsDelta: s.items.map(it => ({
        id: next--, attribute: it.api.attribute, operator: it.api.operator,
        values: (it.api.values || []).map(String),
        subId: it.api.subId == null ? undefined : String(it.api.subId), action: 'Add'
      }))
    }));
  }
  // m: { included: [userId], excluded: [userId] } (numbers, as the page sends them)
  function buildPreviewBody(delta, excludeAbsent, m) {
    return {
      criteriaSubConditionsDelta: delta,
      includedMembersAdded: ((m && m.included) || []).slice(), includedMembersDeleted: [],
      excludedMembersAdded: ((m && m.excluded) || []).slice(), excludedMembersDeleted: [],
      excludeAbsentMembers: !!excludeAbsent
    };
  }
  function buildDraftBody(o, delta, previewId) {
    const body = {
      localizedTitles: [{ cultureId: API_CULTURE_ID, value: o.title }],
      localizedDescriptions: o.description ? [{ cultureId: API_CULTURE_ID, value: o.description }] : [],
      ref: o.ref, active: o.active !== false, isFrozen: !!o.frozen, parentGroupId: o.parentGroupId || API_DEFAULT_PARENT_ID,
      allowReconcile: false, sourceComponent: 'GroupsAdminUI',
      includedMembersAdded: (o.included || []).slice(), includedMembersDeleted: [],
      criteria: { logicalOperator: 'OR', criteriaSubConditionsDelta: delta },
      customFields: [], excludedMembersAdded: (o.excluded || []).slice(), excludedMembersDeleted: [],
      excludeAbsentMembers: !!o.excludeAbsent, isExcludeAbsentMembersToggleUpdated: true, isFrozenOrActiveUpdated: true
    };
    if (o.ownerId) body.ownerId = o.ownerId;
    if (previewId) body.previewId = previewId;
    return body;
  }

  async function groupsCall(method, path, body) {
    const c = await groupApi(null);
    const base = String(c.endpoints.cloud || '').replace(/\/?$/, '/') + 'core-group-ui-bff/v1/';
    const init = { method, headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' } };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    const res = await fetch(base + path, init);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
    if (!res.ok || (json && json.status && json.status !== 'Success')) {
      if (res.status === 401) throw new Error('Your Cornerstone session has expired. Reload the page and try again.');
      const msg = json && (json.message || json.title || (json.errors && JSON.stringify(json.errors)) || (json.error && JSON.stringify(json.error)));
      throw new Error(method + ' ' + path.split('?')[0] + ' answered ' + res.status + (msg ? ': ' + msg : text ? ': ' + text.slice(0, 300) : ''));
    }
    return unwrap(json);
  }

  async function ouNames(ids) {
    const map = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const q = ids.slice(i, i + 50).map(id => 'ouIds=' + encodeURIComponent(id)).join('&');
      (await groupsCall('GET', 'ouDetails?' + q) || []).forEach(o => map.set(String(o.id), { name: o.name, ref: o.ref }));
    }
    return map;
  }

  // Is the Group ID used by a group or a draft? '' when free.
  async function refUsedBy(ref) {
    const q = 'Keyword=' + encodeURIComponent(ref) + '&PageNumber=1&PageSize=50';
    const gr = await groupsCall('GET', 'groups?IncludeInactive=true&' + q);
    const gl = (gr && (gr.groups || gr.items)) || (Array.isArray(gr) ? gr : []);
    if (gl.some(x => lc(x.ref) === lc(ref))) return 'a group';
    const dr = await groupsCall('GET', 'drafts?SortBy=title&SortOrder=Ascending&' + q);
    if (((dr && dr.drafts) || []).some(x => lc(x.draftRef) === lc(ref))) return 'a draft';
    return '';
  }

  async function previewMembers(delta, excludeAbsent, say, members) {
    const p = await groupsCall('POST', 'previews', buildPreviewBody(delta, excludeAbsent, members));
    const id = p && p.previewId;
    if (!id) throw new Error('The member preview did not return an ID.');
    for (const end = Date.now() + 90000; ;) {
      const s = await groupsCall('GET', 'previews/' + encodeURIComponent(id) + '/status');
      if (s && s.status === 'Completed') return { previewId: id, userCount: s.userCount };
      if (s && /fail|error/i.test(s.status)) throw new Error('The member preview failed (' + s.status + ').');
      if (Date.now() > end) return { previewId: id, userCount: null };
      say('Counting members… (' + ((s && s.status) || 'waiting') + ')');
      await sleep(1000);
    }
  }

  // ---- people: POST userDetails { userIds } -> firstName, lastName, userName, ref, managerId;
  // POST users/search { searchText, intent, pageNumber, pageSize } -> results[].userDetailed.
  const personName = u => clean(u.lastName) + ', ' + clean(u.firstName);
  const lastNameOf = name => clean(String(name || '').split(',')[0].replace(/\([^)]*\)/g, ''));

  async function userDetails(ids) {
    const map = new Map();
    const list = Array.from(new Set(ids.map(Number).filter(n => !isNaN(n))));
    for (let i = 0; i < list.length; i += 100) {
      (await groupsCall('POST', 'userDetails', { userIds: list.slice(i, i + 100) }) || []).forEach(u => map.set(String(u.userId), u));
    }
    return map;
  }

  async function searchUsers(text) {
    const d = await groupsCall('POST', 'users/search', { searchText: text, intent: 'GroupAdminManageGroupMembership', pageNumber: 1, pageSize: 50 });
    const r = d && (d.data || d);
    return ((r && r.results) || []).map(x => x.userDetailed || {}).map(u => ({
      userId: +u.userId, userName: u.userName || '', ref: u.userRef || '', name: clean(u.nameLast) + ', ' + clean(u.nameFirst)
    }));
  }

  // Does the person in the file describe this user? User name first, then the ID shown on the card, then the name.
  function samePerson(p, u) {
    if (p.userName) return lc(p.userName) === lc(u.userName);
    if (p.id) return lc(p.id) === lc(u.ref);
    return lc(p.name) === lc(personName(u));
  }

  // Manually added or excluded members of the file -> user IDs in this portal, each checked by name.
  async function resolvePeople(list, label) {
    const ids = [], problems = [];
    const people = (list && list.members) || [];
    if (list && list.count != null && people.length < list.count) problems.push(label + ': the file lists ' + people.length + ' of ' + list.count + '.');
    const wanted = [];
    for (const p of people) {
      let id = p.api && p.api.userId ? +p.api.userId : null;
      if (!id) {
        const text = p.userName || lastNameOf(p.name);
        const hits = text ? (await searchUsers(text)).filter(u => p.userName ? lc(u.userName) === lc(p.userName) : p.id ? lc(u.ref) === lc(p.id) : lc(u.name) === lc(p.name)) : [];
        if (hits.length !== 1) { problems.push(label + ': ' + (hits.length ? 'more than one person matches' : 'could not find') + ' "' + (p.name || p.userName) + '".'); continue; }
        id = hits[0].userId;
      }
      wanted.push({ p, id });
    }
    const users = await userDetails(wanted.map(w => w.id));
    for (const { p, id } of wanted) {
      const u = users.get(String(id));
      if (!u) { problems.push(label + ': user ' + id + ' ("' + p.name + '") does not exist here.'); continue; }
      if (!samePerson(p, u)) { problems.push(label + ': user ' + id + ' is ' + personName(u) + ' (' + u.userName + '), not "' + (p.name || p.userName) + '".'); continue; }
      ids.push(+id);
    }
    return { ids, problems };
  }

  // Owner: optional. Returns { id, note }.
  async function resolveOwner(g) {
    const owner = fieldOf(g, 'Owner');
    if (!owner) return { id: null, note: '' };
    const known = g.api && g.api.ownerId;
    if (known) {
      const u = (await userDetails([known])).get(String(known));
      if (u && lc(personName(u)) === lc(owner)) return { id: +known, note: '' };
    }
    const hits = (await searchUsers(lastNameOf(owner))).filter(u => lc(u.name) === lc(owner));
    if (hits.length === 1) return { id: hits[0].userId, note: '' };
    return { id: null, note: 'Owner not set: ' + (hits.length ? 'more than one person' : 'nobody') + ' here is called "' + owner + '". Set it in the draft.' };
  }

  // Parent: optional. Returns { id, title, note }.
  async function resolveParent(g) {
    const parent = fieldOf(g, 'Parent');
    if (!parent) return { id: API_DEFAULT_PARENT_ID, title: '', note: '' };
    const settings = await groupsCall('GET', 'groupadminsettings/groupbuilder').catch(() => null);
    const defaultTitle = settings && settings.defaultParentGroupTitle;
    if (defaultTitle && lc(defaultTitle) === lc(parent)) return { id: API_DEFAULT_PARENT_ID, title: defaultTitle, note: '' };
    const known = g.api && g.api.parentGroupId;
    if (known && +known !== API_DEFAULT_PARENT_ID) {
      const d = await groupsCall('GET', 'groups/' + encodeURIComponent(known)).catch(() => null);
      if (d && d.groupDetail && lc(firstValue(d.groupDetail.localizedTitles)) === lc(parent)) return { id: +known, title: parent, note: '' };
    }
    const gr = await groupsCall('GET', 'groups?IncludeInactive=true&Keyword=' + encodeURIComponent(parent) + '&PageNumber=1&PageSize=50');
    const hits = ((gr && gr.groups) || []).filter(x => lc(x.title) === lc(parent));
    if (hits.length === 1) return { id: +hits[0].groupId, title: parent, note: '' };
    return { id: API_DEFAULT_PARENT_ID, title: defaultTitle || '', note: 'Parent left at the default' + (defaultTitle ? ' ("' + defaultTitle + '")' : '') + ': ' + (hits.length ? 'more than one group' : 'no group') + ' here is called "' + parent + '". Change it in the draft.' };
  }

  // Check everything, show the result, and save the draft when you click Save as draft.
  // Every check for one group, and everything the draft needs. Nothing is saved.
  // Returns { stop, problems, unchecked, notes, criteria, who, countText, userCount, ready }:
  // stop is a reason when the group cannot be imported at all; ready is null unless it can be saved.
  async function prepareImport(g, names, say, opts) {
    const r = { stop: '', problems: [], unchecked: [], notes: [], criteria: [], who: [], countText: '', userCount: null, ready: null };
    const sourceId = groupIdOf(g);
    // Files from 1.9.0 on carry Cornerstone's IDs for each criterion: use them, and check the names below.
    const crits = fileSections(g).reduce((all, s) => all.concat(s.criteria), []);
    const fileSets = crits.length && crits.every(c => c.api && c.api.attribute && c.api.operator && Array.isArray(c.api.values))
      ? fileSections(g).map((s, si) => ({ criteriaSetId: si, criteriaItems: s.criteria.map(c => ({ attribute: c.api.attribute, subId: c.api.subId, operator: c.api.operator, values: c.api.values.map(String) })) }))
      : null;
    if (!sourceId && !fileSets) { r.stop = 'The file does not say which group it came from, so the IDs of its values cannot be looked up.'; return r; }
    if (g.sections.some(s => s.exclusion)) { r.stop = 'This group has dynamic excluded-member criteria, which the script does not create through the API yet.'; return r; }
    say('Checking the Group ID…');
    const used = await refUsedBy(names.ref);
    if (used) { r.stop = 'The Group ID "' + names.ref + '" is already used by ' + used + '.'; return r; }
    say('Reading fields and operators…');
    const [attrs, operators] = (opts && opts.meta) || await Promise.all([groupsCall('GET', 'attributes'), groupsCall('GET', 'operators')]);
    let apiSets = fileSets;
    if (!apiSets) try {
      say('Reading the criteria of the source group (' + sourceId + ')…');
      const d = await groupsCall('GET', 'groups/' + encodeURIComponent(sourceId) + '/criteria');
      apiSets = d && d.criteriaSubConditions;
      if (!Array.isArray(apiSets)) throw new Error('its criteria came back in a form the script does not know');
    } catch (e) {
      r.stop = 'Could not read the criteria of the source group ' + sourceId + ' (' + e.message + '). The IDs of the values come from that group, so it must exist in this portal.';
      return r;
    }
    const matched = matchApiCriteria(g, apiSets, attrs, operators);
    if (fileSets && g.portal && g.portal !== location.hostname) r.notes.push('The file came from ' + g.portal + '. Its value IDs are checked by name against this portal.');
    say('Checking the values…');
    const vals = checkApiValues(matched, await ouNames(ouIdsToCheck(matched)));
    r.problems.push(...matched.problems, ...vals.problems);
    r.unchecked = vals.unchecked;
    r.criteria = matched.sets.map((s, si) => 'Section ' + (si + 1) + ': ' + s.items.filter(Boolean).map(it => it.file.field + ' ' + it.file.operator + ' (' + (it.api.values || []).length + ')').join(' AND '));
    say('Checking members, owner and parent…');
    const added = await resolvePeople(g.manuallyAdded, 'Manually added');
    const excludedP = await resolvePeople(g.manuallyExcluded, 'Manually excluded');
    r.problems.push(...added.problems, ...excludedP.problems);
    const owner = await resolveOwner(g);
    const parent = await resolveParent(g);
    if (added.ids.length) r.who.push('Manually added: ' + added.ids.length + ' (' + g.manuallyAdded.members.map(p => p.name).join('; ') + ')');
    if (excludedP.ids.length) r.who.push('Manually excluded: ' + excludedP.ids.length + ' (' + g.manuallyExcluded.members.map(p => p.name).join('; ') + ')');
    r.who.push('Exclude absent members: ' + (g.excludeAbsentMembers ? 'Yes' : 'No'));
    if (owner.id) r.who.push('Owner: ' + fieldOf(g, 'Owner'));
    if (parent.title) r.who.push('Parent: ' + parent.title);
    r.notes.push(fileSets ? 'The IDs of the values come from the file (checked by name in this portal).' : 'The IDs of the values come from the source group ' + sourceId + '.');
    if (owner.note) r.notes.push(owner.note);
    if (parent.note) r.notes.push(parent.note);
    if (g.description) r.notes.push('The description is sent as plain text: check it in the draft.');
    if (r.problems.length) return r;
    const delta = buildDelta(matched);
    const members = { included: added.ids, excluded: excludedP.ids };
    say('Counting members…');
    const pv = await previewMembers(delta, g.excludeAbsentMembers, say, members);
    const was = g.members ? ' The source group had ' + g.members.toLowerCase() + ' when exported' + (g.lastProcessed ? ' (processed ' + g.lastProcessed + ')' : '') + '.' : '';
    r.userCount = pv.userCount;
    r.countText = (pv.userCount == null ? 'The member count is still being worked out.' : 'The new group would have ' + pv.userCount + ' member' + (pv.userCount === 1 ? '' : 's') + '.') + was;
    r.ready = { delta, previewId: pv.previewId, members, ownerId: owner.id, parentGroupId: parent.id };
    return r;
  }

  function saveImported(g, names, ready) {
    return groupsCall('POST', 'drafts', buildDraftBody({ title: names.title, ref: names.ref, description: g.description, active: g.active, frozen: g.frozen, excludeAbsent: g.excludeAbsentMembers,
      ownerId: ready.ownerId, parentGroupId: ready.parentGroupId, included: ready.members.included, excluded: ready.members.excluded }, ready.delta, ready.previewId));
  }

  const listInto = (out, heading, items, cls) => {
    if (!items.length) return;
    out.append(el('p', { className: 'csod-la-ph', textContent: heading }),
      el('ul', { className: 'csod-la-todo' }, ...items.map(t => el('li', { className: cls || '', textContent: t }))));
  };

  async function apiCreate(g, names) {
    const status = el('p', { className: 'csod-la-status' });
    status.setAttribute('aria-live', 'polite');
    const out = el('div', {});
    dialog('Create "' + names.title + '"', [status, out], [
      { text: 'Cancel', secondary: true },
      { text: 'Save as draft', onClick: () => { if (ready && !saveBtn.disabled) save(); } }
    ]);
    const [cancelBtn2, saveBtn] = Array.from(document.querySelectorAll('.csod-la-dlg')).pop().querySelectorAll('.csod-la-foot button');
    saveBtn.disabled = true;
    const say = t => { status.textContent = t; };
    let ready = null;
    try {
      const r = await prepareImport(g, names, say);
      if (r.stop) { say(r.stop + ' Nothing was saved.'); return; }
      listInto(out, 'Criteria', r.criteria);
      listInto(out, 'Not checked', r.unchecked, 'csod-la-mark warn');
      listInto(out, 'Members and settings', r.who);
      listInto(out, 'Fix these first', r.problems, 'csod-la-mark bad');
      listInto(out, 'Notes', r.notes);
      if (!r.ready) { say('Nothing was saved.'); return; }
      say(r.countText);
      ready = r.ready;
      saveBtn.disabled = false;
    } catch (e) {
      say('Stopped: ' + (e.message || e) + ' Nothing was saved.');
    }
    async function save() {
      saveBtn.disabled = true; cancelBtn2.disabled = true;
      say('Saving the draft…');
      try {
        const res = await saveImported(g, names, ready);
        out.replaceChildren(
          el('p', { textContent: 'Saved the draft "' + names.title + '"' + (res && res.draftId ? ' (draft ' + res.draftId + ')' : '') + '. It is not published.' }),
          el('p', { textContent: 'Find it among the drafts in Manage Groups (search for "' + names.ref + '"), check it, then publish it there.' }));
        say('');
        saveBtn.style.display = 'none';
        cancelBtn2.textContent = 'Close';
      } catch (e) {
        say('Not saved: ' + (e.message || e));
        saveBtn.disabled = false;
      }
      cancelBtn2.disabled = false;
    }
  }

  // Several groups: check them all, then save every one that passed, as drafts.
  // items: [{ g, names: { title, ref } }]
  async function apiCreateAll(items) {
    const status = el('p', { className: 'csod-la-status' });
    status.setAttribute('aria-live', 'polite');
    const rows = el('div', { className: 'csod-la-picklist' });
    const stop = { cancelled: false };
    let checking = true, saving = false;
    dialog('Import ' + items.length + ' groups', [status, rows], [
      { text: 'Cancel', secondary: true, onClick: close => { if (checking || saving) { stop.cancelled = true; say(saving ? 'Stopping after the draft being saved…' : 'Stopping…'); return; } close(); } },
      { text: 'Save drafts', onClick: () => { if (!checking && !saving && !saveBtn.disabled) saveAll(); } }
    ], true);
    const [cancelBtn2, saveBtn] = Array.from(document.querySelectorAll('.csod-la-dlg')).pop().querySelectorAll('.csod-la-foot button');
    saveBtn.disabled = true;
    const say = t => { status.textContent = t; };
    const view = items.map(it => {
      const mark = el('span', { className: 'csod-la-mark none', textContent: 'waiting' });
      const detail = el('div', { className: 'csod-la-detail' });
      const box = el('details', {}, el('summary', {}, el('b', { textContent: it.names.title }), el('small', { textContent: ' Group ID: ' + it.names.ref + ' ' }), mark), detail);
      rows.append(box);
      return { it, mark, detail, box, result: null, saved: false };
    });
    const setMark = (v, text, cls) => { v.mark.textContent = text; v.mark.className = 'csod-la-mark ' + cls; };
    let meta = null;
    try {
      say('Reading fields and operators…');
      meta = await Promise.all([groupsCall('GET', 'attributes'), groupsCall('GET', 'operators')]);
    } catch (e) {
      checking = false;
      say('Stopped: ' + (e.message || e) + ' Nothing was saved.');
      cancelBtn2.textContent = 'Close';
      return;
    }
    for (let i = 0; i < view.length; i++) {
      const v = view[i];
      if (stop.cancelled) { setMark(v, 'not checked', 'none'); continue; }
      setMark(v, 'checking…', 'none');
      try {
        const r = await prepareImport(v.it.g, v.it.names, t => say('Group ' + (i + 1) + ' of ' + view.length + ': ' + v.it.names.title + ' · ' + t), { meta });
        v.result = r;
        if (r.stop) { setMark(v, '✗ ' + r.stop, 'bad'); }
        else if (!r.ready) { setMark(v, '✗ ' + r.problems.length + ' problem' + (r.problems.length === 1 ? '' : 's') + ': open for details', 'bad'); v.box.open = true; }
        else setMark(v, '✓ ready' + (r.userCount != null ? ', ' + r.userCount + ' member' + (r.userCount === 1 ? '' : 's') : ''), 'ok');
        if (!r.stop) {
          listInto(v.detail, 'Fix these first', r.problems, 'csod-la-mark bad');
          listInto(v.detail, 'Criteria', r.criteria);
          listInto(v.detail, 'Members and settings', r.who);
          listInto(v.detail, 'Not checked', r.unchecked, 'csod-la-mark warn');
          listInto(v.detail, 'Notes', r.notes);
          if (r.countText) v.detail.prepend(el('p', { textContent: r.countText }));
        }
      } catch (e) {
        setMark(v, '✗ ' + (e.message || e), 'bad');
      }
    }
    checking = false;
    const ok = view.filter(v => v.result && v.result.ready);
    const bad = view.length - ok.length;
    if (!ok.length) {
      say((stop.cancelled ? 'Stopped. ' : '') + 'None of the groups can be imported. Nothing was saved.');
      cancelBtn2.textContent = 'Close';
      return;
    }
    say((stop.cancelled ? 'Stopped while checking. ' : '') + ok.length + ' of ' + view.length + ' group' + (view.length === 1 ? '' : 's') + ' can be saved as drafts' +
      (bad ? '; ' + bad + ' cannot (marked ✗) and will be skipped' : '') + '. Nothing has been saved yet.');
    saveBtn.textContent = 'Save ' + ok.length + ' draft' + (ok.length === 1 ? '' : 's');
    saveBtn.disabled = false;
    stop.cancelled = false;

    async function saveAll() {
      saving = true;
      saveBtn.disabled = true;
      let done = 0, failed = 0;
      for (const v of ok) {
        if (v.saved) continue;
        if (stop.cancelled) break;
        say('Saving ' + (done + failed + 1) + ' of ' + ok.length + ': ' + v.it.names.title + '…');
        try {
          const res = await saveImported(v.it.g, v.it.names, v.result.ready);
          v.saved = true; done++;
          setMark(v, '✓ saved as draft' + (res && res.draftId ? ' ' + res.draftId : ''), 'ok');
        } catch (e) {
          failed++;
          setMark(v, '✗ not saved: ' + (e.message || e), 'bad');
        }
      }
      saving = false;
      const left = ok.filter(v => !v.saved).length;
      say('Saved ' + done + ' draft' + (done === 1 ? '' : 's') + (failed ? ', ' + failed + ' failed' : '') + (stop.cancelled && left ? ', stopped with ' + left + ' not saved' : '') +
        '. They are not published: find them among the drafts in Manage Groups, check them, then publish them there.');
      stop.cancelled = false;
      if (left) { saveBtn.textContent = 'Try the ' + left + ' again'; saveBtn.disabled = false; }
      else saveBtn.style.display = 'none';
      cancelBtn2.textContent = 'Close';
    }
  }


  // ----- Reading a group through the Groups API
  //
  // From a recorded visit to a published group's page (and its Edit page). The page reads:
  //   GET groups/{id}                          title, Group ID, description, parent, owner, creator, member count
  //   GET groups/{id}/criteria                 the sections and criteria, with IDs
  //   GET groups/{id}/includedmembers/paged    manually added members
  //   GET groups/{id}/excludedusers/paged      manually excluded members, Exclude absent members
  //   GET attributes, GET operators            the names of fields and operators
  //   GET ouDetails?ouIds=...                  the names of the values
  //   GET groupadminsettings/members           the limit of dynamic criteria (the "of 50")
  // The result has the same shape as reading the page, plus the IDs Cornerstone uses
  // (c.api, s.criteriaSetId), so an import can use them directly.
  //
  // Only what the recording showed is read this way. A group with criteria other than
  // organizational units, with manually added or excluded members, or with anything
  // the script does not recognise is read from the page instead (readGroupAt falls back).

  class ApiReadUnsupported extends Error {}

  // Dates come without a time zone and are UTC: show them as the page does.
  function apiDate(s) {
    if (!s) return '';
    const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s + 'Z');
    return isNaN(d) ? String(s) : d.toLocaleString('en-US');
  }
  const htmlText = s => {
    if (!s || !/[<&]/.test(s)) return clean(s);
    return clean(new DOMParser().parseFromString(String(s), 'text/html').body.textContent);
  };
  const firstValue = list => clean(((list || [])[0] || {}).value);

  let apiMeta = null;   // fields, operators and the criteria limit: read once per page
  function groupApiMeta() {
    if (!apiMeta) {
      apiMeta = Promise.all([
        groupsCall('GET', 'attributes'),
        groupsCall('GET', 'operators'),
        groupsCall('GET', 'groupadminsettings/members').catch(() => null)
      ]).then(([attrs, operators, settings]) => ({ attrs: attrs || [], operators: operators || {}, limit: settings && settings.ouGroupCriteriaLimit }));
      apiMeta.catch(() => { apiMeta = null; });
    }
    return apiMeta;
  }

  // Turn the API's answers into the export's group object. Pure: tested on the recorded answers.
  // users: Map userId -> userDetails, for the members and their managers.
  function groupFromApi(id, url, detailData, criteriaData, included, excluded, meta, ous, users) {
    const d = detailData && detailData.groupDetail;
    if (!d) throw new ApiReadUnsupported('the group details came back in a form the script does not know');
    if ((detailData.customFields || []).length) throw new ApiReadUnsupported('the group has custom fields');
    const sets = criteriaData && criteriaData.criteriaSubConditions;
    if (!Array.isArray(sets)) throw new ApiReadUnsupported('the criteria came back in a form the script does not know');
    if (Object.keys(criteriaData).some(k => k !== 'criteriaSubConditions')) throw new ApiReadUnsupported('the criteria include parts the script does not know');
    if (!included || typeof included.totalRecords !== 'number' || !Array.isArray(included.includedMembers)) throw new ApiReadUnsupported('the manually added members came back in a form the script does not know');
    if (!excluded || typeof excluded.totalCount !== 'number' || !Array.isArray(excluded.excludedMembers)) throw new ApiReadUnsupported('the manually excluded members came back in a form the script does not know');
    const setKeys = ['criteriaSetId', 'criteriaItems'], itemKeys = ['criteriaId', 'attribute', 'operator', 'values', 'subId', 'isAvailable'];
    if (sets.some(st => Object.keys(st).some(k => !setKeys.includes(k)) || (st.criteriaItems || []).some(it => Object.keys(it).some(k => !itemKeys.includes(k))))) {
      throw new ApiReadUnsupported('the criteria include settings the script does not know');
    }
    users = users || new Map();

    const attrOf = (name, subId) => meta.attrs.find(a => a.name === name && String(a.subId == null ? '' : a.subId) === String(subId == null ? '' : subId));
    const opOf = (type, name) => ((meta.operators || {})[type] || []).find(o => o.name === name);

    const g = {
      title: firstValue(d.localizedTitles), groupId: String(d.groupId || id), url,
      active: d.active !== false, frozen: !!d.isFrozen,
      description: htmlText(firstValue(d.localizedDescriptions)),
      fields: [], members: '', lastProcessed: apiDate(d.lastProcessedDate), criteriaCount: '',
      sections: [], excludeAbsentMembers: !!excluded.excludeAbsentMembers, notes: [], warnings: [], readFrom: 'api'
    };
    const field = (label, value) => { if (clean(value)) g.fields.push({ label, value: clean(value) }); };
    field('Group ID', d.ref);
    field('Parent', firstValue(d.parentGroupLocalizedTitles));
    field('Owner', d.owner);
    field('Creator', d.createdBy);
    field('Created', apiDate(d.createdDate));
    if (d.memberCount != null) g.members = d.memberCount + ' Member' + (d.memberCount === 1 ? '' : 's');
    g.api = { ownerId: d.ownerId || null, parentGroupId: d.parentGroupId || null };

    let total = 0;
    // Numbered oldest first, as the page does (set IDs can start at 1, or have gaps);
    // listed newest first ("Section 4" at the top), as the page shows them.
    const rank = new Map(sets.slice().sort((a, b) => a.criteriaSetId - b.criteriaSetId).map((st, i) => [st, i]));
    sets.slice().sort((a, b) => b.criteriaSetId - a.criteriaSetId).forEach(set => {
      const items = set.criteriaItems || [];
      const s = { title: 'Section ' + (rank.get(set) + 1), id: String(set.criteriaSetId), criteriaSetId: set.criteriaSetId, criteria: [] };
      items.forEach((it, i) => {
        const a = attrOf(it.attribute, it.subId);
        if (!a) throw new ApiReadUnsupported('a criterion uses a field the script cannot name (' + it.attribute + ' ' + (it.subId == null ? '' : it.subId) + ')');
        if (a.attributeDataType !== 'OuHierarchy') throw new ApiReadUnsupported('"' + a.displayName + '" is not an organizational-unit field');
        if (it.isAvailable === false) throw new ApiReadUnsupported('"' + a.displayName + '" is marked unavailable');
        const op = opOf(a.attributeDataType, it.operator);
        if (!op) throw new ApiReadUnsupported('the operator ' + it.operator + ' is not known');
        const ids = (it.values || []).map(String);
        const named = ids.map(v => ous.get(v));
        if (named.some(x => !x)) throw new ApiReadUnsupported('some values of "' + a.displayName + '" could not be named');
        const c = { id: String(it.criteriaId), field: a.displayName, operator: op.displayName, values: [], joinedBy: i < items.length - 1 ? 'AND' : '' };
        if (named.length === 1) {
          const o = named[0];
          c.values = [o.ref ? o.name + ' (' + o.ref + ')' : o.name];
        } else {
          c.values = named.map(o => o.name);
          c.valueCount = named.length;
          c.valueDetails = named.map(o => ({ name: o.name, id: o.ref || '', parent: o.parentTitle || '', status: o.active === false ? 'Inactive' : 'Active' }));
        }
        c.api = { attribute: it.attribute, subId: it.subId == null ? '' : String(it.subId), operator: it.operator, values: ids };
        s.criteria.push(c);
        total++;
      });
      g.sections.push(s);
    });
    if (meta.limit) g.criteriaCount = total + ' of ' + meta.limit + ' dynamic criteria';

    // Manually added and excluded members, in the export's usual shape plus the user ID.
    const person = uid => {
      const u = users.get(String(uid));
      if (!u) throw new ApiReadUnsupported('member ' + uid + ' could not be named');
      const m = u.managerId && users.get(String(u.managerId));
      return { name: personName(u), id: clean(u.ref), userName: clean(u.userName), manager: m ? personName(m) : '', status: '', api: { userId: +uid } };
    };
    const addedIds = included.includedMembers.map(x => x.userId);
    const excludedIds = excluded.excludedMembers.map(x => (x && typeof x === 'object') ? x.userId : x);
    if (addedIds.length) g.manuallyAdded = { count: included.totalRecords, members: addedIds.map(person) };
    if (excludedIds.length) g.manuallyExcluded = { count: excluded.totalCount, members: excludedIds.map(person) };
    if (addedIds.length < included.totalRecords) g.warnings.push('Manually added members: read ' + addedIds.length + ' of ' + included.totalRecords + '.');
    if (excludedIds.length < excluded.totalCount) g.warnings.push('Manually excluded members: read ' + excludedIds.length + ' of ' + excluded.totalCount + '.');
    if (!addedIds.length) g.notes.push('No manually added members.');
    if (!excludedIds.length) g.notes.push('No manually excluded members.');
    return g;
  }

  // Every page of a members list (1000 to a page).
  async function allPages(path, listKey, totalKey) {
    let first = null;
    const all = [];
    for (let page = 1; page <= 50; page++) {
      const d = await groupsCall('GET', path + '?pageNumber=' + page + '&pageSize=1000');
      if (!first) first = d;
      const items = (d && d[listKey]) || [];
      all.push(...items);
      if (!items.length || all.length >= ((d && d[totalKey]) || 0)) break;
    }
    return first ? Object.assign({}, first, { [listKey]: all }) : first;
  }

  async function readGroupApi(id, url, progress) {
    if (progress) progress('details');
    const enc = encodeURIComponent(id);
    const [meta, detail, criteria, included, excluded] = await Promise.all([
      groupApiMeta(),
      groupsCall('GET', 'groups/' + enc),
      groupsCall('GET', 'groups/' + enc + '/criteria'),
      allPages('groups/' + enc + '/includedmembers/paged', 'includedMembers', 'totalRecords'),
      allPages('groups/' + enc + '/excludedusers/paged', 'excludedMembers', 'totalCount')
    ]);
    const ids = new Set();
    ((criteria && criteria.criteriaSubConditions) || []).forEach(s => (s.criteriaItems || []).forEach(it => (it.values || []).forEach(v => ids.add(String(v)))));
    if (progress && ids.size) progress('values');
    const ous = new Map();
    const list = Array.from(ids);
    for (let i = 0; i < list.length; i += 50) {
      const q = list.slice(i, i + 50).map(v => 'ouIds=' + encodeURIComponent(v)).join('&');
      (await groupsCall('GET', 'ouDetails?' + q) || []).forEach(o => ous.set(String(o.id), o));
    }
    // The members, then their managers.
    const memberIds = ((included && included.includedMembers) || []).map(x => x.userId)
      .concat(((excluded && excluded.excludedMembers) || []).map(x => (x && typeof x === 'object') ? x.userId : x));
    let users = new Map();
    if (memberIds.length) {
      if (progress) progress('members');
      users = await userDetails(memberIds);
      const managers = Array.from(users.values()).map(u => u.managerId).filter(m => m && !users.has(String(m)));
      if (managers.length) (await userDetails(managers)).forEach((u, k) => users.set(k, u));
    }
    return groupFromApi(id, url, detail, criteria, included, excluded, await groupApiMeta(), ous, users);
  }

  // The API first; the page if the API cannot read this group (the reason is kept in the export's notes).
  async function readGroupBest(id, url, stop, progress, fromPage) {
    try {
      return await readGroupApi(id, url, progress);
    } catch (e) {
      if (e.cancelled) throw e;
      if (stop && stop.cancelled) throw cancelled();
      const g = await fromPage();
      g.readFrom = 'page';
      g.notes.push('Read from the page' + (e instanceof ApiReadUnsupported ? ' because ' + e.message : ' because the Groups API could not be used (' + clean(e.message || String(e)) + ')') + '.');
      return g;
    }
  }

  // ---- the button on Manage Groups

  function importBar(after, label, onClick) {
    const old = document.querySelector('.csod-la-bar');
    if (old && old.dataset.page === 'manage' && old.isConnected) return old;
    if (old && !busy) old.remove();
    const btn = el('button', { type: 'button', className: 'csod-la-btn', textContent: label });
    btn.addEventListener('click', onClick);
    const bar = el('div', { className: 'csod-la-bar' }, btn);
    bar.dataset.page = 'manage';
    after.parentNode.insertBefore(bar, after.nextSibling);
    return bar;
  }

  // A file with several groups: import one (as before) or all of them.
  function importChoice(file, groups, onGo, onGoAll) {
    const one = el('input', { type: 'radio', name: 'csod-la-imp', value: 'one' });
    const all = el('input', { type: 'radio', name: 'csod-la-imp', value: 'all', checked: true });
    dialog('Import groups from JSON', [
      el('p', { textContent: '"' + file.name + '" has ' + groups.length + ' groups.' }),
      el('label', {}, all, el('span', {}, el('b', { textContent: 'Import all ' + groups.length + ' groups' }), el('small', { textContent: 'Set each title and Group ID, check them all, then save every one that passes as a draft.' }))),
      el('label', {}, one, el('span', {}, el('b', { textContent: 'Import one group' }), el('small', { textContent: 'Choose a group from the file.' })))
    ], [
      { text: 'Cancel', secondary: true },
      { text: 'Continue', onClick: close => { close(); if (one.checked) importDialog(file, groups, onGo); else importAllDialog(file, groups, onGoAll); } }
    ]);
  }

  function importAllDialog(file, groups, onGoAll) {
    const lines = groups.map(g => {
      const use = el('input', { type: 'checkbox', checked: true });
      const title = el('input', { type: 'text', maxLength: 1000, value: g.title || '', style: 'width:100%;padding:4px' });
      const ref = el('input', { type: 'text', maxLength: 100, value: ((fieldOf(g, 'Group ID') || g.title || '') + ' (copy)').slice(0, 100), style: 'width:100%;padding:4px' });
      use.setAttribute('aria-label', 'Import ' + (g.title || 'this group'));
      title.setAttribute('aria-label', 'Title for ' + (g.title || 'this group'));
      ref.setAttribute('aria-label', 'Group ID for ' + (g.title || 'this group'));
      use.addEventListener('change', () => { title.disabled = ref.disabled = !use.checked; });
      return { g, use, title, ref };
    });
    const suffix = el('input', { type: 'text', value: ' (copy)', style: 'width:120px;padding:4px' });
    const applySuffix = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Apply to all Group IDs' });
    applySuffix.addEventListener('click', () => lines.forEach(l => { l.ref.value = ((fieldOf(l.g, 'Group ID') || l.g.title || '') + suffix.value).slice(0, 100); }));
    const warn = el('div', { className: 'csod-la-warn', style: 'display:none' });
    const table = el('div', { className: 'csod-la-picklist' }, ...lines.map(l => el('div', { className: 'csod-la-improw' },
      l.use, el('div', {}, el('small', { textContent: 'Title' }), l.title), el('div', {}, el('small', { textContent: 'Group ID (must be unique)' }), l.ref))));
    dialog('Import ' + groups.length + ' groups', [
      el('p', { textContent: 'From "' + file.name + '". Untick any you do not want. Each group is checked the same way as a single import; then you can save the ones that pass as drafts. Nothing is published.' }),
      el('div', { className: 'csod-la-pickbar' }, el('span', { textContent: 'Add to each original Group ID:' }), suffix, applySuffix),
      table,
      warn
    ], [
      { text: 'Cancel', secondary: true },
      { text: 'Check groups', onClick: close => {
        const chosen = lines.filter(l => l.use.checked).map(l => ({ g: l.g, names: { title: clean(l.title.value), ref: clean(l.ref.value) } }));
        if (!chosen.length) { warn.textContent = 'Tick at least one group.'; warn.style.display = ''; return; }
        if (chosen.some(c => !c.names.title || !c.names.ref)) { warn.textContent = 'Every ticked group needs a title and a Group ID.'; warn.style.display = ''; return; }
        const seen = new Map(), dup = [];
        chosen.forEach(c => { const k = c.names.ref.toLowerCase(); if (seen.has(k)) dup.push(c.names.ref); seen.set(k, 1); });
        if (dup.length) { warn.textContent = 'Each Group ID must be different. Used more than once: ' + Array.from(new Set(dup)).join(', ') + '.'; warn.style.display = ''; return; }
        close();
        onGoAll(chosen);
      } }
    ], true);
  }

  async function chooseImport(onGo, onGoAll) {
    let file;
    try { file = await pickJsonFile(); } catch (e) {
      dialog('Could not use that file', [el('p', { textContent: e.message })], [{ text: 'Close' }]);
      return;
    }
    let groups;
    try { groups = groupsInFile(file.data); } catch (e) {
      dialog('Could not use that file', [el('p', { textContent: e.message })], [{ text: 'Close' }]);
      return;
    }
    groups.forEach(g => { if (!g.portal && file.data && file.data.portal) g.portal = file.data.portal; });
    importDialog(file, groups, onGo, onGoAll);
  }

  function initManage() {
    const h1 = Array.from(document.querySelectorAll('h1')).find(h => clean(h.textContent) === 'Manage Groups');
    if (!h1) return;
    // The heading shares a row with the Create Group button: put the bar under the row.
    const bar = importBar(h1.parentElement, 'Import Group(s)', () => chooseImport(apiCreate, apiCreateAll));
    if (bar.querySelector('.csod-la-groups')) return;
    const exp = el('button', { type: 'button', className: 'csod-la-btn csod-la-groups', textContent: 'Export Groups' });
    statusEl = el('span', { className: 'csod-la-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    exp.addEventListener('click', () => { if (!busy) pickGroups(list => chooseFormat(0, fmt => exportGroups(list, fmt), list.length)); });
    const cmp = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Compare Exports' });
    cmp.addEventListener('click', () => { if (!busy) compareDialog(); });
    bar.prepend(exp);
    const use = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Group Usage' });
    use.addEventListener('click', () => { if (!busy) groupUsageDialog(null); });
    bar.append(cmp, use, statusEl, cancelBtn);
    buttons = Array.from(bar.querySelectorAll('.csod-la-btn:not(.sec)'));
  }

  // ---- "Export Group" in each row's Row Actions menu on Manage Groups
  //
  // The menu (View members, Copy, View Modification History) belongs to the page, so
  // the script remembers which row was clicked, and when that menu opens it adds an
  // "Export Group" item copied from the menu's own last item (same look). The group
  // is found from a link in the row, or else by the row's ID (Group ID) and Title.

  let menuRow = null, menuRowAt = 0;
  const MENU_TEXTS = ['View members', 'View Modification History'];

  function rememberRow(e) {
    if (!MANAGE_PATH.test(location.pathname)) return;
    const row = e.target.closest && e.target.closest('tr, [role="row"]');
    if (row && !row.closest('.csod-la-dlg')) { menuRow = row; menuRowAt = Date.now(); }
  }

  // Title, Group ID and internal ID of a row, using the table's own column headings.
  function rowGroup(row) {
    const cells = Array.from(row.querySelectorAll(':scope > td, :scope > th, :scope > [role="cell"], :scope > [role="gridcell"], :scope > [role="rowheader"]'));
    const table = row.closest('table, [role="table"], [role="grid"]');
    const heads = table ? Array.from(table.querySelectorAll('th, [role="columnheader"]')).filter(h => !row.contains(h)) : [];
    const col = name => {
      const i = heads.findIndex(h => clean(h.textContent).toLowerCase() === name);
      return i >= 0 && cells[i] ? clean(cells[i].textContent) : '';
    };
    const link = Array.from(row.querySelectorAll('a[href]')).map(a => (a.getAttribute('href').match(/\/groups\/(\d+)/) || [])[1]).find(Boolean) || '';
    return { title: col('title') || (cells[0] ? clean(cells[0].textContent) : ''), ref: col('id') || (cells[1] ? clean(cells[1].textContent) : ''), id: link };
  }

  const leafWith = (root, text) => Array.from(root.querySelectorAll('*')).find(n => !n.children.length && clean(n.textContent) === text) || null;

  // The open Row Actions menu, as { container, last } (last = its last item), or null.
  function findRowMenu() {
    const first = leafWith(document.body, MENU_TEXTS[0]);
    const last = first && leafWith(document.body, MENU_TEXTS[1]);
    if (!first || !last) return null;
    let box = first.parentElement;
    while (box && !box.contains(last)) box = box.parentElement;
    if (!box) return null;
    let item = last;
    while (item.parentElement !== box) item = item.parentElement;
    return { container: box, last: item };
  }

  function closeRowMenu(container) {
    const esc = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', esc));
    container.dispatchEvent(new KeyboardEvent('keydown', esc));
    setTimeout(() => {
      if (container.isConnected) ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach(t => document.body.dispatchEvent(new MouseEvent(t, { bubbles: true })));
    }, 150);
  }

  function addRowMenuItem() {
    if (!MANAGE_PATH.test(location.pathname) || !menuRow || Date.now() - menuRowAt > 10000) return;
    const m = findRowMenu();
    if (!m || m.container.querySelector('[data-csod-la-export]')) return;
    const row = menuRow;
    const item = m.last.cloneNode(true);
    item.setAttribute('data-csod-la-export', '');
    [item, ...item.querySelectorAll('[id]')].forEach(n => { if (n.id) n.id = n.id + '-csod-la-export'; });
    [item, ...item.querySelectorAll('[aria-selected], [aria-checked], [data-focused], [data-highlighted]')].forEach(n => {
      n.removeAttribute('aria-selected'); n.removeAttribute('aria-checked'); n.removeAttribute('data-focused'); n.removeAttribute('data-highlighted');
    });
    const text = leafWith(item, MENU_TEXTS[1]);
    if (text) text.textContent = 'Export Group'; else item.textContent = 'Export Group';
    if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '-1');
    const go = e => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closeRowMenu(m.container);
      if (busy) return;
      exportRowGroup(rowGroup(row));
    };
    item.addEventListener('click', go);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') go(e); });
    // Keep the page's own menu handlers from seeing presses on this item.
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup'].forEach(t => item.addEventListener(t, e => e.stopPropagation()));
    m.last.after(item);
  }

  async function exportRowGroup(g) {
    let id = g.id;
    if (!id) {
      try { id = await findGroupId(g.ref, g.title, null); } catch (e) { id = ''; }
    }
    if (!id) {
      dialog('Export Group', [el('p', { textContent: 'Could not find the group "' + (g.title || g.ref) + '" through the Groups API. Open the group and use Export Group on its page instead.' })], [{ text: 'Close' }]);
      return;
    }
    chooseFormat(0, fmt => exportGroups([{ id, title: g.title || g.ref }], fmt), 1);
  }

  // ---- Export groups: choose them from the Groups API's list, then read each one.
  // GET groups?Keyword=&SortBy=title&SortOrder=Ascending&PageNumber=&PageSize= -> { groups, totalCount }

  const PICK_SIZE = 50;

  function pickGroups(onGo) {
    const chosen = new Map();   // groupId -> title, kept across searches and pages
    let page = 1, total = 0, keyword = '', shown = [], loading = 0;
    const search = el('input', { type: 'search', placeholder: 'Title or Group ID (blank for all)', style: 'flex:1;min-width:160px;padding:5px' });
    // Active groups only (ticked by default): asks the list the way the Manage Groups page does
    // (no IncludeInactive), and also hides any inactive group that still comes back.
    const activeOnly = el('input', { type: 'checkbox', checked: true });
    activeOnly.addEventListener('change', () => { page = 1; load(); });
    let hidden = 0;
    search.setAttribute('aria-label', 'Search groups');
    const go = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Search' });
    const all = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Select all on this page' });
    const none = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Clear selection' });
    const prev = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Previous' });
    const next = el('button', { type: 'button', className: 'csod-la-btn sec', textContent: 'Next' });
    const pageInfo = el('span', { className: 'csod-la-status' });
    const count = el('span', { className: 'csod-la-status' });
    count.setAttribute('aria-live', 'polite');
    const rows = el('div', { className: 'csod-la-picklist' });
    const say = t => { rows.replaceChildren(el('p', { className: 'csod-la-status', textContent: t })); };
    const refresh = () => {
      count.textContent = chosen.size ? chosen.size + ' selected' : 'Tick the groups to export';
      exportBtn.disabled = !chosen.size;
      exportBtn.textContent = chosen.size ? 'Export ' + chosen.size + ' group' + (chosen.size === 1 ? '' : 's') : 'Export';
    };
    const draw = () => {
      rows.replaceChildren();
      if (!shown.length) { say(keyword ? 'No groups match "' + keyword + '".' : 'No groups.'); }
      shown.forEach(g => {
        const id = String(g.groupId);
        const box = el('input', { type: 'checkbox', checked: chosen.has(id) });
        box.addEventListener('change', () => { if (box.checked) chosen.set(id, g.title); else chosen.delete(id); refresh(); });
        const sub = [g.ref && g.ref !== g.title ? 'Group ID: ' + g.ref : '', g.parentGroupTitle ? 'Parent: ' + g.parentGroupTitle : '', g.active === false ? 'Inactive' : ''].filter(Boolean).join(' · ');
        rows.append(el('label', {}, box, el('span', {}, el('b', { textContent: g.title || '(untitled)' }), sub ? el('small', { textContent: sub }) : null)));
      });
      const pages = Math.max(1, Math.ceil(total / PICK_SIZE));
      pageInfo.textContent = total ? 'Page ' + page + ' of ' + pages + ' (' + total + ' group' + (total === 1 ? '' : 's') + ')' +
        (hidden ? ' · ' + hidden + ' inactive hidden on this page' : '') : '';
      prev.disabled = page <= 1;
      next.disabled = page >= pages;
    };
    const load = async () => {
      const mine = ++loading;
      say('Loading…');
      try {
        const q = new URLSearchParams({ SortBy: 'title', SortOrder: 'Ascending', PageNumber: String(page), PageSize: String(PICK_SIZE) });
        if (!activeOnly.checked) q.set('IncludeInactive', 'true');
        if (keyword) q.set('Keyword', keyword);
        const d = await groupsCall('GET', 'groups?' + q);
        if (mine !== loading) return;
        const got = (d && d.groups) || [];
        shown = activeOnly.checked ? got.filter(g => g.active !== false) : got;
        hidden = got.length - shown.length;
        total = (d && d.totalCount) || got.length;
        draw();
      } catch (e) {
        if (mine === loading) say('Could not load the groups: ' + (e.message || e));
      }
    };
    const doSearch = () => { keyword = clean(search.value); page = 1; load(); };
    go.addEventListener('click', doSearch);
    search.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    prev.addEventListener('click', () => { if (page > 1) { page--; load(); } });
    next.addEventListener('click', () => { page++; load(); });
    all.addEventListener('click', () => { shown.forEach(g => chosen.set(String(g.groupId), g.title)); draw(); refresh(); });
    none.addEventListener('click', () => { chosen.clear(); draw(); refresh(); });
    let exportBtn;
    dialog('Export Groups', [
      el('p', { textContent: 'Search, tick the groups you want (ticks are kept when you search again or change page), then click Export.' }),
      el('div', { className: 'csod-la-pickbar' }, search, go),
      el('div', { className: 'csod-la-pickbar' }, el('label', { style: 'display:flex;gap:6px;align-items:center;padding:0' }, activeOnly, el('span', { textContent: 'Active groups only' }))),
      rows,
      el('div', { className: 'csod-la-pickbar' }, prev, next, pageInfo),
      el('div', { className: 'csod-la-pickbar' }, all, none, count)
    ], [
      { text: 'Cancel', secondary: true },
      { text: 'Export', onClick: close => {
        if (!chosen.size) return;
        close();
        onGo(Array.from(chosen, ([id, title]) => ({ id, title })));
      } }
    ], true);
    exportBtn = Array.from(document.querySelectorAll('.csod-la-dlg')).pop().querySelector('.csod-la-foot button:last-child');
    refresh();
    load();
    search.focus();
  }

  function exportGroups(list, fmt) {
    run(async (progress, stop) => {
      const groups = [];
      for (let i = 0; i < list.length; i++) {
        if (stop.cancelled) throw cancelled();
        const { id, title } = list[i];
        const url = location.origin + '/ui/acl-admin-ui/app/groups/' + id;
        const p = part => progress('Group ' + (i + 1) + ' of ' + list.length + ': ' + title + ' · ' + part + '…');
        p('reading');
        try {
          groups.push(await readGroupBest(id, url, stop, p, () => readGroupAt(url, stop, p)));
        } catch (e) {
          if (e.cancelled || stop.cancelled) throw cancelled();
          groups.push({ title, groupId: id, url, fields: [], sections: [], notes: [], warnings: ['Could not be read: ' + (e.message || e)] });
        }
      }
      progress('');
      previewFiles({ format: GROUP_FORMAT, version: FORMAT_VERSION, script: SCRIPT_VERSION, exportedAt: new Date().toISOString(), portal: location.hostname, groups }, fmt);
    });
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
    if (MANAGE_PATH.test(location.pathname)) { addCss(); initManage(); return; }
    if (/^\/ui\/acl-admin-ui\//i.test(location.pathname)) {   // another groups page: no button
      const old = document.querySelector('.csod-la-bar');
      if (old && !busy) old.remove();
      return;
    }
    const r = routeOf(location);
    if (r !== ROUTE_LIST && r !== ROUTE_SUMMARY && r !== ROUTE_DETAIL) return;
    addCss();
    if (r === ROUTE_LIST) initList();
    else if (r === ROUTE_SUMMARY) initSummary();
    else initDetail();
  }

  if (typeof window !== 'undefined' && window.__CSOD_LA_TEST && window.__CSOD_LA_TEST !== 'ui') return;

  init();
  document.addEventListener('click', rememberRow, true);
  document.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') rememberRow(e); }, true);
  // The page redraws parts of itself (search, filters, paging): put the boxes and bar back.
  let pending = false;
  new MutationObserver(() => {
    addRowMenuItem();   // a Row Actions menu just opened: add Export Group right away
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; init(); }, 300);
  }).observe(document.body, { childList: true, subtree: true });
})();
