// ==UserScript==
// @name         Cornerstone Curricula - Export curricula
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.4.1
// @description  Adds "Export curriculum" (in the curriculum editor) and "Export curricula" (on the Curricula list). Export saves a curriculum's title, description, keywords, provider, subjects, recurrence options and its whole structure (sections, subsections, notes and trainings, with every rule); "Export curricula" saves several in one file. Save as an admin HTML document, a short outline (structure and titles only), a titles-only list for copying, a learner guide (catalog-style: what it covers and exactly what to finish), an Excel summary, a JSON file, or any of them, with a preview first. The script only reads; it changes nothing.
// @match        https://*.csod.com/LMS/Admin/Curricula/NewUI/*
// @match        https://*.csod.com/LMS/admin/curricula/NewUI/*
// @match        https://*.csod.com/LMS/Admin/curricula/NewUI/*
// @match        https://*.csod.com/LMS/Curricula/NewUI/*
// @match        https://*.csod.com/LMS/curricula/NewUI/*
// @match        https://*.csod.com/lms/curricula/newui/*
// @include      /^https:\/\/[^\/]+\.csod\.com\/LMS\/(Admin\/)?Curricula\/NewUI\//i
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works
 * ------------
 * The curriculum editor is made of older ASP.NET pages. Its Structure page asks the server for the
 * whole structure with one request; this script sends the same requests (read only):
 *
 *     POST  /LMS/Admin/Curricula/NewUI/Structure.aspx/GetStructure          sections, notes, trainings and every rule
 *     POST  /LMS/Admin/Curricula/NewUI/Structure.aspx/GetRecurrenceOptions  the three recurrence check boxes
 *     GET   /services/api/lms/training/{id}/details                         title, description, keywords, provider, subjects
 *     GET   /services/api/lms/trainingdetails?ids={id}                      type check, duration, active
 *
 * The editor answers only for the curriculum open in it (the one chosen with "Edit" on the Curricula
 * page). So for each curriculum that is not open, the script searches the Curricula page for it and
 * posts that row's Edit button, as you would; nothing is saved. Afterwards the editor shows the last
 * curriculum read. The editor pages carry no session token for /services/api, so one is read from a
 * learner page (/ui/...), the way those pages get it.
 *
 * Save as: HTML document for admins (every rule, IDs, versions), outline (sections and item titles only), titles only (one per row), learner guide (catalog style: what
 * it covers, the required items and choices, steps), Excel summary (Curricula and Items sheets, one
 * row per section, note and training), JSON file (every value).
 */
