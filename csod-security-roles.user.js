// ==UserScript==
// @name         Cornerstone - Security Roles
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      0.4.0
// @description  Exports Cornerstone security roles (general details, permissions (flagging those inherited from child roles), per-permission and general constraints, dynamic assignment and, optionally, users) to JSON, a readable HTML document and an Excel workbook, with a preview before saving. Also imports roles from JSON (general details and direct permissions via the Select Permissions pop-up). Adds "Export Roles", "Import Role(s)" and a per-row "Export Role" link on Security Role Administration, and "Export Role" on a role's own pages.
// @match        https://*.csod.com/Security/*
// @match        https://*.csod.com/security/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * How it works
 * ------------
 * Security roles live on older ASP.NET WebForms pages with no JSON API. To read
 * a role, the script loads its General page in edit mode
 * (SecurityRoleEditGeneral.aspx?RoleId=N&CurrMode=2) in the background, then
 * posts the wizard's own Next buttons to reach the Permissions and Constraints
 * steps, reads each, and finally posts Cancel so the edit session is dropped.
 * Export never posts Save, and never opens the Add Permission or Add Constraint
 * pop-ups.
 *
 * CurrMode=4 is Copy, not read-only: it names the role "... (Copy)", clears
 * its ID and shows no permissions inherited from child roles, so it must not
 * be used for export.
 *
 * Also read (each a plain GET):
 *   - SecurityRoleUsers.aspx?roleid=N   (Dynamic Assignment, and users if asked)
 *
 * Inheritance runs upward: a role inherits every permission of its child
 * roles, and those inherited permissions cannot be removed or constrained on
 * the parent. They are exported with inheritedFromChild: true so import skips
 * them (they arrive by way of the child). Detection (confirmed): the
 * permission's checkbox is greyed out (disabled) on the Permissions step, and
 * its Constraints cell reads "This permission is inherited from one or more
 * child roles and cannot be constrained."
 *
 * Permission IDs come from the Constraints step (each "Add constraint" link
 * carries PermissionID). Permissions that allow no constraints show no link, so
 * their ID is null in the export and import matches them by title.
 *
 * Import (v0.4.0): creates a new role or updates an existing role from an
 * exported JSON file. Handles General details (including Parent Role when
 * System Administrator or same-portal), direct permissions via
 * SecurityPermissions.aspx (with an optional Additive only mode), optional
 * user-relative and SPECIFIC_OU_* constraints via AddGeneralConstraints.aspx
 * (using the Groups API for Groups and SelectOrgUnits.aspx for other OUs),
 * and opt-in dynamic assignment rules via SecurityRoleAssignmentRules.aspx.
 * Non-OU specific constraints are logged for manual follow-up.
 */

