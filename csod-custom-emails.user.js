// ==UserScript==
// @name         Cornerstone - Export and import custom emails
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      2.2.0
// @description  Adds "Export emails" and "Import emails" buttons wherever Cornerstone edits custom emails (ILT sessions, curricula, materials, online training and other learning objects), and "Export this email" and "Import into this email" buttons to an open email, including the admin emails under Email Administration. Export saves custom emails to a JSON file; import adds them to another item or fills in the open email.
// @match        https://*.csod.com/LMS/*
// @match        https://*.csod.com/Email/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works
 * ------------
 * Cornerstone edits custom emails with one shared WebForms control
 * (loEmailControl, with emailControl inside it) on many pages: the Emails
 * step of an ILT session (session_create_email.aspx), curricula and
 * materials (…/Curricula/NewUI/Emails.aspx, …/Material/NewUI/Emails.aspx),
 * the combined training editor (ManageTrainingEditCombined.aspx) and others.
 * Email Administration (/Email/AdminEmailEdit.aspx) edits one email with
 * the same fields, but outside that control: there only the one-email
 * buttons appear.
 *
 * The script runs on every LMS and Email page and does nothing unless an email form is
 * there. Field names are kept relative to the control, so a file exported
 * in one area can be imported in another.
 *
 * The page is an ASP.NET WebForms page. There is no JSON API:
 * every button (Edit, Back, Add Email, Add recipient, Save) posts the whole
 * form back to the same URL, and the server answers with the next page.
 *
 * This script does the same posts with fetch(), in the background, and reads
 * the answers with DOMParser. Nothing on screen changes while it works.
 *
 * Export: for each custom email, post its Edit button, read the form
 *   (title, from, reply-to, type, timing, language, condition, recipients,
 *   Cc, availability, subject, format, body), then post Back.
 *
 * Import: switch the item to "Custom Emails" if needed, then for each
 *   chosen email post "Add Email" on the matching trigger, add the
 *   recipients, Cc and availability one at a time (each is a postback),
 *   fill in the rest and post Save. At the end the page is reloaded through
 *   one ordinary postback so you see the result, then you click Save or Next
 *   on the item as usual.
 *
 * Limits
 *   - A named person in Send To or Cc is chosen through a user search popup,
 *     and the page shows only the name, not the user ID. Those people are
 *     listed at the end so you can add them by hand.
 *   - Availability is copied by OU ID, so it is only copied within the same
 *     portal. From another portal it is listed for you to add by hand.
 *   - An email whose trigger already has an email with the same title is
 *     skipped, so running the import twice does not make duplicates.
 */

