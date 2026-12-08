// ==UserScript==
// @name         Cornerstone Reporting 2.0 - Export report settings
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.6.0
// @description  Adds "Export settings" and "Export recipe" buttons to the Reporting 2.0 designer and viewer. It saves the report's full saved definition (columns, filters, sorting, summary, chart, sharing, delivery, options) and its viewer preferences as a JSON file. The recipe is step-by-step instructions for building the report by hand.
// @match        https://*.csod.com/Analytics/ReportBuilder/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works
 * ------------
 * The Reporting 2.0 page defines a global `reportBuilderGlobals` object that holds
 * the API host and a session access token. The report builder itself loads a report
 * with   GET  {reportingServiceCoreHost}metaapi/v1/report/{id}
 * and its per-user viewer settings with
 *        GET  {reportingServiceCoreHost}metaapi/v1/report/{id}/preferences
 * This script makes the same two calls and saves the raw responses, so nothing is
 * lost. The import script maps them back into a save request.
 *
 * It exports the LAST SAVED version of the report. Save your changes first.
 */
(function () {
    'use strict';

    const FORMAT = 'csod-reporting20-report-settings';
    const FORMAT_VERSION = 1;
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

    // ---------- API helpers (mirror the report builder's own request code) ----------

    function globals() {
        const g = W.reportBuilderGlobals;
        if (!g || !g.accessToken) {
            throw new Error('Reporting 2.0 globals not found. Reload the page and try again.');
        }
        return g;
    }

    function apiBase() {
        const g = globals();
        const host = (g.reportingServiceCoreHost || g.reportingServiceAwsHost || g.metaServiceHost || '').replace(/\/+$/, '');
        const path = (g.reportingServiceUrl || g.metaServiceUrl || 'metaapi/v1').replace(/^\/+|\/+$/g, '');
        return host + '/' + path;
    }

    /** Readable text for an API error list, whose items may be strings or objects. */
    function errorText(errors) {
        if (errors && !Array.isArray(errors) && typeof errors === 'object') {
            // ASP.NET validation shape: { field: [messages] }
            return Object.keys(errors).map(function (k) { return k + ': ' + [].concat(errors[k]).join(', '); }).join('; ');
        }
        return [].concat(errors).map(function (e) {
            if (e === null || e === undefined) return '';
            if (typeof e !== 'object') return String(e);
            return e.userFriendlyMessage || e.message || e.errorMessage || e.description || JSON.stringify(e);
        }).filter(Boolean).join('; ');
    }

    async function api(method, path, body) {
        const g = globals();
        const init = {
            method: method,
            mode: 'cors',
            credentials: g.credentials || 'include',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': g.accessToken,
                'app-source': 'Designer'
            }
        };
        if (body !== undefined && method !== 'GET') init.body = JSON.stringify(body);
        const res = await fetch(apiBase() + path, init);
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (!res.ok) {
            if (res.status === 401) throw new Error('Your Cornerstone session has expired. Reload the page and try again.');
            let msg = res.status + ' ' + res.statusText;
            if (json && json.userFriendlyMessage) msg += ': ' + json.userFriendlyMessage;
            else if (json && json.errors) msg += ': ' + errorText(json.errors);
            else if (json && (json.message || json.title)) msg += ': ' + (json.message || json.title);
            else if (text) msg += ': ' + text.slice(0, 500);
            const err = new Error(msg);
            err.status = res.status;
            throw err;
        }
        return json;
    }

    // ---------- Calculated fields ----------

    const CALC_ENTITY_ID = -1;

    /** The list endpoints may return a plain array or a HATEOAS wrapper. */
    function asList(x) {
        if (Array.isArray(x)) return x;
        if (x && Array.isArray(x.items)) return x.items;
        if (x && x._embedded) {
            const arr = Object.keys(x._embedded).map(function (k) { return x._embedded[k]; }).find(Array.isArray);
            if (arr) return arr;
        }
        return [];
    }

    function calcColumnId(cf) { return cf.columnId !== undefined && cf.columnId !== null ? cf.columnId : cf.id; }

    /** Column IDs of every calculated field the report uses (columns, filters, sorting, summary, chart). */
    function usedCalcColumnIds(r) {
        const ids = new Set();
        const add = function (id, entityId) { if (entityId === CALC_ENTITY_ID && id !== undefined && id !== null) ids.add(id); };
        (r.columns || []).forEach(function (c) { add(c.id, c.entityId); });
        (r.filters || []).forEach(function (f) {
            const col = f.column || {};
            add(f.columnId !== undefined ? f.columnId : col.id, col.entityId !== undefined ? col.entityId : f.entityId);
        });
        (r.sorting || []).concat(r.summary || []).forEach(function (s) { add(s.columnId !== undefined ? s.columnId : s.id, s.entityId); });
        if (r.chart) {
            (r.chart.chartMeasures || []).forEach(function (m) { add(m.measureColumnId, m.entityId); });
            (r.chart.chartDimensions || []).forEach(function (d) { add(d.dimensionColumnId, d.entityId); });
        }
        return Array.from(ids);
    }

    /** Calculated field column IDs a formula refers to. Formulas store references as [entityId].[columnId]. */
    function formulaCalcRefs(formula) {
        const ids = [];
        String(formula || '').replace(/\[(-?\d+)\]\.\[(-?\d+)\]/g, function (all, entityId, columnId) {
            if (parseInt(entityId, 10) === CALC_ENTITY_ID) ids.push(parseInt(columnId, 10));
            return all;
        });
        return ids;
    }

    /**
     * Definitions (name, formula, output type...) of the calculated fields the report uses, plus the
     * fields their formulas refer to (so the import can create them in the right order).
     */
    async function exportCalculatedFields(report) {
        const used = usedCalcColumnIds(report);
        if (!used.length) return [];
        const all = asList(await api('GET', '/calculated-fields'));
        for (let i = 0; i < used.length; i++) {
            const def = all.find(function (cf) { return calcColumnId(cf) === used[i]; });
            if (def) formulaCalcRefs(def.formula).forEach(function (id) { if (used.indexOf(id) < 0) used.push(id); });
        }
        return all.filter(function (cf) { return used.indexOf(calcColumnId(cf)) >= 0; }).map(function (cf) {
            const out = Object.assign({}, cf);
            delete out._links;
            return out;
        });
    }

    // ---------- Page helpers ----------

    /** Report ID from #/designer/{id} or #/viewer/{id}; null on other pages. */
    function currentReportId() {
        const m = W.location.hash.match(/^#\/(?:designer|viewer)\/(-?\d+)/);
        return m ? parseInt(m[1], 10) : null;
    }

    function appVersion() {
        const m = (document.body.innerText || '').match(/Version:\s*([\d.]+)/);
        return m ? m[1] : null;
    }

    function safeFileName(s) {
        return String(s || 'report').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
    }

    function download(fileName, data) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    // ---------- Export ----------

    async function exportSettings(button) {
        const id = currentReportId();
        if (!id) {
            alert('Open a saved report in the designer or viewer first.\n\nA new report has no settings to export until it is saved.');
            return;
        }
        const label = button.textContent;
        button.disabled = true;
        button.textContent = 'Exporting...';
        try {
            const file = await readExport(id);
            const date = new Date().toISOString().slice(0, 10);
            download(safeFileName(file.report.title) + ' (report ' + file.report.id + ') settings ' + date + '.json', file);
        } catch (e) {
            console.error('[report settings export]', e);
            alert('Export failed.\n\n' + e.message);
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
    }

    /** The export file for a report: its saved definition, preferences and calculated field definitions. */
    async function readExport(id) {
        {
            const report = await api('GET', '/report/' + id);
            let preferences = null;
            try {
                preferences = await api('GET', '/report/' + id + '/preferences');
            } catch (e) {
                console.warn('[report settings export] Could not read preferences:', e);
            }
            let calculatedFields = null;
            try {
                calculatedFields = await exportCalculatedFields(report);
            } catch (e) {
                console.warn('[report settings export] Could not read calculated fields:', e);
            }

            const filters = report.filters || [];
            const file = {
                format: FORMAT,
                formatVersion: FORMAT_VERSION,
                exportedAt: new Date().toISOString(),
                source: {
                    portal: W.location.host,
                    reportId: report.id,
                    title: report.title,
                    joinMapId: report.joinMapId,
                    appVersion: appVersion()
                },
                summary: {
                    columns: (report.columns || []).length,
                    filters: filters.filter(function (f) { return !f.isExceptionable; }).length,
                    exceptionFilters: filters.filter(function (f) { return f.isExceptionable; }).length,
                    sorting: (report.sorting || []).length,
                    summaryColumns: (report.summary || []).length,
                    shares: (report.shares || []).length,
                    calculatedFields: usedCalcColumnIds(report).length,
                    hasChart: !!(report.chart && report.chart.chartDimensions && report.chart.chartDimensions.length),
                    deliveryEnabled: !!(report.deliverySchedule && report.deliverySchedule.isEnabled)
                },
                report: report,
                preferences: preferences,
                // Definitions of the calculated fields the report uses, so the import can match them
                // by name and formula in another portal. null if they could not be read.
                calculatedFields: calculatedFields
            };
            return file;
        }
    }

    // ---------- Recipe: readable instructions for rebuilding the report by hand ----------
    //
    // buildRecipe() turns an export file into a list of blocks; the render*() functions turn the
    // blocks into Markdown, plain text or HTML. Names the file does not hold (the data source,
    // list labels, trainings, users, OUs, fields used in formulas) come from collectNames(),
    // which asks the same services the report builder uses. Anything it cannot name is shown
    // by ID, so a recipe is still produced if a lookup fails.

    const B1 = '\u0001', B2 = '\u0002', C1 = '\u0003', C2 = '\u0004';
    const bold = function (s) { return B1 + s + B2; };
    const code = function (s) { return C1 + s + C2; };

    const OUTPUT_TYPES = { 1: 'Boolean (yes/no)', 2: 'Date/time', 3: 'Number', 4: 'Text', 5: 'GUID' };
    const AGGREGATIONS = { 0: 'Minimum', 1: 'Maximum', 2: 'Average', 3: 'Sum', 4: 'Count', 5: 'Count unique' };
    const CHART_FUNCTIONS = { 1: 'Minimum', 2: 'Maximum', 3: 'Sum', 4: 'Average', 5: 'Count', 6: 'Count unique' };
    const CHART_TYPES = { 1: 'Pie', 2: 'Column', 3: 'Bar', 4: 'Line', 5: 'Stacked bar', 6: 'Stacked column' };
    const DATE_PARTS = { 1: 'day', 2: 'week', 3: 'month', 4: 'calendar quarter', 5: 'calendar year' };
    const CHART_DATE_PARTS = { 1: 'Week', 2: 'Month', 3: 'Quarter', 4: 'Year', 5: 'Day' };
    const DYNAMIC_DATES = { 0: 'Yesterday', 1: 'Today', 2: 'Tomorrow' };
    const RECURRENCE = { 1: 'Once', 2: 'Daily', 3: 'Weekly', 4: 'Monthly' };
    const DATA_TYPES = { 1: 'Yes/No', 2: 'Text', 3: 'Whole number', 4: 'Currency', 5: 'Decimal', 6: 'Text', 7: 'Date',
        8: 'Date and time', 9: 'Time', 13: 'GUID', 15: 'Text', 16: 'Yes/No' };
    // Column filter types (how a filter's values are stored)
    const FT = { Boolean: 1, Date: 6, DateTime: 7, SqlSelectList: 10, SelectList: 11, ServiceLookup: 16, SelectListNumeric: 19, UserServiceLookup: 21 };
    // Filter service lookup types
    const LOOKUP = { User: 1, Ou: 2, Training: 3, Form: 5, TrainingModel: 6 };

    function has(v) { return v !== undefined && v !== null; }
    function yesNo(v) { return v ? 'Yes' : 'No'; }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

    /** id -> {id, title, parent, uiParentEntityId, parentEntityId, hashCode} for the report's sections (entities). */
    function entityMap(report) {
        const map = {};
        (function walk(list, parent) {
            (list || []).forEach(function (e) {
                map[e.id] = { id: e.id, title: e.title, parent: parent, uiParentEntityId: e.uiParentEntityId,
                    parentEntityId: e.parentEntityId, hashCode: e.hashCode };
                walk(e.subEntities, e.id);
            });
        })(report.entities, null);
        if (!map[CALC_ENTITY_ID]) map[CALC_ENTITY_ID] = { id: CALC_ENTITY_ID, title: 'Calculated Fields', parent: null };
        return map;
    }

    /** "Transcript > Curriculum (Transcript)": where a section sits in the builder's field list. */
    function sectionPath(entities, entityId) {
        const e = entities[entityId];
        if (!e) return 'Section ' + entityId;
        const p = has(e.parent) && entities[e.parent];
        return p ? p.title + ' > ' + e.title : e.title;
    }

    function isCustomField(col) { return col && col.id > 0 && col.entityId !== CALC_ENTITY_ID; }

    /** Every column object the report holds, keyed "entityId.columnId", for naming refs. */
    function reportColumnIndex(report) {
        const idx = {};
        const add = function (c) {
            if (c && has(c.id) && has(c.entityId) && !idx[c.entityId + '.' + c.id]) idx[c.entityId + '.' + c.id] = c;
        };
        (report.columns || []).forEach(add);
        (report.filters || []).forEach(function (f) { add(f.column); });
        return idx;
    }

    function columnTitle(col) { return col ? (col.defaultTitle || col.name || ('column ' + col.id)) : ''; }

    /** Readable field name for a column reference: "Transcript > Transcript Status". */
    function fieldName(ctx, entityId, columnId) {
        if (entityId === CALC_ENTITY_ID) {
            const cf = ctx.calcById[columnId];
            return 'Calculated Fields > ' + (cf ? cf.name : 'calculated field ' + columnId);
        }
        const col = ctx.columns[entityId + '.' + columnId] || ctx.names.formulaColumns[entityId + '.' + columnId];
        const title = col ? columnTitle(col) : 'column ' + columnId;
        return sectionPath(ctx.entities, entityId) + ' > ' + title + (isCustomField({ id: columnId, entityId: entityId }) ? ' (custom field)' : '');
    }

    /**
     * A formula reference as the formula editor shows it: [Section].[Field], [Parent].[Section].[Field]
     * for a sub-section, [Section].[Group].[Field] for a custom field. Mirrors the builder's buildFieldIdentifier.
     */
    function formulaIdentifier(ctx, entityId, columnId) {
        if (entityId === CALC_ENTITY_ID) {
            const cf = ctx.calcById[columnId];
            return cf ? '[' + ctx.entities[CALC_ENTITY_ID].title + '].[' + cf.name + ']' : null;
        }
        const key = entityId + '.' + columnId;
        const col = ctx.columns[key] || ctx.names.formulaColumns[key];
        let e = ctx.entities[entityId];
        if (!col || !e) return null;
        if (e.uiParentEntityId && ctx.entities[e.uiParentEntityId]) e = ctx.entities[e.uiParentEntityId];
        const parentId = has(e.parent) ? e.parent : e.parentEntityId;
        const parent = has(parentId) && ctx.entities[parentId];
        const group = ctx.names.formulaGroups[key];
        const id = isCustomField(col)
            ? '[' + e.title + '].[' + (group || 'Custom Fields') + '].[' + columnTitle(col) + ']'
            : '[' + e.title + '].[' + columnTitle(col) + ']';
        return parent ? '[' + parent.title + '].' + id : id;
    }

    /** The formula with [entityId].[columnId] references replaced by field names. */
    function readableFormula(ctx, formula) {
        const unresolved = [];
        const text = String(formula || '').replace(/\[(-?\d+)\]\.\[(-?\d+)\]/g, function (all, e, c) {
            const name = formulaIdentifier(ctx, parseInt(e, 10), parseInt(c, 10));
            if (!name) { unresolved.push(all); return all; }
            return name;
        });
        return { text: text.trim(), unresolved: unresolved };
    }

    function formulaRefs(formula) {
        const refs = [];
        String(formula || '').replace(/\[(-?\d+)\]\.\[(-?\d+)\]/g, function (all, e, c) {
            refs.push({ entityId: parseInt(e, 10), columnId: parseInt(c, 10) });
            return all;
        });
        return refs;
    }

    /** Calculated fields in the order to create them: a field another field's formula uses comes first. */
    function calcCreationOrder(fields) {
        const byId = {};
        fields.forEach(function (cf) { byId[calcColumnId(cf)] = cf; });
        const done = [], seen = {};
        (function visitAll(list) {
            list.forEach(function visit(cf) {
                const id = calcColumnId(cf);
                if (seen[id]) return;
                seen[id] = true;
                formulaRefs(cf.formula).forEach(function (r) {
                    if (r.entityId === CALC_ENTITY_ID && byId[r.columnId]) visit(byId[r.columnId]);
                });
                done.push(cf);
            });
        })(fields);
        return done;
    }

    function lookupLabel(ctx, f, raw) {
        const col = f.column || {};
        const key = has(raw) && typeof raw === 'object' ? (has(raw.id) ? raw.id : raw.value) : raw;
        const svc = col.columnFilterServiceLookupTypeId;
        const ft = col.columnFilterTypeId;
        if (ft === FT.ServiceLookup || ft === FT.UserServiceLookup) {
            if (svc === LOOKUP.User || ft === FT.UserServiceLookup) {
                if (ctx.opts.hideNames) return null;   // counted by the caller
                return ctx.names.users[key] || 'user ID ' + key;
            }
            if (svc === LOOKUP.Ou) return ctx.names.ous[key] || 'organizational unit ID ' + key;
            if (svc === LOOKUP.Training) return ctx.names.trainings[key] || 'training ' + key;
            if (svc === LOOKUP.Form) return ctx.names.forms[key] || 'form ' + key;
            if (svc === LOOKUP.TrainingModel) return ctx.names.trainingModels[key] || 'item ' + key;
        }
        const list = ctx.names.lookups[col.id];
        if (list && has(list[String(key)])) return list[String(key)];
        return String(key);
    }

    function dateValue(v) {
        if (has(v.dynamicValueTypeId) && DYNAMIC_DATES[v.dynamicValueTypeId]) return DYNAMIC_DATES[v.dynamicValueTypeId];
        if (has(v.dateDiff) && has(v.datePartTypeId)) {
            return Math.abs(v.dateDiff) + ' ' + (DATE_PARTS[v.datePartTypeId] || 'date part ' + v.datePartTypeId) + (Math.abs(v.dateDiff) === 1 ? '' : 's');
        }
        if (typeof v.value === 'string' && /^\d{4}-\d\d-\d\d/.test(v.value)) return v.value.slice(0, 10) + (v.value.length > 10 && !/T00:00:00/.test(v.value) ? ' ' + v.value.slice(11, 16) : '');
        return has(v.value) ? String(v.value) : '';
    }

    /** Readable default value(s) of a filter, or '' when the filter has none. */
    function filterValues(ctx, f) {
        const col = f.column || {};
        const vals = (f.values || []).filter(function (v) { return v && (has(v.value) || has(v.dynamicValueTypeId) || has(v.dateDiff)); });
        if (!vals.length) return '';
        const ft = col.columnFilterTypeId;
        if (ft === FT.Boolean) return vals.map(function (v) { return v.value === true || v.value === 1 || v.value === 'true' ? 'Yes' : 'No'; }).join(', ');
        const isDate = ft === FT.Date || ft === FT.DateTime || col.columnDataTypeId === 7 || col.columnDataTypeId === 8;
        const one = function (v) {
            if (isDate) return dateValue(v);
            const label = lookupLabel(ctx, f, v.value);
            if (label === null) return null;
            // The "all versions" / "include subordinates" tick is stored on the value entry (or, in older shapes, inside the value)
            const flag = v.boolValue === true || (v.value && typeof v.value === 'object' && v.value.boolValue === true);
            const svc = col.columnFilterServiceLookupTypeId;
            let extra = '';
            if (flag && svc === LOOKUP.Training) extra = ' (all versions)';
            else if (flag && (svc === LOOKUP.Ou || svc === LOOKUP.User || ft === FT.UserServiceLookup)) extra = ' (include subordinates)';
            return label + extra;
        };
        const min = vals.find(function (v) { return v.isMin; }), max = vals.find(function (v) { return v.isMax; });
        if (min || max) return (min ? one(min) : '…') + ' and ' + (max ? one(max) : '…');
        const shown = vals.map(one);
        const hidden = shown.filter(function (s) { return s === null; }).length;
        const text = shown.filter(function (s) { return s !== null; }).join('; ');
        return hidden ? (text ? text + '; ' : '') + plural(hidden, 'person', 'people') + ' (names left out)' : text;
    }

    function filterBlocks(ctx, list, heading, intro) {
        const brief = ctx.opts.brief;
        const blocks = [];
        if (!list.length) return blocks;
        blocks.push({ t: 'h', level: 3, text: heading });
        if (intro) blocks.push({ t: 'p', text: intro });
        const items = [];
        let logic = '';
        let grouped = false;
        list.forEach(function (f, i) {
            const col = f.column || {};
            const colId = has(f.columnId) ? f.columnId : col.id;
            const open = '('.repeat(f.openGroups || 0), close = ')'.repeat(f.closeGroups || 0);
            if (f.openGroups || f.closeGroups) grouped = true;
            const join = i === 0 ? '' : (f.isOr ? 'OR ' : 'AND ');
            logic += (i ? ' ' : '') + join + open + (i + 1) + close;
            const op = (f.defaultOperator && f.defaultOperator.title) || ('operator ' + f.operatorId);
            const vals = filterValues(ctx, f);
            const flags = [];
            if (f.isRequired) flags.push('required');
            if (f.isVisible === false) flags.push(brief ? 'hidden' : 'hidden from people who run the report');
            else if (f.isEditable === false) flags.push(brief ? 'not editable' : 'people who run the report cannot change it');
            if (f.canChangeOperator === false) flags.push('operator locked');
            if (f.title) flags.push('label "' + f.title + '"');
            let line = (i === 0 ? '' : bold(f.isOr ? 'OR' : 'AND') + ' ') + (open ? open + ' ' : '') +
                bold(fieldName(ctx, col.entityId, colId)) + ' ' + op;
            const noValue = /null|empty|^is (not )?blank/i.test(op);
            if (vals) line += ': ' + vals;
            else if (!noValue) line += brief ? ': (no default)' : ': (no default value; chosen when the report is run)';
            if (close) line += ' ' + close;
            if (flags.length) line += ' (' + flags.join('; ') + ')';
            items.push(line);
        });
        blocks.push({ t: 'ol', items: items });
        if (grouped || list.some(function (f) { return f.isOr; })) blocks.push({ t: 'p', text: 'Logic: ' + code(logic) });
        return blocks;
    }

    /**
     * The recipe as a list of blocks. opts: {hideNames, includeIds, brief}.
     * brief: settings only, for an administrator who knows how to build a report (no explanations or steps).
     */
    function buildRecipe(file, names, opts) {
        opts = Object.assign({ hideNames: true, includeIds: false, brief: false }, opts || {});
        const brief = opts.brief;
        names = Object.assign({ joinMap: null, lookups: {}, users: {}, ous: {}, trainings: {}, forms: {}, trainingModels: {},
            formulaColumns: {}, formulaGroups: {} }, names || {});
        const r = file.report || {};
        const calcDefs = asList(file.calculatedFields);
        const dataSource = names.joinMap || ('data source ID ' + r.joinMapId);
        const ctx = { opts: opts, names: names, entities: entityMap(r), columns: reportColumnIndex(r), calcById: {} };
        calcDefs.forEach(function (cf) { ctx.calcById[calcColumnId(cf)] = cf; });
        const out = [];
        // Section heading: "Step 2: Add the columns", or just "Columns" in brief mode
        const step = (function () { let n = 0; return function (t, short) { n++; return brief ? (short || t) : 'Step ' + n + ': ' + t; }; })();
        const say = function (block) { if (!brief) out.push(block); };
        const src = file.source || {};

        out.push({ t: 'h', level: 1, text: (brief ? 'Report settings: ' : 'Report recipe: ') + (r.title || 'untitled report') });
        if (brief) {
            out.push({ t: 'ul', items: [bold('Data source:') + ' ' + dataSource]
                .concat(r.description ? [bold('Description:') + ' ' + r.description] : [])
                .concat([bold('Exported:') + ' ' + String(file.exportedAt || '').slice(0, 10) + (src.appVersion ? ' (Reporting 2.0 version ' + src.appVersion + ')' : '')]) });
        } else out.push({ t: 'p', text: 'How to build this Cornerstone Reporting 2.0 report by hand.' +
            (src.appVersion ? ' Written from Reporting 2.0 version ' + src.appVersion + '.' : '') +
            ' Exported ' + String(file.exportedAt || '').slice(0, 10) + '.' });
        if (r.description && !brief) out.push({ t: 'p', text: bold('Description:') + ' ' + r.description });

        // ----- Before you start -----
        const usedCalc = usedCalcColumnIds(r);
        const calcInFile = calcCreationOrder(calcDefs);
        const missingCalc = usedCalc.filter(function (id) { return !ctx.calcById[id]; });
        const custom = {};
        Object.keys(ctx.columns).forEach(function (k) {
            const c = ctx.columns[k];
            if (isCustomField(c)) custom[k] = { entityId: c.entityId, col: c };
        });
        calcDefs.forEach(function (cf) {
            formulaRefs(cf.formula).forEach(function (ref) {
                const k = ref.entityId + '.' + ref.columnId;
                if (isCustomField({ id: ref.columnId, entityId: ref.entityId }) && !custom[k]) {
                    custom[k] = { entityId: ref.entityId, col: ctx.columns[k] || names.formulaColumns[k] || { id: ref.columnId, entityId: ref.entityId } };
                }
            });
        });
        const customKeys = Object.keys(custom);
        const pre = [];
        pre.push('Data source: ' + bold(dataSource) + '. You do not choose it: Reporting 2.0 sets it from the fields you add. If more than one data source fits, it asks you to pick one the first time you save. Pick this one.');
        pre.push('The report has ' + plural((r.columns || []).length, 'column') + ', ' +
            plural((r.filters || []).filter(function (f) { return !f.isExceptionable; }).length, 'filter') +
            ((r.filters || []).some(function (f) { return f.isExceptionable; })
                ? ', ' + plural(r.filters.filter(function (f) { return f.isExceptionable; }).length, 'exception filter') : '') +
            (calcInFile.length ? ' and ' + plural(calcInFile.length, 'calculated field') : '') + '.');
        if (customKeys.length) {
            pre.push('It uses ' + plural(customKeys.length, 'custom field') + '. Each portal has its own custom fields, so check that yours has a field that holds the same information (see "Custom fields" below).');
        }
        if (calcInFile.length) pre.push('Create the calculated fields first (step 1), so they are in the field list when you build the report.');
        pre.push('Field names below are given as ' + code('Section > Field') + ', the way the field list in the report designer groups them.');
        say({ t: 'h', level: 2, text: 'Before you start' });
        say({ t: 'ul', items: pre });

        if (customKeys.length) {
            out.push({ t: 'h', level: brief ? 2 : 3, text: 'Custom fields' });
            say({ t: 'p', text: 'These are custom fields in the source portal. If your portal does not have an equivalent, a system administrator can create one in the custom field administration page for that area (for example User or Training custom fields), with the same type. Then use your field wherever the recipe names this one.' });
            out.push({ t: 'ul', items: customKeys.map(function (k) {
                const c = custom[k];
                const type = c.col && DATA_TYPES[c.col.columnDataTypeId];
                const group = names.formulaGroups[k];
                return bold(sectionPath(ctx.entities, c.entityId) + ' > ' + (c.col && (c.col.defaultTitle || c.col.name) || 'custom field ' + c.col.id)) +
                    (group ? ' (group: ' + group + ')' : '') + (type ? ', type: ' + type : '') +
                    (opts.includeIds ? ' ' + code('[' + c.entityId + '].[' + c.col.id + ']') : '');
            }) });
        }

        // ----- Calculated fields -----
        if (calcInFile.length || missingCalc.length) {
            out.push({ t: 'h', level: 2, text: step('Create the calculated fields', 'Calculated fields (in creation order)') });
            say({ t: 'p', text: 'In Reporting 2.0, open the report designer, choose ' + bold('Calculated Fields') +
                ' in the field list, and add a new field for each one below, in this order. Type or paste the formula, then click ' +
                bold('Validate') + ' before you save. If a field with the same name and formula already exists in your portal, use it instead.' });
            calcInFile.forEach(function (cf, i) {
                const f = readableFormula(ctx, cf.formula);
                out.push({ t: 'h', level: 3, text: (i + 1) + '. ' + cf.name });
                const notInReport = !usedCalc.some(function (id) { return id === calcColumnId(cf); });
                if (brief) {
                    // One line of settings, then the formula
                    const parts = [bold('Output:') + ' ' + (OUTPUT_TYPES[cf.outputTypeId] || 'type ' + cf.outputTypeId)];
                    if (cf.outputTypeId === 3 && has(cf.decimalPoints)) parts.push(bold('Decimals:') + ' ' + cf.decimalPoints);
                    if (cf.outputTypeId === 2 && has(cf.showInUserTimeZone)) parts.push(bold('User time zone:') + ' ' + yesNo(cf.showInUserTimeZone));
                    parts.push(bold('Public:') + ' ' + yesNo(cf.isPublic));
                    if (notInReport) parts.push('used only by another formula');
                    if (cf.description) out.push({ t: 'p', text: cf.description });
                    out.push({ t: 'p', text: parts.join(' · ') });
                } else {
                    const props = [bold('Name:') + ' ' + cf.name];
                    if (cf.description) props.push(bold('Description:') + ' ' + cf.description);
                    props.push(bold('Output format:') + ' ' + (OUTPUT_TYPES[cf.outputTypeId] || 'type ' + cf.outputTypeId));
                    if (cf.outputTypeId === 3 && has(cf.decimalPoints)) props.push(bold('Decimal points:') + ' ' + cf.decimalPoints);
                    if (cf.outputTypeId === 2 && has(cf.showInUserTimeZone)) props.push(bold('Show in the user\'s time zone:') + ' ' + yesNo(cf.showInUserTimeZone));
                    props.push(bold('Publish globally (public):') + ' ' + yesNo(cf.isPublic));
                    if (notInReport) props.push('Not in the report itself; another calculated field\'s formula uses it.');
                    out.push({ t: 'ul', items: props });
                }
                say({ t: 'p', text: 'Formula:' });
                out.push({ t: 'code', text: f.text || '(empty)' });
                if (f.unresolved.length) {
                    out.push({ t: 'p', text: brief ? 'Unnamed references: ' + f.unresolved.join(', ') : 'Fields not named here, shown as [section ID].[field ID]: ' + f.unresolved.join(', ') +
                        '. Find them by their IDs in the source portal, or ask whoever shared this recipe.' });
                }
                if (/https?:\/\//i.test(cf.formula || '')) {
                    out.push({ t: 'p', text: brief ? 'Contains a web address.' : 'This formula contains a web address. Change it to your own portal\'s address.' });
                }
            });
            if (missingCalc.length) {
                out.push({ t: 'p', text: 'The export could not read the definitions of ' + plural(missingCalc.length, 'calculated field') +
                    ' the report uses (column IDs ' + missingCalc.join(', ') + '). They may be private to another user.' });
            }
        }

        // ----- Create the report -----
        if (!brief) out.push({ t: 'h', level: 2, text: step('Create the report') });
        say({ t: 'p', text: 'In Reporting 2.0, click ' + bold('Create Report') + '. You set the title and description when you save it, in the "Save the report" step.' });

        // ----- Columns -----
        out.push({ t: 'h', level: 2, text: step('Add the columns', 'Columns') });
        say({ t: 'p', text: 'Add these fields in this order. Where a column title is given, rename the column to it.' });
        const head = ['#', 'Field', 'Column title', 'Aggregation'];
        if (opts.includeIds) head.push('IDs');
        const rows = (r.columns || []).map(function (c, i) {
            const row = [String(i + 1), fieldName(ctx, c.entityId, c.id),
                c.title && c.title !== c.defaultTitle ? c.title : '',
                has(c.aggregationTypeId) ? (AGGREGATIONS[c.aggregationTypeId] || 'type ' + c.aggregationTypeId) +
                    (c.isSummaryOnly ? ' (summary rows only)' : '') : (c.isSummaryOnly ? 'Summary rows only' : '')];
            if (opts.includeIds) row.push('[' + c.entityId + '].[' + c.id + ']');
            return row;
        });
        out.push({ t: 'table', head: head, rows: rows });

        // ----- Filters -----
        const regular = (r.filters || []).filter(function (f) { return !f.isExceptionable; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        const exception = (r.filters || []).filter(function (f) { return f.isExceptionable; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        if (regular.length || exception.length) {
            out.push({ t: 'h', level: 2, text: step('Add the filters', 'Filters') });
            say({ t: 'p', text: 'Add the filters in this order, with the AND/OR and parentheses shown. Values are the filter\'s default values.' });
            Array.prototype.push.apply(out, brief ? filterBlocks(ctx, regular, 'Filters').slice(1) : filterBlocks(ctx, regular, 'Filters'));
            Array.prototype.push.apply(out, filterBlocks(ctx, exception, 'Exception filters',
                r.includeExceptionResults ? 'The report includes the exception results.' : null));
        }

        // ----- Sorting, summary, chart -----
        const sorting = (r.sorting || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        const summary = (r.summary || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        const chart = r.chart && r.chart.chartDimensions && r.chart.chartDimensions.length ? r.chart : null;
        if (sorting.length || summary.length || chart) {
            out.push({ t: 'h', level: 2, text: step('Set sorting, summary and chart', 'Sorting, summary and chart') });
            if (sorting.length) {
                out.push({ t: 'h', level: 3, text: 'Sorting' });
                out.push({ t: 'ol', items: sorting.map(function (s) {
                    return fieldName(ctx, s.entityId, has(s.columnId) ? s.columnId : s.id) + ', ' + (s.isDescending ? 'descending' : 'ascending');
                }) });
            }
            if (summary.length) {
                out.push({ t: 'h', level: 3, text: 'Summary (group by)' });
                out.push({ t: 'ol', items: summary.map(function (s) { return fieldName(ctx, s.entityId, has(s.columnId) ? s.columnId : s.id); }) });
            }
            if (chart) {
                out.push({ t: 'h', level: 3, text: 'Chart' });
                const ci = [bold('Type:') + ' ' + (CHART_TYPES[chart.chartTypeId] || 'type ' + chart.chartTypeId)];
                if (chart.title) ci.push(bold('Title:') + ' ' + chart.title);
                if (chart.valueAxisTitle) ci.push(bold('Value axis title:') + ' ' + chart.valueAxisTitle);
                (chart.chartMeasures || []).forEach(function (m) {
                    ci.push(bold('Measure:') + ' ' + (CHART_FUNCTIONS[m.measureFunctionId] || 'function ' + m.measureFunctionId) + ' of ' + fieldName(ctx, m.entityId, m.measureColumnId));
                });
                (chart.chartDimensions || []).forEach(function (d) {
                    ci.push(bold('Dimension:') + ' ' + fieldName(ctx, d.entityId, d.dimensionColumnId) +
                        (has(d.datePartTypeId) && CHART_DATE_PARTS[d.datePartTypeId] ? ' by ' + CHART_DATE_PARTS[d.datePartTypeId].toLowerCase() : ''));
                });
                ci.push(bold('Labels:') + ' ' + yesNo(chart.isLabelsEnabled) + ', ' + bold('legend:') + ' ' + yesNo(chart.isLegendEnabled));
                out.push({ t: 'ul', items: ci });
            }
        }

        // ----- Options -----
        out.push({ t: 'h', level: 2, text: step('Set the report options', 'Report options') });
        const options = [
            ['Show distinct rows only', r.showDistinctRows],
            ['Show the section name as a prefix in column headers', r.showEntityPrefix],
            ['Show the report header', !r.hideReportHeader],
            ['Show the filter criteria', r.showFilterCriteria],
            ['Run the report automatically when it is opened', r.autoRun],
            ['Show summary rows only', r.isSummaryRowsOnly],
            ['Merge summary cells', r.mergeSummaryCells],
            ['Show the grand summary', r.includeGrandSummary],
            ['Apply the report owner\'s constraints', r.useOwnerConstraints],
            ['Publish to dashboards', r.publishToDashboards]
        ].filter(function (o) { return has(o[1]); });
        out.push({ t: 'table', head: ['Option', 'Setting'], rows: options.map(function (o) { return [o[0], yesNo(o[1])]; }) });
        if (r.currencyType) out.push({ t: 'p', text: 'Currency: a set currency' + (has(r.currencyId) ? ' (currency ID ' + r.currencyId + ')' : '') + ' rather than each user\'s own.' });

        // ----- Save -----
        if (!brief) out.push({ t: 'h', level: 2, text: step('Save the report') });
        say({ t: 'ol', items: [
            'Save the report with the title ' + bold(r.title || '') + '.'
        ].concat(r.description ? ['Add the description given at the top of this recipe.'] : [])
            .concat(['If Reporting 2.0 asks which data source to use, choose ' + bold(dataSource) + '. It asks only when more than one data source fits the fields you added.']) });

        // ----- Viewer and snapshot preferences -----
        const prefs = (function (p) {
            if (!p) return null;
            if (typeof p.preferences === 'string') { try { return JSON.parse(p.preferences); } catch (e) { return null; } }
            return p.preferences && typeof p.preferences === 'object' ? p.preferences : p;
        })(file.preferences);
        if (prefs && (prefs.viewer || prefs.snapshot)) {
            out.push({ t: 'h', level: 2, text: step('Viewer and Excel snapshot settings (optional)', 'Viewer and snapshot preferences (exporting user)') });
            say({ t: 'p', text: 'These are the exporting user\'s own settings in the report viewer, not part of the report. Set them if you want the same view.' });
            const v = prefs.viewer || {}, s = prefs.snapshot || {};
            const pr = [];
            if (has(v.autoRefresh)) pr.push(['Viewer: refresh automatically', yesNo(v.autoRefresh)]);
            if (has(v.displayFilters)) pr.push(['Viewer: show filters', yesNo(v.displayFilters)]);
            if (has(v.displayExceptionFilters)) pr.push(['Viewer: show exception filters', yesNo(v.displayExceptionFilters)]);
            if (has(v.displayChart)) pr.push(['Viewer: show chart', yesNo(v.displayChart)]);
            if (has(v.displayChartLabels)) pr.push(['Viewer: chart labels', yesNo(v.displayChartLabels)]);
            if (has(v.displayChartLegend)) pr.push(['Viewer: chart legend', yesNo(v.displayChartLegend)]);
            if (has(v.displayGridData)) pr.push(['Viewer: show grid data', yesNo(v.displayGridData)]);
            if (has(s.displayReportHeader)) pr.push(['Snapshot: report header', yesNo(s.displayReportHeader)]);
            if (has(s.displayFilterCriteria)) pr.push(['Snapshot: filter criteria', yesNo(s.displayFilterCriteria)]);
            if (has(s.showGrandSummary)) pr.push(['Snapshot: grand summary', yesNo(s.showGrandSummary)]);
            if (has(s.notify)) pr.push(['Snapshot: notify me when it is ready', yesNo(s.notify)]);
            if (has(s.rowCount)) pr.push(['Snapshot: row limit', Number(s.rowCount).toLocaleString('en-US')]);
            out.push({ t: 'table', head: ['Setting', 'Value'], rows: pr });
        }

        // ----- Sharing and delivery -----
        const shares = r.shares || [];
        const d = r.deliverySchedule;
        if (shares.length || (d && d.isEnabled)) {
            out.push({ t: 'h', level: 2, text: step('Sharing and delivery (optional)', 'Sharing and delivery') });
            const sd = [];
            if (shares.length) {
                const users = shares.filter(function (x) { return has(x.userId) && !has(x.ouId); }).length;
                const ous = shares.length - users;
                sd.push('The source report is shared with ' + [users ? plural(users, 'person', 'people') : '', ous ? plural(ous, 'organizational unit') : '']
                    .filter(Boolean).join(' and ') + (brief ? '.' : '. Share yours with the people who need it in your portal.'));
            }
            if (d && d.isEnabled) {
                sd.push('Delivery: ' + (RECURRENCE[d.recurrence] || 'schedule ' + d.recurrence).toLowerCase() + ' ' + cronText(d.deliveryCronExpression) +
                    (d.timeZone ? ' (' + d.timeZone + ')' : '') + ', as ' + formatName(d.format) +
                    (d.isCompressed ? ', compressed' : '') + ', to ' + plural((d.userIds || []).length, 'recipient') + '.');
            }
            out.push({ t: 'ul', items: sd });
        }

        say({ t: 'p', text: 'Generated by the Cornerstone Reporting 2.0 report settings export userscript. After you build the report, run it and compare the results with the source.' });
        return out;
    }

    function formatName(f) {
        const m = { excelopenxml: 'Excel', excel: 'Excel', csv: 'CSV', pdf: 'PDF', html: 'HTML', word: 'Word', pipedtxt: 'pipe-delimited text', tabbedtxt: 'tab-delimited text', xml: 'XML' };
        return m[String(f || '').toLowerCase()] || String(f || 'the default format');
    }

    /** "at 07:00" / "at 07:00 on Monday" from a cron expression (min hour dom mon dow, or with seconds first). */
    function cronText(cron) {
        let p = String(cron || '').trim().split(/\s+/);
        if (p.length < 5) return '';
        if (p.length >= 6) p = p.slice(1);
        const min = p[0], hour = p[1], dom = p[2], dow = p[4];
        let t = /^\d+$/.test(min) && /^\d+$/.test(hour) ? 'at ' + ('0' + hour).slice(-2) + ':' + ('0' + min).slice(-2) : '';
        const days = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 0: 'Sunday', 7: 'Sunday',
            MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
        if (dow && dow !== '*' && dow !== '?') t += ' on ' + dow.split(',').map(function (x) { return days[x.toUpperCase()] || x; }).join(', ');
        else if (dom && /^\d+$/.test(dom)) t += ' on day ' + dom + ' of the month';
        return t + ' (schedule ' + code(cron) + ')';
    }

    // ----- Renderers -----

    function inlineMd(s) {
        // Escape Markdown characters in the text, but not inside code spans
        return String(s).split(C1).map(function (part, i) {
            const bits = i === 0 ? ['', part] : part.split(C2);
            const codeText = i === 0 ? null : bits[0];
            const rest = (i === 0 ? part : bits.slice(1).join(C2)).replace(/[\\*_`|<]/g, function (c) { return '\\' + c; });
            return (codeText === null ? '' : '`' + codeText + '`') + rest;
        }).join('').split(B1).join('**').split(B2).join('**');
    }
    function inlineText(s) { return String(s).split(B1).join('').split(B2).join('').split(C1).join('').split(C2).join(''); }
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function inlineHtml(s) {
        return esc(s).split(B1).join('<strong>').split(B2).join('</strong>').split(C1).join('<code>').split(C2).join('</code>');
    }

    function renderMarkdown(blocks) {
        return blocks.map(function (b) {
            if (b.t === 'h') return '#'.repeat(b.level) + ' ' + inlineMd(b.text);
            if (b.t === 'p') return inlineMd(b.text);
            if (b.t === 'ul') return b.items.map(function (x) { return '- ' + inlineMd(x); }).join('\n');
            if (b.t === 'ol') return b.items.map(function (x, i) { return (i + 1) + '. ' + inlineMd(x); }).join('\n');
            if (b.t === 'code') return '```\n' + inlineText(b.text) + '\n```';
            if (b.t === 'table') {
                const row = function (cells) { return '| ' + cells.map(function (c) { return inlineMd(c).replace(/\n/g, ' '); }).join(' | ') + ' |'; };
                return [row(b.head), '|' + b.head.map(function () { return ' --- '; }).join('|') + '|'].concat(b.rows.map(row)).join('\n');
            }
            return '';
        }).join('\n\n') + '\n';
    }

    function renderText(blocks) {
        return blocks.map(function (b) {
            if (b.t === 'h') {
                const t = inlineText(b.text);
                return b.level === 1 ? t.toUpperCase() + '\n' + '='.repeat(Math.min(t.length, 70))
                    : b.level === 2 ? t + '\n' + '-'.repeat(Math.min(t.length, 70)) : t;
            }
            if (b.t === 'p') return inlineText(b.text);
            if (b.t === 'ul') return b.items.map(function (x) { return '  * ' + inlineText(x); }).join('\n');
            if (b.t === 'ol') return b.items.map(function (x, i) { return '  ' + (i + 1) + '. ' + inlineText(x); }).join('\n');
            if (b.t === 'code') return inlineText(b.text).split('\n').map(function (l) { return '    ' + l; }).join('\n');
            if (b.t === 'table') {
                // One line per row: "1. Field | Title | ..." (wide tables do not fit as columns in plain text)
                const first = b.head[0] === '#';
                if (!first && b.head.length === 2) {
                    return b.rows.map(function (cells) { return '  * ' + inlineText(cells[0]) + ': ' + inlineText(cells[1]); }).join('\n');
                }
                return b.rows.map(function (cells) {
                    const parts = cells.slice(first ? 1 : 0).map(function (c, i) {
                        const h = b.head[i + (first ? 1 : 0)];
                        return c ? (i === 0 ? inlineText(c) : h + ': ' + inlineText(c)) : '';
                    }).filter(Boolean);
                    return '  ' + (first ? cells[0] + '. ' : '* ') + parts.join(' | ');
                }).join('\n');
            }
            return '';
        }).join('\n\n') + '\n';
    }

    function renderHtml(blocks, title) {
        const td = 'border:1px solid #c6c6c6;padding:4px 8px;text-align:left;vertical-align:top;';
        const body = blocks.map(function (b) {
            if (b.t === 'h') return '<h' + b.level + '>' + inlineHtml(b.text) + '</h' + b.level + '>';
            if (b.t === 'p') return '<p>' + inlineHtml(b.text) + '</p>';
            if (b.t === 'ul' || b.t === 'ol') return '<' + b.t + '>' + b.items.map(function (x) { return '<li>' + inlineHtml(x) + '</li>'; }).join('') + '</' + b.t + '>';
            if (b.t === 'code') return '<pre style="background:#f4f4f4;padding:8px;white-space:pre-wrap;"><code>' + esc(inlineText(b.text)) + '</code></pre>';
            if (b.t === 'table') {
                return '<table style="border-collapse:collapse;"><thead><tr>' + b.head.map(function (h) { return '<th style="' + td + 'background:#f4f4f4;">' + inlineHtml(h) + '</th>'; }).join('') +
                    '</tr></thead><tbody>' + b.rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="' + td + '">' + inlineHtml(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
            }
            return '';
        }).join('\n');
        return { fragment: body, document: '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title || 'Report recipe') +
            '</title></head><body style="font-family:Segoe UI,Arial,sans-serif;max-width:60rem;margin:2rem auto;line-height:1.4;">\n' + body + '\n</body></html>\n' };
    }

    // ----- Name lookups on the page -----

    function idOf(v) { return v && typeof v === 'object' ? (has(v.id) ? v.id : v.value) : v; }

    function itemLabel(x) {
        if (!x || typeof x !== 'object') return null;
        const full = x.fullName || x.name || x.title || x.displayName ||
            ([x.firstName, x.lastName].filter(Boolean).join(' ') || null);
        return full ? full + (x.ref && x.ref !== full ? ' (' + x.ref + ')' : '') : null;
    }

    async function postService(serviceType, endpoint, ids) {
        const g = globals();
        const svc = (g.filterServices || []).find(function (s) { return s.serviceType === serviceType; });
        const ep = svc && (svc.endPoints || []).find(function (e) { return e.name === endpoint; });
        if (!ep) return [];
        const res = await fetch(W.location.origin + svc.baseUrl + ep.address, {
            method: 'POST', mode: 'cors', credentials: g.credentials || 'include',
            headers: { 'Content-Type': 'application/json', 'Authorization': g.accessToken, 'app-source': 'Designer' },
            body: JSON.stringify(ids)
        });
        if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
        return asList(await res.json());
    }

    /** Find a column object with this id anywhere in a report entity response, with its group's name. */
    function findColumn(obj, columnId) {
        let found = null;
        (function walk(o, group, depth) {
            if (found || !o || typeof o !== 'object' || depth > 8) return;
            if (Array.isArray(o)) { o.forEach(function (x) { walk(x, group, depth + 1); }); return; }
            if (o.id === columnId && (has(o.defaultTitle) || has(o.name)) && has(o.columnDataTypeId)) { found = { col: o, group: group }; return; }
            const g = Array.isArray(o.columns) ? (o.name || o.title || group) : group;
            Object.keys(o).forEach(function (k) { if (k !== '_links') walk(o[k], g, depth + 1); });
        })(obj, null, 0);
        return found;
    }

    /** Names the recipe needs that the export file does not hold. Every lookup is optional. */
    async function collectNames(file, opts) {
        const r = file.report || {};
        const names = { joinMap: null, lookups: {}, users: {}, ous: {}, trainings: {}, forms: {}, trainingModels: {}, formulaColumns: {}, formulaGroups: {} };
        const warn = function (what) { return function (e) { console.warn('[report recipe] ' + what + ':', e); }; };
        const jobs = [];

        jobs.push(api('GET', '/joinmap/' + r.joinMapId).then(function (j) {
            names.joinMap = j && (j.title || j.name || (j.joinMap && (j.joinMap.title || j.joinMap.name))) || null;
        }).catch(warn('data source name')));

        const svcIds = {};
        (r.filters || []).forEach(function (f) {
            const col = f.column || {};
            const vals = (f.values || []).filter(function (v) { return v && has(v.value); });
            if (!vals.length) return;
            const ft = col.columnFilterTypeId;
            if (ft === FT.SqlSelectList || ft === FT.SelectList || ft === FT.SelectListNumeric) {
                if (names.lookups[col.id]) return;
                names.lookups[col.id] = {};
                jobs.push(api('GET', '/column/' + col.id + '/lookupvalues').then(function (list) {
                    asList(list).forEach(function (kv) {
                        const k = has(kv.key) ? kv.key : kv.id;
                        if (has(k)) names.lookups[col.id][String(k)] = has(kv.value) ? kv.value : (kv.text || kv.title);
                    });
                }).catch(warn('list values for column ' + col.id)));
            } else if (ft === FT.ServiceLookup || ft === FT.UserServiceLookup) {
                const type = ft === FT.UserServiceLookup ? LOOKUP.User : col.columnFilterServiceLookupTypeId;
                if (type === LOOKUP.User && opts.hideNames) return;
                (svcIds[type] = svcIds[type] || []).push.apply(svcIds[type], vals.map(function (v) { return idOf(v.value); }));
            }
        });
        const services = [
            [LOOKUP.Training, 'translate', 'trainings', function (x) { return x.objectId || x.id; }],
            [LOOKUP.User, 'translateusers', 'users', function (x) { return x.id || x.userId; }],
            [LOOKUP.Ou, 'translateorgunits', 'ous', function (x) { return x.id || x.ouId; }]
        ];
        services.forEach(function (s) {
            const ids = svcIds[s[0]];
            if (!ids || !ids.length) return;
            jobs.push(postService(s[0], s[1], ids).then(function (items) {
                items.forEach(function (x) { const k = s[3](x), l = itemLabel(x); if (has(k) && l) names[s[2]][k] = l; });
            }).catch(warn(s[2] + ' names')));
        });
        [[LOOKUP.Form, '/services/forms/translate', 'forms'], [LOOKUP.TrainingModel, '/services/trainingmodel/translate', 'trainingModels']].forEach(function (s) {
            const ids = svcIds[s[0]];
            if (!ids || !ids.length) return;
            jobs.push(api('POST', s[1], ids).then(function (items) {
                asList(items).forEach(function (x) { const k = x.id || x.objectId, l = itemLabel(x); if (has(k) && l) names[s[2]][k] = l; });
            }).catch(warn(s[2] + ' names')));
        });

        // Fields used in calculated-field formulas that are not in the report itself
        const known = reportColumnIndex(r);
        const entities = entityMap(r);
        const needed = {};
        asList(file.calculatedFields).forEach(function (cf) {
            formulaRefs(cf.formula).forEach(function (ref) {
                if (ref.entityId === CALC_ENTITY_ID) return;
                const k = ref.entityId + '.' + ref.columnId;
                if (known[k] && !isCustomField(known[k])) return;
                (needed[ref.entityId] = needed[ref.entityId] || []).push(ref.columnId);
            });
        });
        // Custom fields in the report also need their group name
        Object.keys(known).forEach(function (k) {
            const c = known[k];
            if (isCustomField(c)) (needed[c.entityId] = needed[c.entityId] || []).push(c.id);
        });
        Object.keys(needed).forEach(function (eid) {
            const e = entities[eid];
            const hash = (e && e.hashCode) || '__FAKEHASH__';
            jobs.push(api('GET', '/reportentity/' + eid + '/' + encodeURIComponent(hash)).then(function (ent) {
                needed[eid].forEach(function (cid) {
                    const hit = findColumn(ent, cid);
                    if (!hit) return;
                    names.formulaColumns[eid + '.' + cid] = Object.assign({ entityId: parseInt(eid, 10) }, hit.col, { entityId: parseInt(eid, 10) });
                    if (hit.group && isCustomField({ id: cid, entityId: parseInt(eid, 10) })) names.formulaGroups[eid + '.' + cid] = hit.group;
                });
            }).catch(warn('fields of section ' + eid)));
        });

        await Promise.all(jobs);
        return names;
    }

    // ----- Recipe dialog -----

    async function copyRich(html, text) {
        try {
            if (W.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
                await navigator.clipboard.write([new W.ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                    'text/plain': new Blob([text], { type: 'text/plain' })
                })]);
                return true;
            }
        } catch (e) { /* fall back to plain text */ }
        await navigator.clipboard.writeText(text);
        return false;
    }

    function downloadText(fileName, text, type) {
        const blob = new Blob([text], { type: type + ';charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    async function exportRecipe(button) {
        const id = currentReportId();
        if (!id) { alert('Open a saved report in the designer or viewer first.'); return; }
        const label = button.textContent;
        button.disabled = true;
        button.textContent = 'Reading report...';
        let file;
        try {
            file = await readExport(id);
        } catch (e) {
            console.error('[report recipe]', e);
            alert('Could not read the report.\n\n' + e.message);
            return;
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
        showRecipeDialog(file);
    }

    function showRecipeDialog(file) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483600;display:flex;align-items:center;justify-content:center;font:14px/1.4 Segoe UI,Arial,sans-serif;';
        const box = document.createElement('div');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', 'csod-rr-title');
        box.style.cssText = 'background:#fff;color:#161616;border-radius:6px;padding:20px 24px;width:min(860px,94vw);max-height:92vh;display:flex;flex-direction:column;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,.35);';
        box.innerHTML =
            '<h2 id="csod-rr-title" style="margin:0;font-size:20px;">Report recipe</h2>' +
            '<p style="margin:0;">Step-by-step instructions another administrator can follow to build this report by hand, for example in a Cornerstone community post. <b>Copy</b> keeps the formatting when you paste into a rich text editor.</p>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px 20px;align-items:center;">' +
            '<label>Format <select id="csod-rr-format" style="font:inherit;padding:3px;">' +
            '<option value="html">Formatted (forum, email, Word)</option><option value="md">Markdown</option><option value="text">Plain text</option></select></label>' +
            '<label>Detail <select id="csod-rr-detail" style="font:inherit;padding:3px;"><option value="full">Step-by-step instructions</option>' +
            '<option value="brief">Settings only (for experienced admins)</option></select></label>' +
            '<label><input type="checkbox" id="csod-rr-hide" checked> Leave out people\'s names</label>' +
            '<label><input type="checkbox" id="csod-rr-ids"> Include field IDs</label></div>' +
            '<div id="csod-rr-status" role="status" style="color:#525252;">Looking up names...</div>' +
            '<textarea id="csod-rr-preview" readonly aria-label="Recipe preview" spellcheck="false" style="flex:1;min-height:320px;width:100%;box-sizing:border-box;font:12px/1.45 Consolas,monospace;padding:8px;border:1px solid #8d8d8d;resize:vertical;"></textarea>' +
            '<div id="csod-rr-html" style="display:none;flex:1;min-height:320px;overflow:auto;border:1px solid #8d8d8d;padding:8px 14px;"></div>' +
            '<p style="margin:0;color:#525252;font-size:12px;">Check the recipe before you post it. It names the trainings, organizational units and values in the filters, and the formulas of calculated fields.</p>' +
            '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
            '<button type="button" id="csod-rr-copy">Copy</button><button type="button" id="csod-rr-dl">Download</button><button type="button" id="csod-rr-close">Close</button></div>';
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        box.querySelectorAll('button').forEach(function (b, i) {
            b.style.cssText = 'padding:7px 14px;border-radius:4px;font:inherit;cursor:pointer;border:1px solid #1048CA;' +
                (i === 0 ? 'background:#1048CA;color:#fff;' : 'background:#fff;color:#1048CA;');
        });
        const $ = function (s) { return box.querySelector(s); };
        const status = $('#csod-rr-status');
        const preview = $('#csod-rr-preview');
        const htmlView = $('#csod-rr-html');
        const fmt = $('#csod-rr-format');
        const cache = {};
        let current = null;

        function close() { overlay.remove(); document.removeEventListener('keydown', onKey, true); }
        function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
        document.addEventListener('keydown', onKey, true);
        $('#csod-rr-close').addEventListener('click', close);

        async function update() {
            const detail = $('#csod-rr-detail');
            const opts = { hideNames: $('#csod-rr-hide').checked, includeIds: $('#csod-rr-ids').checked, brief: detail.value === 'brief' };
            try { W.localStorage.setItem('csod-rr-detail', detail.value); } catch (e) { /* storage blocked */ }
            const key = opts.hideNames ? 'hide' : 'show';
            status.textContent = 'Looking up names...';
            if (!cache[key]) {
                try { cache[key] = await collectNames(file, opts); } catch (e) { cache[key] = {}; console.warn('[report recipe]', e); }
            }
            const blocks = buildRecipe(file, cache[key], opts);
            const html = renderHtml(blocks, (file.report || {}).title);
            current = { blocks: blocks, md: renderMarkdown(blocks), text: renderText(blocks), html: html };
            const showHtml = fmt.value === 'html';
            preview.style.display = showHtml ? 'none' : '';
            htmlView.style.display = showHtml ? '' : 'none';
            if (showHtml) htmlView.innerHTML = html.fragment;
            else preview.value = fmt.value === 'md' ? current.md : current.text;
            status.textContent = 'Ready.';
        }
        try { if (W.localStorage.getItem('csod-rr-detail') === 'brief') $('#csod-rr-detail').value = 'brief'; } catch (e) { /* storage blocked */ }
        [fmt, $('#csod-rr-detail'), $('#csod-rr-hide'), $('#csod-rr-ids')].forEach(function (el) { el.addEventListener('change', update); });

        $('#csod-rr-copy').addEventListener('click', async function () {
            if (!current) return;
            try {
                if (fmt.value === 'html') {
                    const rich = await copyRich(current.html.fragment, current.text);
                    status.textContent = rich ? 'Copied with formatting.' : 'Copied as plain text (this browser could not copy formatting).';
                } else {
                    await navigator.clipboard.writeText(fmt.value === 'md' ? current.md : current.text);
                    status.textContent = 'Copied.';
                }
            } catch (e) {
                status.textContent = 'Could not copy: ' + e.message;
            }
        });
        $('#csod-rr-dl').addEventListener('click', function () {
            if (!current) return;
            const r = file.report || {};
            const base = safeFileName(r.title) + ' (report ' + r.id + ') ' + ($('#csod-rr-detail').value === 'brief' ? 'settings summary' : 'recipe');
            if (fmt.value === 'html') downloadText(base + '.html', current.html.document, 'text/html');
            else if (fmt.value === 'md') downloadText(base + '.md', current.md, 'text/markdown');
            else downloadText(base + '.txt', current.text, 'text/plain');
        });
        update();
        fmt.focus();
    }

    // Test hook (Node only): expose the recipe functions without touching the page.
    if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
        module.exports = { buildRecipe: buildRecipe, renderMarkdown: renderMarkdown, renderText: renderText, renderHtml: renderHtml,
            readableFormula: readableFormula, calcCreationOrder: calcCreationOrder, cronText: cronText, findColumn: findColumn, entityMap: entityMap };
        return;
    }

    // ---------- Toolbar (shared with the import script) ----------

    function toolbar() {
        let bar = document.getElementById('csod-rs-toolbar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'csod-rs-toolbar';
            bar.setAttribute('role', 'toolbar');
            bar.setAttribute('aria-label', 'Report settings import and export');
            bar.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483000;display:flex;gap:8px;' +
                'font:13px/1.2 Segoe UI,Arial,sans-serif;';
            document.body.appendChild(bar);
        }
        return bar;
    }

    function makeButton(text, title) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.title = title;
        b.style.cssText = 'padding:7px 12px;border:1px solid #1048CA;border-radius:4px;background:#fff;color:#1048CA;' +
            'cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.2);font:inherit;';
        return b;
    }

    const exportBtn = makeButton('Export settings', 'Save this report\'s saved settings as a JSON file');
    exportBtn.id = 'csod-rs-export';
    exportBtn.addEventListener('click', function () { exportSettings(exportBtn); });

    const recipeBtn = makeButton('Export recipe', 'Write step-by-step instructions for building this report by hand, to share with another administrator');
    recipeBtn.id = 'csod-rs-recipe';
    recipeBtn.addEventListener('click', function () { exportRecipe(recipeBtn); });

    function refresh() {
        const id = currentReportId();
        exportBtn.style.display = id ? '' : 'none';
        recipeBtn.style.display = id ? '' : 'none';
        if (!recipeBtn.isConnected) toolbar().prepend(recipeBtn);
        if (!exportBtn.isConnected) toolbar().prepend(exportBtn);
    }

    W.addEventListener('hashchange', refresh);
    refresh();
})();