(function () {
  'use strict';

  const FORMAT = 'csod-security-role';
  const FORMAT_VERSION = 1;
  const SCRIPT_VERSION = '0.4.0';

  const clean = s => (s || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const path = location.pathname.toLowerCase();
  const qs = new URLSearchParams(location.search);
  const qsGet = name => { for (const [k, v] of qs) if (k.toLowerCase() === name) return v; return null; };

  // ---------------------------------------------------------------- page I/O

  async function getDoc(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' loading ' + url);
    const html = await res.text();
    return { doc: new DOMParser().parseFromString(html, 'text/html'), url: res.url };
  }

  // Post the page's (first) form back to itself, as __doPostBack(target, '') would.
  async function postBack(page, target, extra) {
    const form = page.doc.querySelector('form');
    if (!form) throw new Error('No form on ' + page.url);
    const body = new URLSearchParams();
    for (const el of form.elements) {
      const n = el.name;
      if (!n || el.disabled) continue;
      const t = (el.type || '').toLowerCase();
      if (t === 'image' || t === 'submit' || t === 'button' || t === 'file') continue;
      if ((t === 'checkbox' || t === 'radio') && !el.checked) continue;
      if (el.tagName === 'SELECT') {
        const o = el.options[el.selectedIndex];
        if (o) body.append(n, o.value);
        continue;
      }
      body.append(n, t === 'checkbox' && !el.hasAttribute('value') ? 'on' : el.value);
    }
    body.set('__EVENTTARGET', target);
    body.set('__EVENTARGUMENT', '');
    if (extra) for (const k in extra) body.set(k, extra[k]);
    const action = new URL(form.getAttribute('action') || page.url, page.url).href;
    const res = await fetch(action, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' posting ' + target);
    const html = await res.text();
    return { doc: new DOMParser().parseFromString(html, 'text/html'), url: res.url };
  }

  // The wizard's buttons differ in case between steps (NextButton / nextButton).
  function btnId(page, kind) {
    const re = new RegExp('^' + kind + 'button$', 'i');
    const el = Array.from(page.doc.querySelectorAll('a[id], input[id]')).find(e => re.test(e.id));
    return el ? el.id : (kind === 'next' ? 'NextButton' : 'cancelButton');
  }

  // Locate the Save / Finish / Submit postback target without falling back to Cancel.
  function findSaveTarget(page) {
    const byId = Array.from(page.doc.querySelectorAll('a[id], input[id]'))
      .find(e => /^(save|finish|submit)button\$|^btn(save|finish|submit)\$/i.test(e.id));
    if (byId) {
      const href = byId.getAttribute('href') || '';
      const m = /__doPostBack\s*\(\s*['"]([^'"]+)['"]/i.exec(href);
      return m ? m[1] : (byId.name || byId.id);
    }
    for (const a of page.doc.querySelectorAll('a[href*="__doPostBack"]')) {
      const txt = clean(a.textContent).toLowerCase();
      if (txt === 'save' || txt === 'finish' || txt === 'submit') {
        const m = /__doPostBack\s*\(\s*['"]([^'"]+)['"]/i.exec(a.getAttribute('href') || '');
        if (m) return m[1];
      }
    }
    return null;
  }

  const onPage = (page, name) => page.url.toLowerCase().includes(name.toLowerCase());

  // ---------------------------------------------------------------- readers

  function readGeneral(doc) {
    const val = id => { const e = doc.getElementById(id); return e ? clean(e.value) : ''; };
    const cat = doc.getElementById('Category');
    const opt = cat && cat.options[cat.selectedIndex];
    const desc = doc.getElementById('Description');
    const active = doc.getElementById('Active');
    return {
      name: val('Name'),
      ref: val('txtRef'),
      categoryId: opt ? opt.value : '',
      category: opt ? clean(opt.textContent) : '',
      parentName: val('parent'),
      parentId: val('parentId') || null,
      description: desc ? desc.value.trim() : '',
      active: active ? active.checked : null
    };
  }

  // Permissions step: category headers followed by tables of checkboxes with title labels.
  function readPermissions(doc) {
    const out = [];
    const boxes = doc.querySelectorAll('input[name\$="\$permissionCheckBox"]');
    for (const cb of boxes) {
      const label = doc.getElementById(cb.id.replace(/_permissionCheckBox$/, '_permissionTitleLabel'));
      const list = cb.closest('table[id$="_permissionsList"]');
      let category = '';
      // The category header is the nearest preceding .tblcolhdr table.
      let p = list;
      while (p && (p = p.previousElementSibling)) {
        const hdr = p.matches('table.tblcolhdr') ? p : p.querySelector && p.querySelector('table.tblcolhdr');
        if (hdr) { const td = hdr.querySelector('td'); category = td ? clean(td.textContent) : ''; break; }
      }
      out.push({
        title: label ? clean(label.textContent) : '',
        category,
        checked: cb.checked,
        locked: cb.disabled   // disabled = cannot be removed (for example, held by a child role)
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- permissions import (pop-up)

  // Extract the ./popups/SecurityPermissions.aspx?... URL from #addPermissionLink.
  function getAddPermissionsPopupUrl(permPage) {
    const link = permPage.doc.getElementById('addPermissionLink') ||
      permPage.doc.querySelector('a[href*="SecurityPermissions.aspx"]');
    if (!link) throw new Error('Could not find the Add Permissions link on SecurityRoleEditPermissions.');
    const href = link.getAttribute('href') || '';
    const m = /['"]([^'"]*SecurityPermissions\.aspx[^'"]*)['"]/i.exec(href);
    const raw = m ? m[1] : href;
    return new URL(raw, permPage.url).href;
  }

  // Read all permission rows currently visible on SecurityPermissions.aspx.
  function readPopupPermissionRows(doc) {
    const rows = [];
    const boxes = doc.querySelectorAll('input[type="checkbox"][name\$="\$addPermission"]');
    for (const cb of boxes) {
      const prefix = cb.id.replace(/_addPermission$/, '_');
      const val = suffix => {
        const el = doc.getElementById(prefix + suffix);
        return el ? clean(el.value) : '';
      };
      const idStr = val('PermissionId');
      rows.push({
        cb,
        permissionId: idStr ? Number(idStr) : null,
        categoryId: val('CategoryId'),
        title: val('Title'),
        category: val('Category')
      });
    }
    return rows;
  }

  // Discover the search text box and category dropdown inside table.searchlegend.
  function getPopupSearchControls(doc) {
    const scope = doc.querySelector('table.searchlegend') || doc;
    const textInput = scope.querySelector('input[type="text"]');
    const catSelect = Array.from(scope.querySelectorAll('select'))
      .find(s => s.name !== 'PermissionListPager$dl') || null;
    return { textInput, catSelect };
  }

  function buildWantedIndex(list) {
    const byId = new Map();
    const byTitle = new Map();
    for (const p of list) {
      if (p.permissionId != null) byId.set(Number(p.permissionId), p);
      const t = clean(p.title).toLowerCase();
      if (t) byTitle.set(t, p);
    }
    return { byId, byTitle };
  }

  function matchPopupRow(row, wanted, samePortal) {
    const t = clean(row.title).toLowerCase();
    if (!samePortal) {
      if (t && wanted.byTitle.has(t)) return wanted.byTitle.get(t);
      if (row.permissionId != null && row.permissionId < 0 && wanted.byId.has(row.permissionId)) {
        return wanted.byId.get(row.permissionId);
      }
      return null;
    }
    if (row.permissionId != null && wanted.byId.has(row.permissionId)) {
      return wanted.byId.get(row.permissionId);
    }
    if (t && wanted.byTitle.has(t)) {
      return wanted.byTitle.get(t);
    }
    return null;
  }


  function removeMatchedFromWanted(matchedPerms, wanted) {
    for (const p of matchedPerms) {
      if (p.permissionId != null) wanted.byId.delete(Number(p.permissionId));
      const t = clean(p.title).toLowerCase();
      if (t) wanted.byTitle.delete(t);
    }
  }

  // Mirrors signalPermissionsAdd() on SecurityRoleEditPermissions.aspx.
  async function commitPermissionsToParent(permPage) {
    return postBack(permPage, '', { popupSubmitSignalHidden: '1' });
  }

  // Scan the current popup results across PermissionListPager$dl pages.
  async function selectMatchesAcrossPopupPages(popPage, permPage, popupUrl, wanted, log, replaySearch, samePortal) {
    const getPagerOptions = doc => {
      const sel = doc.querySelector('select[name="PermissionListPager$dl"]');
      return sel ? Array.from(sel.options).map(o => o.value) : [null];
    };

    const options = getPagerOptions(popPage.doc);
    let currentPop = popPage;
    let currentPerm = permPage;

    for (let i = 0; i < options.length; i++) {
      if (!wanted.byTitle.size && !wanted.byId.size) break;

      if (i > 0 && options[i]) {
        currentPop = await postBack(currentPop, 'PermissionListPager$dl', {
          'PermissionListPager$dl': options[i]
        });
        await sleep(100);
      }

      const rows = readPopupPermissionRows(currentPop.doc);
      const matched = [];
      for (const row of rows) {
        if (row.cb.disabled) continue;
        const hit = matchPopupRow(row, wanted, samePortal);
        if (hit) {
          row.cb.checked = true;
          matched.push(hit);
        }
      }

      if (!matched.length) continue;

      log && log('Adding ' + matched.length + ' permission(s): ' + matched.map(p => p.title).join(', '));
      await postBack(currentPop, 'SubmitButton');
      currentPerm = await commitPermissionsToParent(currentPerm);

      // Only remove permissions that actually landed on SecurityRoleEditPermissions.aspx;
      // any that did not stick stay in `wanted` so Pass 2 retries them by title.
      const nowPresent = new Set(
        readPermissions(currentPerm.doc).map(p => clean(p.title).toLowerCase())
      );
      const confirmed = matched.filter(p => nowPresent.has(clean(p.title).toLowerCase()));
      const dropped = matched.filter(p => !nowPresent.has(clean(p.title).toLowerCase()));
      if (dropped.length) {
        log && log('Not yet on role after submit (will retry): ' + dropped.map(p => p.title).join(', '));
      }
      removeMatchedFromWanted(confirmed, wanted);
      await sleep(150);


      if ((wanted.byTitle.size || wanted.byId.size) && i < options.length - 1) {
        currentPop = await getDoc(popupUrl);
        if (replaySearch) currentPop = await replaySearch(currentPop);
      }
    }

    return currentPerm;
  }


    // Add all direct (non-inherited) permissions from a role export via SecurityPermissions.aspx.
  async function applyPermissionsViaPopup(permPage, exportedPerms, log, additiveOnly, samePortal) {
    const directPerms = (exportedPerms || []).filter(p => !p.inheritedFromChild);
    const existing = readPermissions(permPage.doc);
    const existingTitles = new Set(existing.map(p => clean(p.title).toLowerCase()));
    const toAdd = directPerms.filter(p => !existingTitles.has(clean(p.title).toLowerCase()));

    const wanted = buildWantedIndex(toAdd);
    let currentPerm = permPage;

    if (toAdd.length) {
      const popupUrl = getAddPermissionsPopupUrl(currentPerm);
      log && log('Need to add ' + toAdd.length + ' permission(s) via pop-up...');

      const byCategory = new Map();
      for (const p of toAdd) {
        const cat = clean(p.category || '');
        if (!byCategory.has(cat)) byCategory.set(cat, []);
        byCategory.get(cat).push(p);
      }

      // Pass 1: Filter by Category dropdown when available.
      for (const [catName] of byCategory) {
        if (!catName || (!wanted.byTitle.size && !wanted.byId.size)) continue;
        let popPage = await getDoc(popupUrl);
        const { catSelect } = getPopupSearchControls(popPage.doc);
        if (!catSelect) break;

        const targetCat = catName.toLowerCase();
        const opt = Array.from(catSelect.options)
          .find(o => clean(o.textContent).toLowerCase() === targetCat);
        if (!opt) continue;

        const runCatSearch = async p => {
          const { catSelect: sel } = getPopupSearchControls(p.doc);
          if (sel) sel.value = opt.value;
          return postBack(p, 'SearchButton');
        };

        log && log('Searching category: ' + catName + '...');
        popPage = await runCatSearch(popPage);
        currentPerm = await selectMatchesAcrossPopupPages(
          popPage, currentPerm, popupUrl, wanted, log, runCatSearch, samePortal
        );
      }

      // Pass 2: Search individually by title for any remaining permissions.
      const leftovers = Array.from(wanted.byTitle.values());
      for (const p of leftovers) {
        if (!wanted.byTitle.has(clean(p.title).toLowerCase())) continue;
        let popPage = await getDoc(popupUrl);
        const { textInput } = getPopupSearchControls(popPage.doc);
        if (!textInput) break;

        const runTitleSearch = async pg => {
          const { textInput: inp } = getPopupSearchControls(pg.doc);
          if (inp) inp.value = clean(p.title);
          return postBack(pg, 'SearchButton');
        };

        log && log('Searching permission by title: ' + p.title + '...');
        popPage = await runTitleSearch(popPage);
        currentPerm = await selectMatchesAcrossPopupPages(
          popPage, currentPerm, popupUrl, wanted, log, runTitleSearch, samePortal
        );
      }
    }

    // Final sync: tick all wanted direct permissions on SecurityRoleEditPermissions.aspx.
    const wantedFinal = new Set(directPerms.map(p => clean(p.title).toLowerCase()));
    const boxes = currentPerm.doc.querySelectorAll('input[name$="$permissionCheckBox"]');
    let checkedCount = 0;
    for (const cb of boxes) {
      if (cb.disabled) continue;
      const label = currentPerm.doc.getElementById(
        cb.id.replace(/_permissionCheckBox$/, '_permissionTitleLabel')
      );
      const t = label ? clean(label.textContent).toLowerCase() : '';
      if (wantedFinal.has(t)) cb.checked = true;
      else if (!additiveOnly) cb.checked = false;
      if (cb.checked) checkedCount++;
    }

    const finalPresent = new Set(
      readPermissions(currentPerm.doc).map(p => clean(p.title).toLowerCase())
    );
    const missing = directPerms
      .filter(p => !finalPresent.has(clean(p.title).toLowerCase()))
      .map(p => p.title);

    return { page: currentPerm, added: checkedCount, missing };
  }


    // ---------------------------------------------------------------- constraints import (pop-up)

  // Normalize wording differences between exported constraint text and #ConstraintTypeList labels
  // (e.g. "Restricted to user's Division" -> "restrict to users division").
  const normConstraintLabel = s => clean(s)
    .toLowerCase()
    .replace(/\(\s*include subordinates\s*\)/g, '')
    .replace(/^restricted\s+to\b/, 'restrict to')
    .replace(/['’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  function extractPopupUrlFromLink(link, baseUrl) {
    if (!link) return null;
    const href = link.getAttribute('href') || '';
    const m = /['"]([^'"]*AddGeneralConstraints\.aspx[^'"]*)['"]/i.exec(href);
    const raw = m ? m[1] : href;
    return raw ? new URL(raw, baseUrl).href : null;
  }

  function findPermissionConstraintLink(doc, perm) {
    if (perm.permissionId != null) {
      const byId = doc.querySelector('a[href*="PermissionID=' + perm.permissionId + '&"], a[href*="PermissionID=' + perm.permissionId + '\'"]');
      if (byId) return byId;
    }
    const target = clean(perm.title).toLowerCase();
    for (const tr of doc.querySelectorAll('tr.tblbgcolor1, tr.tblbgcolor2')) {
      const cells = tr.querySelectorAll(':scope > td');
      if (cells.length < 3 || !cells[0].classList.contains('bodybold')) continue;
      if (clean(cells[0].textContent).toLowerCase() === target) {
        return cells[1].querySelector('a[href*="AddGeneralConstraints.aspx"]');
      }
    }
    return null;
  }

  // Extract the value passed to window.opener.<fnName>(...) in SubmitButton's response script.
  function readOpenerSignalValue(doc, fnName) {
    const scripts = Array.from(doc.querySelectorAll('script')).map(s => s.textContent).join('\n');
    const re = new RegExp(fnName + '\\s*\\(\\s*[\'"]?([^\'"\\)]*)[\'"]?\\s*\\)', 'i');
    const m = re.exec(scripts);
    return m && m[1] !== '' ? m[1] : '1';
  }


  const ouLookupCache = new Map();

  // Resolve a SPECIFIC_OU_* value to { id, name }.
  // Uses the Groups API for Group (SPECIFIC_OU_128), and the #SearchPopupButton OU picker for
  // Division, Location, Position, Grade, Cost Center and custom OUs.
  async function resolveOuForConstraint(popPage, optValue, ouName, log) {
    const key = optValue + '|' + clean(ouName).toLowerCase();
    if (ouLookupCache.has(key)) return { hit: ouLookupCache.get(key), popPage };

    if (optValue === 'SPECIFIC_OU_128') {
      const hit = await findGroupViaApi('', ouName, log);
      if (hit) ouLookupCache.set(key, hit);
      return { hit, popPage };
    }

    // Check if #SearchPopupButton has an inline onclick URL first; otherwise post the image button click.
    let pickerUrl = null;
    const btn = popPage.doc.getElementById('SearchPopupButton');
    if (btn) {
      const oc = btn.getAttribute('onclick') || '';
      const m = /(?:popupTitle|popupWin|popupSearch|window\.open)\s*\(\s*['"]([^'"]+\.aspx[^'"]*)['"]/i.exec(oc);
      if (m) pickerUrl = new URL(m[1], popPage.url).href;
    }

    let updatedPop = popPage;
    if (!pickerUrl) {
      updatedPop = await postBack(popPage, '', {
        'SearchPopupButton.x': '1',
        'SearchPopupButton.y': '1'
      });
      await sleep(100);
      pickerUrl = extractOuPickerUrl(updatedPop.doc, updatedPop.url);
    }

    if (!pickerUrl) return { hit: null, popPage: updatedPop, reason: 'OU picker URL not found' };

    const hit = await lookupOuInPicker(pickerUrl, { value: ouName, ref: '' }, log);
    if (hit) ouLookupCache.set(key, hit);
    return { hit, popPage: updatedPop, reason: hit ? '' : 'not found in OU picker' };
  }


  // Open AddGeneralConstraints.aspx, add all supported constraints (user-relative + any SPECIFIC_OU_*),
  // submit, and signal SecurityRoleEditConstraintsForm to reload them from session.
  async function applyConstraintBatch(consPage, popupUrl, signalField, signalFn, constraints, label, log) {
    const skipped = [];
    const wanted = (constraints || []).filter(c => c && (c.text || c.type));
    if (!wanted.length) return { page: consPage, added: 0, skipped };

    const findSubCheckbox = doc => {
      const boxes = Array.from(doc.querySelectorAll('input[type="checkbox"]'))
        .filter(cb => !cb.disabled && /subord/i.test(
          (cb.id || '') + ' ' + (cb.name || '') + ' ' + (cb.parentElement ? cb.parentElement.textContent : '')
        ));
      return boxes.length ? boxes[boxes.length - 1] : null;
    };

    let popPage = await getDoc(popupUrl);
    let added = 0;

    for (const c of wanted) {
      const sel = popPage.doc.getElementById('ConstraintTypeList');
      if (!sel) {
        skipped.push(label + ': ' + (c.text || c.type) + ' (ConstraintTypeList not found)');
        continue;
      }

      const targetKey = normConstraintLabel(c.type || c.text);
      const opt = Array.from(sel.options).find(o => {
        const oKey = normConstraintLabel(o.textContent);
        return oKey === targetKey || oKey === 'restrict to ' + targetKey;
      });

      if (!opt) {
        skipped.push(label + ': ' + (c.text || c.type));
        continue;
      }

      // --- Path A: Specific OU constraint (Group, Division, Location, Position, Grade, Cost Center, custom OUs) ---
      if (/^SPECIFIC_OU_/i.test(opt.value) && c.value) {
        if (sel.value !== opt.value) {
          sel.value = opt.value;
          popPage = await postBack(popPage, 'ConstraintTypeList', { ConstraintTypeList: opt.value });
          await sleep(100);
        }

        let res;
        try {
          res = await resolveOuForConstraint(popPage, opt.value, c.value, log);
          popPage = res.popPage;
        } catch (e) {
          log && log('OU lookup failed for "' + c.value + '": ' + (e.message || e));
          skipped.push(label + ': ' + (c.text || c.type));
          continue;
        }

        if (!res.hit) {
          skipped.push(label + ': ' + (c.text || c.type) + (res.reason ? ' (' + res.reason + ')' : ''));
          continue;
        }

        // Set IncludeSubordinates BEFORE SelectOrgUnit so the server reads it when adding the OU.
        const subCb = popPage.doc.getElementById('IncludeSubordinates') || findSubCheckbox(popPage.doc);
        if (subCb) subCb.checked = !!c.includeSubordinates;

        const extra = { OuIdField: res.hit.id, OuNameField: res.hit.name };
        if (c.includeSubordinates && !subCb) extra.IncludeSubordinates = 'on';

        popPage = await postBack(popPage, 'SelectOrgUnit', extra);
        added++;
        await sleep(100);
        continue;
      }

      // Skip non-OU specific constraints (e.g. Provider, Instructor, Facility, User, Employee Relationship).
      if (/^SPECIFIC_/i.test(opt.value) || opt.value === '23' || c.value) {
        skipped.push(label + ': ' + (c.text || c.type));
        continue;
      }

      // --- Path B: User-relative constraints (no entity ID needed) ---
      if (sel.value !== opt.value) {
        sel.value = opt.value;
        popPage = await postBack(popPage, 'ConstraintTypeList', { ConstraintTypeList: opt.value });
        await sleep(100);
      }

      if (c.includeSubordinates) {
        const subCb = popPage.doc.getElementById('IncludeSubordinates') || findSubCheckbox(popPage.doc);
        if (subCb) subCb.checked = true;
      }

      popPage = await postBack(popPage, 'AddConstraint');
      added++;
      await sleep(100);
    }

    if (!added) return { page: consPage, added: 0, skipped };

    log && log('Applying ' + added + ' constraint(s) to ' + label + '...');
    const submitRes = await postBack(popPage, 'SubmitButton');
    const signalVal = readOpenerSignalValue(submitRes.doc, signalFn);
    const updatedConsPage = await postBack(consPage, '', { [signalField]: signalVal });
    await sleep(150);

    return { page: updatedConsPage, added, skipped };
  }



  /**
   * Applies general and per-permission constraints on SecurityRoleEditConstraints.aspx
   * using the AddGeneralConstraints.aspx pop-up.
   */

    async function applyConstraintsViaPopup(consPage, roleData, log) {
    let currentPage = consPage;
    let totalAdded = 0;
    const skipped = [];

    const consKey = c => normConstraintLabel(c.type || c.text) + '|' + clean(c.value || '').toLowerCase();
    const existing = readConstraints(currentPage.doc);
    const existingGenKeys = new Set(existing.general.map(consKey));
    const existingPermKeys = new Map(
      existing.perms.map(p => [
        clean(p.title).toLowerCase(),
        new Set((p.constraints || []).map(consKey))
      ])
    );

    // 1. General role constraints (skip any already present)
    const generalCons = (roleData.generalConstraints || [])
      .filter(c => !existingGenKeys.has(consKey(c)));

    if (generalCons.length) {
      const genLink = currentPage.doc.getElementById('addGeneralConstraintButton') ||
        currentPage.doc.querySelector('#holderGeneralConstraints a[href*="AddGeneralConstraints.aspx"]');
      const genUrl = extractPopupUrlFromLink(genLink, currentPage.url);
      if (genUrl) {
        const res = await applyConstraintBatch(
          currentPage, genUrl, 'addGeneralConstraintHiddenInput', 'addGeneralConstraint',
          generalCons, 'General Constraints', log
        );
        currentPage = res.page;
        totalAdded += res.added;
        skipped.push(...res.skipped);
      } else {
        skipped.push('General Constraints (' + generalCons.length + '): link not found');
      }
    }

    // 2. Per-permission constraints (skip inherited and any already present)
    const directPerms = (roleData.permissions || []).filter(p => !p.inheritedFromChild && (p.constraints || []).length);
    for (const p of directPerms) {
      const have = existingPermKeys.get(clean(p.title).toLowerCase()) || new Set();
      const needed = p.constraints.filter(c => !have.has(consKey(c)));
      if (!needed.length) continue;

      const link = findPermissionConstraintLink(currentPage.doc, p);
      const url = extractPopupUrlFromLink(link, currentPage.url);
      if (!url) {
        skipped.push(p.title + ' (' + needed.length + ' constraint(s)): Add Constraint link not found');
        continue;
      }
      const res = await applyConstraintBatch(
        currentPage, url, 'constraintsListControl$constraintAddSignal', 'signalPopupConstraint',
        needed, p.title, log
      );
      currentPage = res.page;
      totalAdded += res.added;
      skipped.push(...res.skipped);
    }

    return { page: currentPage, added: totalAdded, skipped };
  }

    // ---------------------------------------------------------------- dynamic assignment rules import

  // Borrow the session token from /ui/acl-admin-ui/app once (same pattern as csod-learning-assignments.user.js).
  let groupApiCtx = null;
  async function getGroupApi() {
    const own = window.csod && window.csod.context;
    if (own && own.token && own.endpoints && own.endpoints.cloud) return own;
    if (groupApiCtx && groupApiCtx.until > Date.now()) return groupApiCtx.p;
    const p = new Promise((resolve, reject) => {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px';
      iframe.src = location.origin + '/ui/acl-admin-ui/app';
      const deadline = Date.now() + 20000;
      const done = (ok, val) => { clearInterval(timer); iframe.remove(); ok ? resolve(val) : reject(val); };
      const timer = setInterval(() => {
        try {
          const c = iframe.contentWindow && iframe.contentWindow.csod && iframe.contentWindow.csod.context;
          if (c && c.token && c.endpoints && c.endpoints.cloud) {
            done(true, { token: c.token, endpoints: { cloud: c.endpoints.cloud } });
            return;
          }
        } catch (e) { /* wait for same-origin load */ }
        if (Date.now() > deadline) done(false, new Error('Timed out reading Groups API token.'));
      }, 250);
      document.body.appendChild(iframe);
    });
    groupApiCtx = { p, until: Date.now() + 10 * 60000 };
    p.catch(() => { groupApiCtx = null; });
    return p;
  }

  // Look up a Cornerstone Group by ref or title via core-group-ui-bff/v1/groups.
  const groupLookupCache = new Map();
  async function findGroupViaApi(ref, name, log) {
    const parsed = (!ref && name) ? splitTrailingRef(name) : { value: name || '', ref: ref || '' };
    const wantRef = clean(parsed.ref).toLowerCase();
    const wantName = clean(parsed.value).toLowerCase();
    const cacheKey = wantRef + '|' + wantName;
    if (groupLookupCache.has(cacheKey)) return groupLookupCache.get(cacheKey);

    const c = await getGroupApi();
    const base = String(c.endpoints.cloud || '').replace(/\/?$/, '/') + 'core-group-ui-bff/v1/';
    const terms = Array.from(new Set([parsed.ref, parsed.value].map(clean).filter(Boolean)));

    for (const term of terms) {
      log && log('Looking up Group via API: "' + term + '"...');
      const q = new URLSearchParams({ Keyword: term, IncludeInactive: 'true', PageNumber: '1', PageSize: '50' });
      const res = await fetch(base + 'groups?' + q, {
        headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/json' }
      });
      if (!res.ok) continue;
      const j = await res.json();
      const d = j && (j.data || j);
      const list = (d && (d.groups || d.items)) || (Array.isArray(d) ? d : []);
      const hit = (wantRef && list.find(x => clean(x.ref).toLowerCase() === wantRef)) ||
        (wantName && list.find(x => clean(x.title || x.name).toLowerCase() === wantName)) ||
        (list.length === 1 ? list[0] : null);
      if (hit) {
        const out = {
          id: String(hit.id != null ? hit.id : (hit.groupId != null ? hit.groupId : hit.ouId)),
          name: clean(hit.title || hit.name || parsed.value),
          ref: clean(hit.ref || parsed.ref)
        };
        groupLookupCache.set(cacheKey, out);
        return out;
      }
    }
    return null;
  }

  // Extract the OU picker popup URL emitted after posting OrgUnitFilter$OrgUnitTypeList or SearchPopupButton.
  function extractOuPickerUrl(doc, baseUrl) {
    const scripts = Array.from(doc.querySelectorAll('script')).map(s => s.textContent).join('\n');
    const direct = /['"]([^'"]*(?:SelectOrgUnits|SelectOU|SearchOU)[^'"]*\.aspx[^'"]*)['"]/i.exec(scripts);
    if (direct) return new URL(direct[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/'), baseUrl).href;
    const m = /(?:popupTitle|popupWin|popupSearch|window\.open)\s*\(\s*(?:ResolveUrl\s*\(\s*)?['"]([^'"]+\.aspx[^'"]*)['"]/i.exec(scripts);
    if (m) return new URL(m[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/'), baseUrl).href;
    for (const el of doc.querySelectorAll('a[href*=".aspx"], a[onclick*=".aspx"], input[onclick*=".aspx"]')) {
      if (el.id === 'OrgUnitFilter_CreateGroup') continue;
      const raw = (el.getAttribute('href') || '') + ' ' + (el.getAttribute('onclick') || '');
      const lm = /['"]([^'"]*(?:SelectOrgUnits|OrgUnit|SelectOU|Group|User)[^'"]*\.aspx[^'"]*)['"]/i.exec(raw);
      if (lm) return new URL(lm[1], baseUrl).href;
    }
    return null;
  }



  // Search Cornerstone's /common/popups/SelectOrgUnits.aspx picker and return { id, name, ref }.
  async function lookupOuInPicker(pickerUrl, rule, log) {
    const parsed = (!rule.ref && rule.value) ? splitTrailingRef(rule.value) : { value: rule.value || '', ref: rule.ref || '' };
    const wantRef = clean(parsed.ref).toLowerCase();
    const wantName = clean(parsed.value).toLowerCase();
    const unesc = s => String(s || '').replace(/\\(['"\\])/g, '$1');


      const parseCallback = doc => {
      const onload = (doc.body && doc.body.getAttribute('onload')) || '';
      const scripts = Array.from(doc.querySelectorAll('script')).map(s => s.textContent).join('\n');
      const hay = onload + '\n' + scripts;
      const m = /(?:callbackJavascript|selectOrgUnits?)\s*\(\s*['"]?(-?\d+)['"]?\s*,\s*(['"])((?:\\.|(?!\2).)*)\2(?:\s*,\s*(['"])((?:\\.|(?!\4).)*)\4)?/i.exec(hay);
      if (!m) return null;
      return { id: m[1], name: unesc(m[3]), ref: unesc(m[5] || '') };
    };


    const page = await getDoc(pickerUrl);
    const hasStandardFields = !!(page.doc.getElementById('NameField') || page.doc.getElementById('RefIdField'));

    const attempts = [];
    if (hasStandardFields) {
      if (parsed.ref) attempts.push({ label: parsed.ref, extra: { NameField: '', RefIdField: parsed.ref, OwnerField: '' } });
      if (parsed.value) attempts.push({ label: parsed.value, extra: { NameField: parsed.value, RefIdField: '', OwnerField: '' } });
    } else {
      attempts.push({ label: parsed.ref || parsed.value, extra: null });
    }

    for (const attempt of attempts) {
      log && log('Searching OU picker for "' + attempt.label + '"...');
      let resPage = page;
      if (attempt.extra) {
        resPage = await postBack(page, 'cmdSearch', attempt.extra);
        await sleep(100);
      }

      const buttons = Array.from(resPage.doc.querySelectorAll('input[type="image"][name$="$SelectResultsItem"]'));
      const rows = buttons.map(btn => {
        const tr = btn.closest('tr');
        const tds = tr ? Array.from(tr.querySelectorAll('td')) : [];
        const title = clean(tds[1] ? tds[1].textContent : '');
        const refEl = tr ? tr.querySelector('[id$="_ResultsRefId"]') : null;
        const ref = clean(refEl ? refEl.textContent : (tds[2] ? tds[2].textContent : ''));
        return { btn, title, ref };
      });

      const match =
        (wantRef && rows.find(r => r.ref.toLowerCase() === wantRef)) ||
        (wantName && rows.find(r => r.title.toLowerCase() === wantName)) ||
        (rows.length === 1 ? rows[0] : null);

      if (!match) {
        log && log('OU picker returned ' + rows.length + ' row(s) for "' + attempt.label + '".');
        continue;
      }


      
      let pickRes = await postBack(resPage, '', {
        [match.btn.name + '.x']: '1',
        [match.btn.name + '.y']: '1'
      });
      let hit = parseCallback(pickRes.doc);

      // SelectOrgUnits.aspx uses a two-step flow (Add -> Done); click Done if no callback yet.
      if (!hit) {
        const doneLink = Array.from(pickRes.doc.querySelectorAll('a[href*="__doPostBack"]'))
          .find(a => /^(done|submit|ok)$/i.test(clean(a.textContent)));
        const doneInput = !doneLink && Array.from(pickRes.doc.querySelectorAll('input[type="submit"], input[type="button"], button'))
          .find(el => /^(done|submit|ok)$/i.test(clean(el.value || el.textContent)));

        if (doneLink) {
          const dm = /__doPostBack\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/i.exec(doneLink.getAttribute('href') || '');
          if (dm) {
            await sleep(100);
            pickRes = await postBack(pickRes, dm[1], dm[2] ? { __EVENTARGUMENT: dm[2] } : {});
            hit = parseCallback(pickRes.doc);
          }
        } else if (doneInput && doneInput.name) {
          await sleep(100);
          pickRes = await postBack(pickRes, '', { [doneInput.name]: doneInput.value || 'Done' });
          hit = parseCallback(pickRes.doc);
        }
      }

      if (hit) {
        return {
          id: hit.id,
          name: hit.name || match.title || parsed.value,
          ref: hit.ref || match.ref || parsed.ref
        };
      }

      const formScripts = Array.from(pickRes.doc.querySelectorAll('form script:not([src])'))
        .map(s => clean(s.textContent))
        .filter(t => t && !/theForm|PageRequestManager|ResolveUrl|popupTitle/i.test(t))
        .join(' || ')
        .slice(0, 350);
      log && log('OU picker Done did not yield an ID (scripts="' + formScripts + '").');
    }

    return null;
  }




  // Find a newly saved role's numeric ID from the post-save redirect URL or SecurityRoleAdmin.aspx.
  async function resolveRoleIdAfterSave(savedPage, roleName) {
    const fromUrl = roleIdFromHref(savedPage.url);
    if (fromUrl) return fromUrl;
    const adminPage = onPage(savedPage, 'SecurityRoleAdmin') ? savedPage : await getDoc('/Security/SecurityRoleAdmin.aspx');
    const target = clean(roleName).toLowerCase();
    for (const a of adminPage.doc.querySelectorAll('a[href*="roleid=" i], [onclick*="roleid=" i]')) {
      const id = roleIdFromHref(a.getAttribute('href')) || roleIdFromHref(a.getAttribute('onclick'));
      if (!id) continue;
      const tr = gridRow(a);
      if (!tr) continue;
      const cells = Array.from(tr.querySelectorAll(':scope > td'));
      const nameCell = cells.find(td => td.classList.contains('body') && clean(td.textContent)) ||
        cells.find(td => !td.querySelector('a, input, table') && clean(td.textContent));
      if (nameCell && clean(nameCell.textContent).toLowerCase() === target) return id;
    }
    return null;
  }

  /**
   * Adds dynamic assignment rules to a role via SecurityRoleAssignmentRules.aspx.
   * Skips rules already present on SecurityRoleUsers.aspx.
   */
  async function applyAssignmentRules(roleId, exportedRules, opts, log) {
    const skipped = [];
    const wanted = Array.isArray(exportedRules) ? exportedRules.filter(r => r && (r.criteria || r.text)) : [];
    if (!wanted.length) return { added: 0, skipped };

    // Read existing rules on the role so we do not duplicate them.
    const usersPage = await getDoc('/Security/SecurityRoleUsers.aspx?roleid=' + encodeURIComponent(roleId));
    const existingKeys = new Set(
      readAssignmentRules(usersPage.doc).map(r => clean(r.text).toLowerCase())
    );
    const toAdd = wanted.filter(r => !existingKeys.has(clean(r.text).toLowerCase()));
    if (!toAdd.length) {
      log && log('All dynamic assignment rules are already on this role.');
      return { added: 0, skipped };
    }

    let rulesPage = await getDoc('/Security/SecurityRoleAssignmentRules.aspx?roleid=' + encodeURIComponent(roleId) + '&CurrMode=2');
    const addedMeta = [];

    for (const rule of toAdd) {
      const typeSel = rulesPage.doc.getElementById('OrgUnitFilter_OrgUnitTypeList');
      if (!typeSel) {
        skipped.push(rule.text + ' (OrgUnitTypeList not found)');
        continue;
      }

      const wantType = clean((rule.criteria || '').replace(/^all users in\s+/i, '')).toLowerCase();
      const opt = Array.from(typeSel.options)
        .find(o => clean(o.textContent).toLowerCase() === wantType);
      if (!opt || opt.value === '-2') {
        skipped.push(rule.text + ' (criteria type "' + rule.criteria + '" not found)');
        continue;
      }

      log && log('Selecting rule criteria: ' + opt.textContent + '...');
      rulesPage = await postBack(rulesPage, 'OrgUnitFilter$OrgUnitTypeList', {
        'OrgUnitFilter$OrgUnitTypeList': opt.value
      });
      await sleep(150);

      if (opt.value === '-1') {
        // "All Users" adds a row directly without an OU picker.
        addedMeta.push({ rule, ouId: null });
        continue;
      }

      let hit = null;
      if (opt.value === '128') {
        try {
          hit = await findGroupViaApi(rule.ref, rule.value, log);
        } catch (e) {
          log && log('Groups API lookup failed, falling back to picker: ' + (e.message || e));
        }
      }

      if (!hit) {
        const pickerUrl = extractOuPickerUrl(rulesPage.doc, rulesPage.url);
        if (!pickerUrl) {
          skipped.push(rule.text + ' (OU picker URL not found in response)');
          continue;
        }
        hit = await lookupOuInPicker(pickerUrl, rule, log);
        if (!hit) {
          skipped.push(rule.text + ' (matching "' + (rule.ref || rule.value) + '" not found in picker)');
          continue;
        }
      }


      log && log('Adding rule: ' + hit.name + ' (OU ID ' + hit.id + ')...');
      // Mirrors OrgUnitFilterreturnOrgUnit(id, name, ref_id) on SecurityRoleAssignmentRules.aspx.
      rulesPage = await postBack(rulesPage, '', {
        'OrgUnitFilter$OuIdField': hit.id,
        'OrgUnitFilter$OuNameField': hit.name,
        'OrgUnitFilter$OuRefIdField': hit.ref || ''
      });
      addedMeta.push({ rule, ouId: hit.id });
      await sleep(150);
    }

    if (!addedMeta.length) return { added: 0, skipped };

    // Sync Include Subordinates (posts back if changed) and tick Dynamically Assign on each row.
    const rowInputs = () => Array.from(rulesPage.doc.querySelectorAll('input[name^="OrgUnitFilter$SelectedList$"][name$="$OuID"]'));
    for (const item of addedMeta) {
      const ouInput = item.ouId
        ? rowInputs().find(el => el.value === String(item.ouId))
        : rowInputs()[rowInputs().length - 1];
      if (!ouInput) continue;

      const ctlPrefix = ouInput.name.replace(/\$OuID$/, '');
      const subCb = rulesPage.doc.querySelector('input[name="' + ctlPrefix + '$chkIncludeSubs"]');
      if (subCb && subCb.checked !== !!item.rule.includeSubordinates) {
        subCb.checked = !!item.rule.includeSubordinates;
        rulesPage = await postBack(rulesPage, ctlPrefix + '$chkIncludeSubs');
        await sleep(100);
      }
    }

    // Tick Dynamically Assign on every added row before saving.
    const finalExtra = {};
    for (const item of addedMeta) {
      const ouInput = item.ouId
        ? rowInputs().find(el => el.value === String(item.ouId))
        : rowInputs()[rowInputs().length - 1];
      if (!ouInput) continue;
      const ctlPrefix = ouInput.name.replace(/\$OuID$/, '');
      const dynCb = rulesPage.doc.querySelector('input[name="' + ctlPrefix + '$DynamicAssignCheckBox"]');
      if (dynCb) {
        dynCb.checked = true;
        finalExtra[ctlPrefix + '$DynamicAssignCheckBox'] = 'on';
      }
    }

    if (opts.dryRun) {
      log && log('Dry run enabled: cancelling assignment rules without saving.');
      try { await postBack(rulesPage, 'cancelButton'); } catch (e) { /* ignore */ }
      return { added: 0, skipped };
    }

    log && log('Saving ' + addedMeta.length + ' dynamic assignment rule(s)...');
    await postBack(rulesPage, 'saveButton', finalExtra);
    await sleep(150);

    return { added: addedMeta.length, skipped };
  }


  function parseConstraintCell(td) {
    const text = clean(td.textContent);
    const b = td.querySelector('b');
    const m = /^([^:]+):\s*(.*)$/.exec(text);
    return {
      text,
      type: m ? clean(m[1]) : text,
      value: b ? clean(b.textContent) : (m ? clean(m[2].replace(/\(include subordinates\)/i, '')) : null),
      includeSubordinates: /\(include subordinates\)/i.test(text)
    };
  }

  function constraintsIn(container) {
    const list = [];
    if (!container) return list;
    for (const btn of container.querySelectorAll('input[type="image"][name$="RemoveConstraintButton"]')) {
      const tr = btn.closest('tr');
      const tds = tr ? tr.querySelectorAll(':scope > td') : [];
      const cell = tds.length > 1 ? tds[tds.length - 1] : null;
      if (cell) list.push(parseConstraintCell(cell));
      else list.push({ text: clean((btn.getAttribute('alt') || '').replace(/^Delete\s+/, '')) });
    }
    return list;
  }

  function readConstraints(doc) {
    const perms = [];
    const rows = doc.querySelectorAll('tr.tblbgcolor1, tr.tblbgcolor2');
    for (const tr of rows) {
      const cells = tr.querySelectorAll(':scope > td');
      if (cells.length < 3 || !cells[0].classList.contains('bodybold')) continue;
      const link = cells[1].querySelector('a[href*="PermissionID="]');
      const idm = link && /PermissionID=(-?\d+)/i.exec(link.getAttribute('href'));
      perms.push({
        title: clean(cells[0].textContent),
        permissionId: idm ? Number(idm[1]) : null,
        inherited: /inherited from one or more child roles/i.test(clean(cells[2].textContent)),
        constraintsAllowed: !cells[2].querySelector('[id$="constraintNotPermissibleMessage"]') &&
          !/inherited from one or more child roles/i.test(clean(cells[2].textContent)),
        note: (() => {
          const m = cells[2].querySelector('[id$="constraintNotPermissibleMessage"]');
          if (m) return clean(m.textContent);
          return cells[2].querySelector('input[name$="RemoveConstraintButton"]') ? '' : clean(cells[2].textContent);
        })(),
        constraints: constraintsIn(cells[2])
      });
    }
    const general = constraintsIn(doc.getElementById('holderGeneralConstraints'));
    return { perms, general };
  }

  // Dynamic Assignment, as listed on the role's Users page (SecurityRoleUsers.aspx):
  // one row per rule, each with a DynamicFilterList\$ctlNN\$DynamicFilterDeleteButton and
  // text such as "All users in Group: ILT Admins (ILT_Admins)".

  // Split a trailing "(ref)" even when the ref itself contains nested parentheses like "(3 Suther.)".
  function splitTrailingRef(str) {
    const s = clean(str);
    if (!s.endsWith(')')) return { value: s, ref: '' };
    let depth = 0;
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i] === ')') depth++;
      else if (s[i] === '(') {
        depth--;
        if (depth === 0) {
          const left = clean(s.slice(0, i));
          const inner = clean(s.slice(i + 1, -1));
          if (left && inner) return { value: left, ref: inner };
          break;
        }
      }
    }
    return { value: s, ref: '' };
  }


  function readAssignmentRules(doc) {
    const rules = [];
    for (const btn of doc.querySelectorAll('input[name^="DynamicFilterList\$"][name\$="$DynamicFilterDeleteButton"]')) {
      const tr = btn.closest('tr');
      const cells = tr ? Array.from(tr.querySelectorAll(':scope > td')) : [];
      const td = cells.find(c => !c.contains(btn)) || null;
      const text = clean(td ? td.textContent : '');
      if (!text) continue;
      const m = /^(.*?):\s*(.*)$/.exec(text);
      let value = m ? m[2] : '';
      const includeSubordinates = /\(include subordinates\)/i.test(value);
      value = clean(value.replace(/\(include subordinates\)/i, ''));
      const split = splitTrailingRef(value);
      rules.push({
        text,
        criteria: m ? clean(m[1]) : '',
        value: split.value,
        ref: split.ref,
        includeSubordinates
      });
    }
    return rules;
  }

  // Users page (SecurityRoleUsers.aspx). Each row holds a hidden UserList\$ctlNN\$userID,
  // the name, a list of organisational units, and "User May Delegate Role".
  function readUserRows(doc) {
    const out = [];
    for (const idEl of doc.querySelectorAll('input[name^="UserList\$"][name\$="$userID"]')) {
      const tr = idEl.closest('tr');
      if (!tr) continue;
      const tds = tr.querySelectorAll(':scope > td');
      const span = tds[0] && tds[0].querySelector('span');
      const ous = tds[1] ? Array.from(tds[1].querySelectorAll('li')).map(li => clean(li.textContent)).filter(Boolean) : [];
      out.push({
        userId: idEl.value,
        name: clean(span ? span.textContent : tds[0] ? tds[0].textContent : '').replace(/\s+,/, ','),
        organizationalUnits: ous,
        mayDelegate: tds[2] ? clean(tds[2].textContent) : ''
      });
    }
    return out;
  }

  // The pager is a drop-down ("1-20 of 57", "21-40 of 57", ...). Choosing each option in turn
  // and posting UserListPager$dl, as the page itself does, returns every page.
  async function readAllUsers(roleId, log, firstPage) {
    let page = firstPage || await getDoc('/Security/SecurityRoleUsers.aspx?roleid=' + encodeURIComponent(roleId));
    const users = [], seen = new Set();
    const take = doc => { for (const u of readUserRows(doc)) if (!seen.has(u.userId)) { seen.add(u.userId); users.push(u); } };
    take(page.doc);
    const sel = page.doc.querySelector('select[name="UserListPager$dl"]');
    const options = sel ? Array.from(sel.options).map(o => o.value) : [];
    const total = options.length ? (/of\s+(\d+)/i.exec(options[0]) || [])[1] : null;
    for (let i = 1; i < options.length; i++) {
      log && log('Reading users ' + options[i] + '...');
      page = await postBack(page, 'UserListPager$dl', { 'UserListPager$dl': options[i] });
      take(page.doc);
      await sleep(100);
    }
    const expected = total ? Number(total) : users.length;
    return {
      columns: ['User ID', 'Name', 'Organizational Units', 'User May Delegate Role'],
      rows: users.map(u => [u.userId, u.name, u.organizationalUnits.join('; '), u.mayDelegate]),
      list: users,
      total: expected,
      complete: users.length >= expected,
      note: users.length >= expected ? '' : 'Read ' + users.length + ' of ' + expected + ' users.'
    };
  }

  // Walk the wizard: General (read-only) -> Permissions -> Constraints -> Cancel.
  async function walkRole(roleId, wantConstraints, log) {
    let page = await getDoc('/Security/SecurityRoleEditGeneral.aspx?RoleId=' + encodeURIComponent(roleId) + '&CurrMode=2');
    if (!page.doc.getElementById('Name')) throw new Error('Role ' + roleId + ': General page did not load (check your access).');
    const general = readGeneral(page.doc);
    log && log('Reading permissions of ' + general.name + '...');
    page = await postBack(page, btnId(page, 'next'));
    if (!onPage(page, 'SecurityRoleEditPermissions')) throw new Error('Role ' + roleId + ': could not open the Permissions step.');
    const permissions = readPermissions(page.doc);
    let constraints = null;
    if (wantConstraints) {
      log && log('Reading constraints of ' + general.name + '...');
      page = await postBack(page, btnId(page, 'next'));
      if (!onPage(page, 'SecurityRoleEditConstraints')) throw new Error('Role ' + roleId + ': could not open the Constraints step.');
      constraints = readConstraints(page.doc);
    }
    try { await postBack(page, btnId(page, 'cancel')); } catch (e) { /* session simply expires */ }
    return { general, permissions, constraints };
  }

  async function exportRole(roleId, opts, log) {
    const w = await walkRole(roleId, true, log);
    const byTitle = new Map((w.constraints ? w.constraints.perms : []).map(p => [p.title, p]));
    const permissions = w.permissions.filter(p => p.checked).map(p => {
      const c = byTitle.get(p.title) || {};
      const inheritedFromChild = p.locked || !!c.inherited;
      const allowed = c.constraintsAllowed !== undefined ? c.constraintsAllowed : null;
      return {
        title: p.title,
        category: p.category,
        permissionId: c.permissionId != null ? c.permissionId : null,
        inheritedFromChild,
        locked: p.locked,
        constraintsAllowed: allowed,
        constraintsAvailable: allowed === false && !inheritedFromChild ? 'No constraints available' : '',
        constraints: c.constraints || []
      };
    });
    log && log('Reading dynamic assignment of ' + w.general.name + '...');
    let assignmentRules = [], usersPage = null;
    try {
      usersPage = await getDoc('/Security/SecurityRoleUsers.aspx?roleid=' + encodeURIComponent(roleId));
      assignmentRules = readAssignmentRules(usersPage.doc);
    } catch (e) { assignmentRules = { error: String(e.message || e) }; }
    let users;
    if (opts.includeUsers) {
      log && log('Reading users of ' + w.general.name + '...');
      try { users = await readAllUsers(roleId, log, usersPage); }
      catch (e) { users = { error: String(e.message || e) }; }
    }
    const role = {
      roleId: Number(roleId),
      general: w.general,
      generalConstraints: w.constraints ? w.constraints.general : [],
      permissions,
      assignmentRules
    };
    if (users) role.users = users;
    return role;
  }

  // ---------------------------------------------------------------- import

    function readValidationErrors(doc) {
    const msgs = [];
    for (const el of doc.querySelectorAll('span[style*="Red"], span[style*="red"], .errormsg, .error')) {
      const style = (el.getAttribute('style') || '').toLowerCase();
      if (/visibility\s*:\s*hidden|display\s*:\s*none/.test(style)) continue;
      const t = clean(el.textContent);
      if (t && !msgs.includes(t)) msgs.push(t);
    }
    return msgs;
  }

    const parentRoleCache = new Map();

  // Search SecurityRoleAdminSelect.aspx (linked from #parentIDPopupLink) for a parent role by exact title.
  // Returns { hit: { id, name } } on a single exact match, { ambiguous: [...] } on multiple exact matches,
  // or { hit: null } if none are found.
  async function findParentRoleInPopup(genPage, parentName, log) {
    const target = clean(parentName).toLowerCase();
    if (!target) return { hit: null };
    if (parentRoleCache.has(target)) return parentRoleCache.get(target);

    const link = genPage.doc.getElementById('parentIDPopupLink');
    const href = link ? (link.getAttribute('href') || '') : '';
    const m = /['"]([^'"]*SecurityRoleAdminSelect\.aspx[^'"]*)['"]/i.exec(href);
    const popupUrl = new URL(
      m ? m[1] : '/Security/popups/SecurityRoleAdminSelect.aspx?Function=SetParent&permissionID=-266',
      genPage.url
    ).href;

    const parseRows = doc => {
      const out = [];
      for (const a of doc.querySelectorAll('a[href*="callBackScript"]')) {
        const hm = /callBackScript\s*\(\s*['"](?:\\.|[^'"])*['"]\s*,\s*['"]?(-?\d+)['"]?\s*\)/i.exec(a.getAttribute('href') || '');
        if (!hm) continue;
        const tr = a.closest('tr');
        const tds = tr ? tr.querySelectorAll(':scope > td') : [];
        const name = clean(tds[2] ? tds[2].textContent : '');
        const ref = clean(tds[3] ? tds[3].textContent : '');
        const desc = clean(tds[4] ? tds[4].textContent : '');
        if (name) out.push({ id: hm[1], name, ref, desc });
      }
      return out;
    };

    const runSearch = async (basePage, includeInactive) => {
      const cb = basePage.doc.getElementById('RoleAdminControl_hideInactiveCheckBox');
      if (cb) cb.checked = !!includeInactive;
      const extra = {
        'RoleAdminControl$keywordTextBox': parentName,
        'RoleAdminControl$txtSearchRef': '',
        'RoleAdminControl$wmeKeywordText_ClientState': '',
        'RoleAdminControl$wmeSearchRef_ClientState': ''
      };
      if (includeInactive) extra['RoleAdminControl$hideInactiveCheckBox'] = 'on';
      const res = await postBack(basePage, 'RoleAdminControl$searchButton', extra);
      await sleep(100);
      return res;
    };

    log && log('Searching Parent Role picker for "' + parentName + '"...');
    const startPage = await getDoc(popupUrl);

    // Try active roles first, then include inactive roles if no exact match is found.
    let resPage = await runSearch(startPage, false);
    let exact = parseRows(resPage.doc).filter(r => r.name.toLowerCase() === target);
    if (!exact.length) {
      resPage = await runSearch(startPage, true);
      exact = parseRows(resPage.doc).filter(r => r.name.toLowerCase() === target);
    }

    const result = exact.length === 1
      ? { hit: exact[0] }
      : (exact.length > 1 ? { hit: null, ambiguous: exact } : { hit: null });
    parentRoleCache.set(target, result);
    return result;
  }


  async function importRole(roleData, opts, log) {
    const g = roleData.general || {};
    const roleName = opts.newName || g.name;
    const roleRef = opts.newRef != null ? opts.newRef : (g.ref || '');
    const isUpdate = !!opts.targetRoleId;
    const startUrl = isUpdate
      ? '/Security/SecurityRoleEditGeneral.aspx?RoleId=' + encodeURIComponent(opts.targetRoleId) + '&CurrMode=2'
      : (opts.createUrl || '/Security/SecurityRoleEditGeneral.aspx?RoleId=0&CurrMode=1');

    log(isUpdate ? 'Opening role ' + opts.targetRoleId + ' for update...' : 'Opening new role wizard...');
    let page = await getDoc(startUrl);
    if (!page.doc.getElementById('Name')) {
      throw new Error((isUpdate ? 'Edit' : 'Create') + ' Role page did not load (check URL or permissions).');
    }

    // --- Step 1: General details ---
    const setVal = (doc, id, val) => {
      const el = doc.getElementById(id);
      if (el && val != null) el.value = String(val);
    };

    setVal(page.doc, 'Name', roleName);
    if (!isUpdate || roleRef) setVal(page.doc, 'txtRef', roleRef);
    setVal(page.doc, 'Description', g.description || '');

    // Resolve Parent Role: use ID on same portal or System Administrator (-1);
    // on cross-portal imports, match by title against roles on this portal, falling
    // back to System Administrator (-1) so Step 1 can submit.
    let parentFallbackNote = '';
    if (String(g.parentId) === '-1') {
      setVal(page.doc, 'parent', g.parentName || 'System Administrator');
      setVal(page.doc, 'parentId', '-1');
    } else if (opts.samePortal && g.parentId) {
      setVal(page.doc, 'parent', g.parentName || '');
      setVal(page.doc, 'parentId', g.parentId);
    } else if (g.parentName) {
      const targetParent = clean(g.parentName).toLowerCase();
      const visibleMatches = (opts.existingRoles || [])
        .filter(r => clean(r.name).toLowerCase() === targetParent);
      let matchedParent = visibleMatches.length === 1 ? visibleMatches[0] : null;
      let ambiguous = visibleMatches.length > 1 ? visibleMatches : null;

      if (!matchedParent && !ambiguous) {
        try {
          const found = await findParentRoleInPopup(page, g.parentName, log);
          matchedParent = found.hit;
          ambiguous = found.ambiguous || null;
        } catch (e) {
          log('Parent Role picker lookup failed: ' + (e.message || e));
        }
      }

      if (matchedParent) {
        log('Matched parent role by title: "' + matchedParent.name + '" (Role ID ' + matchedParent.id + ').');
        setVal(page.doc, 'parent', matchedParent.name);
        setVal(page.doc, 'parentId', matchedParent.id);
      } else if (!isUpdate) {
        setVal(page.doc, 'parent', 'System Administrator');
        setVal(page.doc, 'parentId', '-1');
        if (ambiguous) {
          const optsList = ambiguous.map(r => r.id + (r.desc ? ' (' + r.desc.slice(0, 45) + ')' : '')).join(', ');
          log('Warning: Multiple roles named "' + g.parentName + '" found (' + optsList + '); defaulting to System Administrator.');
          parentFallbackNote = 'Parent role: multiple matches for "' + g.parentName + '" (' + optsList + '); defaulted to System Administrator';
        } else {
          log('Warning: Parent role "' + g.parentName + '" not found on this portal; defaulting to System Administrator.');
          parentFallbackNote = 'Parent role: "' + g.parentName + '" not found on this portal (defaulted to System Administrator)';
        }
      }

    } else if (!isUpdate && !clean((page.doc.getElementById('parentId') || {}).value)) {
      setVal(page.doc, 'parent', 'System Administrator');
      setVal(page.doc, 'parentId', '-1');
    }

    const catSel = page.doc.getElementById('Category');
    if (catSel && (g.category || (opts.samePortal && g.categoryId))) {
      const targetText = clean(g.category).toLowerCase();
      let matchedIdx = -1;
      for (let i = 0; i < catSel.options.length; i++) {
        const o = catSel.options[i];
        if (targetText && clean(o.textContent).toLowerCase() === targetText) {
          matchedIdx = i;
          break;
        }
        // Only fall back to numeric categoryId on the same portal.
        if (opts.samePortal && g.categoryId && o.value === String(g.categoryId)) {
          matchedIdx = i;
        }
      }
      if (matchedIdx >= 0) catSel.selectedIndex = matchedIdx;
      else log('Warning: Category "' + g.category + '" not found; using default.');
    }

    const activeCb = page.doc.getElementById('Active');
    if (activeCb && !isUpdate) {
      activeCb.checked = opts.forceInactive ? false : (g.active !== false);
    }

    log('Submitting General details for "' + roleName + '"' + (roleRef ? ' (ID: "' + roleRef + '")' : '') + '...');
    page = await postBack(page, btnId(page, 'next'));
    if (!onPage(page, 'SecurityRoleEditPermissions')) {
      const errs = readValidationErrors(page.doc);
      throw new Error('Could not advance to Permissions step' +
        (errs.length ? ': ' + errs.join('; ') : ' (stayed on ' + page.url + ').'));
    }

    // --- Step 2: Permissions (via SecurityPermissions.aspx pop-up) ---
    const permResult = await applyPermissionsViaPopup(page, roleData.permissions, log, !!opts.additiveOnly, !!opts.samePortal);
    page = permResult.page;
    log('Selected ' + permResult.added + ' direct permission(s).');
    if (permResult.missing.length) {
      log('Unmatched permissions (' + permResult.missing.length + '): ' + permResult.missing.join(', '));
    }

    // Advance to Constraints; if Cornerstone blocks Next because a permission requires
    // a missing prerequisite, untick the blocking permission(s), log them for manual
    // follow-up and retry Next (up to 10 passes).
    const normPermTokens = s => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
      .split(' ').filter(Boolean).map(w => w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
    const matchesPermName = (title, needle) => {
      const a = normPermTokens(title).join(' ');
      const b = normPermTokens(needle).join(' ');
      return !!b && (a === b || a.endsWith(' ' + b) || a.includes(b));
    };

    const permBlocked = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      page = await postBack(page, btnId(page, 'next'));
      if (onPage(page, 'SecurityRoleEditConstraints')) break;

      const errs = readValidationErrors(page.doc);
      const depNames = [];
      for (const msg of errs) {
        const re = /if\s+permission\s+(.+?)\s+is\s+active/gi;
        let m;
        while ((m = re.exec(msg))) depNames.push(clean(m[1]));
      }

      let unticked = 0;
      if (depNames.length) {
        const boxes = page.doc.querySelectorAll('input[name$="$permissionCheckBox"]');
        for (const cb of boxes) {
          if (!cb.checked || cb.disabled) continue;
          const label = page.doc.getElementById(cb.id.replace(/_permissionCheckBox$/, '_permissionTitleLabel'));
          const title = label ? clean(label.textContent) : '';
          if (title && depNames.some(d => matchesPermName(title, d))) {
            cb.checked = false;
            unticked++;
            if (!permBlocked.includes(title)) permBlocked.push(title);
          }
        }
      }

      if (!unticked) {
        throw new Error('Could not advance to Constraints step' +
          (errs.length ? ': ' + errs.join('; ') : '.'));
      }
      log('Unticking permission(s) blocked by missing prerequisite to continue: ' + permBlocked.join(', '));
      await sleep(100);
    }

    if (!onPage(page, 'SecurityRoleEditConstraints')) {
      const errs = readValidationErrors(page.doc);
      throw new Error('Could not advance to Constraints step' +
        (errs.length ? ': ' + errs.join('; ') : '.'));
    }


// --- Step 3: Constraints & Save ---
    let consResult = { page, added: 0, skipped: [] };
    if (opts.importConstraints) {
      consResult = await applyConstraintsViaPopup(page, roleData, log);
      page = consResult.page;
      log('Applied ' + consResult.added + ' constraint(s).');
      if (consResult.skipped.length) {
        log('Skipped constraints requiring manual setup (' + consResult.skipped.length + '): ' + consResult.skipped.join(' | '));
      }
    } else {
      log('Skipping constraints (checkbox unticked).');
    }

    if (opts.dryRun) {
      log('Dry run enabled: cancelling without saving.');
      try { await postBack(page, btnId(page, 'cancel')); } catch (e) { /* ignore */ }
      return { saved: false, added: permResult.added, missing: permResult.missing, manualNotes: consResult.skipped };
    }

    const saveTarget = findSaveTarget(page);
    if (!saveTarget) {
      try { await postBack(page, btnId(page, 'cancel')); } catch (e) { /* ignore */ }
      throw new Error('Could not find the Save button on the Constraints step.');
    }

    log('Saving role...');
    page = await postBack(page, saveTarget);


        // --- Step 4: Dynamic Assignment Rules (opt-in) ---
    let rulesSkipped = [];
    if (opts.importRules && Array.isArray(roleData.assignmentRules) && roleData.assignmentRules.length) {
      const finalRoleId = opts.targetRoleId || await resolveRoleIdAfterSave(page, roleName);
      if (finalRoleId) {
        const rulesRes = await applyAssignmentRules(finalRoleId, roleData.assignmentRules, opts, log);
        log('Saved ' + rulesRes.added + ' dynamic assignment rule(s).');
        rulesSkipped = rulesRes.skipped;
      } else {
        rulesSkipped = ['Could not resolve new Role ID after save; add assignment rules manually.'];
      }
    } else if (Array.isArray(roleData.assignmentRules) && roleData.assignmentRules.length) {
      rulesSkipped = ['Dynamic assignment rules (' + roleData.assignmentRules.length + '): skipped (checkbox unticked)'];
    }


const manualNotes = [];
    if (permResult.missing.length) {
      manualNotes.push('Missing permissions: ' + permResult.missing.join(', '));
    }
    if (permBlocked.length) {
      manualNotes.push('Permissions unticked (missing prerequisite): ' + permBlocked.join(', '));
    }
    if (parentFallbackNote) {
      manualNotes.push(parentFallbackNote);
    }

    if (consResult.skipped.length) {
      manualNotes.push('Manual constraints: ' + consResult.skipped.join('; '));
    }
    if (rulesSkipped.length) {
      manualNotes.push('Assignment rules: ' + rulesSkipped.join('; '));
    }


    return { saved: true, added: permResult.added, missing: permResult.missing, manualNotes };
  }



  // ---------------------------------------------------------------- output

  function stamp() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }
  const safeName = s => (s || 'role').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function toHtml(data) {
    const parts = [];
    parts.push('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Security roles</title><style>' +
      'body{font:14px/1.45 Segoe UI,Arial,sans-serif;margin:24px;color:#222}h1{font-size:20px}h2{font-size:17px;margin-top:32px;border-bottom:2px solid #009f4d}' +
      'table{border-collapse:collapse;margin:8px 0 16px;width:100%}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f2f2f2}' +
      '.no-constraints{background:#e5e7eb}.muted{color:#666}.tag{display:inline-block;font-size:12px;padding:0 6px;border-radius:8px;background:#eef}</style></head><body>');
    parts.push('<h1>Security roles</h1><p class="muted">Exported ' + esc(new Date(data.exportedAt).toLocaleString()) + ' from ' + esc(data.portal) + ' (script ' + esc(data.scriptVersion) + ')</p>' +
      '<p>' + data.roles.length + ' role' + (data.roles.length === 1 ? '' : 's') +
      (data.includesUsers ? ' · ' + data.roles.reduce((t, r) => t + (r.users && r.users.rows ? r.users.rows.length : 0), 0).toLocaleString() + ' users in total' : '') + '</p>');
    for (const r of data.roles) {
      const g = r.general;
      parts.push('<h2>' + esc(g.name) + ' <span class="muted">(Role ID ' + esc(r.roleId) + ')</span></h2>');
      parts.push('<table><tr><th>ID</th><td>' + esc(g.ref) + '</td></tr><tr><th>Category</th><td>' + esc(g.category) + '</td></tr>' +
        '<tr><th>Parent</th><td>' + esc(g.parentName || '—') + '</td></tr><tr><th>Description</th><td>' + esc(g.description) + '</td></tr>' +
        '<tr><th>Active</th><td>' + (g.active ? 'Yes' : 'No') + '</td></tr></table>');
      parts.push('<h3>General constraints</h3>' + (r.generalConstraints.length
        ? '<ul>' + r.generalConstraints.map(c => '<li>' + esc(c.text) + '</li>').join('') + '</ul>' : '<p class="muted">None</p>'));
      const inh = r.permissions.filter(p => p.inheritedFromChild).length;
      parts.push('<h3>Permissions (' + r.permissions.length + (inh ? ', ' + inh + ' from child roles' : '') + ')</h3><table><tr><th>Category</th><th>Permission</th><th>ID</th><th>Constraints</th><th>Constraints available</th><th>Notes</th></tr>');
      for (const p of r.permissions) {
        const notes = p.inheritedFromChild ? '<span class="tag">from child role</span>' : '';
        const available = p.constraintsAvailable != null ? esc(p.constraintsAvailable)
          : (p.constraintsAllowed === false && !p.inheritedFromChild ? 'No constraints available' : '');
        const noConstraints = available === 'No constraints available';
        parts.push('<tr><td>' + esc(p.category) + '</td><td>' + esc(p.title) + '</td><td>' + esc(p.permissionId) + '</td><td' +
          (noConstraints ? ' class="no-constraints"' : '') + '>' +
          (p.constraints.map(c => esc(c.text)).join('<br>') || '') + '</td><td>' + available + '</td><td>' + notes + '</td></tr>');
      }
      parts.push('</table>');
      const ar = r.assignmentRules;
      parts.push('<h3>Dynamic assignment</h3>');
      if (Array.isArray(ar) && ar.length) {
        parts.push('<table><tr><th>Criteria</th><th>Value</th><th>ID</th><th>Include subordinates</th></tr>' +
          ar.map(a => '<tr><td>' + esc(a.criteria) + '</td><td>' + esc(a.value) + '</td><td>' + esc(a.ref) + '</td><td>' +
            (a.includeSubordinates ? 'Yes' : 'No') + '</td></tr>').join('') + '</table>');
      } else parts.push('<p class="muted">' + (ar && ar.error ? 'Could not read: ' + esc(ar.error) : 'None') + '</p>');
      if (r.users) {
        parts.push('<h3>Users' + (r.users.rows ? ' (' + r.users.rows.length + ')' : '') + '</h3>' +
          (r.users.note ? '<p class="muted">' + esc(r.users.note) + '</p>' : ''));
        if (r.users.error) parts.push('<p class="muted">Could not read: ' + esc(r.users.error) + '</p>');
        else parts.push('<table><tr>' + r.users.columns.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr>' +
          r.users.rows.map(row => '<tr>' + row.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</table>');
      }
    }
    parts.push('</body></html>');
    return parts.join('');
  }

  // ---------------------------------------------------------------- Excel workbook

  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const yn = v => v === true ? 'Yes' : v === false ? 'No' : '';

  function roleSheets(data) {
    const roles = [], perms = [], cons = [], rules = [], users = [];
    for (const r of data.roles) {
      const g = r.general;
      const ps = r.permissions || [];
      const ar = Array.isArray(r.assignmentRules) ? r.assignmentRules : [];
      roles.push([r.roleId, g.name, g.ref, g.category, g.parentName || '', g.parentId == null ? '' : g.parentId, yn(g.active), g.description || '',
        ps.length, ps.filter(p => p.inheritedFromChild).length, (r.generalConstraints || []).map(c => c.text).join('; '),
        ar.map(a => a.text).join('; '), r.assignmentRules && r.assignmentRules.error ? r.assignmentRules.error : '']);
      for (const c of r.generalConstraints || []) {
        cons.push([r.roleId, g.name, '(General constraint)', '', c.type || '', c.value || '', yn(!!c.includeSubordinates), c.text || '']);
      }
      for (const p of ps) {
        perms.push([r.roleId, g.name, p.category || '', p.title || '', p.permissionId == null ? '' : p.permissionId,
          p.inheritedFromChild ? 'Yes' : 'No', p.constraintsAvailable || '', (p.constraints || []).length, (p.constraints || []).map(c => c.text).join('; ')]);
        for (const c of p.constraints || []) {
          cons.push([r.roleId, g.name, p.title || '', p.permissionId == null ? '' : p.permissionId, c.type || '', c.value || '', yn(!!c.includeSubordinates), c.text || '']);
        }
      }
      for (const a of ar) {
        rules.push([r.roleId, g.name, a.criteria || '', a.value || '', a.ref || '', yn(a.includeSubordinates), a.text || '']);
      }
      if (r.users && Array.isArray(r.users.rows)) {
        for (const row of r.users.rows) users.push({ roleId: r.roleId, role: g.name, columns: r.users.columns, row });
      }
    }
    const sheets = [
      { name: 'Roles', columns: ['Role ID', 'Name', 'ID', 'Category', 'Parent', 'Parent Role ID', 'Active', 'Description',
        'Permissions', 'From Child Roles', 'General Constraints', 'Dynamic Assignment', 'Assignment Read Error'], rows: roles },
      { name: 'Permissions', columns: ['Role ID', 'Role', 'Category', 'Permission', 'Permission ID', 'Inherited From Child',
        'Constraints Available', 'Constraint Count', 'Constraints'], rows: perms },
      { name: 'Constraints', columns: ['Role ID', 'Role', 'Permission', 'Permission ID', 'Constraint Type', 'Value', 'Include Subordinates', 'As Shown'], rows: cons },
      { name: 'Dynamic Assignment', columns: ['Role ID', 'Role', 'Criteria', 'Value', 'ID', 'Include Subordinates', 'As Shown'], rows: rules }
    ];
    if (data.includesUsers) {
      const cols = [];
      users.forEach(u => u.columns.forEach(c => { if (c && !cols.includes(c)) cols.push(c); }));
      sheets.push({ name: 'Users', columns: ['Role ID', 'Role'].concat(cols),
        rows: users.map(u => [u.roleId, u.role].concat(cols.map(c => { const i = u.columns.indexOf(c); return i >= 0 ? u.row[i] : ''; }))) });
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

  function buildXlsx(data) {
    const sheets = roleSheets(data);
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
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
      { name: 'docProps/core.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>Security roles</dc:title><dc:creator>' + xmlText('Security Roles script ' + SCRIPT_VERSION) + '</dc:creator>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + xmlText(data.exportedAt || new Date().toISOString()).replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>' },
      { name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        names.map((n, i) => '<sheet name="' + xmlText(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><definedNames>' +
        sheets.map((s, i) => '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlText(names[i]) + '\'!$A$1:\$' + colName(s.columns.length - 1) + '\$' + Math.max(1, s.rows.length + 1) + '</definedName>').join('') +
        '</definedNames></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDF2E6"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' }
    ].concat(sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(s) })));
    return zipFiles(files);
  }

  // A zip of text files, stored without compression. Names are UTF-8.
  const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipFiles(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [], central = [];
    let offset = 0;
    const put = (view, list) => list.forEach(([at, v, n]) => n === 4 ? view.setUint32(at, v, true) : view.setUint16(at, v, true));
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const head = new DataView(new ArrayBuffer(30));
      put(head, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]);
      const cen = new DataView(new ArrayBuffer(46));
      put(cen, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4],
        [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]);
      parts.push(head, name, data);
      central.push(cen, name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    put(end, [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4], [20, 0, 2]]);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  // ---------------------------------------------------------------- export, preview, save

  async function runExport(roleIds, opts, ui) {
    const roles = [], skipped = [], failed = [];
    for (let i = 0; i < roleIds.length; i++) {
      if (ui.stop.cancelled) break;
      const id = roleIds[i];
      ui.log('(' + (i + 1) + '/' + roleIds.length + ') Role ' + id + '...');
      try {
        const r = await exportRole(id, opts, ui.log);
        if (opts.activeOnly && r.general.active === false) { skipped.push(r.general.name); continue; }
        roles.push(r);
      } catch (e) { failed.push(id + ': ' + (e.message || e)); }
      await sleep(150);
    }
    const note = (skipped.length ? skipped.length + ' inactive skipped' : '') + (failed.length ? (skipped.length ? '; ' : '') + failed.length + ' failed (' + failed.join('; ') + ')' : '');
    if (!roles.length) { ui.log('Nothing exported.' + (note ? ' ' + note + '.' : '')); return null; }
    ui.log('Read ' + roles.length + ' role' + (roles.length === 1 ? '' : 's') + (note ? '; ' + note : '') + '.');
    return { format: FORMAT, formatVersion: FORMAT_VERSION, scriptVersion: SCRIPT_VERSION,
      exportedAt: new Date().toISOString(), portal: location.host, includesUsers: !!opts.includeUsers, roles,
      warnings: failed.length ? failed.map(f => 'Not read: ' + f) : undefined };
  }

  function saveFiles(data, fmt) {
    const base = (data.roles.length === 1 ? 'security-role_' + safeName(data.roles[0].general.name) : 'security-roles_' + data.roles.length) + '_' + stamp();
    const queue = [];
    if (fmt.html) queue.push(() => download(base + '.html', toHtml(data), 'text/html'));
    if (fmt.json) queue.push(() => download(base + '.json', JSON.stringify(data, null, 2), 'application/json'));
    if (fmt.xlsx) queue.push(() => download(base + '.xlsx', buildXlsx(data), XLSX_MIME));
    queue.forEach((f, i) => setTimeout(f, i * 400));
  }

  function previewDialog(data, fmt) {
    addCss();
    const html = toHtml(data);
    const frame = h('iframe', { class: 'csr-frame', title: 'Preview of the HTML document', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' });
    frame.srcdoc = html.replace('<head>', '<head><base target="_blank">');
    const kinds = [fmt.html ? 'HTML' : '', fmt.json ? 'JSON' : '', fmt.xlsx ? 'Excel' : ''].filter(Boolean);
    const what = kinds.length > 1 ? kinds.slice(0, -1).join(', ') + ' and ' + kinds[kinds.length - 1] : kinds[0];
    const n = data.roles.length;
    const withUsers = data.roles.filter(r => r.users && Array.isArray(r.users.rows));
    const userTotal = withUsers.reduce((t, r) => t + r.users.rows.length, 0);
    const userNote = data.includesUsers
      ? ' Users: ' + userTotal.toLocaleString() + ' in total' +
        (n > 1 ? ' (' + withUsers.map(r => r.general.name + ': ' + r.users.rows.length.toLocaleString()).join(', ') + ')' : '') +
        (data.roles.some(r => r.users && (r.users.error || r.users.complete === false)) ? '; some lists could not be read in full' : '') + '.'
      : '';
    const sheets = fmt.xlsx ? roleSheets(data).map(s => s.name + ' (' + s.rows.length + ' row' + (s.rows.length === 1 ? '' : 's') + ')').join(', ') : '';
    const save = h('button', { type: 'button', class: 'csr-btn primary' }, 'Save ' + what);
    const close = h('button', { type: 'button', class: 'csr-btn' }, 'Close without saving');
    const ov = h('div', { class: 'csr-ov' },
      h('div', { class: 'csr-dlg wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Preview' },
        h('h3', null, 'Preview'),
        h('div', { class: 'csr-body' },
          h('p', { style: 'margin:0' }, (n === 1 ? 'The role' : 'The ' + n + ' roles') + ' as the HTML document shows ' + (n === 1 ? 'it' : 'them') + '. Check it, then save.' +
            (fmt.html ? '' : ' The HTML document will not be saved, as you chose.') +
            userNote +
            (sheets ? ' The Excel workbook has ' + sheets + '.' : '') +
            (data.warnings ? ' ' + data.warnings.join(' ') : '')),
          frame),
        h('div', { class: 'csr-foot' }, close, save)));
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
    const done = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
    document.addEventListener('keydown', onKey, true);
    close.addEventListener('click', done);
    save.addEventListener('click', () => { done(); saveFiles(data, fmt); });
    document.body.appendChild(ov);
    save.focus();
  }

  // ---------------------------------------------------------------- UI

  const FMT_KEY = 'csod-sr-format';

  const CSS = `
  .csr-ov{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:2147483000;display:flex;align-items:center;justify-content:center}
  .csr-dlg{background:#fff;color:#222;font:14px/1.4 Segoe UI,Arial,sans-serif;width:min(560px,92vw);max-height:86vh;display:flex;flex-direction:column;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.3)}
  .csr-dlg.wide{width:min(1100px,94vw);height:90vh;max-height:90vh}
  .csr-dlg.wide .csr-body{flex:1;display:flex;flex-direction:column;gap:8px;overflow:hidden}
  .csr-frame{flex:1;width:100%;min-height:240px;border:1px solid #8d8d8d;background:#fff}
  .csr-dlg h3{margin:0;padding:14px 18px;border-bottom:1px solid #ddd;font-size:16px}
  .csr-body{padding:12px 18px;overflow:auto}
  .csr-list{border:1px solid #ddd;max-height:260px;overflow:auto;padding:6px;margin:8px 0}
  .csr-list label{display:block;padding:2px 0}
  .csr-opts label{display:flex;gap:8px;align-items:flex-start;margin:6px 0}
  .csr-opts small{display:block;color:#666}
  .csr-head{margin:10px 0 0;font-weight:600}
  .csr-log{background:#f6f6f6;border:1px solid #e3e3e3;padding:6px 8px;font:12px Consolas,monospace;max-height:140px;overflow:auto;white-space:pre-wrap;margin-top:8px}
  .csr-foot{padding:10px 18px;border-top:1px solid #ddd;display:flex;gap:8px;justify-content:flex-end}
  .csr-btn{padding:6px 14px;border:1px solid #888;border-radius:4px;background:#fff;cursor:pointer;font:inherit}
  .csr-btn.primary{background:#009f4d;border-color:#009f4d;color:#fff}
  .csr-btn:disabled{opacity:.5;cursor:default}
  .csr-btn:focus-visible{outline:2px solid #005a9e;outline-offset:2px}
  .csr-bar{display:inline-flex;gap:8px;margin:6px 0 6px 12px;vertical-align:middle}
  .csr-rowlink{margin-left:6px;white-space:nowrap}
  .csr-dlg.imp{width:min(820px,94vw)}
  .csr-imp-row{display:flex;align-items:center;gap:8px;margin:4px 0}
  .csr-imp-row input[type="text"]{flex:1;padding:3px 6px;border:1px solid #bbb;border-radius:3px;font:inherit}`;

  function addCss() {
    if (document.getElementById('csr-css')) return;
    const s = document.createElement('style'); s.id = 'csr-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === true) e.setAttribute(k, '');
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
    }
    for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
    return e;
  }

  function exportDialog(title, roles) {
    addCss();
    let saved = { html: true, json: true, xlsx: false };
    try { saved = Object.assign(saved, JSON.parse(localStorage.getItem(FMT_KEY) || '{}')); } catch (e) { /* defaults */ }
    const stop = { cancelled: false };
    const checks = roles.map(r => h('input', { type: 'checkbox', checked: roles.length === 1, 'data-id': r.id }));
    const optHtml = h('input', { type: 'checkbox', checked: !!saved.html });
    const optJson = h('input', { type: 'checkbox', checked: !!saved.json });
    const optXlsx = h('input', { type: 'checkbox', checked: !!saved.xlsx });
    const optActive = h('input', { type: 'checkbox', checked: true });
    const optUsers = h('input', { type: 'checkbox' });
    const logBox = h('div', { class: 'csr-log', 'aria-live': 'polite' }, 'Ready.');
    const log = msg => { logBox.textContent += '\n' + msg; logBox.scrollTop = logBox.scrollHeight; };
    const go = h('button', { type: 'button', class: 'csr-btn primary' }, 'Export');
    const close = h('button', { type: 'button', class: 'csr-btn' }, 'Close');
    const opt = (box, label, hint) => h('label', null, box, h('span', null, h('b', null, label), hint ? h('small', null, hint) : null));
    const ov = h('div', { class: 'csr-ov' },
      h('div', { class: 'csr-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', null, title),
        h('div', { class: 'csr-body' },
          roles.length > 1 ? [
            h('div', null, h('button', { type: 'button', class: 'csr-btn', onclick: () => { const all = !checks.every(c => c.checked); checks.forEach(c => { c.checked = all; }); } }, 'Select / clear all')),
            h('div', { class: 'csr-list' }, roles.map((r, i) => h('label', null, checks[i], ' ' + r.name + ' ', h('span', { style: 'color:#666' }, '(' + r.id + ')'))))
          ] : h('p', null, roles[0].name + ' (Role ID ' + roles[0].id + ')'),
          h('div', { class: 'csr-opts' },
            h('p', { class: 'csr-head' }, 'Include'),
            roles.length > 1 ? opt(optActive, 'Active roles only') : null,
            opt(optUsers, 'Users assigned to the role', 'Every page of the role\'s Users list. Slower for roles with many users.'),
            h('p', { class: 'csr-head' }, 'Save as'),
            opt(optHtml, 'HTML document', 'Readable and printable.'),
            opt(optJson, 'JSON file', 'Every value, for import and comparing.'),
            opt(optXlsx, 'Excel workbook', 'Sheets for roles, permissions, constraints and dynamic assignment' + ' (and users, if included). For Excel or Power BI.')),
          h('p', { style: 'color:#666;margin:6px 0 0' }, 'You see a preview before anything is saved. Export only reads: it opens each role\'s wizard in the background and cancels it; it never saves.'),
          logBox),
        h('div', { class: 'csr-foot' }, close, go)));
    close.addEventListener('click', () => { stop.cancelled = true; ov.remove(); });
    go.addEventListener('click', async () => {
      const ids = roles.length === 1 ? [roles[0].id] : checks.filter(c => c.checked).map(c => c.getAttribute('data-id'));
      if (!ids.length) { log('Tick at least one role.'); return; }
      const fmt = { html: optHtml.checked, json: optJson.checked, xlsx: optXlsx.checked };
      if (!fmt.html && !fmt.json && !fmt.xlsx) { log('Choose at least one of HTML, JSON or Excel.'); return; }
      localStorage.setItem(FMT_KEY, JSON.stringify(fmt));
      go.disabled = true;
      try {
        const data = await runExport(ids, { activeOnly: roles.length > 1 && optActive.checked, includeUsers: optUsers.checked }, { log, stop });
        if (data && !stop.cancelled) { ov.remove(); previewDialog(data, fmt); return; }
      } catch (e) { log('Error: ' + (e.message || e)); }
      go.disabled = false;
    });
    document.body.appendChild(ov);
    (roles.length > 1 ? checks[0] : go).focus();
  }

  function openImportPicker() {
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data.format !== FORMAT || !Array.isArray(data.roles) || !data.roles.length) {
          alert('This file is not a valid Cornerstone Security Role JSON export.');
          return;
        }
        importDialog(data);
      } catch (e) {
        alert('Could not read JSON file: ' + (e.message || e));
      }
    });
    input.click();
  }

  function importDialog(data) {
    addCss();
    const createLink = document.getElementById('RoleAdminControl_createNewRoleLink');
    const rawHref = createLink ? createLink.getAttribute('href') : '';
    const createUrl = rawHref && !/^javascript:/i.test(rawHref)
      ? rawHref
      : '/Security/SecurityRoleEditGeneral.aspx?RoleId=0&CurrMode=1';
    const samePortal = data.portal && data.portal.toLowerCase() === location.host.toLowerCase();
    const existingRoles = adminRows();

    const stop = { cancelled: false };
    const checks = data.roles.map(() => h('input', { type: 'checkbox', checked: true }));
    const nameInputs = data.roles.map(r => h('input', {
      type: 'text',
      placeholder: 'Role Name',
      value: (r.general && r.general.name ? r.general.name : 'Role') + (samePortal ? ' (Import)' : '')
    }));
    const refInputs = data.roles.map(r => h('input', {
      type: 'text',
      placeholder: 'ID (optional)',
      style: 'max-width:160px',
      value: r.general && r.general.ref ? r.general.ref + (samePortal ? '_Import' : '') : ''
    }));
    const targetSelects = data.roles.map((r, i) => {
      const sel = h('select', { style: 'max-width:250px' },
        h('option', { value: '' }, 'Create new role'),
        ...existingRoles.map(er => h('option', { value: er.id }, 'Update: ' + er.name + ' (' + er.id + ')'))
      );
      sel.addEventListener('change', () => {
        const chosen = existingRoles.find(er => er.id === sel.value);
        if (chosen) {
          nameInputs[i].value = chosen.name;
          refInputs[i].value = '';
          refInputs[i].placeholder = 'Keep current ID';
        } else {
          nameInputs[i].value = (r.general && r.general.name ? r.general.name : 'Role') + (samePortal ? ' (Import)' : '');
          refInputs[i].value = r.general && r.general.ref ? r.general.ref + (samePortal ? '_Import' : '') : '';
          refInputs[i].placeholder = 'ID (optional)';
        }
      });
      return sel;
    });

    const optInactive = h('input', { type: 'checkbox', checked: true });
    const optAdditive = h('input', { type: 'checkbox', checked: false });
    const optDryRun = h('input', { type: 'checkbox', checked: false });
    const optConstraints = h('input', { type: 'checkbox', checked: true });
    const optRules = h('input', { type: 'checkbox', checked: false });
    const logBox = h('div', { class: 'csr-log', 'aria-live': 'polite' },
      'Ready to import ' + data.roles.length + ' role' + (data.roles.length === 1 ? '' : 's') + '.');
    const log = msg => { logBox.textContent += '\n' + msg; logBox.scrollTop = logBox.scrollHeight; };
    const go = h('button', { type: 'button', class: 'csr-btn primary' }, 'Import');
    const close = h('button', { type: 'button', class: 'csr-btn' }, 'Close');
    const copyLog = h('button', {
      type: 'button',
      class: 'csr-btn',
      style: 'margin-right:auto',
      onclick: async () => {
        const text = logBox.textContent || '';
        try {
          await navigator.clipboard.writeText(text);
        } catch (e) {
          const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        copyLog.textContent = 'Copied';
        setTimeout(() => { copyLog.textContent = 'Copy log'; }, 1500);
      }
    }, 'Copy log');
    const opt = (box, label, hint) => h('label', null, box, h('span', null, h('b', null, label), hint ? h('small', null, hint) : null));

    const rows = data.roles.map((r, i) =>
      h('div', { class: 'csr-imp-row' }, checks[i], targetSelects[i], nameInputs[i], refInputs[i])
    );

    const ov = h('div', { class: 'csr-ov' },
      h('div', { class: 'csr-dlg imp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Import Roles' },
        h('h3', null, 'Import Security Roles'),
        h('div', { class: 'csr-body' },
                    !samePortal && data.portal
            ? h('p', { style: 'margin:0 0 8px;padding:6px 8px;background:#eef6ff;border:1px solid #bcd6f7;border-radius:4px;font-size:13px' },
                'Cross-portal import (' + data.portal + ' -> ' + location.host + '): Parent Role, Category, Permissions, Constraints and Rules will match by title instead of portal IDs.')
            : null,

          h('p', { class: 'csr-head' }, 'Roles to import (Target, Name and ID)'),
          h('div', { class: 'csr-list' }, ...rows),
          h('div', { class: 'csr-opts' },
            opt(optInactive, 'Create new roles as inactive', 'Ignored when updating an existing role.'),
            opt(optAdditive, 'Additive only (when updating)', 'Keep existing permissions on the role that are not in the JSON.'),
            opt(optConstraints, 'Import constraints', 'Applies supported general and per-permission constraints.'),
            opt(optRules, 'Import dynamic assignment rules', 'Warning: saving rules assigns matching users to the role immediately.'),
            opt(optDryRun, 'Dry run', 'Walks selected steps without saving.')),
          logBox),

        h('div', { class: 'csr-foot' }, copyLog, close, go)));


    close.addEventListener('click', () => { stop.cancelled = true; ov.remove(); });
    go.addEventListener('click', async () => {
      go.disabled = true;
      for (let i = 0; i < data.roles.length; i++) {
        if (stop.cancelled) break;
        if (!checks[i].checked) continue;
        const newName = clean(nameInputs[i].value);
        const newRef = clean(refInputs[i].value);
        const targetRoleId = targetSelects[i].value || null;
        if (!newName) { log('Skipping row ' + (i + 1) + ': name is empty.'); continue; }
        log('(' + (i + 1) + '/' + data.roles.length + ') ' + (targetRoleId ? 'Updating' : 'Importing') + ' "' + newName + '"...');
        try {
          const res = await importRole(data.roles[i], {
            createUrl,
            targetRoleId,
            newName,
            newRef,
            samePortal,
            existingRoles,
            forceInactive: optInactive.checked,
            additiveOnly: optAdditive.checked,
            dryRun: optDryRun.checked,
            importConstraints: optConstraints.checked,
            importRules: optRules.checked
          }, log);

          if (res.manualNotes && res.manualNotes.length) {
            log('Manual follow-up: ' + res.manualNotes.join(' | '));
          }
          log((res.saved ? 'Saved: ' : 'Dry run complete: ') + newName);
        } catch (e) {
          log('Failed (' + newName + '): ' + (e.message || e));
        }
        await sleep(200);
      }
      go.disabled = false;
    });

    document.body.appendChild(ov);
    go.focus();
  }



  // ---------------------------------------------------------------- pages

  const roleIdFromHref = href => { const m = /[?&]roleid=(\d+)/i.exec(href || ''); return m && m[1] !== '0' ? m[1] : null; };

  function gridRow(el) {
    let tr = el.closest('tr');
    while (tr) {
      if (tr.querySelectorAll(':scope > td').length >= 4) return tr;
      tr = tr.parentElement ? tr.parentElement.closest('tr') : null;
    }
    return null;
  }

  function adminRows() {
    const out = [];
    const seen = new Set();
    for (const a of document.querySelectorAll('a[href], [onclick]')) {
      if (a.closest('.csr-ov, .csr-bar')) continue;
      const id = roleIdFromHref(a.getAttribute('href')) || roleIdFromHref(a.getAttribute('onclick'));
      if (!id || seen.has(id)) continue;
      const tr = gridRow(a);
      if (!tr) continue;
      seen.add(id);
      const cells = Array.from(tr.querySelectorAll(':scope > td'));
      const nameCell = cells.find(td => td.classList.contains('body') && clean(td.textContent)) ||
        cells.find(td => !td.querySelector('a, input, table') && clean(td.textContent));
      const name = clean(nameCell ? nameCell.textContent : '') || 'Role ' + id;
      out.push({ id, name, tr });
    }
    return out;
  }

  function initAdmin() {
    addCss();
    const rows = adminRows();
    const anchor = document.getElementById('RoleAdminControl_manageCategoryButton') || document.getElementById('RoleAdminControl_createNewRoleLink');
    const bar = h('span', { class: 'csr-bar' },
      h('button', { type: 'button', class: 'csr-btn', onclick: () => {
        const r = adminRows();
        if (!r.length) { alert('No roles found on this page.'); return; }
        exportDialog('Export Roles', r.map(x => ({ id: x.id, name: x.name })));
      } }, 'Export Roles'),
      h('button', { type: 'button', class: 'csr-btn', onclick: () => openImportPicker() }, 'Import Role(s)'));
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor.nextSibling);
    else (document.getElementById('mainContent') || document.body).prepend(bar);
    for (const r of rows) {
      const cell = r.tr.lastElementChild;
      if (!cell || cell.querySelector('.csr-rowlink')) continue;
      cell.appendChild(h('a', { href: '#', class: 'csr-rowlink', onclick: e => { e.preventDefault(); exportDialog('Export Role', [{ id: r.id, name: r.name }]); } }, 'Export Role'));
    }
    if (!rows.length) console.debug('[csod-security-roles] No role rows found on Security Role Administration.');
  }

  function initRolePage(roleId) {
    addCss();
    const nameEl = document.getElementById('Name');
    const name = nameEl && nameEl.value ? clean(nameEl.value) : 'Role ' + roleId;
    const btn = h('button', { type: 'button', class: 'csr-btn', onclick: () => exportDialog('Export Role', [{ id: roleId, name }]) }, 'Export Role');
    const host = document.querySelector('.StepsCtrl') || document.getElementById('mainContent') || document.querySelector('form');
    const bar = h('div', { class: 'csr-bar' }, btn);
    if (host && host.parentNode) host.parentNode.insertBefore(bar, host); else document.body.prepend(bar);
  }

  if (path.endsWith('/security/securityroleadmin.aspx')) initAdmin();
  else {
    const id = qsGet('roleid');
    if (id && id !== '0' && /securityroleeditgeneral|securityroleusers|securityroleassignmentrules/.test(path)) initRolePage(id);
  }
})();