(function () {
  'use strict';

  const FORMAT = 'csod-session-emails';
  const FORMAT_VERSION = 1;
  const RESULT_KEY = 'csod-se-result';

  // ---------------------------------------------------------------- helpers

  const $q = (root, sel) => root.querySelector(sel);
  const $$ = (root, sel) => Array.from(root.querySelectorAll(sel));
  const clean = s => (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const norm = s => clean(s).toLowerCase();
  const byName = (doc, name) => $q(mainForm(doc), '[name="' + name + '"]');

  function mainForm(doc) {
    const opt = doc.querySelector('input[name$="$EmailOption"], input[name$="$txtTitle"]');
    return (opt && opt.form) || doc.forms.aspnetForm || doc.querySelector('form');
  }

  // What the page edits, for messages.
  function itemName() {
    const p = location.pathname.toLowerCase();
    if (p.includes('session_create_email')) return 'session';
    if (p.includes('/curricula/')) return 'curriculum';
    if (p.includes('/material/')) return 'material';
    if (p.includes('/event')) return 'event';
    if (p.startsWith('/email/')) return 'email';
    return 'training';
  }

  // "...$loEmailControl$" — present on the list and on the edit form.
  function emailPrefix(doc) {
    const el = $q(doc, 'input[name$="$EmailOption"]');
    return el ? el.name.slice(0, -'EmailOption'.length) : null;
  }

  // The name prefix of an open email form: "...$emailControl" inside the
  // learning-object control, "ctl00$ContentPlaceHolder1" on an admin email.
  // A form is one with a title and a subject under the same prefix.
  function ctrlPrefix(doc) {
    for (const el of $$(doc, 'input[name$="$txtTitle"]')) {
      const p = el.name.slice(0, -'$txtTitle'.length);
      if ($q(doc, '[name="' + p + '$txtSubject"]')) return p;
    }
    return null;
  }

  const isEditing = doc => !!ctrlPrefix(doc);

  // The control name a link or autopostback control posts back as.
  function postbackTarget(el) {
    const s = (el.getAttribute('href') || '') + ' ' + (el.getAttribute('onclick') || '') + ' ' + (el.getAttribute('onchange') || '');
    const m = s.match(/__doPostBack\(\\?['"]([^'"\\]+)/) || s.match(/WebForm_PostBackOptions\("([^"]+)"/);
    return m ? m[1] : null;
  }

  // The name/value pairs a browser would post for this form.
  function serialize(doc, target, overrides) {
    const pairs = [];
    for (const el of mainForm(doc).elements) {
      const name = el.name;
      if (!name || el.disabled) continue;
      const type = (el.type || '').toLowerCase();
      if (el.tagName === 'INPUT') {
        if (['submit', 'image', 'button', 'reset', 'file'].includes(type)) continue;
        if (type === 'checkbox' || type === 'radio') {
          if (el.checked) pairs.push([name, el.hasAttribute('value') ? el.getAttribute('value') : 'on']);
          continue;
        }
        pairs.push([name, el.value]);
      } else if (el.tagName === 'SELECT') {
        if (el.multiple) { for (const o of el.options) if (o.selected) pairs.push([name, o.value]); }
        else if (el.options.length) pairs.push([name, el.value]);
      } else if (el.tagName === 'TEXTAREA') {
        pairs.push([name, el.value]);
      }
    }
    const set = (n, v) => {
      for (let i = pairs.length - 1; i >= 0; i--) if (pairs[i][0] === n) pairs.splice(i, 1);
      if (v === false || v == null) return;
      pairs.push([n, v === true ? 'on' : String(v)]);
    };
    set('__EVENTTARGET', target || '');
    set('__EVENTARGUMENT', '');
    for (const [n, v] of overrides || []) set(n, v);
    return pairs;
  }

  function formAction(doc) {
    return new URL(mainForm(doc).getAttribute('action') || location.href, location.href).href;
  }

  async function post(doc, target, overrides) {
    const res = await fetch(formAction(doc), {
      method: 'POST',
      body: new URLSearchParams(serialize(doc, target, overrides)),
      credentials: 'same-origin'
    });
    if (!res.ok) throw new Error('Cornerstone answered ' + res.status + ' ' + res.statusText + '.');
    const next = new DOMParser().parseFromString(await res.text(), 'text/html');
    if (!mainForm(next) || !(emailPrefix(next) || ctrlPrefix(next))) {
      throw new Error('Cornerstone sent back a different page (signed out, or the page has changed). Reload and try again.');
    }
    return next;
  }

  // The HTML editor (Telerik RadEditor) posts its body in its own format:
  // only these characters are escaped, always as lowercase %xx, and
  // everything else (spaces, / . @, accented and curly characters) stays
  // as it is. Cornerstone decodes only that format, so a body escaped any
  // other way (for example by encodeURIComponent) shows up as %3C… text.
  const EDITOR_ESCAPED = /[%<>=":;,&!()?#']/g;

  function editorEncode(html) {
    return String(html).replace(EDITOR_ESCAPED, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'));
  }

  function editorDecode(raw) {
    try { return decodeURIComponent(raw); } catch (e) {
      return String(raw).replace(/%([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
    }
  }

  // Any body from a file, in the editor's format.
  const editorNormalize = raw => typeof raw === 'string' ? editorEncode(editorDecode(raw)) : raw;

  // --------------------------------------------------------------- reading

  // The trigger list with its emails, as shown on the Emails step.
  function parseList(doc) {
    const events = new Map();
    for (const span of $$(doc, 'span[id$="_eventTitle"]')) {
      const m = span.id.match(/rptEvent_(ctl\d+)_eventTitle$/);
      if (!m) continue;
      const tr = span.closest('tr');
      const cells = tr ? tr.cells : [];
      const add = tr && $q(tr, 'a[data-tag="AddEmailLink"]');
      events.set(m[1], {
        key: m[1],
        title: clean(span.textContent),
        type: clean(cells[1] && cells[1].textContent),
        addTarget: add ? postbackTarget(add) : null,
        emails: []
      });
    }
    for (const a of $$(doc, 'a[data-tag="editButton"]')) {
      const m = a.id.match(/rptEvent_(ctl\d+)_rptEmail_ctl\d+_editButton$/);
      const ev = m && events.get(m[1]);
      if (!ev) continue;
      const tr = a.closest('tr');
      const c = Array.from(tr.cells).map(td => clean(td.textContent));
      const idSpan = $q(tr, 'span[emailid]');
      const chk = idSpan && $q(idSpan, 'input[type="checkbox"]');
      ev.emails.push({
        title: c[0], category: c[1], recipients: c[2], availability: c[3],
        customOrDefault: c[4], language: c[5],
        active: chk ? chk.checked : null,
        activeName: chk ? chk.name : null,
        emailId: idSpan ? idSpan.getAttribute('emailid') : null,
        editTarget: postbackTarget(a)
      });
    }
    const opt = $q(doc, 'input[name$="$EmailOption"]:checked');
    return { emailOption: opt ? opt.value : null, events: [...events.values()] };
  }

  // Controls handled on their own (recipients, availability) or that are
  // page plumbing, not settings.
  const SKIP_FIELD = /OrgUnitFilter|rptRecipients|[$_](userFullName|userid|userCc|useridCc|lstEmailRecipient|lstEmailRecipientCc)$|ClientState$|_postback$|dialogOpener|ChkAllButton/;

  function chipList(doc, pre, kind) {
    const sel = byName(doc, pre + '$lstEmailRecipient' + kind);
    const options = sel ? Array.from(sel.options) : [];
    return $$(doc, 'a[href*="' + pre + '$rptRecipients' + kind + '$"]').map(a => {
      // The name is next to the remove link, in the same box (learning
      // objects) or in the span beside it (admin emails).
      const text = clean(a.parentElement.textContent) || clean(a.parentElement.parentElement.textContent);
      const o = options.find(x => norm(x.text) === norm(text));
      return o ? { kind: 'role', value: o.value, text } : { kind: 'user', text };
    });
  }

  function availabilityRows(doc) {
    return $$(doc, 'input[name*="$OrgUnitFilter$SelectedList$"][name$="$OuID"]').map(h => {
      const base = h.name.slice(0, -'$OuID'.length);
      const sub = byName(doc, base + '$chkIncludeSubs');
      const row = h.closest('tr');
      // The label is in the first cell (learning objects) or after the
      // remove button (admin emails).
      const texts = row ? Array.from(row.cells).map(c => clean(c.textContent)).filter(Boolean) : [];
      const label = texts.find(t => / in [^:]+: /.test(t)) || texts[0] || '';
      const m = label.match(/^.*? in (.+?): (.*?)(?: \(([^()]*)\))?$/);
      return {
        base, ouId: h.value, label,
        type: m ? m[1] : '', name: m ? m[2] : label, ref: m && m[3] ? m[3] : '',
        includeSubs: sub ? sub.checked : null
      };
    });
  }

  // Everything in an open email form.
  function parseEmail(doc) {
    const pre = ctrlPrefix(doc);
    const preU = pre.replace(/\$/g, '_');
    const fields = {};
    for (const el of mainForm(doc).elements) {
      const n = el.name;
      if (!n || !(n.startsWith(pre) || n.startsWith(preU))) continue;
      const key = n.slice(pre.length);
      if (SKIP_FIELD.test(key)) continue;
      const type = (el.type || '').toLowerCase();
      if (el.tagName === 'INPUT') {
        if (['submit', 'image', 'button', 'reset', 'file'].includes(type)) continue;
        if (type === 'checkbox') fields[key] = el.checked;
        else if (type === 'radio') { if (el.checked) fields[key] = el.getAttribute('value'); }
        else if (type === 'hidden') { if (/_data$/.test(key)) fields[key] = el.value; }
        else fields[key] = el.value;
      } else if (el.tagName === 'SELECT') {
        fields[key] = el.value;
      } else if (el.tagName === 'TEXTAREA') {
        fields[key] = el.value;
      }
    }
    const val = k => fields[k];
    let body = val('$radeditorCntrl');
    if (typeof body === 'string') { try { body = decodeURIComponent(body); } catch (e) { /* keep raw */ } }
    return {
      summary: {
        title: val('$txtTitle'),
        subject: val('$txtSubject'),
        from: val('$txtReturnAddress'),
        replyTo: val('$txtReplyToAddress'),
        active: val('$chkActive'),
        condition: val('$txtCondition') || '',
        format: val('$rblEmailMode') === '0' ? 'Plain text' : 'HTML',
        bodyHtml: body
      },
      recipients: chipList(doc, pre, ''),
      cc: chipList(doc, pre, 'Cc'),
      availability: availabilityRows(doc).map(({ base, ...r }) => r),
      fields
    };
  }

  // ---------------------------------------------------------------- export

  // stop: optional { cancelled } flag, checked between emails so the server
  // is always left on the email list, never inside an open email.
  async function exportEmails(progress, stop) {
    let doc = document;
    if (isEditing(doc)) throw new Error('An email is open. Click Back to return to the email list, then export.');
    const list = parseList(doc);
    const all = list.events.flatMap(ev => ev.emails.map(em => ({ ev, em })));
    if (!all.length) {
      const what = itemName();
      throw new Error(list.emailOption && list.emailOption !== 'UseCustomEmails'
        ? 'This ' + what + ' does not use Custom Emails, so it has no custom emails to export. Export reads the emails in the Custom Emails list on this page.'
        : 'No emails are showing in this ' + what + '\'s email list. Export reads only the emails you can see in the list on this page, so the ' + what +
          ' must use Custom Emails and its emails must be showing (expand any collapsed triggers). Then click Export emails again.');
    }

    const out = {
      format: FORMAT,
      version: FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      portal: location.hostname,
      area: itemName(),
      emailOption: list.emailOption,
      emails: []
    };
    let i = 0;
    for (const { ev, em } of all) {
      if (stop && stop.cancelled) { out.stopped = { done: out.emails.length, total: all.length }; break; }
      progress('Reading ' + (++i) + ' of ' + all.length + ': ' + em.title);
      const ed = await post(doc, em.editTarget);
      if (!isEditing(ed)) throw new Error('Could not open "' + em.title + '".');
      const d = parseEmail(ed);
      out.emails.push({
        trigger: { title: ev.title, type: ev.type },
        title: em.title,
        category: em.category,
        customOrDefault: em.customOrDefault,
        language: em.language,
        active: em.active,
        ...d
      });
      doc = await post(ed, ctrlPrefix(ed) + '$cmdBack');
    }
    return out;
  }

  // ---------------------------------------------------------------- import

  function findTrigger(list, t) {
    return list.events.find(e => norm(e.title) === norm(t.title) && norm(e.type) === norm(t.type)) ||
      list.events.find(e => norm(e.title) === norm(t.title));
  }

  // Active emails in the list that the file does not have (same trigger and title).
  function notInFile(doc, file) {
    const inFile = (ev, em) => file.emails.some(f => norm(f.title) === norm(em.title) &&
      (!f.trigger || norm(f.trigger.title) === norm(ev.title)));
    return parseList(doc).events.flatMap(ev => ev.emails
      .filter(em => em.active && em.activeName && !inFile(ev, em))
      .map(em => ({ label: ev.title + ' › ' + em.title, name: em.activeName })));
  }

  function visibleErrors(doc) {
    return $$(doc, 'span.error, .error-message, .cso-error')
      .filter(s => !/display\s*:\s*none/i.test(s.getAttribute('style') || '') && clean(s.textContent))
      .map(s => clean(s.textContent))
      .filter((t, i, a) => a.indexOf(t) === i)
      .join(' ');
  }

  async function addOne(doc, trigger, em, opts, note) {
    const opened = await post(doc, trigger.addTarget);
    if (!isEditing(opened)) throw new Error('"Add Email" did not open a new email.');
    const { doc: filled, pairs } = await fillForm(opened, em, opts, note);
    const pre = ctrlPrefix(filled);
    const d = await post(filled, pre + '$cmdSave', pairs);
    if (isEditing(d)) {
      const err = new Error(visibleErrors(d) || 'Cornerstone did not accept the email.');
      try { err.doc = await post(d, ctrlPrefix(d) + '$cmdBack'); } catch (e) { /* keep the old state */ }
      throw err;
    }
    return d;
  }

  // Fill an open email form (new or existing) from an exported email.
  // Recipients, Cc and availability each need a postback; the plain fields
  // come back as name/value pairs to send with the final post.
  async function fillForm(d, em, opts, note) {
    const pre = ctrlPrefix(d);
    const preU = pre.replace(/\$/g, '_');

    const fieldName = k => [pre + k, preU + k].find(n => byName(d, n));
    const fieldPairs = () => Object.entries(em.fields || {})
      .map(([k, v]) => [fieldName(k), /radeditorCntrl$/.test(k) ? editorNormalize(v) : v]).filter(p => p[0]);

    // Plain text uses a different editor, so switch first.
    if (em.fields && em.fields['$rblEmailMode'] === '0') {
      const r = $q(d, 'input[name="' + pre + '$rblEmailMode"][value="0"]');
      if (r && !r.checked) d = await post(d, postbackTarget(r) || pre + '$rblEmailMode$1', [...fieldPairs(), [r.name, '0']]);
    }

    // Send To and Cc: one postback per role.
    for (const [items, kind, button, label] of [[em.recipients, '', '$AddRecipientButton', 'Send To'], [em.cc, 'Cc', '$AddCCButton', 'Cc']]) {
      for (const r of items || []) {
        if (chipList(d, pre, kind).some(c => norm(c.text) === norm(r.text))) continue;
        if (r.kind !== 'role') { note('Add ' + r.text + ' to ' + label + ' by hand.'); continue; }
        const sel = byName(d, pre + '$lstEmailRecipient' + kind);
        const options = sel ? Array.from(sel.options) : [];
        const o = options.find(x => x.value === r.value && norm(x.text) === norm(r.text)) || options.find(x => norm(x.text) === norm(r.text));
        if (!o) { note('"' + r.text + '" is not offered for this trigger, so it was not added to ' + label + '.'); continue; }
        d = await post(d, pre + button, [...fieldPairs(), [sel.name, o.value]]);
        if (!chipList(d, pre, kind).some(c => norm(c.text) === norm(r.text))) note('Could not add "' + r.text + '" to ' + label + '.');
      }
    }

    // Availability: choose the criteria type, then send the OU as the
    // picker popup would.
    const has = id => availabilityRows(d).some(x => x.ouId === String(id));
    for (const a of em.availability || []) {
      if (has(a.ouId)) continue;
      if (!opts.samePortal) { note('Set availability by hand: ' + a.label + '.'); continue; }
      const f = pre + '$OrgUnitFilter$';
      const sel = byName(d, f + 'OrgUnitTypeList');
      const options = sel ? Array.from(sel.options) : [];
      const o = options.find(x => norm(x.text) === norm(a.type)) ||
        (/corporation|all users/i.test(a.type) ? options.find(x => x.value === '-1') : null);
      if (!o) { note('Set availability by hand: ' + a.label + '.'); continue; }
      d = await post(d, f + 'OrgUnitTypeList', [...fieldPairs(), [sel.name, o.value]]);
      if (!has(a.ouId) && o.value !== '-1') {
        d = await post(d, '', [...fieldPairs(), [sel.name, o.value],
          [f + 'OuIdField', a.ouId], [f + 'OuNameField', a.name], [f + 'OuRefIdField', a.ref || '']]);
      }
      if (!has(a.ouId)) note('Could not set availability: ' + a.label + '.');
    }
    const subs = availabilityRows(d).map(row => {
      const a = (em.availability || []).find(x => x.ouId === row.ouId);
      return a && a.includeSubs != null ? [row.base + '$chkIncludeSubs', a.includeSubs] : null;
    }).filter(Boolean);

    const missing = Object.keys(em.fields || {}).filter(k => !fieldName(k));
    if (missing.length) note('Not on this trigger\'s form, so not copied: ' + missing.map(k => k.replace(/^[$_]/, '')).join(', ') + '.');

    return { doc: d, pairs: [...fieldPairs(), ...subs] };
  }

  // ------------------------------------------------- one email (edit page)

  // The trigger heading above an open email form.
  function openTrigger(doc) {
    const st = $q(doc, 'input[id$="emailControl_pnlAction_state"]');
    const h = (st && st.previousElementSibling) || $q(doc, 'span[id$="_lblAction"]');
    return { title: h ? clean(h.textContent) : '', type: '' };
  }

  // The open email as it is on screen, unsaved edits included.
  function exportOpen() {
    const d = parseEmail(document);
    const editorId = ctrlPrefix(document).replace(/\$/g, '_') + '_radeditorCntrl';
    try {
      const ed = window.$find && window.$find(editorId);
      if (ed && typeof ed.get_html === 'function') {
        const html = ed.get_html(true);
        d.fields.$radeditorCntrl = editorEncode(html);
        d.summary.bodyHtml = html;
      }
    } catch (e) { /* use the saved body */ }
    const typeSel = byName(document, ctrlPrefix(document) + '$lstType');
    return {
      format: FORMAT,
      version: FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      portal: location.hostname,
      area: itemName(),
      emails: [{
        trigger: openTrigger(document),
        title: d.summary.title,
        category: typeSel && typeSel.selectedIndex >= 0 ? clean(typeSel.options[typeSel.selectedIndex].text) : '',
        active: d.summary.active,
        ...d
      }]
    };
  }

  async function importIntoOpen(file, em, progress) {
    const notes = [];
    const here = openTrigger(document);
    if (em.trigger && here.title && norm(em.trigger.title) !== norm(here.title)) {
      notes.push('This email came from the "' + em.trigger.title + '" trigger; the open form is for "' + here.title + '".');
    }
    if (chipList(document, ctrlPrefix(document), '').length || chipList(document, ctrlPrefix(document), 'Cc').length) {
      notes.push('Recipients already on the form were kept; the file\'s recipients were added to them.');
    }
    progress('Filling in the form');
    const samePortal = !file.portal || file.portal === location.hostname;
    const { doc, pairs } = await fillForm(document, em, { samePortal }, n => notes.push(n));
    return { doc, pairs, result: { single: true, title: em.title, notes } };
  }

  // Choose "Custom Emails" in the background. On System Defaults or No Emails,
  // Cornerstone leaves the triggers off the page; this brings them (and the
  // default emails it copies in) into the returned page. Nothing is saved.
  async function switchToCustom(doc, progress) {
    const custom = $q(doc, 'input[name$="$EmailOption"][value="UseCustomEmails"]');
    if (!custom) throw new Error('This page has no "Custom Emails" option.');
    if (custom.checked) return doc;
    progress('Turning on Custom Emails');
    const next = await post(doc, postbackTarget(custom) || custom.name.replace(/EmailOption$/, 'UseCustomEmails'),
      [[custom.name, 'UseCustomEmails']]);
    if (!parseList(next).events.length) throw new Error('Cornerstone did not show the Custom Emails triggers after switching to Custom Emails. Choose Custom Emails on the page, then import.');
    return next;
  }

  // startDoc: the list to import into; a page already switched by switchToCustom.
  async function importEmails(file, chosen, progress, stop, startDoc) {
    let doc = startDoc || document;
    if (isEditing(doc)) throw new Error('An email is open. Click Back to return to the email list, then import.');
    const result = { added: [], skipped: [], failed: [], notes: [] };
    const samePortal = !file.portal || file.portal === location.hostname;

    if (!startDoc) doc = await switchToCustom(doc, progress);

    let i = 0;
    for (const em of chosen) {
      const label = em.trigger.title + ' › ' + em.title;
      if (stop && stop.cancelled) {
        result.stopped = chosen.slice(i).map(x => x.trigger.title + ' › ' + x.title);
        break;
      }
      progress('Adding ' + (++i) + ' of ' + chosen.length + ': ' + em.title);
      const t = findTrigger(parseList(doc), em.trigger);
      if (!t || !t.addTarget) { result.failed.push(label + ': this ' + itemName() + ' has no such trigger.'); continue; }
      if (t.emails.some(x => norm(x.title) === norm(em.title))) { result.skipped.push(label + ': already there.'); continue; }
      const notes = [];
      try {
        doc = await addOne(doc, t, em, { samePortal }, n => notes.push(n));
        result.added.push(label);
      } catch (e) {
        if (e.doc) doc = e.doc;
        result.failed.push(label + ': ' + e.message);
      }
      for (const n of notes) result.notes.push(em.title + ': ' + n);
    }
    return { doc, result, changed: doc !== document };
  }

  // Show the server's latest state by posting it once, as a normal page load.
  function reloadWith(doc, overrides) {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = formAction(doc);
    form.style.display = 'none';
    for (const [n, v] of serialize(doc, '', overrides)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = n;
      input.value = v;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    HTMLFormElement.prototype.submit.call(form);
  }

  // ---------------------------------------------------------------- test hook

  if (typeof window !== 'undefined' && window.__CSOD_SE_TEST) {
    window.__CSOD_SE = { parseList, parseEmail, serialize, postbackTarget, ctrlPrefix, emailPrefix, isEditing, availabilityRows, findTrigger, openTrigger, fillForm, notInFile, editorEncode, editorDecode, editorNormalize };
    return;
  }

  // ---------------------------------------------------------------- UI

  const CSS = `
  .csod-se-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0 12px;font:14px/1.4 Arial,sans-serif}
  .csod-se-btn{background:#1048ca;color:#fff;border:0;border-radius:4px;padding:6px 12px;cursor:pointer;font:inherit}
  .csod-se-btn.sec{background:#fff;color:#1048ca;border:1px solid #1048ca}
  .csod-se-btn:disabled{opacity:.5;cursor:default}
  .csod-se-status{color:#525252}
  .csod-se-ov{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100000;display:flex;align-items:center;justify-content:center;font:14px/1.45 Arial,sans-serif}
  .csod-se-dlg{background:#fff;border-radius:6px;max-width:720px;width:92vw;max-height:86vh;display:flex;flex-direction:column;box-shadow:0 8px 30px rgba(0,0,0,.3)}
  .csod-se-dlg h2{margin:0;padding:16px 20px 8px;font-size:18px}
  .csod-se-body{padding:4px 20px 12px;overflow:auto}
  .csod-se-body ul{margin:4px 0 12px;padding-left:20px}
  .csod-se-row{display:flex;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px solid #eee}
  .csod-se-row small{color:#6f6f6f;display:block}
  .csod-se-foot{display:flex;gap:8px;justify-content:flex-end;padding:12px 20px;border-top:1px solid #e0e0e0}
  .csod-se-warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:6px 10px;margin:6px 0}`;

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }

  function dialog(title, bodyNodes, buttons) {
    const foot = el('div', { className: 'csod-se-foot' });
    const box = el('div', { className: 'csod-se-dlg' }, el('h2', { textContent: title }), el('div', { className: 'csod-se-body' }, ...bodyNodes), foot);
    const ov = el('div', { className: 'csod-se-ov' }, box);
    const close = () => ov.remove();
    for (const b of buttons) {
      const btn = el('button', { type: 'button', className: 'csod-se-btn' + (b.secondary ? ' sec' : ''), textContent: b.text });
      btn.addEventListener('click', () => b.onClick ? b.onClick(close, btn) : close());
      foot.append(btn);
    }
    document.body.append(ov);
    return { close, box };
  }

  function listBlock(heading, items) {
    if (!items.length) return null;
    return el('div', {}, el('b', { textContent: heading }), el('ul', {}, ...items.map(t => el('li', { textContent: t }))));
  }

  function showResult(r) {
    if (r.single) {
      dialog('Email import', [
        el('p', { textContent: 'The form is filled in from "' + r.title + '". Nothing is saved yet.' }),
        el('div', { className: 'csod-se-warn', textContent: 'Check the form, then click Save on the email.' }),
        listBlock('Notes and things to do by hand', r.notes)
      ].filter(Boolean), [{ text: 'Close' }]);
      return;
    }
    const off = r.deactivated || [];
    const stopped = r.stopped || [];
    const nodes = [
      el('p', { textContent: r.added.length + ' added, ' + r.skipped.length + ' skipped, ' + r.failed.length + ' failed' + (off.length ? ', ' + off.length + ' turned off' : '') + (stopped.length ? ', ' + stopped.length + ' not added (cancelled).' : '.') }),
      stopped.length ? el('div', { className: 'csod-se-warn', textContent: 'You cancelled the import. The emails added before that are kept.' + (r.turnOffSkipped ? ' No emails were turned off.' : '') }) : null,
      r.added.length || off.length ? el('div', { className: 'csod-se-warn', textContent: 'Check the emails in the list, then click Save (or Next) on the ' + itemName() + ' as you normally would.' + (off.length ? ' Turned-off emails are unticked in the Active column until you save.' : '') }) : null,
      listBlock('Added', r.added),
      listBlock('Turned off (not in the file)', off),
      listBlock('Skipped', r.skipped),
      listBlock('Failed', r.failed),
      listBlock('Not added (cancelled)', stopped),
      listBlock('Do these by hand', r.notes)
    ].filter(Boolean);
    dialog('Email import', nodes, [{ text: 'Close' }]);
  }

  function download(obj, title) {
    const stamp = new Date().toISOString().slice(0, 10);
    const safe = (title || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'cornerstone-emails-' + (safe ? safe + ' ' : '') + stamp + '.json' });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // On System Defaults or No Emails, look at the Custom Emails list first (in
  // the background) so the dialog can match triggers and spot copied-in defaults.
  function chooseEmails(file) {
    const opt = parseList(document).emailOption;
    if (opt === 'UseCustomEmails') { showChooser(file, document); return; }
    run(async progress => {
      const doc = await switchToCustom(document, progress);
      showChooser(file, doc, opt);
    });
  }

  function showChooser(file, listDoc, wasOption) {
    const switched = listDoc !== document;
    const list = parseList(listDoc);
    const samePortal = !file.portal || file.portal === location.hostname;
    const rows = file.emails.map(em => {
      const t = findTrigger(list, em.trigger);
      const exists = t && t.emails.some(x => norm(x.title) === norm(em.title));
      const why = !t || !t.addTarget ? 'This ' + itemName() + ' has no "' + em.trigger.title + '" trigger.' : exists ? 'Already in this ' + itemName() + '.' : '';
      const box = el('input', { type: 'checkbox', checked: !why, disabled: !t || !t.addTarget });
      const s = em.summary || {};
      const detail = [em.category, s.subject ? 'Subject: ' + s.subject : '',
        'To: ' + ((em.recipients || []).map(r => r.text).join(', ') || '—'),
        (em.cc || []).length ? 'Cc: ' + em.cc.map(r => r.text).join(', ') : ''].filter(Boolean).join(' · ');
      return { em, box, node: el('label', { className: 'csod-se-row' }, box,
        el('span', {}, el('b', { textContent: em.trigger.title + ' › ' + em.title }),
          el('small', { textContent: detail }), why ? el('small', { textContent: why }) : null)) };
    });
    const nodes = [
      el('p', { textContent: 'Exported ' + (file.exportedAt || '').slice(0, 10) + ' from ' + (file.portal || 'an unknown portal') + '. Choose the emails to add to this ' + itemName() + '.' }),
      samePortal ? null : el('div', { className: 'csod-se-warn', textContent: 'This file comes from another portal. Availability (OUs) will not be copied; you will get a list to set by hand.' }),
      switched ? el('div', { className: 'csod-se-warn', textContent: 'This ' + itemName() + ' uses ' +
        (wasOption === 'UseNoEmail' ? 'No Emails' : 'System Defaults') + '. Importing switches it to Custom Emails. ' +
        'The list below is checked against the Custom Emails triggers, including any default emails Cornerstone copies in when it switches. Nothing changes unless you click Import.' }) : null,
      ...rows.map(r => r.node)
    ].filter(Boolean);

    // Option: turn off active emails that the file does not have.
    const current = notInFile(listDoc, file);
    const turnOff = el('input', { type: 'checkbox' });
    const offNote = current.length
      ? (switched ? 'After switching, these would be on: ' : 'These are on now: ') + current.map(x => x.label).join('; ') + '.'
      : 'Every active email in this ' + itemName() + ' is in the file, so none would be turned off now.';
    nodes.push(el('label', { className: 'csod-se-row', style: 'margin-top:10px;border-top:2px solid #e0e0e0;padding-top:10px' }, turnOff,
      el('span', {}, el('b', { textContent: 'Turn off emails that are not in the file' }),
        el('small', { textContent: 'Unticks Active for every email in this ' + itemName() + ' that is on but is not in the file (matched by trigger and title). ' + offNote }))));

    dialog('Import emails', nodes, [
      { text: 'Cancel', secondary: true },
      { text: 'Import', onClick: async (close, btn) => {
        const chosen = rows.filter(r => r.box.checked).map(r => r.em);
        if (!chosen.length && !turnOff.checked) return;
        close();
        await run(async (progress, stop) => {
          const { doc, result, changed } = await importEmails(file, chosen, progress, stop, switched ? listDoc : null);
          // Cancelled: keep what was added, but turn nothing off.
          if (result.stopped && turnOff.checked) result.turnOffSkipped = true;
          const off = turnOff.checked && !result.stopped ? notInFile(doc, file) : [];
          result.deactivated = off.map(x => x.label);
          if (changed || off.length) {
            sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
            progress('Loading the updated list…');
            reloadWith(doc, off.map(x => [x.name, false]));
            return true;
          }
          showResult(result);
        }, { cancellable: true });
      } }
    ]);
  }

  function chooseOne(file) {
    const here = openTrigger(document);
    const emails = file.emails;
    const startIdx = Math.max(0, emails.findIndex(e => e.trigger && norm(e.trigger.title) === norm(here.title)));
    const radios = emails.map((em, i) => {
      const r = el('input', { type: 'radio', name: 'csod-se-one', checked: i === startIdx });
      const s = em.summary || {};
      return { em, r, node: el('label', { className: 'csod-se-row' }, r,
        el('span', {}, el('b', { textContent: (em.trigger ? em.trigger.title + ' › ' : '') + em.title }),
          el('small', { textContent: [em.category, s.subject ? 'Subject: ' + s.subject : ''].filter(Boolean).join(' · ') }))) };
    });
    const samePortal = !file.portal || file.portal === location.hostname;
    const nodes = [
      el('p', { textContent: 'Fill in the open email form' + (here.title ? ' (trigger: ' + here.title + ')' : '') + ' from ' + (emails.length > 1 ? 'one of the emails in this file.' : 'this file.') + ' The form is not saved; you check it and click Save.' }),
      samePortal ? null : el('div', { className: 'csod-se-warn', textContent: 'This file comes from another portal. Availability (OUs) will not be copied.' }),
      ...radios.map(x => x.node)
    ].filter(Boolean);
    dialog('Import email', nodes, [
      { text: 'Cancel', secondary: true },
      { text: 'Fill in form', onClick: async close => {
        const pick = radios.find(x => x.r.checked) || radios[0];
        close();
        await run(async progress => {
          const { doc, pairs, result } = await importIntoOpen(file, pick.em, progress);
          sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
          progress('Loading the filled-in form…');
          reloadWith(doc, pairs);
          return true;
        });
      } }
    ]);
  }

  let busy = false;
  let statusEl, cancelBtn, buttons = [];
  let stopFlag = null;

  // opts.cancellable shows the Cancel button while the task runs. The task gets
  // a { cancelled } flag and stops at its next safe point (between emails).
  async function run(task, opts) {
    if (busy) return;
    busy = true;
    buttons.forEach(b => { b.disabled = true; });
    const stop = { cancelled: false };
    stopFlag = stop;
    if (opts && opts.cancellable) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = 'Cancel';
      cancelBtn.style.display = '';
    }
    const progress = t => { statusEl.textContent = t; };
    let keepBusy = false;
    try {
      keepBusy = await task(progress, stop) === true;
      if (!keepBusy) progress('');
    } catch (e) {
      progress('');
      dialog('Something went wrong', [el('p', { textContent: e.message || String(e) })], [{ text: 'Close' }]);
    } finally {
      cancelBtn.style.display = 'none';
      stopFlag = null;
      if (!keepBusy) { busy = false; buttons.forEach(b => { b.disabled = false; }); }
    }
  }

  function cancelRun() {
    if (!stopFlag || stopFlag.cancelled) return;
    stopFlag.cancelled = true;
    cancelBtn.disabled = true;
    cancelBtn.textContent = 'Stopping…';
    if (statusEl.textContent) statusEl.textContent += ' (stopping after this one…)';
  }

  function pickFile(onFile) {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      if (!f) return;
      let file;
      try { file = JSON.parse(await f.text()); } catch (e) {
        dialog('Import emails', [el('p', { textContent: 'That file is not valid JSON.' })], [{ text: 'Close' }]);
        return;
      }
      if (!file || file.format !== FORMAT || !Array.isArray(file.emails)) {
        dialog('Import emails', [el('p', { textContent: 'That file was not made by "Export emails".' })], [{ text: 'Close' }]);
        return;
      }
      if (!file.emails.length) {
        dialog('Import emails', [el('p', { textContent: 'That file has no emails in it.' })], [{ text: 'Close' }]);
        return;
      }
      onFile(file);
    });
    input.click();
  }

  function init() {
    if (!(emailPrefix(document) || isEditing(document)) || document.querySelector('.csod-se-bar')) return;
    const editing = isEditing(document);
    document.head.append(el('style', { textContent: CSS }));
    const exp = el('button', { type: 'button', className: 'csod-se-btn', textContent: editing ? 'Export this email' : 'Export emails' });
    const imp = el('button', { type: 'button', className: 'csod-se-btn sec', textContent: editing ? 'Import into this email' : 'Import emails' });
    statusEl = el('span', { className: 'csod-se-status' });
    cancelBtn = el('button', { type: 'button', className: 'csod-se-btn sec', textContent: 'Cancel' });
    cancelBtn.style.display = 'none';
    cancelBtn.addEventListener('click', cancelRun);
    buttons = [exp, imp];
    let anchor;
    if (editing) {
      const st = $q(document, 'input[id$="emailControl_pnlAction_state"]');
      const title = byName(document, ctrlPrefix(document) + '$txtTitle');
      anchor = (st && st.closest('table')) || title.closest('table') || title.parentElement;
      exp.addEventListener('click', () => run(async () => {
        const out = exportOpen();
        download(out, out.emails[0].title);
      }));
      imp.addEventListener('click', () => { if (!busy) pickFile(chooseOne); });
    } else {
      anchor = $q(document, 'input[name$="$EmailOption"]').closest('table') || $q(document, 'input[name$="$EmailOption"]').parentElement;
      exp.addEventListener('click', () => run(async (progress, stop) => {
        const out = await exportEmails(progress, stop);
        if (!out.stopped) { download(out); return; }
        const { done, total } = out.stopped;
        delete out.stopped;
        if (!done) {
          dialog('Export cancelled', [el('p', { textContent: 'No emails were read, so there is nothing to download.' })], [{ text: 'Close' }]);
          return;
        }
        dialog('Export cancelled', [
          el('p', { textContent: 'Stopped after reading ' + done + ' of ' + total + ' emails.' }),
          el('p', { textContent: 'Download a file with the ' + done + ' email' + (done === 1 ? '' : 's') + ' read so far?' })
        ], [
          { text: 'Discard', secondary: true },
          { text: 'Download ' + done, onClick: close => { close(); download(out); } }
        ]);
      }, { cancellable: true }));
      imp.addEventListener('click', () => { if (!busy) pickFile(chooseEmails); });
    }
    anchor.parentNode.insertBefore(el('div', { className: 'csod-se-bar' }, exp, imp, statusEl, cancelBtn), anchor);

    const saved = sessionStorage.getItem(RESULT_KEY);
    if (saved) {
      sessionStorage.removeItem(RESULT_KEY);
      try { showResult(JSON.parse(saved)); } catch (e) { /* ignore */ }
    }
  }

  init();
})();