(function () {
    'use strict';

    const FORMAT = 'csod-curriculum';
    const MULTI_FORMAT = 'csod-curricula';
    const FORMAT_VERSION = 1;
    const SCRIPT_VERSION = '1.4.1';   // keep in step with @version
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : (typeof window !== 'undefined' ? window : {});
    const ADMIN = '/LMS/Admin/Curricula/NewUI/';
    const SUMMARY = '/LMS/Curricula/NewUI/Summary.aspx';
    const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const CURRICULUM_TYPE_ID = 8;
    const RECURRENCE = [
        { id: 'chkRecurrenceAllowAssign', bit: 1, label: 'Allow assigning to the same user more than once' },
        { id: 'chkRecurrenceAllowRequest', bit: 2, label: 'Allow users to request it more than once' },
        { id: 'chkRecurrenceAllowSubsequentApproval', bit: 4, label: 'Approve later instances from the original approval' }
    ];

    function has(v) { return v !== null && v !== undefined; }
    function norm(s) { return String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim(); }
    function count(n, word, many) { return n + ' ' + (n === 1 ? word : (many || word + 's')); }
    function dataList(json) { return json && Array.isArray(json.data) ? json.data : []; }

    // ---------- /services/api (needs a session token) ----------

    let session = null;   // { token, culture }

    /** A session token: from this page if it has one, else from a learner page that carries it. */
    async function getSession(force) {
        if (session && !force) return session;
        const c = W.csod && W.csod.context;
        if (c && c.token && !force) return (session = { token: c.token, culture: c.cultureName || 'en-US' });
        const pages = ['/ui/lms-learner-playlist/UsersPlaylists', '/ui/lms-learning-details/app/curriculum/00000000-0000-0000-0000-000000000000'];
        for (let i = 0; i < pages.length; i++) {
            try {
                const res = await W.fetch(W.location.origin + pages[i], { credentials: 'include', headers: { 'Accept': 'text/html' } });
                const html = await res.text();
                // The session token is a JWT ("eyJ..."); prefer it over any other "token" on the page.
                const m = html.match(/["']?token["']?\s*:\s*["'](eyJ[A-Za-z0-9._\-]+)["']/) || html.match(/["']?token["']?\s*:\s*["']([A-Za-z0-9._\-]{20,})["']/);
                if (m) {
                    const cm = html.match(/["']?cultureName["']?\s*:\s*["']([A-Za-z-]+)["']/);
                    return (session = { token: m[1], culture: cm ? cm[1] : 'en-US' });
                }
            } catch (e) { /* try the next page */ }
        }
        throw new Error('Could not get a Cornerstone session token. Reload the page and try again.');
    }

    function errorText(json) {
        if (!json || typeof json !== 'object') return '';
        const e = json.error || json.errors || json.message || json.Message || json.title;
        if (!e) return '';
        if (typeof e === 'string') return e;
        if (Array.isArray(e)) return e.map(function (x) { return typeof x === 'string' ? x : (x.message || x.userFriendlyMessage || JSON.stringify(x)); }).join('; ');
        return e.message || e.userFriendlyMessage || e.description || JSON.stringify(e);
    }

    async function api(method, path, body, retried) {
        const s = await getSession(retried);
        const headers = {
            'Authorization': 'Bearer ' + s.token,
            'CSOD-Accept-Language': s.culture,
            'Accept': 'application/json; q=1.0, text/*; q=0.8, */*; q=0.1',
            'X-Requested-With': 'XMLHttpRequest',
            'Cache-Control': 'no-cache'
        };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const res = await W.fetch(W.location.origin + path, { method: method, credentials: 'include', headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (res.status === 401 && !retried) return api(method, path, body, true);
        if (!res.ok) {
            const err = new Error(res.status + ' ' + (res.statusText || '') + (errorText(json) ? ': ' + errorText(json) : ''));
            err.status = res.status;
            throw err;
        }
        return json;
    }

    // ---------- Editor page methods (Structure.aspx/...) ----------

    /** Calls one of the Structure page's methods. Resolves with its "d" value. */
    async function pageMethod(name, body) {
        const res = await W.fetch(W.location.origin + ADMIN + 'Structure.aspx/' + name, {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Accept': 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify(body || {})
        });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (!res.ok || !json) {
            const err = new Error((json && (json.Message || json.message)) || (res.status + ' ' + (res.statusText || '') + ' from ' + name));
            err.status = res.status;
            throw err;
        }
        return json.d;
    }

    /**
     * The structure page answers with JavaScript object text ('single quotes', \x3a escapes), not
     * JSON. This turns that text into an object without running it.
     */
    function parseLiteral(s) {
        if (typeof s !== 'string') return s;
        try { return JSON.parse(s); } catch (e) { /* not plain JSON */ }
        const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };
        let out = '', i = 0;
        while (i < s.length) {
            const c = s[i];
            if (c !== '"' && c !== "'") { out += c; i++; continue; }
            let j = i + 1, buf = '';
            while (j < s.length && s[j] !== c) {
                if (s[j] === '\\') {
                    const n = s[j + 1];
                    if (n === 'x') { buf += String.fromCharCode(parseInt(s.substr(j + 2, 2), 16)); j += 4; continue; }
                    if (n === 'u') { buf += String.fromCharCode(parseInt(s.substr(j + 2, 4), 16)); j += 6; continue; }
                    buf += has(ESC[n]) ? ESC[n] : n;
                    j += 2;
                    continue;
                }
                buf += s[j++];
            }
            out += JSON.stringify(buf);
            i = j + 1;
        }
        return JSON.parse(out);
    }

    // ---------- ASP.NET pages: read, fill in, post back ----------

    function parseHtml(html) { return new W.DOMParser().parseFromString(html, 'text/html'); }

    async function loadPage(url) {
        const res = await W.fetch(new URL(url, W.location.origin).href, { credentials: 'include', headers: { 'Accept': 'text/html' } });
        const html = await res.text();
        if (!res.ok) throw new Error(res.status + ' ' + (res.statusText || '') + ' opening ' + new URL(res.url || url, W.location.origin).pathname);
        return { url: res.url || new URL(url, W.location.origin).href, html: html, doc: parseHtml(html) };
    }

    function mainForm(doc) { return doc.querySelector('form#aspnetForm') || doc.querySelector('form'); }

    /** The fields a browser would send for the form, in order: [[name, value]]. */
    function formFields(doc) {
        const form = mainForm(doc);
        if (!form) throw new Error('The page has no form. Your session may have ended: reload the page and try again.');
        const pairs = [];
        Array.prototype.forEach.call(form.querySelectorAll('input,select,textarea'), function (c) {
            const name = c.getAttribute('name');
            if (!name || c.hasAttribute('disabled')) return;
            const tag = c.tagName.toLowerCase();
            const type = (c.getAttribute('type') || '').toLowerCase();
            if (tag === 'input') {
                if (/^(submit|button|image|reset|file)$/.test(type)) return;
                if (type === 'checkbox' || type === 'radio') {
                    if (c.hasAttribute('checked')) pairs.push([name, has(c.getAttribute('value')) ? c.getAttribute('value') : 'on']);
                    return;
                }
                pairs.push([name, c.getAttribute('value') || '']);
            } else if (tag === 'select') {
                const opts = Array.prototype.slice.call(c.querySelectorAll('option'));
                let sel = opts.filter(function (o) { return o.hasAttribute('selected'); });
                if (!sel.length && opts.length && !c.hasAttribute('multiple')) sel = [opts[0]];
                sel.forEach(function (o) { pairs.push([name, has(o.getAttribute('value')) ? o.getAttribute('value') : o.textContent]); });
            } else {
                pairs.push([name, c.textContent || '']);
            }
        });
        return { form: form, pairs: pairs };
    }

    /** A field's name by the end of its name or id (control names are long and nested). */
    function fieldName(doc, ending) {
        const form = mainForm(doc);
        if (!form) return null;
        const all = form.querySelectorAll('input,select,textarea');
        for (let i = 0; i < all.length; i++) {
            const n = all[i].getAttribute('name') || '', id = all[i].getAttribute('id') || '';
            if (n.endsWith(ending) || id.endsWith(ending)) return n || null;
        }
        return null;
    }

    /** The postback event target of a link or button whose id ends with the given text. */
    function postbackTarget(doc, idEnding) {
        const els = doc.querySelectorAll('[id$="' + idEnding + '"]');
        for (let i = 0; i < els.length; i++) {
            const a = els[i];
            const code = (a.getAttribute('href') || '') + ' ' + (a.getAttribute('onclick') || '');
            const m = code.match(/WebForm_PostBackOptions\(\s*"([^"]+)"/) || code.match(/__doPostBack\(\s*'([^']+)'/) || code.match(/__doPostBack\(\s*"([^"]+)"/);
            if (m) return m[1];
            if (a.getAttribute('name')) return a.getAttribute('name');
        }
        return null;
    }

    /**
     * Posts the page back as if its control `target` was clicked. changes: [[name, value]] replace
     * (or add) fields; a null value removes the field. submitter: [name, value] of a submit button.
     */
    async function postBack(page, target, changes, submitter) {
        const f = formFields(page.doc);
        const pairs = f.pairs.slice();
        const set = function (name, value) {
            for (let i = pairs.length - 1; i >= 0; i--) if (pairs[i][0] === name) pairs.splice(i, 1);
            if (value !== null) pairs.push([name, value]);
        };
        set('__EVENTTARGET', target || '');
        set('__EVENTARGUMENT', '');
        (changes || []).forEach(function (c) { if (c[0]) set(c[0], c[1]); });
        if (submitter && submitter[0]) pairs.push(submitter);
        const action = new URL(f.form.getAttribute('action') || page.url, page.url).href;
        const body = pairs.map(function (p) { return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]); }).join('&');
        const res = await W.fetch(action, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body });
        const html = await res.text();
        if (!res.ok) throw new Error(res.status + ' ' + (res.statusText || '') + ' from ' + new URL(action).pathname + (pageErrors(parseHtml(html)) ? ': ' + pageErrors(parseHtml(html)) : ''));
        return { url: res.url || action, html: html, doc: parseHtml(html) };
    }

    /** Error and validation messages shown on a page, as one line. */
    function pageErrors(doc) {
        const sel = '.validation-summary-errors, [id*="ValidationSummary"], [id*="lblError"], [id*="ErrorMessage"], [id*="errorMessage"], [id*="lblMessage"], .error-message, .errorMessage, .cs-error, .alert-danger, span[style*="color:Red"], span[style*="color: red"], span[style*="color:red"]';
        const seen = {}, out = [];
        Array.prototype.forEach.call(doc.querySelectorAll(sel), function (e) {
            const st = (e.getAttribute('style') || '').replace(/\s/g, '').toLowerCase();
            if (st.indexOf('display:none') >= 0 || st.indexOf('visibility:hidden') >= 0) return;
            const t = (e.textContent || '').replace(/\s+/g, ' ').trim();
            if (t && t.length < 400 && !seen[t]) { seen[t] = true; out.push(t); }
        });
        if (!out.length) {
            const title = doc.querySelector('title');
            if (title && /error|runtime|dangerous/i.test(title.textContent)) out.push(title.textContent.trim());
        }
        return out.join(' ');
    }

    /** Where a response really is: its form's action (a page may answer for another without redirecting), else its address. */
    function pageAt(page) {
        const f = mainForm(page.doc);
        const a = f && f.getAttribute('action');
        try { return new URL(a || page.url, page.url).href; } catch (e) { return page.url; }
    }

    function isPage(url, name) { return new RegExp('/' + name + '\\.aspx', 'i').test(new URL(url, W.location.origin).pathname); }

    // ---------- Page helpers ----------

    function currentCurriculumId() {
        const p = new URLSearchParams(W.location.search);
        if (p.get('createNew') || p.get('copyCurriculum')) return null;
        const id = p.get('loId') || p.get('loid');
        return id && GUID.test(id) && /\/Admin\/Curricula\//i.test(W.location.pathname) ? id : null;
    }
    function onSummary() { return /\/Curricula\/NewUI\/Summary\.aspx/i.test(W.location.pathname); }
    function editorUrl(id) { return ADMIN + 'General.aspx?loId=' + encodeURIComponent(id); }

    function safeFileName(s) {
        return String(s || 'curriculum').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'curriculum';
    }

    function download(fileName, content, type) {
        const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    // ========== EXPORT ==========

    const PERSONAL_DETAIL_FIELDS = ['userReview', 'userOption', 'userSettings', 'ratingStats', 'userLoStatus', 'userLoDueDate',
        'isInUserTranscript', 'trainingActionsForUser', 'actions'];
    const NODE_FIELDS = ['Instructions', 'RequiredItems', 'Order', 'RelativeDueDateDays', 'RelativeDueDateType', 'DueDate', 'IsPayUpfront',
        'OverridePayUpfront', 'IsPreApproved', 'IsAutoRegister', 'IsAutoLaunch', 'MaxAttempts', 'RecurUponTestFailure', 'Price', 'DisallowNextUntilDueDate'];

    /**
     * Opens a curriculum in the editor the way "Edit" on the Curricula page does: search the list for
     * it, then post that row's Edit button. The editor's methods only work for the curriculum opened
     * this way. Nothing is saved. Resolves the page Cornerstone opens (General), or throws.
     */
    async function openInEditor(id, title) {
        let page = await loadPage(SUMMARY);
        const box = fieldName(page.doc, 'searchString');
        const search = postbackTarget(page.doc, 'cmdSearch') || 'cmdSearch';
        const inactive = fieldName(page.doc, 'chkIncludeInActive');
        const texts = title ? searchTexts(title) : [''];
        for (let t = 0; t < texts.length; t++) {
            const changes = [[box, texts[t]]];
            if (inactive) changes.push([inactive, 'on']);
            const found = await postBack(page, search, box ? changes : []);
            const edit = findEditButton(found.doc, id, title);
            if (edit) {
                const opened = await postBack(found, edit);
                if (!isPage(pageAt(opened), 'General') && !isPage(pageAt(opened), 'Structure')) {
                    throw new Error('Edit went to ' + new URL(pageAt(opened)).pathname + (pageErrors(opened.doc) ? ' (' + pageErrors(opened.doc) + ')' : ''));
                }
                return opened;
            }
        }
        throw new Error('it was not found by searching the Curricula page for "' + (title || id) + '"');
    }

    /** The Edit button's postback target for a curriculum in the Curricula page's results. */
    function findEditButton(doc, id, title) {
        const edits = Array.prototype.slice.call(doc.querySelectorAll('[id$="_CurriculaEditButton"]'));
        const rowOf = function (e) { return e.closest('tr') || e.closest('li') || (e.parentElement && e.parentElement.parentElement) || e; };
        const target = function (e) { return postbackTarget(doc, e.getAttribute('id')) || null; };
        let hit = edits.find(function (e) { return rowOf(e).outerHTML.toLowerCase().indexOf(String(id).toLowerCase()) >= 0; });
        if (!hit && title) {
            const same = edits.filter(function (e) { return norm(rowOf(e).textContent).indexOf(norm(title)) >= 0; });
            if (same.length === 1) hit = same[0];
        }
        return hit ? target(hit) : null;
    }

    /** The structure as the editor sees it: { Items, Hierarchy, Options }. */
    async function readStructure(id, title) {
        const tries = [];
        const tryRead = async function () {
            try {
                const st = parseLiteral(await pageMethod('GetStructure', { curriculumId: id }));
                return st && Array.isArray(st.Items) ? st : null;
            } catch (e) { tries.push('GetStructure: ' + e.message); return null; }
        };
        let st = await tryRead();   // works when this curriculum is the one open in the editor
        if (!st) {
            try {
                await openInEditor(id, title);
                st = await tryRead();
                if (!st) {
                    await loadPage(ADMIN + 'Structure.aspx?loId=' + encodeURIComponent(id));
                    st = await tryRead();
                }
            } catch (e) { tries.push('opening it in the editor: ' + e.message); }
        }
        if (!st) throw new Error('Cornerstone would not give the curriculum structure (' + tries.join('; ') + ').');
        st.Items.forEach(function (it) { delete it.TrainingPopupURL; });
        return st;
    }

    async function readRecurrence(id) {
        try {
            const r = parseLiteral(await pageMethod('GetRecurrenceOptions', { curriculumId: id }));
            if (!r || !has(r.RecurrenceFlags)) return null;
            const out = { enabled: r.RecurrenceEnabled !== false, flags: r.RecurrenceFlags };
            RECURRENCE.forEach(function (x) { out[x.id] = !!(r.RecurrenceFlags & x.bit); });
            return out;
        } catch (e) { return null; }
    }

    function kindOf(it) {
        const t = String(it.ObjectType || '').trim().toUpperCase();
        return t === 'BLCK' ? 'section' : t === 'NOTE' ? 'note' : 'training';
    }

    /** The structure as a tree, with each item's description from the learner view. */
    function buildTree(st, details) {
        const byId = {}, desc = {};
        st.Items.forEach(function (it) { byId[String(it.ID).toLowerCase()] = it; });
        (function walk(list) {
            (list || []).forEach(function (x) { if (x && x.loId) desc[String(x.loId).toLowerCase()] = x; walk(x && x.items); });
        })(details && details.items);
        function node(h, depth) {
            const it = byId[String(h.ID).toLowerCase()] || { ID: h.ID };
            const kind = kindOf(it);
            const d = desc[String(h.ID).toLowerCase()] || {};
            const n = {
                kind: kind,
                id: it.ID,
                title: it.Title || d.title || '',
                type: kind === 'section' ? (depth > 1 ? 'Subsection' : 'Section') : kind === 'note' ? 'Note' : (it.DisplayObjectType || d.loTypeString || ''),
                typeId: it.TypeID,
                objectType: String(it.ObjectType || '').trim(),
                version: it.Version || '',
                description: d.description || '',
                fields: Object.assign({}, it),
                children: (h.ChildItems || []).map(function (c) { return node(c, depth + 1); })
            };
            NODE_FIELDS.forEach(function (k) { if (has(it[k])) n[k.charAt(0).toLowerCase() + k.slice(1)] = it[k]; });
            return n;
        }
        return (st.Hierarchy || []).map(function (h) { return node(h, 1); });
    }

    function eachNode(tree, fn, path) {
        (tree || []).forEach(function (n) {
            fn(n, path || []);
            eachNode(n.children, fn, (path || []).concat(n.kind === 'section' ? [n.title] : []));
        });
    }

    function treeSummary(tree) {
        const s = { sections: 0, subsections: 0, trainings: 0, notes: 0, items: 0 };
        eachNode(tree, function (n, path) {
            s.items++;
            if (n.kind === 'section') { if (path.length) s.subsections++; else s.sections++; }
            else if (n.kind === 'note') s.notes++;
            else s.trainings++;
        });
        return s;
    }

    /** The export file for one curriculum. */
    async function readExport(id) {
        // Check the ID first, so a wrong ID gives a clear message rather than an editor error.
        let info = null;
        try { info = dataList(await api('GET', '/services/api/lms/trainingdetails?dueDateIncludeTime=true&ids=' + encodeURIComponent(id)))[0] || null; }
        catch (e) { /* checked again below */ }
        if (info && has(info.trainingTypeId) && info.trainingTypeId !== CURRICULUM_TYPE_ID) throw new Error('ID ' + id + ' is not a curriculum (it is ' + (info.trainingType || 'another training type') + ').');
        const st = await readStructure(id, info && info.title);
        const recurrence = await readRecurrence(id);
        let details = null, detailsError = null;
        try { details = dataList(await api('GET', '/services/api/lms/training/' + encodeURIComponent(id) + '/details'))[0] || null; }
        catch (e) { detailsError = e.message; }
        const d = details || {};
        const fmt = d.formatttedDetails || d.formattedDetails || {};
        const tree = buildTree(st, d);
        const cleanDetails = details ? Object.assign({}, details) : null;
        if (cleanDetails) PERSONAL_DETAIL_FIELDS.forEach(function (k) { delete cleanDetails[k]; });
        const title = d.title || (info && info.title) || '';
        if (!title && !st.Items.length) throw new Error('No curriculum was found with this ID, or you cannot see it.');
        return {
            format: FORMAT,
            formatVersion: FORMAT_VERSION,
            script: SCRIPT_VERSION,
            exportedAt: new Date().toISOString(),
            source: { portal: W.location.host, curriculumId: id, title: title, version: d.versionString || null },
            summary: treeSummary(tree),
            curriculum: {
                title: title,
                description: fmt.descriptionUnformatted || (info && info.description) || d.description || '',
                keywords: d.keywords || '',
                provider: d.provider || '',
                subjects: (fmt.subjects || []).map(function (x) { return { id: x.subjectId, title: String(x.title || '').trim(), hierarchy: x.hierarchy || '' }; }),
                duration: d.durationString || (info && info.durationString) || '',
                version: d.versionString || '',
                languages: d.availableLanguagesString || '',
                credits: d.credits || 0,
                curriculumPlayer: has(d.isCurriculumPlayerEnabled) ? d.isCurriculumPlayerEnabled : null,
                isActive: info ? info.isActive !== false : null,
                recurrence: recurrence,
                prerequisites: d.loPrerequisites || [],
                customFields: d.customFields || [],
                detailsUnavailable: detailsError
            },
            structure: tree,
            raw: { structure: st, details: cleanDetails }
        };
    }

    // ---------- Several curricula ----------

    async function readExportMany(list, onProgress, stop) {
        // Each curriculum is opened in the editor in turn (as "Edit" does), so afterwards the editor
        // shows the last one read.
        const curricula = [], failed = [];
        let stopped = false;
        for (let i = 0; i < list.length; i++) {
            if (stop && stop.cancelled) { stopped = true; break; }
            if (onProgress) onProgress(i + 1, list.length, list[i].title);
            try { curricula.push(await readExport(list[i].id)); }
            catch (e) {
                console.warn('[curriculum export] Could not read "' + list[i].title + '":', e);
                failed.push({ curriculumId: list[i].id, title: list[i].title, error: e.message });
            }
        }
        const total = function (k) { return curricula.reduce(function (n, c) { return n + ((c.summary && c.summary[k]) || 0); }, 0); };
        return {
            format: MULTI_FORMAT,
            formatVersion: FORMAT_VERSION,
            script: SCRIPT_VERSION,
            exportedAt: new Date().toISOString(),
            source: { portal: W.location.host },
            summary: { requested: list.length, curricula: curricula.length, failed: failed.length, stopped: stopped,
                sections: total('sections'), subsections: total('subsections'), trainings: total('trainings'), notes: total('notes') },
            curricula: curricula,
            failed: failed
        };
    }

    /** Curricula listed on the Curricula page now (after a search): [{ id, title }]. */
    function curriculaOnPage() {
        const out = [], seen = {};
        const edits = document.querySelectorAll('[id^="rptResult_"][id$="_CurriculaEditButton"]');
        Array.prototype.forEach.call(edits, function (edit) {
            const row = edit.closest('tr') || edit.closest('li') || (edit.parentElement && edit.parentElement.parentElement) || edit;
            const html = row.outerHTML;
            const m = html.match(/lo[iI][dD]=([0-9a-fA-F-]{36})/) || html.match(GUID);
            const id = m ? (m[1] || m[0]) : null;
            if (!id || seen[id.toLowerCase()]) return;
            seen[id.toLowerCase()] = true;
            let title = '';
            const cands = row.querySelectorAll('a, span, td, div');
            for (let i = 0; i < cands.length && !title; i++) {
                const t = (cands[i].textContent || '').replace(/\s+/g, ' ').trim();
                if (t.length > 2 && t.length < 300 && !/^(edit|copy|delete|view|options|remove|\d+)$/i.test(t) && !cands[i].querySelector('a, span, div')) title = t;
            }
            out.push({ id: id, title: title || id });
        });
        return out;
    }

    /** Titles for curriculum IDs (one request for several when Cornerstone allows it). */
    async function curriculumTitles(ids) {
        const out = {};
        for (let i = 0; i < ids.length; i += 20) {
            const part = ids.slice(i, i + 20);
            try {
                dataList(await api('GET', '/services/api/lms/trainingdetails?dueDateIncludeTime=true&ids=' + part.map(encodeURIComponent).join(',')))
                    .forEach(function (x) { if (x && x.id) out[x.id.toLowerCase()] = { title: x.title, typeId: x.trainingTypeId, active: x.isActive !== false }; });
            } catch (e) { /* titles are optional */ }
        }
        return out;
    }

    async function searchCurricula(text) {
        const q = '/services/api/lms/TrainingInfoForPredictiveSearch?SearchText=' + encodeURIComponent(text) + '&NumberOfResultsToFetch=50';
        return dataList(await api('GET', q)).filter(function (x) { return x.trainingTypeId === CURRICULUM_TYPE_ID || /curricul/i.test(x.trainingType || ''); })
            .map(function (x) { return { id: x.id, title: x.title, duration: x.trainingDuration || '' }; });
    }

    // ---------- Reports: HTML document and Excel summary ----------

    const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    function curriculaOf(file) { return file && file.format === MULTI_FORMAT ? (file.curricula || []) : [file]; }
    function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function plain(s) {
        return String(s == null ? '' : s).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|div|h\d)>/gi, '\n')
            .replace(/<\/?(strong|b|i|em|u|span|a|font|small|sup|sub|mark)\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
            .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
    }
    /**
     * Description text with a space added where Cornerstone joined two sentences ("(Required)To revisit"):
     * after ")" or "]", or after a lowercase word ending in . ! or ?, when a capitalized word follows.
     * Abbreviations such as "Ph.D" and "U.S." are left alone.
     */
    function descText(s) { return plain(s).replace(/([)\]]|[a-z][.!?])(?=[A-Z][a-z])/g, '$1 '); }
    const yn = function (v) { return v === true ? 'Yes' : v === false ? 'No' : ''; };

    function portalUrl(c) {
        const src = c.source || {};
        return src.portal && src.curriculumId ? 'https://' + src.portal + editorUrl(src.curriculumId) : '';
    }

    const DUE_TYPES = { 0: 'days after assignment', 1: 'days after assignment', 2: 'days after the previous item is due' };

    /** One line describing an item's rules, for the HTML document. */
    function ruleText(n) {
        const r = [];
        if (n.kind === 'section') {
            const items = n.children.filter(function (c) { return c.kind !== 'note'; }).length;
            if (has(n.requiredItems)) r.push(!n.requiredItems ? 'Optional (0 required)' : n.requiredItems < items ? 'Complete ' + n.requiredItems + ' of ' + items : 'Complete all ' + items);
        }
        if (n.kind !== 'note') {
            if (n.order > 1) r.push('Order ' + n.order);
            if (n.dueDate) r.push('Due ' + n.dueDate);
            else if (n.relativeDueDateDays > 0) r.push('Due ' + count(n.relativeDueDateDays, 'day') + ' after assignment');
            if (n.disallowNextUntilDueDate) r.push('Next item locked until due date');
        }
        if (n.kind === 'training') {
            if (n.isAutoRegister) r.push('Auto-register');
            if (n.isAutoLaunch) r.push('Auto-launch');
            if (n.maxAttempts > 0) r.push('Max ' + count(n.maxAttempts, 'attempt'));
            if (n.recurUponTestFailure) r.push('Recur on test failure');
            if (n.isPreApproved === false) r.push('Needs approval');
        }
        return r.join(' · ');
    }

    function curriculumFacts(c) {
        const cu = c.curriculum || {}, sum = c.summary || {}, src = c.source || {};
        const rec = cu.recurrence ? RECURRENCE.filter(function (x) { return cu.recurrence[x.id]; }).map(function (x) { return x.label; }).join('; ') || 'None' : '';
        return [
            ['Curriculum ID', src.curriculumId],
            ['Version', cu.version],
            ['Provider', cu.provider],
            ['Keywords', cu.keywords],
            ['Subjects', (cu.subjects || []).map(function (s) { return s.hierarchy || s.title; }).join('; ')],
            ['Duration', cu.duration],
            ['Languages', cu.languages],
            ['Structure', count(sum.sections || 0, 'section') + (sum.subsections ? ', ' + count(sum.subsections, 'subsection') : '') + ', ' +
                count(sum.trainings || 0, 'training') + (sum.notes ? ', ' + count(sum.notes, 'note') : '')],
            ['Recurrence options', rec],
            ['Prerequisites', (cu.prerequisites || []).length ? count(cu.prerequisites.length, 'prerequisite option') + ' (not copied)' : ''],
            ['Exported from', src.portal]
        ].filter(function (f) { return f[1]; });
    }

    function treeHtml(tree, depth) {
        if (!tree || !tree.length) return depth ? '' : '<p>No items.</p>';
        return '<ul class="' + (depth ? 'sub' : 'tree') + '">' + tree.map(function (n) {
            const rules = ruleText(n);
            let h = '<li class="' + n.kind + '">';
            if (n.kind === 'section') h += '<b>' + esc(n.title || 'Untitled section') + '</b> <span class="tag">' + esc(n.type) + '</span>';
            else if (n.kind === 'note') h += '<span class="tag">Note</span> <i>' + esc(plain(n.title)) + '</i>';
            else h += '<span class="lo">' + esc(n.title || '(untitled)') + '</span> <span class="tag">' + esc(n.type) + (n.version ? ' v' + esc(n.version) : '') + '</span> <span class="id">' + esc(n.id) + '</span>';
            if (rules) h += '<div class="desc">' + esc(rules) + '</div>';
            if (n.instructions && n.kind !== 'note' && !/^\$\$NOTE:?$/.test(n.instructions)) h += '<div class="desc">Instructions: ' + esc(plain(n.instructions)) + '</div>';
            if (n.description && n.kind === 'training') h += '<div class="desc">' + esc(descText(n.description)) + '</div>';
            return h + treeHtml(n.children, (depth || 0) + 1) + '</li>';
        }).join('') + '</ul>';
    }

    function curriculumHtml(c, i, many) {
        const cu = c.curriculum || {};
        let html = '<section class="pl" id="p' + i + '">' + (many ? '<h2>' + esc(cu.title || 'Untitled curriculum') + '</h2>' : '');
        if (cu.description) html += '<div class="lead">' + esc(plain(cu.description)).replace(/\n/g, '<br>') + '</div>';
        html += '<table class="kv"><tbody>' + curriculumFacts(c).map(function (f) { return '<tr><th>' + esc(f[0]) + '</th><td>' + esc(f[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
        const url = portalUrl(c);
        if (url) html += '<p class="small"><a href="' + esc(url) + '">Open the curriculum in Cornerstone</a></p>';
        if (cu.detailsUnavailable) html += '<p class="warn">The title, description, keywords, provider and subjects could not be read: ' + esc(cu.detailsUnavailable) + '</p>';
        return html + '<h3>Structure</h3>' + treeHtml(c.structure, 0) + '</section>';
    }

    const DOC_CSS = 'body{font:14px/1.45 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;max-width:72rem;margin:2rem auto;padding:0 1rem}' +
        'h1{font-size:24px;margin:0 0 4px}h2{font-size:20px;margin:32px 0 6px;padding-top:12px;border-top:2px solid #0f62fe}' +
        'h3{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;margin:4px 0 8px}' +
        'th,td{border:1px solid #c6c6c6;padding:4px 8px;text-align:left;vertical-align:top}' +
        '.kv th{background:#f4f4f4;font-weight:600;width:16rem}.grid th{background:#f4f4f4}' +
        '.desc{color:#525252;font-size:12px;margin-top:2px}.lead{font-size:15px;margin:6px 0}.small{color:#525252;font-size:12px}.id{font-size:11px;color:#6f6f6f;word-break:break-all}' +
        '.tag{font-size:11px;color:#393939;background:#e8e8e8;border-radius:3px;padding:0 4px}.lo{font-weight:600;color:#161616}' +
        'ul.tree,ul.sub{list-style:none;margin:0;padding-left:0}ul.sub{padding-left:22px;border-left:2px solid #e0e0e0;margin:4px 0 4px 6px}' +
        'li.section{margin:8px 0}li.training,li.note{margin:4px 0}' +
        '.warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:4px 8px}.toc{columns:2}' +
        '@media print{body{margin:0;max-width:none}section.pl{break-before:page}section.pl:first-of-type{break-before:auto}a{color:inherit;text-decoration:none}.toc{display:none}}';

    function renderHtml(file) {
        const list = curriculaOf(file);
        const many = file.format === MULTI_FORMAT;
        const title = many ? 'Curricula (' + list.length + ')' : 'Curriculum: ' + ((list[0].curriculum && list[0].curriculum.title) || 'untitled');
        const src = file.source || {};
        let body = '<h1>' + esc(title) + '</h1><p class="small">Exported ' + esc(new Date(file.exportedAt).toLocaleString()) + ' from ' + esc(src.portal) +
            (file.script ? ' (script ' + esc(file.script) + ')' : '') + '.' +
            (many && file.summary && file.summary.stopped ? ' Export stopped after ' + (list.length + (file.failed || []).length) + ' of ' + file.summary.requested + ' curricula.' : '') + '</p>';
        const failed = many ? (file.failed || []) : [];
        if (failed.length) {
            body += '<p class="warn">' + count(failed.length, 'curriculum', 'curricula') + ' could not be exported:</p><table class="grid"><thead><tr><th>Curriculum</th><th>ID</th><th>Reason</th></tr></thead><tbody>' +
                failed.map(function (f) { return '<tr><td>' + esc(f.title) + '</td><td class="id">' + esc(f.curriculumId) + '</td><td>' + esc(f.error) + '</td></tr>'; }).join('') + '</tbody></table>';
        }
        if (list.length > 1) {
            body += '<ol class="toc">' + list.map(function (c, i) {
                return '<li><a target="_self" href="#p' + i + '">' + esc((c.curriculum && c.curriculum.title) || 'Untitled') + '</a> (' + count((c.summary && c.summary.trainings) || 0, 'training') + ')</li>';
            }).join('') + '</ol>';
        }
        body += list.map(function (c, i) { return curriculumHtml(c, i, many); }).join('\n');
        return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + DOC_CSS + '</style></head><body>\n' + body + '\n</body></html>\n';
    }

    // ---------- Learner guide: a catalog-style description of each curriculum ----------
    //
    // Written for learners: what the curriculum is, how long it takes, and exactly what to finish.
    // Rules read from the structure:
    //   Section "Required" (RequiredItems): 0 means nothing in it is required (optional); N means any
    //   N of its items (a subsection counts as one item); N at least the number of items means all.
    //   Every top-level item must be finished, unless it is a section with 0 required.
    //   "Order": items with a higher number open when the lower-numbered items around them are done.

    const LEARNER_TYPES = {
        CRSE: 'Online course', EVNT: 'Instructor-led class', TEST: 'Test', MTRL: 'Material', VID: 'Video',
        OBCK: 'Observation checklist', CURR: 'Curriculum', SESS: 'Session', LIBR: 'Online content', QUIC: 'Online content'
    };
    function learnerType(n) {
        const t = LEARNER_TYPES[String(n.objectType || '').trim().toUpperCase()];
        if (t) return t;
        return String(n.type || 'Training').replace(/\s*\|\s*External Content/i, '').trim() || 'Training';
    }
    function countable(n) { return (n.children || []).filter(function (c) { return c.kind !== 'note'; }); }
    /** How many of a section's items must be finished (0 in Cornerstone means none: the section is optional). */
    function needed(n) {
        const all = countable(n).length;
        return !n.requiredItems ? 0 : Math.min(n.requiredItems, all);
    }
    /** The fewest trainings a learner must finish to complete this part. */
    function fewest(n) {
        if (n.kind === 'note') return 0;
        if (n.kind === 'training') return 1;
        const kids = countable(n).map(fewest).sort(function (a, b) { return a - b; });
        return kids.slice(0, needed(n)).reduce(function (s, x) { return s + x; }, 0);
    }
    function sectionRule(n) {
        const all = countable(n).length, need = needed(n);
        if (!all) return '';
        if (!need) return 'Optional: nothing here is required';
        if (need >= all) return all === 1 ? 'Complete this item' : 'Complete all ' + all;
        return 'Choose ' + (need === 1 ? 'any 1' : 'any ' + need) + ' of these ' + all;
    }
    function shortText(s, max) {
        const t = descText(s).replace(/\n+/g, ' ');
        return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, '') + '…';
    }
    /** Description text with list items kept as bullets. */
    function learnerParagraphs(html) {
        const t = String(html || '').replace(/<li[^>]*>/gi, '\n• ');
        return plain(t).split('\n').filter(Boolean).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
    }
    function stepsOf(list) {
        const orders = list.filter(function (c) { return c.kind !== 'note'; }).map(function (c) { return c.order || 1; });
        return orders.filter(function (o, i) { return orders.indexOf(o) === i; }).sort(function (a, b) { return a - b; });
    }
    function dueText(n) {
        if (n.dueDate) return 'Due ' + n.dueDate;
        if (n.relativeDueDateDays > 0) return 'Due within ' + count(n.relativeDueDateDays, 'day');
        return '';
    }

    /** mode: how the parent treats these items: required, choose (any N of them) or optional. */
    function guideList(list, mode) {
        const steps = stepsOf(list);
        const stepped = steps.length > 1;
        return '<ul class="items">' + list.map(function (n) {
            if (n.kind === 'note') return '<li class="note">' + esc(plain(n.title)) + '</li>';
            const step = stepped ? '<span class="step">Step ' + (steps.indexOf(n.order || 1) + 1) + '</span> ' : '';
            if (n.kind === 'section') {
                let h = '<li class="part">' + step + '<b>' + esc(n.title || 'Section') + '</b> <span class="rule">' + esc(sectionRule(n)) + '</span>';
                if (mode === 'choose') h += ' <span class="tag opt">Option</span>';
                else if (mode === 'optional') h += ' <span class="tag optional">Optional</span>';
                if (n.instructions && !/^\$\$NOTE/.test(n.instructions)) h += '<div class="inst">' + esc(plain(n.instructions)) + '</div>';
                if (dueText(n)) h += '<div class="meta">' + esc(dueText(n)) + '</div>';
                const need = needed(n);
                const childMode = mode === 'optional' || !need ? 'optional' : need < countable(n).length ? 'choose' : 'required';
                return h + guideList(n.children, childMode) + '</li>';
            }
            const type = learnerType(n);
            const meta = [type];
            if (/EVNT/i.test(n.objectType)) meta.push('register for a session');
            if (n.isPreApproved === false) meta.push('needs approval');
            if (n.maxAttempts > 0) meta.push(count(n.maxAttempts, 'attempt') + ' allowed');
            if (dueText(n)) meta.push(dueText(n).toLowerCase());
            let h = '<li class="item">' + step + '<b>' + esc(n.title || 'Training') + '</b> ' +
                (mode === 'choose' ? '<span class="tag opt">Option</span>' : mode === 'optional' ? '<span class="tag optional">Optional</span>' : '<span class="tag req">Required</span>') +
                '<div class="meta">' + esc(meta.join(' · ')) + '</div>';
            if (n.description) h += '<div class="desc">' + esc(shortText(n.description, 300)) + '</div>';
            return h + '</li>';
        }).join('') + '</ul>';
    }

    function guideOverview(c) {
        const tree = c.structure || [];
        const top = tree.filter(function (n) { return n.kind !== 'note'; });
        const trainings = [];
        eachNode(tree, function (n) { if (n.kind === 'training') trainings.push(n); });
        const min = top.reduce(function (s, n) { return s + fewest(n); }, 0);
        const lines = [];
        let anyOptional = false, anyChoice = false;
        eachNode(tree, function (n) {
            if (n.kind !== 'section' || !countable(n).length) return;
            if (!needed(n)) anyOptional = true; else if (needed(n) < countable(n).length) anyChoice = true;
        });
        const why = [anyOptional ? 'some are optional' : '', anyChoice ? 'some parts let you choose' : ''].filter(Boolean).join(' and ');
        lines.push(!min ? 'Nothing in this curriculum is marked as required.'
            : min === trainings.length ? 'Finish all ' + count(trainings.length, 'item') + ' below.'
            : 'Finish at least ' + min + ' of the ' + trainings.length + ' items below' + (why ? ': ' + why + '.' : '.'));
        const required = top.filter(function (n) { return n.kind === 'training' || needed(n) > 0; });
        const optional = top.filter(function (n) { return n.kind === 'section' && !needed(n) && countable(n).length; });
        if (top.length > 1 && required.length) {
            lines.push('Complete ' + (required.length === top.length ? 'every part' : 'these parts') + ':<ul>' + required.map(function (n) {
                return '<li><b>' + esc(n.title) + '</b>' + (n.kind === 'section' ? ': ' + esc(sectionRule(n).toLowerCase()) : ' (' + esc(learnerType(n).toLowerCase()) + ')') + '</li>';
            }).join('') + '</ul>');
        }
        if (optional.length) lines.push('Optional, if you want them: ' + optional.map(function (n) { return '<b>' + esc(n.title) + '</b>'; }).join(', ') + '.');
        let stepped = stepsOf(top).length > 1;
        eachNode(tree, function (n) { if (n.kind === 'section' && stepsOf(n.children).length > 1) stepped = true; });
        if (stepped) lines.push('Some items are in steps: each step opens when you finish the one before it.');
        if (trainings.some(function (n) { return /EVNT/i.test(n.objectType); })) lines.push('It includes an instructor-led class: register for a session that suits you.');
        if (trainings.some(function (n) { return n.isPreApproved === false; })) lines.push('Some items need approval before you can start them.');
        // Lines are built from escaped titles; only <b> and the part list are markup.
        return '<div class="todo"><h3>What you need to do</h3><ul>' + lines.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ul></div>';
    }

    function guideCurriculum(c, i, many) {
        const cu = c.curriculum || {}, src = c.source || {};
        const facts = [cu.duration ? 'About ' + cu.duration : '', count((c.summary && c.summary.trainings) || 0, 'item'),
            cu.provider ? 'From ' + cu.provider : '', (cu.subjects || []).length ? cu.subjects.map(function (s) { return s.title; }).join(', ') : ''].filter(Boolean);
        let h = '<section class="cur" id="p' + i + '"><' + (many ? 'h2' : 'h1') + '>' + esc(cu.title || 'Curriculum') + '</' + (many ? 'h2' : 'h1') + '>';
        h += '<p class="facts">' + facts.map(esc).join(' · ') + '</p>';
        if (cu.description) h += '<div class="about">' + learnerParagraphs(cu.description) + '</div>';
        h += guideOverview(c);
        h += '<h3>What’s included</h3>' + (c.structure && c.structure.length ? guideList(c.structure, 'required') : '<p>No items yet.</p>');
        if (src.portal && src.curriculumId) h += '<p class="small"><a href="https://' + esc(src.portal) + '/ui/lms-learning-details/app/curriculum/' + esc(src.curriculumId) + '">Open it in the learning catalog</a></p>';
        return h + '</section>';
    }

    const GUIDE_CSS = 'body{font:15px/1.55 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;max-width:52rem;margin:2rem auto;padding:0 1rem}' +
        'h1{font-size:26px;margin:0 0 4px}h2{font-size:22px;margin:36px 0 4px;padding-top:14px;border-top:3px solid #0f62fe}h3{font-size:16px;margin:18px 0 6px}' +
        '.facts{color:#525252;margin:0 0 10px}.about p{margin:6px 0}.todo{background:#edf5ff;border-left:4px solid #0f62fe;padding:6px 14px;margin:14px 0}' +
        '.todo h3{margin:6px 0}.todo ul{margin:4px 0 8px;padding-left:20px}ul.items{list-style:none;padding-left:0;margin:6px 0}ul.items ul.items{padding-left:22px;border-left:2px solid #e0e0e0;margin-left:4px}' +
        'li.part{margin:12px 0}li.item{margin:8px 0}li.note{margin:8px 0;padding:4px 10px;background:#f4f4f4;border-radius:4px;font-style:italic}' +
        '.rule{font-size:13px;color:#0043ce;font-weight:600}.meta{font-size:13px;color:#525252}.desc{font-size:13px;color:#393939;margin-top:2px}.inst{font-size:14px;margin:2px 0}' +
        '.tag{font-size:11px;border-radius:10px;padding:1px 8px;margin-left:4px;vertical-align:1px}.req{background:#defbe6;color:#0e6027}.opt{background:#fff1c7;color:#684e00}.optional{background:#e8e8e8;color:#393939}' +
        '.step{font-size:11px;font-weight:600;color:#fff;background:#525252;border-radius:3px;padding:1px 5px;margin-right:4px}.small{font-size:12px;color:#525252}.toc{columns:2}' +
        '@media print{body{margin:0;max-width:none}section.cur{break-before:page}section.cur:first-of-type{break-before:auto}a{color:inherit;text-decoration:none}.toc{display:none}.todo{border:1px solid #0f62fe}}';

    function renderGuide(file) {
        const list = curriculaOf(file);
        const many = list.length > 1;
        const title = many ? 'Curricula guide' : ((list[0].curriculum && list[0].curriculum.title) || 'Curriculum');
        let body = many ? '<h1>' + esc(title) + '</h1><p class="facts">' + count(list.length, 'curriculum', 'curricula') + '. Each one lists what it covers and exactly what you need to finish.</p>' +
            '<ol class="toc">' + list.map(function (c, i) { return '<li><a target="_self" href="#p' + i + '">' + esc((c.curriculum && c.curriculum.title) || 'Curriculum') + '</a></li>'; }).join('') + '</ol>' : '';
        body += list.map(function (c, i) { return guideCurriculum(c, i, many); }).join('\n');
        return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + GUIDE_CSS + '</style></head><body>\n' + body + '\n</body></html>\n';
    }

    // ---------- Outline: just the structure and titles ----------
    //
    // For "what is in curriculum X?": each section with its rule, each item with its type. No
    // descriptions, IDs or settings.

    function outlineList(list) {
        const steps = stepsOf(list);
        return '<ul>' + list.map(function (n) {
            if (n.kind === 'note') return '<li class="note">Note: ' + esc(plain(n.title)) + '</li>';
            const step = steps.length > 1 ? '<span class="step">Step ' + (steps.indexOf(n.order || 1) + 1) + '</span> ' : '';
            if (n.kind === 'section') {
                const rule = sectionRule(n);
                return '<li class="sec">' + step + '<b>' + esc(n.title || 'Section') + '</b>' + (rule ? ' <span class="rule">' + esc(rule) + '</span>' : '') +
                    (n.children && n.children.length ? outlineList(n.children) : '') + '</li>';
            }
            return '<li>' + step + esc(n.title || 'Training') + ' <span class="type">' + esc(learnerType(n)) + '</span></li>';
        }).join('') + '</ul>';
    }

    const OUTLINE_CSS = 'body{font:14px/1.5 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;max-width:48rem;margin:1.5rem auto;padding:0 1rem}' +
        'h1{font-size:22px;margin:0 0 2px}h2{font-size:18px;margin:26px 0 2px;padding-top:10px;border-top:2px solid #0f62fe}' +
        '.facts{color:#525252;font-size:13px;margin:0 0 8px}ul{margin:2px 0;padding-left:20px}li{margin:3px 0}li.sec{margin-top:8px}' +
        '.rule{font-size:12px;color:#0043ce}.type{font-size:12px;color:#6f6f6f}.note{font-size:13px;color:#525252;font-style:italic;list-style:none;margin-left:-4px}' +
        '.step{font-size:11px;color:#fff;background:#6f6f6f;border-radius:3px;padding:0 4px}.toc{columns:2}' +
        '@media print{body{margin:0;max-width:none}a{color:inherit;text-decoration:none}.toc{display:none}}';

    function renderOutline(file) {
        const list = curriculaOf(file);
        const many = list.length > 1;
        const title = many ? 'Curricula outline' : ((list[0].curriculum && list[0].curriculum.title) || 'Curriculum');
        let body = many ? '<h1>' + esc(title) + '</h1><ol class="toc">' + list.map(function (c, i) {
            return '<li><a target="_self" href="#p' + i + '">' + esc((c.curriculum && c.curriculum.title) || 'Curriculum') + '</a></li>'; }).join('') + '</ol>' : '';
        body += list.map(function (c, i) {
            const cu = c.curriculum || {}, sum = c.summary || {};
            const facts = [count(sum.trainings || 0, 'item'), cu.duration ? 'about ' + cu.duration : ''].filter(Boolean).join(' · ');
            const h = many ? 'h2' : 'h1';
            return '<section id="p' + i + '"><' + h + '>' + esc(cu.title || 'Curriculum') + '</' + h + '><p class="facts">' + esc(facts) + '</p>' +
                (c.structure && c.structure.length ? outlineList(c.structure) : '<p>No items.</p>') + '</section>';
        }).join('\n');
        return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + OUTLINE_CSS + '</style></head><body>\n' + body + '\n</body></html>\n';
    }

    // ---------- Titles only: one title per row (sections and trainings), for copying ----------
    // The indent is styling only, so copied text is just the titles.

    function renderTitles(file) {
        const list = curriculaOf(file);
        const many = list.length > 1;
        const title = many ? 'Curricula titles' : ((list[0].curriculum && list[0].curriculum.title) || 'Curriculum') + ' (titles)';
        const body = list.map(function (c) {
            const rows = [];
            eachNode(c.structure, function (n, path) {
                if (n.kind === 'note') return;
                rows.push('<div class="' + (n.kind === 'section' ? 's' : 't') + '" style="margin-left:' + (path.length * 1.5) + 'em">' + esc(n.title || '') + '</div>');
            });
            return (many ? '<h2>' + esc((c.curriculum && c.curriculum.title) || 'Curriculum') + '</h2>' : '') + rows.join('\n');
        }).join('\n');
        return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' +
            'body{font:14px/1.6 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;margin:1.5rem}h2{font-size:15px;margin:18px 0 4px}.s{font-weight:600}' +
            '</style></head><body>\n' + body + '\n</body></html>\n';
    }

    function summarySheets(file) {
        const list = curriculaOf(file);
        const cRows = [], iRows = [];
        list.forEach(function (c) {
            const cu = c.curriculum || {}, sum = c.summary || {}, src = c.source || {};
            cRows.push([src.curriculumId || '', cu.title || '', plain(cu.description), cu.version || '', cu.provider || '', cu.keywords || '',
                (cu.subjects || []).map(function (s) { return s.hierarchy || s.title; }).join('; '), cu.duration || '',
                sum.sections || 0, sum.subsections || 0, sum.trainings || 0, sum.notes || 0,
                cu.recurrence ? RECURRENCE.filter(function (x) { return cu.recurrence[x.id]; }).map(function (x) { return x.label; }).join('; ') : '',
                (cu.prerequisites || []).length, src.portal || '', portalUrl(c)]);
            let n = 0;
            eachNode(c.structure, function (node, path) {
                n++;
                iRows.push([src.curriculumId || '', cu.title || '', n, path.length + 1, path.join(' > '), node.kind === 'section' ? (path.length ? 'Subsection' : 'Section') : node.kind === 'note' ? 'Note' : 'Training',
                    node.kind === 'note' ? plain(node.title) : node.title || '', node.kind === 'training' ? node.type || '' : '', node.kind === 'training' ? node.id || '' : '',
                    node.kind === 'training' ? node.version || '' : '', node.kind === 'section' && has(node.requiredItems) ? node.requiredItems : '',
                    has(node.order) ? node.order : '', node.dueDate || '', node.relativeDueDateDays || '', node.kind === 'training' ? yn(node.isAutoRegister) : '',
                    node.kind === 'training' ? yn(node.isAutoLaunch) : '', node.kind === 'training' && node.maxAttempts ? node.maxAttempts : '',
                    node.instructions && !/^\$\$NOTE/.test(node.instructions) ? plain(node.instructions) : '', node.kind === 'training' ? descText(node.description) : '']);
            });
        });
        const sheets = [
            { name: 'Curricula', columns: ['Curriculum ID', 'Title', 'Description', 'Version', 'Provider', 'Keywords', 'Subjects', 'Duration',
                'Sections', 'Subsections', 'Trainings', 'Notes', 'Recurrence Options', 'Prerequisite Options', 'Portal', 'URL'], rows: cRows },
            { name: 'Items', columns: ['Curriculum ID', 'Curriculum', '#', 'Depth', 'Path', 'Kind', 'Title', 'Training Type', 'Training ID', 'Version',
                'Required Items', 'Order', 'Due Date', 'Due Days', 'Auto-Register', 'Auto-Launch', 'Max Attempts', 'Instructions', 'Description'], rows: iRows }
        ];
        const failed = file.format === MULTI_FORMAT ? (file.failed || []) : [];
        if (failed.length) sheets.push({ name: 'Not Exported', columns: ['Curriculum ID', 'Title', 'Reason'], rows: failed.map(function (f) { return [f.curriculumId || '', f.title || '', f.error || '']; }) });
        return sheets;
    }

    function xmlText(v) {
        return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function colName(n) { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }

    function sheetXml(sh) {
        const all = [sh.columns].concat(sh.rows);
        const width = sh.columns.map(function (c, i) {
            return Math.min(60, Math.max.apply(null, [8].concat(all.slice(0, 200).map(function (r) { return String(r[i] == null ? '' : r[i]).length + 2; }))));
        });
        const cell = function (v, r, c, head) {
            const ref = colName(c) + (r + 1);
            if (v == null || v === '') return '';
            if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + (head ? ' s="1"' : '') + '><v>' + v + '</v></c>';
            let t = String(v);
            if (t.length > 32000) t = t.slice(0, 32000) + ' … (cut: Excel cells hold 32,767 characters)';
            return '<c r="' + ref + '" t="inlineStr"' + (head ? ' s="1"' : ' s="2"') + '><is><t xml:space="preserve">' + xmlText(t) + '</t></is></c>';
        };
        const rows = all.map(function (r, ri) {
            return '<row r="' + (ri + 1) + '">' + r.map(function (v, ci) { return cell(v, ri, ci, ri === 0); }).join('') + '</row>';
        }).join('');
        const last = colName(sh.columns.length - 1) + Math.max(1, all.length);
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
            '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
            '<cols>' + width.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>' +
            '<sheetData>' + rows + '</sheetData><autoFilter ref="A1:' + last + '"/></worksheet>';
    }

    function buildXlsx(file) {
        const sheets = summarySheets(file);
        const title = file.format === MULTI_FORMAT ? 'Curricula' : 'Curriculum: ' + ((file.curriculum && file.curriculum.title) || '');
        const names = sheets.map(function (s) { return s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 31); });
        const files = [
            { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
                '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
                '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
                sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>' },
            { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
                '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
            { name: 'docProps/core.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
                '<dc:title>' + xmlText(title) + '</dc:title><dc:creator>' + xmlText('Curriculum export script ' + (file.script || SCRIPT_VERSION)) + '</dc:creator>' +
                '<dcterms:created xsi:type="dcterms:W3CDTF">' + xmlText(file.exportedAt || new Date().toISOString()).replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>' },
            { name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
                names.map(function (n, i) { return '<sheet name="' + xmlText(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets><definedNames>' +
                sheets.map(function (s, i) { return '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlText(names[i]) + '\'!$A$1:$' + colName(s.columns.length - 1) + '$' + Math.max(1, s.rows.length + 1) + '</definedName>'; }).join('') +
                '</definedNames></workbook>' },
            { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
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
        ].concat(sheets.map(function (s, i) { return { name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(s) }; }));
        return zipFiles(files);
    }

    // A zip of text files, stored without compression (no library needed). Names are UTF-8.
    const CRC = (function () { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
    function zipFiles(files) {
        const enc = new TextEncoder();
        const now = new Date();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const put = function (view, fields) { fields.forEach(function (f) { if (f[2] === 4) view.setUint32(f[0], f[1], true); else view.setUint16(f[0], f[1], true); }); };
        const parts = [], central = [];
        let offset = 0;
        files.forEach(function (f) {
            const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
            const head = new DataView(new ArrayBuffer(30));
            put(head, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]);
            const cen = new DataView(new ArrayBuffer(46));
            put(cen, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4],
                [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]);
            parts.push(head, name, data);
            central.push(cen, name);
            offset += 30 + name.length + data.length;
        });
        const size = central.reduce(function (s, p) { return s + p.byteLength; }, 0);
        const end = new DataView(new ArrayBuffer(22));
        put(end, [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]]);
        return new Blob(parts.concat(central, [end]), { type: XLSX_MIME });
    }

    // ---------- Finding a curriculum on the Curricula page by its title ----------

    function unescapeHtml(v) {
        return String(v || '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&apos;/g, "'");
    }
    function searchTexts(title) {
        const t = unescapeHtml(title).replace(/\s+/g, ' ').trim();
        const words = function (v) { return v.replace(/[^\p{L}\p{N}']+/gu, ' ').replace(/\s+/g, ' ').trim(); };
        const cut = function (v, n) { return v.length <= n ? v : v.slice(0, n + 1).replace(/\s+\S*$/, ''); };
        const clean = words(t);
        const parts = t.split(/\s[-\u2013\u2014|]\s|:/).map(words).filter(function (x) { return x.indexOf(' ') > 0; })
            .sort(function (a, b) { return b.length - a.length; });
        const out = [t, clean, cut(clean, 40), parts.length > 1 ? cut(parts[0], 40) : '', clean.split(' ').slice(0, 4).join(' ')];
        return out.filter(function (x, i) { return x && out.indexOf(x) === i; });
    }

    // Test hook (Node only)
    if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
        module.exports = { renderTitles: renderTitles, renderOutline: renderOutline, renderGuide: renderGuide, parseLiteral: parseLiteral, formFields: formFields, postBack: postBack, loadPage: loadPage, postbackTarget: postbackTarget,
            readExport: readExport, readExportMany: readExportMany, buildTree: buildTree, renderHtml: renderHtml, summarySheets: summarySheets, buildXlsx: buildXlsx,
            pageErrors: pageErrors, searchTexts: searchTexts, getSession: getSession };
        return;
    }

    // ========== PAGE (dialogs and buttons) ==========

    function el(tag, attrs, children) {
        const e = document.createElement(tag);
        Object.keys(attrs || {}).forEach(function (k) {
            if (k === 'text') e.textContent = attrs[k];
            else if (k === 'style') e.style.cssText = attrs[k];
            else if (k in e && typeof attrs[k] !== 'string') e[k] = attrs[k];
            else e.setAttribute(k, attrs[k]);
        });
        (children || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
        return e;
    }

    const BTN = 'padding:7px 14px;border-radius:4px;font:inherit;cursor:pointer;border:1px solid #1048CA;';
    const BTN_PRIMARY = BTN + 'background:#1048CA;color:#fff;';
    const BTN_SECONDARY = BTN + 'background:#fff;color:#1048CA;';
    const CELL = 'border-bottom:1px solid #e0e0e0;padding:4px 6px;text-align:left;vertical-align:top;';
    const LIST_BOX = 'flex:1;min-height:160px;overflow:auto;border:1px solid #c6c6c6;border-radius:4px;padding:2px 8px;';
    const PICK_ROW = 'display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px solid #f0f0f0;cursor:pointer;';
    const BAR_ROW = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
    const MUTED = 'color:#525252;font-size:12px;';
    const MARK = { ok: '#0E6027', warn: '#8E6A00', bad: '#A2191F', none: '#525252' };

    function overlayBox(titleText) {
        const overlay = el('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483600;display:flex;align-items:center;justify-content:center;font:14px/1.4 Segoe UI,Arial,sans-serif;' });
        const box = el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'csod-cu-dlg-title',
            style: 'background:#fff;color:#161616;border-radius:6px;padding:20px 24px;width:min(900px,94vw);max-height:92vh;display:flex;flex-direction:column;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,.35);text-align:left;' },
            [el('h2', { id: 'csod-cu-dlg-title', text: titleText, style: 'margin:0;font-size:20px;' })]);
        overlay.appendChild(box);
        return { overlay: overlay, box: box };
    }

    let busy = false;
    function setBusy(on) {
        busy = on;
        [exportBtn, exportManyBtn].forEach(function (b) { if (b) b.disabled = on; });
    }

    function modal(titleText, onEscape) {
        const d = overlayBox(titleText);
        d.body = el('div', { style: 'flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:10px;' });
        d.foot = el('div', { style: 'display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap;' });
        d.box.appendChild(d.body);
        d.box.appendChild(d.foot);
        function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); if (onEscape) onEscape(); } }
        d.close = function () { d.overlay.remove(); document.removeEventListener('keydown', onKey, true); };
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(d.overlay);
        return d;
    }

    function dlgButton(text, primary, onClick) {
        const b = el('button', { type: 'button', text: text, style: primary ? BTN_PRIMARY : BTN_SECONDARY });
        if (onClick) b.addEventListener('click', onClick);
        return b;
    }

    // ---------- Export ----------

    async function exportOne(button) {
        const id = currentCurriculumId();
        if (!id || busy) return;
        const fmt = await chooseFormat(1);
        if (!fmt) return;
        const label = button.textContent;
        setBusy(true);
        button.textContent = 'Exporting...';
        try { previewFiles(await readExport(id), fmt); }
        catch (e) { console.error('[curriculum export]', e); alert('Export failed.\n\n' + e.message); }
        finally { setBusy(false); button.textContent = label; }
    }

    /** Resolves with [{ id, title }] in the order ticked, or null. */
    function pickCurricula() {
        return new Promise(function (resolve) {
            const chosen = new Map();
            let shown = [], searching = 0;
            const d = modal('Export curricula', function () { finish(null); });
            const search = el('input', { type: 'search', placeholder: 'Words in the title, or curriculum IDs', 'aria-label': 'Search curricula',
                style: 'flex:1;min-width:200px;font:inherit;padding:4px 6px;border:1px solid #8d8d8d;border-radius:3px;' });
            const rows = el('div', { style: LIST_BOX });
            const countEl = el('span', { role: 'status', style: MUTED });
            const go = dlgButton('Export', true, function () { if (chosen.size) finish(Array.from(chosen, function (x) { return { id: x[0], title: x[1] }; })); });
            d.body.appendChild(el('p', { style: 'margin:0;', text: 'The curricula listed on this page are shown first (search the Curricula page to list others). You can also search the catalog by title or paste curriculum IDs. Ticks are kept between searches.' }));
            d.body.appendChild(el('div', { style: BAR_ROW }, [search, dlgButton('Search', false, doSearch), dlgButton('Listed on this page', false, showPage)]));
            d.body.appendChild(rows);
            d.body.appendChild(el('div', { style: BAR_ROW }, [
                dlgButton('Select all shown', false, function () { shown.forEach(function (c) { chosen.set(c.id, c.title); }); draw(); }),
                dlgButton('Clear selection', false, function () { chosen.clear(); draw(); }), countEl]));
            d.foot.appendChild(dlgButton('Cancel', false, function () { finish(null); }));
            d.foot.appendChild(go);

            function finish(r) { searching++; d.close(); resolve(r); }
            function say(t) { rows.textContent = ''; rows.appendChild(el('p', { style: MUTED, text: t })); }
            function draw(note) {
                rows.textContent = '';
                if (note) rows.appendChild(el('p', { style: MUTED + 'margin:4px 0;', text: note }));
                shown.forEach(function (c) {
                    const box = el('input', { type: 'checkbox', checked: chosen.has(c.id), 'aria-label': 'Export ' + c.title });
                    box.addEventListener('change', function () { if (box.checked) chosen.set(c.id, c.title); else chosen.delete(c.id); refresh(); });
                    rows.appendChild(el('label', { style: PICK_ROW }, [box, el('span', {}, [el('b', { text: c.title || '(untitled)' }),
                        el('div', { style: MUTED, text: c.id + (c.duration ? ' · ' + c.duration : '') + (c.active === false ? ' · inactive' : '') })])]));
                });
                refresh();
            }
            function refresh() {
                countEl.textContent = chosen.size ? chosen.size + ' selected' : 'Tick the curricula to export';
                go.disabled = !chosen.size;
                go.textContent = chosen.size ? 'Export ' + count(chosen.size, 'curriculum', 'curricula') : 'Export';
            }
            async function showPage() {
                const mine = ++searching;
                shown = curriculaOnPage();
                if (!shown.length) { say(onSummary() ? 'No curricula are listed on this page. Search the Curricula page first, or search here.' : 'Search by title, or paste curriculum IDs.'); refresh(); return; }
                draw('Reading titles...');
                const t = await curriculumTitles(shown.map(function (c) { return c.id; }));
                if (mine !== searching) return;
                shown = shown.filter(function (c) { const x = t[c.id.toLowerCase()]; return !x || x.typeId === CURRICULUM_TYPE_ID; })
                    .map(function (c) { const x = t[c.id.toLowerCase()]; return x ? { id: c.id, title: x.title || c.title, active: x.active } : c; });
                draw(count(shown.length, 'curriculum', 'curricula') + ' listed on this page.');
            }
            async function doSearch() {
                const text = search.value.trim();
                if (!text) { showPage(); return; }
                const mine = ++searching;
                say('Searching...');
                try {
                    const ids = (text.match(new RegExp(GUID.source, 'gi')) || []);
                    if (ids.length) {
                        const t = await curriculumTitles(ids);
                        shown = ids.map(function (id) { const x = t[id.toLowerCase()]; return { id: id, title: x ? x.title : id, active: x ? x.active : null, bad: x && x.typeId !== CURRICULUM_TYPE_ID }; })
                            .filter(function (c) { return !c.bad; });
                    } else {
                        shown = await searchCurricula(text);
                    }
                    if (mine !== searching) return;
                    if (!shown.length) { say('Nothing found for "' + text + '". The catalog search only finds curricula you can see as a learner; search the Curricula page instead and use "Listed on this page".'); return; }
                    draw(count(shown.length, 'result') + '.');
                } catch (e) { if (mine === searching) say('The search failed: ' + e.message); }
            }
            search.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
            showPage();
            search.focus();
        });
    }

    async function exportMany() {
        if (busy) return;
        const list = await pickCurricula();
        if (!list || !list.length) return;
        const fmt = await chooseFormat(list.length);
        if (!fmt) return;
        setBusy(true);
        const stop = { cancelled: false };
        let running = true;
        const d = modal('Export ' + count(list.length, 'curriculum', 'curricula'), function () { if (running) halt(); else d.close(); });
        const status = el('div', { role: 'status', text: 'Starting...' });
        const bar = el('progress', { max: list.length, value: 0, style: 'width:100%;' });
        const stopBtn = dlgButton('Stop', false, function () { if (running) halt(); else d.close(); });
        d.body.appendChild(status);
        d.body.appendChild(bar);
        d.foot.appendChild(stopBtn);
        function halt() { stop.cancelled = true; status.textContent = 'Stopping after the curriculum being read...'; }
        try {
            const file = await readExportMany(list, function (n, total, title) { status.textContent = 'Reading ' + n + ' of ' + total + ': ' + title + '...'; bar.value = n - 1; }, stop);
            running = false;
            bar.value = list.length;
            if (file.summary.curricula) { d.close(); previewFiles(file, fmt); return; }
            status.textContent = 'No curricula were read, so there is nothing to save.';
            d.body.appendChild(el('ul', { style: 'margin:0;' }, exportNotes(file).map(function (t) { return el('li', { text: t }); })));
        } catch (e) {
            console.error('[curriculum export]', e);
            status.textContent = 'Export failed: ' + e.message;
        } finally {
            running = false;
            stopBtn.textContent = 'Close';
            setBusy(false);
        }
    }

    // ---------- Save as ----------

    const FMT_KEY = 'csod-cu-format';

    function chooseFormat(n) {
        return new Promise(function (resolve) {
            let saved = { html: true, guide: false, outline: false, titles: false, json: true, xlsx: false };
            try { saved = Object.assign(saved, JSON.parse(W.localStorage.getItem(FMT_KEY) || '{}')); } catch (e) { /* default */ }
            const d = modal(n > 1 ? 'Export ' + n + ' curricula' : 'Export curriculum', function () { done(null); });
            const html = el('input', { type: 'checkbox', checked: !!saved.html });
            const guide = el('input', { type: 'checkbox', checked: !!saved.guide });
            const outline = el('input', { type: 'checkbox', checked: !!saved.outline });
            const titles = el('input', { type: 'checkbox', checked: !!saved.titles });
            const json = el('input', { type: 'checkbox', checked: !!saved.json });
            const xlsx = el('input', { type: 'checkbox', checked: !!saved.xlsx });
            const warn = el('div', { role: 'alert', style: 'color:#A2191F;' });
            const option = function (box, title, text) { return el('label', { style: PICK_ROW }, [box, el('span', {}, [el('b', { text: title }), el('div', { style: MUTED, text: text })])]); };
            d.body.appendChild(el('p', { style: 'margin:0;', text: (n > 1 ? 'Export ' + n + ' curricula' : 'Export this curriculum') +
                ': title, description, keywords, provider, subjects, recurrence options and the whole structure with its rules. The script only reads; it changes nothing.' }));
            d.body.appendChild(el('p', { style: 'margin:6px 0 0;font-weight:600;', text: 'Save as' }));
            d.body.appendChild(option(html, 'HTML document (admin)', 'Every setting and rule, with IDs and versions. ' + (n > 1 ? 'Prints with one curriculum per page.' : 'Printable.')));
            d.body.appendChild(option(outline, 'Outline (HTML)', 'Just the structure: each section with its rule and each item\'s title and type. For a quick "what is in it?" answer.'));
            d.body.appendChild(option(titles, 'Titles only (HTML)', 'One title per row and nothing else: sections, subsections and trainings in curriculum order, indented, for copying into a list or spreadsheet.'));
            d.body.appendChild(option(guide, 'Learner guide (HTML)', 'Catalog style, for learners: what the curriculum covers and exactly what to finish (required items, choices, steps). No IDs or admin settings.'));
            d.body.appendChild(option(json, 'JSON file', 'Every value, for other tools or a later import.'));
            d.body.appendChild(option(xlsx, 'Excel summary', 'A Curricula sheet and an Items sheet (one row per section, note and training).'));
            d.body.appendChild(el('p', { style: 'margin:0;' + MUTED, text: 'You see a preview before anything is saved. Do not export while you are editing a curriculum\'s structure in another tab.' }));
            d.body.appendChild(warn);
            d.foot.appendChild(dlgButton('Cancel', false, function () { done(null); }));
            d.foot.appendChild(dlgButton('Export', true, function () {
                const fmt = { html: html.checked, guide: guide.checked, outline: outline.checked, titles: titles.checked, json: json.checked, xlsx: xlsx.checked };
                if (!fmt.html && !fmt.guide && !fmt.outline && !fmt.titles && !fmt.json && !fmt.xlsx) { warn.textContent = 'Tick at least one.'; return; }
                try { W.localStorage.setItem(FMT_KEY, JSON.stringify(fmt)); } catch (e) { /* not remembered */ }
                done(fmt);
            }));
            function done(r) { d.close(); resolve(r); }
        });
    }

    function exportBaseName(file) {
        const date = new Date().toISOString().slice(0, 10);
        if (file.format === MULTI_FORMAT) return 'Curricula (' + file.curricula.length + ') ' + date;
        return safeFileName(file.curriculum.title) + ' (curriculum) ' + date;
    }

    function saveFiles(file, fmt) {
        const name = exportBaseName(file);
        let delay = 0;
        const later = function (fn) { setTimeout(fn, delay); delay += 400; };
        if (fmt.html) later(function () { download(name + '.html', renderHtml(file), 'text/html'); });
        if (fmt.outline) later(function () { download(name + ' (outline).html', renderOutline(file), 'text/html'); });
        if (fmt.titles) later(function () { download(name + ' (titles).html', renderTitles(file), 'text/html'); });
        if (fmt.guide) later(function () { download(name + ' (learner guide).html', renderGuide(file), 'text/html'); });
        if (fmt.json) later(function () { download(name + '.json', JSON.stringify(file, null, 2), 'application/json'); });
        if (fmt.xlsx) later(function () { download(name + '.xlsx', buildXlsx(file), XLSX_MIME); });
    }

    function exportNotes(file) {
        const notes = [];
        const sum = file.summary || {};
        if (file.format === MULTI_FORMAT) {
            if (sum.stopped) notes.push('Stopped after ' + (sum.curricula + sum.failed) + ' of ' + sum.requested + ' curricula.');
            (file.failed || []).forEach(function (f) { notes.push('Not exported: ' + f.title + ' (' + f.error + ')'); });
        }
        curriculaOf(file).forEach(function (c) {
            const cu = c.curriculum || {};
            const who = file.format === MULTI_FORMAT ? '"' + cu.title + '": ' : '';
            if (cu.detailsUnavailable) notes.push(who + 'the title, description, keywords, provider and subjects could not be read (' + cu.detailsUnavailable + ').');
            if (!cu.recurrence) notes.push(who + 'the recurrence options could not be read.');
        });
        return notes;
    }

    function previewFiles(file, fmt) {
        const list = curriculaOf(file);
        const d = modal('Preview', function () { d.close(); });
        d.box.style.width = 'min(1100px,96vw)';
        d.box.style.height = '90vh';
        const frame = el('iframe', { title: 'Preview of the HTML document', style: 'flex:1;width:100%;min-height:240px;border:1px solid #8d8d8d;background:#fff;' });
        frame.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
        frame.addEventListener('load', function () {
            const doc = frame.contentDocument;
            if (!doc) return;
            doc.addEventListener('click', function (e) {
                const a = e.target.closest && e.target.closest('a[href^="#"]');
                if (!a) return;
                e.preventDefault();
                const to = doc.getElementById(a.getAttribute('href').slice(1));
                if (to) to.scrollIntoView({ block: 'start' });
            });
        });
        // Show the admin document, the learner guide, or a switch between them when both are chosen.
        const views = [];
        if (fmt.html || (!fmt.guide && !fmt.outline && !fmt.titles)) views.push({ label: 'Admin document', render: renderHtml });
        if (fmt.outline) views.push({ label: 'Outline', render: renderOutline });
        if (fmt.titles) views.push({ label: 'Titles only', render: renderTitles });
        if (fmt.guide) views.push({ label: 'Learner guide', render: renderGuide });
        const switcher = el('div', { style: BAR_ROW });
        const show = function (i) {
            frame.srcdoc = views[i].render(file).replace('<head>', '<head><base target="_blank">');
            Array.prototype.forEach.call(switcher.children, function (b, k) { b.style.cssText = k === i ? BTN_PRIMARY : BTN_SECONDARY; b.setAttribute('aria-pressed', String(k === i)); });
        };
        if (views.length > 1) views.forEach(function (v, i) { switcher.appendChild(dlgButton(v.label, false, function () { show(i); })); });
        const kinds = [fmt.html ? 'HTML' : '', fmt.outline ? 'outline' : '', fmt.titles ? 'titles' : '', fmt.guide ? 'learner guide' : '', fmt.json ? 'JSON' : '', fmt.xlsx ? 'Excel' : ''].filter(Boolean);
        const what = kinds.length > 1 ? kinds.slice(0, -1).join(', ') + ' and ' + kinds[kinds.length - 1] : kinds[0];
        const sheets = fmt.xlsx ? summarySheets(file) : [];
        d.body.appendChild(el('p', { style: 'margin:0;', text: (list.length > 1 ? 'The ' + list.length + ' curricula' : 'The curriculum') +
            ' as ' + (views.length > 1 ? 'each document shows ' : 'the ' + views[0].label.toLowerCase() + ' shows ') + (list.length > 1 ? 'them' : 'it') + '. Check it, then save.' +
            (fmt.html || fmt.guide || fmt.outline || fmt.titles ? '' : ' The HTML document will not be saved, as you chose.') +
            (fmt.json ? '' : ' No JSON file will be saved, as you chose.') +
            (sheets.length ? ' The Excel summary has ' + sheets.map(function (sh) { return sh.name + ' (' + count(sh.rows.length, 'row') + ')'; }).join(', ') + '.' : '') }));
        const notes = exportNotes(file);
        if (notes.length) d.body.appendChild(el('ul', { style: 'margin:0;max-height:20vh;overflow:auto;' }, notes.map(function (t) { return el('li', { text: t }); })));
        if (views.length > 1) d.body.appendChild(switcher);
        d.body.appendChild(frame);
        show(0);
        d.foot.appendChild(dlgButton('Close without saving', false, function () { d.close(); }));
        d.foot.appendChild(dlgButton('Save ' + what, true, function () { d.close(); saveFiles(file, fmt); }));
    }

    // ---------- Toolbar ----------

    const TOOLBAR_BTN = 'padding:7px 12px;border:1px solid #1048CA;border-radius:4px;background:#fff;color:#1048CA;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.2);font:inherit;';
    const exportBtn = el('button', { type: 'button', id: 'csod-cu-export', text: 'Export curriculum', title: 'Save this curriculum and its structure as a file', style: TOOLBAR_BTN });
    exportBtn.addEventListener('click', function () { exportOne(exportBtn); });
    const exportManyBtn = el('button', { type: 'button', id: 'csod-cu-export-many', text: 'Export curricula', title: 'Choose several curricula and save them in one file', style: TOOLBAR_BTN });
    exportManyBtn.addEventListener('click', function () { exportMany(); });

    if (W.top !== W.self) return;   // the editor opens pop-ups in frames: buttons in the main page only
    const bar = el('div', { id: 'csod-cu-toolbar', role: 'toolbar', 'aria-label': 'Curriculum export',
        style: 'position:fixed;left:12px;bottom:12px;z-index:2147483000;display:flex;gap:8px;font:13px/1.2 Segoe UI,Arial,sans-serif;' },
        [exportBtn, exportManyBtn]);
    document.body.appendChild(bar);
    exportBtn.style.display = currentCurriculumId() ? '' : 'none';
    exportManyBtn.style.display = onSummary() ? '' : 'none';
})();
