// ==UserScript==
// @name         Cornerstone Reporting 2.0 - Import report settings
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.5.1
// @description  Adds an "Import settings" button to Reporting 2.0. It reads a JSON file made by the export script and either creates a new report from it or replaces the settings of the report open in the designer.
// @match        https://*.csod.com/Analytics/ReportBuilder/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works
 * ------------
 * The export file holds the raw report definition from
 *     GET  {reportingServiceCoreHost}metaapi/v1/report/{id}
 * This script turns it into the same save body the report builder sends
 * (its `toSaveDTO`), with every ID that belongs to the source report removed,
 * and then sends
 *     POST /report                    to create a new report, or
 *     PUT  /report                    to replace the open report's settings,
 *     POST /report/{id}/preferences   to copy viewer / snapshot (Excel) settings.
 * Then it opens the result in the designer.
 */
(function () {
    'use strict';

    const FORMAT = 'csod-reporting20-report-settings';
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : (typeof window !== 'undefined' ? window : {});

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

    // ---------- Mapping: exported report -> save body ----------

    function has(v) { return v !== null && v !== undefined; }

    /** Copy only the listed keys that are present. */
    function pick(obj, keys) {
        const out = {};
        keys.forEach(function (k) { if (obj && obj[k] !== undefined) out[k] = obj[k]; });
        return out;
    }

    /** Columns: same fields as the builder's column toSaveDTO (no reportDefinitionColumnId). */
    function mapColumn(c) {
        return {
            id: c.id,
            entityId: c.entityId,
            title: c.title ? c.title : null,
            isSummaryOnly: c.isSummaryOnly,
            aggregationTypeId: has(c.aggregationTypeId) ? c.aggregationTypeId : undefined,
            isAdditionalAggregation: has(c.isAdditionalAggregation) ? c.isAdditionalAggregation : undefined
        };
    }

    /** Sorting and summary items are keyed by columnId + entityId; any id on them is a row ID of the source report. */
    function mapColumnRef(item) {
        const out = Object.assign({}, item);
        delete out.column;
        delete out.reportId;
        delete out.reportDefinitionColumnId;
        if (has(out.columnId)) delete out.id;
        return out;
    }

    const FILTER_VALUE_KEYS = ['value', 'isDefault', 'isMin', 'isMax', 'isList', 'boolValue',
        'dynamicValueTypeId', 'datePartTypeId', 'dateDiff'];

    /** Filters: same fields as the builder's toDTOFilter, without the filter's own id (so new filters are created). */
    function mapFilter(f, index) {
        const col = f.column || {};
        const operatorId = has(f.operatorId) ? f.operatorId : (f.defaultOperator && f.defaultOperator.id);
        return {
            title: f.title,
            columnId: has(f.columnId) ? f.columnId : col.id,
            column: { id: has(col.id) ? col.id : f.columnId, entityId: col.entityId, columnDataTypeId: col.columnDataTypeId },
            operatorId: operatorId,
            defaultOperator: { id: f.defaultOperator && has(f.defaultOperator.id) ? f.defaultOperator.id : operatorId },
            isOr: !!f.isOr,
            isRequired: f.isRequired,
            isVisible: f.isVisible,
            isEditable: f.isEditable,
            isExceptionable: f.isExceptionable,
            isAvailable: f.isAvailable,
            hasDefaultValue: f.hasDefaultValue,
            useMinutePrecision: f.useMinutePrecision,
            canChangeOperator: f.canChangeOperator,
            openGroups: f.openGroups || 0,
            closeGroups: f.closeGroups || 0,
            order: has(f.order) ? f.order : index + 1,
            restrictedOperators: (f.restrictedOperators || []).map(function (o) { return { id: o.id }; }),
            restrictedDateSelect: f.restrictedDateSelect,
            values: (f.values || []).map(function (v) { return pick(v, FILTER_VALUE_KEYS); })
        };
    }

    /** Chart: same fields as the builder's chart toDTO. Returns undefined when there is no chart. */
    function mapChart(ch) {
        if (!ch || !(ch.chartDimensions && ch.chartDimensions.length) || !(ch.chartMeasures && ch.chartMeasures.length)) {
            return undefined;
        }
        return {
            title: ch.title,
            valueAxisTitle: ch.valueAxisTitle,
            chartTypeId: ch.chartTypeId,
            isLabelsEnabled: ch.isLabelsEnabled,
            isLegendEnabled: ch.isLegendEnabled,
            chartMeasures: ch.chartMeasures.map(function (m, i) {
                return { measureColumnId: m.measureColumnId, entityId: m.entityId, measureFunctionId: m.measureFunctionId, order: has(m.order) ? m.order : i + 1 };
            }),
            chartDimensions: ch.chartDimensions.map(function (d, i) {
                return { dimensionColumnId: d.dimensionColumnId, entityId: d.entityId, order: has(d.order) ? d.order : i + 1, datePartTypeId: has(d.datePartTypeId) ? d.datePartTypeId : null };
            })
        };
    }

    const DELIVERY_KEYS = ['format', 'isCompressed', 'isEnabled', 'timeZone', 'timeZoneId', 'recurrence',
        'deliveryCronExpression', 'deliveryStartDate', 'deliveryEndDate', 'deliveryTypeId', 'userIds',
        'isFileNameTimestamp24h', 'isActive', 'addTimestampToEmailedReport', 'outputProtectionMode'];

    /** Delivery: same fields as the builder's delivery toDTO. */
    function mapDelivery(d) {
        return d ? pick(d, DELIVERY_KEYS) : undefined;
    }

    function mapShares(shares) {
        return (shares || []).map(function (s) {
            const out = Object.assign({}, s);
            delete out.reportId;
            return out;
        });
    }

    // ---------- Calculated fields: match by name, remap IDs, drop what is missing ----------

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

    function calcColumnId(cf) { return has(cf.columnId) ? cf.columnId : cf.id; }
    function normName(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
    function normFormula(s) { return String(s || '').replace(/\s+/g, ''); }

    function filterColumnId(f) { return has(f.columnId) ? f.columnId : (f.column && f.column.id); }
    function filterEntityId(f) { return f.column && has(f.column.entityId) ? f.column.entityId : f.entityId; }
    function refColumnId(s) { return has(s.columnId) ? s.columnId : s.id; }

    /** Every [entityId].[columnId] reference in a stored formula. */
    function formulaRefs(formula) {
        const out = [];
        String(formula || '').replace(/\[(-?\d+)\]\.\[(-?\d+)\]/g, function (all, e, c) {
            out.push({ entityId: parseInt(e, 10), columnId: parseInt(c, 10) });
            return all;
        });
        return out;
    }

    /**
     * The fields about to be created whose formula contains the source portal's address
     * (for example a deep link built on https://source.csod.com/...). Only when importing into
     * another portal, because there the links would still lead back to the source portal.
     */
    function fieldsWithSourceAddress(fields, sourceHost, currentHost) {
        const host = String(sourceHost || '').trim().toLowerCase();
        if (!host || host === String(currentHost || '').trim().toLowerCase()) return [];
        return fields.filter(function (m) { return has(m.formula) && String(m.formula).toLowerCase().indexOf(host) >= 0; });
    }

    /** Point a formula's calculated-field references at new IDs (idMap: old column ID -> new). */
    function remapFormula(formula, idMap) {
        return String(formula || '').replace(/\[(-?\d+)\]\.\[(-?\d+)\]/g, function (all, e, c) {
            const id = parseInt(c, 10);
            return parseInt(e, 10) === CALC_ENTITY_ID && idMap.has(id) ? '[' + e + '].[' + idMap.get(id) + ']' : all;
        });
    }

    /** True when the field is used directly by the report (not only inside another field's formula). */
    function usedByReport(r) {
        const u = r.uses;
        return u.columns + u.filters + u.sorting + u.summary + u.chart > 0;
    }

    /**
     * Every calculated field the report uses, with its name and where it is used, plus the fields
     * their formulas refer to (uses.formulas, usedBy). The name comes from the exported definition,
     * or else from the column's default title.
     */
    function calculatedFieldRefs(report, definitions) {
        const refs = new Map();
        const defs = asList(definitions);
        function ref(id, title) {
            if (!refs.has(id)) {
                const def = defs.find(function (d) { return calcColumnId(d) === id; });
                refs.set(id, {
                    columnId: id,
                    name: def && def.name ? def.name : (title || 'Calculated field ' + id),
                    formula: def ? def.formula : undefined,
                    definition: def || null,
                    uses: { columns: 0, filters: 0, sorting: 0, summary: 0, chart: 0, formulas: 0 },
                    usedBy: []
                });
            }
            return refs.get(id);
        }
        (report.columns || []).forEach(function (c) {
            if (c.entityId === CALC_ENTITY_ID) ref(c.id, c.defaultTitle).uses.columns++;
        });
        (report.filters || []).forEach(function (f) {
            if (filterEntityId(f) === CALC_ENTITY_ID) ref(filterColumnId(f), f.column && f.column.defaultTitle).uses.filters++;
        });
        (report.sorting || []).forEach(function (s) { if (s.entityId === CALC_ENTITY_ID) ref(refColumnId(s)).uses.sorting++; });
        (report.summary || []).forEach(function (s) { if (s.entityId === CALC_ENTITY_ID) ref(refColumnId(s)).uses.summary++; });
        if (report.chart) {
            (report.chart.chartMeasures || []).forEach(function (m) { if (m.entityId === CALC_ENTITY_ID) ref(m.measureColumnId).uses.chart++; });
            (report.chart.chartDimensions || []).forEach(function (d) { if (d.entityId === CALC_ENTITY_ID) ref(d.dimensionColumnId).uses.chart++; });
        }
        // Fields referred to inside those fields' formulas (the list grows while it is walked).
        const list = Array.from(refs.values());
        for (let i = 0; i < list.length; i++) {
            formulaRefs(list[i].formula).forEach(function (fr) {
                if (fr.entityId !== CALC_ENTITY_ID || fr.columnId === list[i].columnId) return;
                const isNew = !refs.has(fr.columnId);
                const dep = ref(fr.columnId);
                dep.uses.formulas++;
                if (dep.usedBy.indexOf(list[i].name) < 0) dep.usedBy.push(list[i].name);
                if (isNew) list.push(dep);
            });
        }
        return list;
    }

    /**
     * Match each calculated field the report uses against the fields available here.
     * status: matched   same ID and same name
     *         remapped  found by name under another ID
     *         idClash   the ID belongs to a different field here, and no field has the name
     *         ambiguous more than one field here has the name
     *         missing   no field with the ID or the name
     * Only matched and remapped fields are kept (newColumnId set).
     */
    function matchCalculatedFields(refs, available) {
        const target = asList(available).map(function (cf) {
            return { columnId: calcColumnId(cf), name: cf.name, formula: cf.formula };
        });
        return refs.map(function (r) {
            const sameId = target.find(function (t) { return t.columnId === r.columnId; });
            const sameName = target.filter(function (t) { return normName(t.name) === normName(r.name); });
            let status, match = null;
            if (sameId && normName(sameId.name) === normName(r.name)) { status = 'matched'; match = sameId; }
            else if (sameName.length === 1) { status = 'remapped'; match = sameName[0]; }
            else if (sameName.length > 1) status = 'ambiguous';
            else status = sameId ? 'idClash' : 'missing';
            return Object.assign({}, r, {
                status: status,
                newColumnId: match ? match.columnId : null,
                clashName: status === 'idClash' ? sameId.name : null,
                formulaDiffers: !!(match && has(r.formula) && has(match.formula) && normFormula(r.formula) !== normFormula(match.formula))
            });
        });
    }

    /**
     * Which unmatched calculated fields can be created here, and in what order.
     * A field the report uses can be created when the file has its formula, its name is not
     * ambiguous here, and every calculated field its formula refers to is either found here or can
     * be created first. Returns { order: [match] (dependencies first), blocked: [{ match, reason }] }.
     * Each match in order gets customFieldRefs: how many custom fields (positive IDs, which differ
     * between portals) its formula uses.
     */
    function planCalculatedFieldCreation(matches) {
        const byId = new Map(matches.map(function (m) { return [m.columnId, m]; }));
        const state = new Map();     // columnId -> true (can be created) / false (blocked)
        const order = [], blocked = [];

        function fail(m, reason) { state.set(m.columnId, false); blocked.push({ match: m, reason: reason }); return false; }

        function visit(m, stack) {
            if (state.has(m.columnId)) return state.get(m.columnId);
            if (stack.indexOf(m.columnId) >= 0) return false;      // circular reference; the callers report it
            if (m.status === 'ambiguous') return fail(m, 'more than one field here has this name');
            if (!m.definition || !has(m.formula)) return fail(m, 'the file has no formula for it (export the report again with the current script)');
            const deps = formulaRefs(m.formula).filter(function (r) { return r.entityId === CALC_ENTITY_ID && r.columnId !== m.columnId; });
            for (let i = 0; i < deps.length; i++) {
                const dm = byId.get(deps[i].columnId);
                if (!dm) return fail(m, 'its formula uses calculated field ' + deps[i].columnId + ', which is not in the file');
                if (has(dm.newColumnId)) continue;
                if (!visit(dm, stack.concat(m.columnId))) return fail(m, 'it needs "' + dm.name + '", which cannot be created');
            }
            m.customFieldRefs = formulaRefs(m.formula).filter(function (r) { return r.entityId !== CALC_ENTITY_ID && r.columnId > 0; }).length;
            state.set(m.columnId, true);
            order.push(m);
            return true;
        }

        matches.forEach(function (m) { if (!has(m.newColumnId) && usedByReport(m)) visit(m, []); });
        return { order: order, blocked: blocked };
    }

    /** Matches as they will be once the planned fields exist (their old IDs stand in for the new ones). */
    function matchesWithPlanned(matches, plan) {
        return matches.map(function (m) {
            return plan.order.indexOf(m) >= 0 ? Object.assign({}, m, { newColumnId: m.columnId }) : m;
        });
    }

    /**
     * Create the planned fields, in order, through call(method, path, body). Each formula's
     * calculated-field references are pointed at the IDs used here. Sets newColumnId and
     * status 'created' on each match. Stops at the first failure, naming what was already created.
     */
    async function createCalculatedFields(plan, matches, makePublic, call) {
        const idMap = new Map();
        matches.forEach(function (m) { if (has(m.newColumnId)) idMap.set(m.columnId, m.newColumnId); });
        const created = [];
        for (let i = 0; i < plan.order.length; i++) {
            const m = plan.order[i], d = m.definition;
            const body = {
                name: d.name,
                description: d.description || '',
                formula: remapFormula(d.formula, idMap),
                outputTypeId: d.outputTypeId,
                decimalPoints: d.decimalPoints,
                isPublic: makePublic ? !!d.isPublic : false,
                showInUserTimeZone: !!d.showInUserTimeZone
            };
            let res;
            try {
                res = await call('POST', '/calculated-fields', body);
            } catch (e) {
                throw new Error('Could not create the calculated field "' + d.name + '": ' + e.message +
                    (created.length ? '\n\nAlready created: ' + created.join(', ') + '.' : '') + '\n\nNo report was saved.');
            }
            let colId = res && has(res.columnId) ? res.columnId : null;
            if (!has(colId)) {
                const found = asList(await call('GET', '/calculated-fields'))
                    .find(function (f) { return normName(f.name) === normName(d.name); });
                colId = found ? calcColumnId(found) : null;
            }
            if (!has(colId)) {
                throw new Error('The calculated field "' + d.name + '" was created, but its ID could not be found. No report was saved.');
            }
            idMap.set(m.columnId, colId);
            m.newColumnId = colId;
            m.status = 'created';
            created.push(d.name);
        }
        return created;
    }

    /**
     * The filters for which drop(filter, index) is false. A removed filter hands its group brackets
     * to its neighbours in the same list (regular or exception), so the AND/OR groups stay balanced.
     * Changes the filter objects it keeps: pass copies.
     */
    function removeFilters(filters, drop) {
        const kept = [];
        const pendingOpen = { false: 0, true: 0 };
        (filters || []).forEach(function (f, i) {
            const list = !!f.isExceptionable;
            if (drop(f, i)) {
                let open = (f.openGroups || 0) + pendingOpen[list], close = f.closeGroups || 0;
                const prev = kept.filter(function (k) { return !!k.isExceptionable === list; }).pop();
                const cancel = Math.min(open, close);   // a group that held only this filter
                open -= cancel; close -= cancel;
                if (prev) prev.closeGroups = (prev.closeGroups || 0) + close;
                pendingOpen[list] = open;
                return;
            }
            f.openGroups = (f.openGroups || 0) + pendingOpen[list];
            pendingOpen[list] = 0;
            kept.push(f);
        });
        return kept;
    }

    /**
     * Copy of the report with calculated field IDs remapped, and every column, filter, sort,
     * summary row and chart that uses an unmatched field removed.
     */
    function applyCalculatedFieldMatches(report, matches) {
        const remap = new Map(), drop = new Set();
        matches.forEach(function (m) { if (has(m.newColumnId)) remap.set(m.columnId, m.newColumnId); else drop.add(m.columnId); });
        const isDropped = function (id, entityId) { return entityId === CALC_ENTITY_ID && drop.has(id); };
        const fix = function (id, entityId) { return entityId === CALC_ENTITY_ID && remap.has(id) ? remap.get(id) : id; };
        const r = JSON.parse(JSON.stringify(report));

        r.columns = (r.columns || []).filter(function (c) { return !isDropped(c.id, c.entityId); })
            .map(function (c) { c.id = fix(c.id, c.entityId); return c; });

        r.filters = removeFilters(r.filters, function (f) { return isDropped(filterColumnId(f), filterEntityId(f)); })
            .map(function (f) {
                const ent = filterEntityId(f);
                if (has(f.columnId)) f.columnId = fix(f.columnId, ent);
                if (f.column && has(f.column.id)) f.column.id = fix(f.column.id, ent);
                return f;
            });

        ['sorting', 'summary'].forEach(function (key) {
            r[key] = (r[key] || []).filter(function (s) { return !isDropped(refColumnId(s), s.entityId); })
                .map(function (s) {
                    if (has(s.columnId)) s.columnId = fix(s.columnId, s.entityId); else s.id = fix(s.id, s.entityId);
                    return s;
                });
        });

        if (r.chart) {
            const ms = r.chart.chartMeasures || [], ds = r.chart.chartDimensions || [];
            if (ms.some(function (m) { return isDropped(m.measureColumnId, m.entityId); }) ||
                ds.some(function (d) { return isDropped(d.dimensionColumnId, d.entityId); })) {
                r.chart = null;
            } else {
                ms.forEach(function (m) { m.measureColumnId = fix(m.measureColumnId, m.entityId); });
                ds.forEach(function (d) { d.dimensionColumnId = fix(d.dimensionColumnId, d.entityId); });
            }
        }
        return r;
    }

    // ---------- Choosing items before import ----------

    /** Report-level options, with the values a new report gets in the builder. */
    const REPORT_OPTIONS = [
        { key: 'showDistinctRows', label: 'Show distinct rows only', def: true },
        { key: 'showEntityPrefix', label: 'Show field prefix in column headers', def: false },
        { key: 'hideReportHeader', label: 'Hide report header', def: false },
        { key: 'showFilterCriteria', label: 'Show filter criteria', def: false },
        { key: 'autoRun', label: 'Run the report when it opens', def: true },
        { key: 'isSummaryRowsOnly', label: 'Show summary rows only', def: false },
        { key: 'mergeSummaryCells', label: 'Merge summary cells', def: true },
        { key: 'includeGrandSummary', label: 'Include grand summary', def: false },
        { key: 'includeExceptionResults', label: 'Include exception results', def: false },
        { key: 'useOwnerConstraints', label: 'Use owner constraints', def: false },
        { key: 'publishToDashboards', label: 'Publish to dashboards', def: false },
        { key: 'legacyHierarchy', label: 'Legacy hierarchy', def: false },
        { key: 'queryOptions', label: 'Query options', def: '' }
    ];

    function columnKey(id, entityId) { return entityId + '_' + id; }

    /** Entity titles by ID, sub-entities included ("Training", "Source", "ILT"...). */
    function entityTitles(report) {
        const map = {};
        (function walk(list) {
            (list || []).forEach(function (e) { map[e.id] = e.title; walk(e.subEntities); });
        })(report.entities);
        return map;
    }

    function columnName(c) {
        if (!c) return null;
        return c.title && c.title !== c.defaultTitle ? c.title + ' (' + (c.defaultTitle || c.name) + ')' : (c.defaultTitle || c.title || c.name);
    }

    function optionValueText(v) {
        if (v === true) return 'Yes';
        if (v === false) return 'No';
        return v === '' || !has(v) ? '(none)' : String(v);
    }

    /**
     * Everything that can be ticked or unticked, in display order:
     * { section, index, label, detail, needs: [column keys] } (index is the item's position in its source array).
     */
    function selectableItems(report) {
        const entities = entityTitles(report);
        const byKey = {};
        (report.columns || []).forEach(function (c) { byKey[columnKey(c.id, c.entityId)] = c; });
        const nameOf = function (id, entityId) {
            const c = byKey[columnKey(id, entityId)];
            return c ? columnName(c) : 'Column ' + id;
        };
        const items = [];

        (report.columns || []).forEach(function (c, i) {
            items.push({ section: 'columns', index: i, label: columnName(c) || 'Column ' + c.id, detail: entities[c.entityId] || null, needs: [] });
        });

        (report.filters || []).forEach(function (f, i) {
            const col = f.column || {};
            const values = (f.values || []).filter(function (v) { return v.isDefault !== false; });
            const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            let valueText;
            if (!values.length) valueText = '(no default value)';
            else if (values.some(function (v) { return guid.test(String(v.value)); })) valueText = values.length + ' selected';
            else {
                valueText = values.map(function (v) { return has(v.value) ? v.value : (has(v.dateDiff) ? v.dateDiff : '?'); }).join(', ');
                if (valueText.length > 60) valueText = valueText.slice(0, 57) + '...';
            }
            items.push({
                section: f.isExceptionable ? 'exceptionFilters' : 'filters', index: i,
                label: (f.title || columnName(col) || 'Filter ' + (i + 1)) + ' ' + (f.defaultOperator && f.defaultOperator.title || '') + ' ' + valueText,
                detail: entities[col.entityId] || null, needs: []
            });
        });

        (report.sorting || []).forEach(function (s, i) {
            items.push({ section: 'sorting', index: i, label: nameOf(refColumnId(s), s.entityId) + (s.isDescending ? ', descending' : ', ascending'),
                needs: [columnKey(refColumnId(s), s.entityId)] });
        });
        (report.summary || []).forEach(function (s, i) {
            items.push({ section: 'summary', index: i, label: nameOf(refColumnId(s), s.entityId),
                needs: [columnKey(refColumnId(s), s.entityId)] });
        });

        const ch = report.chart;
        if (ch && (ch.chartMeasures || []).length && (ch.chartDimensions || []).length) {
            const needs = ch.chartMeasures.map(function (m) { return columnKey(m.measureColumnId, m.entityId); })
                .concat(ch.chartDimensions.map(function (d) { return columnKey(d.dimensionColumnId, d.entityId); }));
            items.push({ section: 'chart', index: 0, label: ch.title || 'Chart',
                detail: ch.chartDimensions.map(function (d) { return nameOf(d.dimensionColumnId, d.entityId); }).join(' by '), needs: needs });
        }

        if (report.description) {
            items.push({ section: 'other', index: 'description', label: 'Description', detail: report.description.slice(0, 80), needs: [] });
        }
        REPORT_OPTIONS.forEach(function (o) {
            if (report[o.key] !== undefined) {
                items.push({ section: 'other', index: o.key, label: o.label + ': ' + optionValueText(report[o.key]), needs: [] });
            }
        });
        return items;
    }

    /**
     * Copy of the report with only the chosen items.
     * sel: { columns: [bool], filters: [bool] (regular and exception, by position in report.filters),
     *        sorting: [bool], summary: [bool], chart: bool, other: { description: bool, <optionKey>: bool } }
     * A missing entry counts as chosen. An option or description that is not chosen keeps the value of
     * `base` (the report being replaced), or the builder's default for a new report.
     * Sorts, summary rows and the chart that need a column that is not chosen are left out too.
     */
    function applySelection(report, sel, base) {
        const r = JSON.parse(JSON.stringify(report));
        const chosen = function (list, i) { return !list || list[i] !== false; };
        const other = sel.other || {};

        r.columns = (r.columns || []).filter(function (c, i) { return chosen(sel.columns, i); });
        const colKeys = new Set(r.columns.map(function (c) { return columnKey(c.id, c.entityId); }));
        const hasColumn = function (id, entityId) { return colKeys.has(columnKey(id, entityId)); };

        r.filters = removeFilters(r.filters, function (f, i) { return !chosen(sel.filters, i); });
        ['sorting', 'summary'].forEach(function (key) {
            r[key] = (r[key] || []).filter(function (s, i) {
                return chosen(sel[key], i) && hasColumn(refColumnId(s), s.entityId);
            });
        });
        if (r.chart && (sel.chart === false ||
            (r.chart.chartMeasures || []).some(function (m) { return !hasColumn(m.measureColumnId, m.entityId); }) ||
            (r.chart.chartDimensions || []).some(function (d) { return !hasColumn(d.dimensionColumnId, d.entityId); }))) {
            r.chart = null;
        }

        if (other.description === false) r.description = base ? base.description : '';
        REPORT_OPTIONS.forEach(function (o) {
            if (other[o.key] === false) r[o.key] = base && base[o.key] !== undefined ? base[o.key] : o.def;
        });
        return r;
    }

    /**
     * Build the save body.
     * @param {object} src     the exported `report` object
     * @param {object} opts    { title, includeSharing, includeDelivery }
     * @param {object|null} target  the current definition of the report to replace, or null to create a new one
     */
    function buildSaveBody(src, opts, target) {
        const filters = (src.filters || []).map(mapFilter);
        // Like the builder's filter toDTO: the first filter of the regular list and the first of the
        // exception list carry no isOr at all (the server rejects even isOr: false there).
        // Each list is also numbered from 1, so removed filters leave no gaps.
        [false, true].forEach(function (exc) {
            const list = filters.filter(function (f) { return !!f.isExceptionable === exc; });
            list.forEach(function (f, i) { f.order = i + 1; });
            if (list.length) delete list[0].isOr;
        });
        return {
            id: target ? target.id : 0,
            createUser: target ? target.createUser : 0,
            folderId: target ? target.folderId : null,
            joinMapId: src.joinMapId,
            title: opts.title || src.title,
            description: src.description,
            showDistinctRows: src.showDistinctRows,
            showEntityPrefix: src.showEntityPrefix,
            useOwnerConstraints: src.useOwnerConstraints,
            includeExceptionResults: src.includeExceptionResults,
            queryOptions: src.queryOptions,
            publishToDashboards: src.publishToDashboards,
            isSummaryRowsOnly: src.isSummaryRowsOnly,
            mergeSummaryCells: src.mergeSummaryCells,
            includeGrandSummary: src.includeGrandSummary,
            legacyHierarchy: src.legacyHierarchy,
            columns: (src.columns || []).map(mapColumn),
            filters: filters,
            sorting: (src.sorting || []).map(mapColumnRef),
            summary: (src.summary || []).map(mapColumnRef),
            shares: opts.includeSharing ? mapShares(src.shares) : (target ? (target.shares || []) : []),
            deliverySchedule: opts.includeDelivery ? mapDelivery(src.deliverySchedule)
                : (target ? mapDelivery(target.deliverySchedule) : undefined),
            chart: mapChart(src.chart),
            currencyType: src.currencyType,
            currencyId: src.currencyId,
            canManage: true,
            canView: true,
            hideReportHeader: src.hideReportHeader,
            showFilterCriteria: src.showFilterCriteria,
            autoRun: src.autoRun,
            modifyDate: target ? target.modifyDate : undefined
        };
    }

    /**
     * The preferences endpoint wraps the settings: {id, userId, reportId, preferences: "<JSON text>"}.
     * Returns the settings object from the wrapper (or from an already-unwrapped object); {} if none.
     */
    function unwrapPreferences(p) {
        if (!p || typeof p !== 'object') return {};
        if ('preferences' in p) {
            const inner = p.preferences;
            if (typeof inner === 'string') {
                try { const o = JSON.parse(inner); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
            }
            return inner && typeof inner === 'object' ? inner : {};
        }
        // An unwrapped settings object (no wrapper keys).
        const out = Object.assign({}, p);
        delete out.id; delete out.userId; delete out.reportId;
        return out;
    }

    /**
     * Copy viewer / snapshot preferences, except the parts tied to the source report's filter and sort state.
     * Returns the request body the report builder sends: {reportId, preferences: "<JSON text>"}.
     */
    function mergePreferences(targetPrefs, srcPrefs, reportId) {
        const out = unwrapPreferences(targetPrefs);
        const src = unwrapPreferences(srcPrefs);
        Object.keys(src).forEach(function (k) {
            if (k === 'filters' || k === 'sorting' || k === 'lastChanged') return;
            const v = src[k];
            out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object')
                ? Object.assign({}, out[k], v) : v;
        });
        out.lastChanged = Date.now();
        return { reportId: reportId, preferences: JSON.stringify(out) };
    }

    function validateFile(file) {
        if (!file || file.format !== FORMAT || !file.report) {
            throw new Error('This is not a report settings file made by the export script.');
        }
        if (!Array.isArray(file.report.columns)) throw new Error('The file has no column list.');
        return file;
    }

    // Test hook (Node only): expose the mapping functions without touching the page.
    if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
        module.exports = {
            buildSaveBody: buildSaveBody, mergePreferences: mergePreferences, unwrapPreferences: unwrapPreferences,
            validateFile: validateFile, errorText: errorText,
            calculatedFieldRefs: calculatedFieldRefs, matchCalculatedFields: matchCalculatedFields,
            applyCalculatedFieldMatches: applyCalculatedFieldMatches,
            selectableItems: selectableItems, applySelection: applySelection,
            planCalculatedFieldCreation: planCalculatedFieldCreation, matchesWithPlanned: matchesWithPlanned,
            createCalculatedFields: createCalculatedFields, remapFormula: remapFormula,
            fieldsWithSourceAddress: fieldsWithSourceAddress
        };
        return;
    }

    // ---------- Page helpers ----------

    /** ID of the saved report open in the designer, or null. */
    function designerReportId() {
        const m = W.location.hash.match(/^#\/designer\/(\d+)/);
        const id = m ? parseInt(m[1], 10) : 0;
        return id > 0 ? id : null;
    }

    function openInDesigner(id) {
        W.location.hash = '#/designer/' + id;
        W.location.reload();
    }

    function readFile(file) {
        return new Promise(function (resolve, reject) {
            const r = new FileReader();
            r.onload = function () {
                try { resolve(JSON.parse(r.result)); } catch (e) { reject(new Error('The file is not valid JSON.')); }
            };
            r.onerror = function () { reject(new Error('Could not read the file.')); };
            r.readAsText(file);
        });
    }

    // ---------- Dialog ----------

    function el(tag, attrs, children) {
        const e = document.createElement(tag);
        Object.keys(attrs || {}).forEach(function (k) {
            if (k === 'style') e.style.cssText = attrs[k];
            else if (k === 'text') e.textContent = attrs[k];
            else if (k in e) e[k] = attrs[k];
            else e.setAttribute(k, attrs[k]);
        });
        (children || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
        return e;
    }

    function checkbox(id, label, checked, note) {
        const box = el('input', { type: 'checkbox', id: id, checked: checked });
        return {
            input: box,
            row: el('div', { style: 'margin:6px 0;' }, [
                box, ' ', el('label', { htmlFor: id, text: label }),
                note ? el('div', { text: note, style: 'margin-left:22px;color:#555;font-size:12px;' }) : null
            ])
        };
    }

    function describeUses(u) {
        const parts = [];
        if (u.columns) parts.push(u.columns + ' column' + (u.columns === 1 ? '' : 's'));
        if (u.filters) parts.push(u.filters + ' filter' + (u.filters === 1 ? '' : 's'));
        if (u.sorting) parts.push('sorting');
        if (u.summary) parts.push('summary');
        if (u.chart) parts.push('the chart');
        if (u.formulas) parts.push('the formula of ' + (u.usedByNames || []).map(function (n) { return '"' + n + '"'; }).join(', '));
        return parts.join(', ');
    }

    /**
     * The "Calculated fields" part of the dialog.
     * Returns {
     *   section,
     *   needsConfirm()  the unticked "import without" checkbox when fields would still be left out, else null
     *   willCreate()    true when the missing fields are to be created
     *   makePublic()    true when created fields should be public like in the source
     *   onChange(fn)    called when the create choice changes
     * }
     */
    function calculatedFieldsSection(calc) {
        const none = { section: null, needsConfirm: function () { return null; }, willCreate: function () { return false; },
            makePublic: function () { return false; }, onChange: function () {} };
        if (!calc) return none;
        const box = 'border:1px solid #ddd;padding:6px 10px;margin:0 0 10px;';
        if (calc.error) {
            return Object.assign({}, none, {
                section: el('fieldset', { style: box }, [
                    el('legend', { text: 'Calculated fields' }),
                    el('div', { style: 'color:#8a5300;', text: 'Could not check the calculated fields available here (' + calc.error +
                        '). Their IDs will be used as they are, so check them in the designer after the import.' })
                ])
            });
        }

        const plan = calc.plan;
        const creatable = plan.order;
        const sourceAddress = calc.sourceAddressFields || [];
        const addressWarning = sourceAddress.length ? el('div', {
            style: 'background:#fff4e5;border:1px solid #f0b45a;padding:6px 8px;margin:6px 0;',
            text: 'The formula' + (sourceAddress.length === 1 ? ' of ' : 's of ') +
                sourceAddress.map(function (m) { return '"' + m.name + '"'; }).join(', ') + ' contain' + (sourceAddress.length === 1 ? 's' : '') +
                ' the source portal address, ' + calc.sourceHost + '. If you create ' + (sourceAddress.length === 1 ? 'it' : 'them') +
                ', links built from ' + (sourceAddress.length === 1 ? 'it' : 'them') + ' will lead to that portal, not this one (' +
                W.location.host + '). Edit the formula' + (sourceAddress.length === 1 ? '' : 's') + ' in Reporting 2.0 after the import.'
        }) : null;
        const blockedReason = new Map(plan.blocked.map(function (b) { return [b.match, b.reason]; }));
        const listeners = [];

        // Create option (only when something can be created).
        let createBox = null, publicBox = null;
        if (creatable.length) {
            const names = creatable.map(function (m) { return m.name; }).join(', ');
            const custom = creatable.filter(function (m) { return m.customFieldRefs; });
            createBox = checkbox('csod-rs-calc-create', 'Create ' + (creatable.length === 1 ? 'the missing field' : 'the ' + creatable.length +
                ' missing fields') + ' here from the formulas in the file', false,
                names + '.' + (custom.length ? ' Formulas that use custom fields (' + custom.map(function (m) { return m.name; }).join(', ') +
                    ') only work if those custom fields have the same IDs here.' : '') +
                ' If Cornerstone rejects a formula, nothing is saved.');
            if (creatable.some(function (m) { return m.definition && m.definition.isPublic; })) {
                publicBox = checkbox('csod-rs-calc-public', 'Make them public, as they are in the source portal', false,
                    'Otherwise only you can use them. Public fields appear in everyone\'s field list.');
                publicBox.row.style.marginLeft = '22px';
                publicBox.input.disabled = true;
            }
        }
        const willCreate = function () { return !!(createBox && createBox.input.checked); };

        // A field is listed when the report uses it, or when creating a field would need it.
        const shown = calc.matches.filter(function (m) {
            return usedByReport(m) || creatable.indexOf(m) >= 0 || blockedReason.has(m);
        });
        const lines = shown.map(function (m) {
            const text = el('span', {});
            const li = el('li', { style: 'margin:3px 0;' }, [
                el('strong', { text: m.name }), ' (' + describeUses(Object.assign({ usedByNames: m.usedBy }, m.uses)) + '): ', text
            ]);
            return { m: m, li: li, text: text };
        });

        function render() {
            const creating = willCreate();
            lines.forEach(function (line) {
                const m = line.m;
                let t, color = '#222';
                if (m.status === 'matched') t = 'Found.';
                else if (m.status === 'remapped') t = 'Found by name under another ID (' + m.columnId + ' becomes ' + m.newColumnId + ').';
                else if (creatable.indexOf(m) >= 0) {
                    const why = m.status === 'idClash' ? 'Not found (its ID belongs to "' + m.clashName + '" here). ' : 'Not found. ';
                    if (creating) { t = why + 'It will be created.'; color = '#1b5e20'; }
                    else { t = why + 'It can be created (tick below), or it will be left out.'; color = '#b00020'; }
                } else {
                    color = '#b00020';
                    t = m.status === 'ambiguous' ? 'More than one field here has this name.'
                        : m.status === 'idClash' ? 'Not found. Its ID belongs to a different field here ("' + m.clashName + '").' : 'Not found.';
                    if (blockedReason.has(m)) t += ' It cannot be created: ' + blockedReason.get(m) + '.';
                    t += usedByReport(m) ? ' It will be left out.' : '';
                }
                if (m.formulaDiffers) t += ' Its formula here is different from the one in the file.';
                if (sourceAddress.indexOf(m) >= 0) t += ' Its formula contains the source portal address (' + calc.sourceHost + ').';
                line.text.textContent = t;
                line.li.style.color = color;
            });
            const leftOut = calc.matches.filter(function (m) {
                return usedByReport(m) && !has(m.newColumnId) && !(creating && creatable.indexOf(m) >= 0);
            });
            confirmBox.row.style.display = leftOut.length ? '' : 'none';
            confirmLabel.textContent = 'Import without ' + (leftOut.length === 1 ? 'this field' : 'these ' + leftOut.length + ' fields') +
                ' and the columns, filters, sorts and chart that use ' + (leftOut.length === 1 ? 'it' : 'them');
            confirmBox.needed = leftOut.length > 0;
            if (publicBox) { publicBox.input.disabled = !creating; if (!creating) publicBox.input.checked = false; }
        }

        const confirmBox = checkbox('csod-rs-calc-ok', '', false);
        const confirmLabel = confirmBox.row.querySelector('label');
        if (createBox) createBox.input.addEventListener('change', function () { render(); listeners.forEach(function (fn) { fn(); }); });
        render();

        const noFormulas = !calc.hasDefinitions;
        return {
            section: el('fieldset', { style: box }, [
                el('legend', { text: 'Calculated fields' }),
                el('ul', { style: 'margin:2px 0;padding-left:18px;' }, lines.map(function (l) { return l.li; })),
                noFormulas ? el('div', { style: 'color:#555;font-size:12px;', text: 'This file was made by an older export, so ' +
                    'fields were matched by name only and cannot be created. Export again with the current script to compare and create them.' }) : null,
                createBox ? createBox.row : null,
                addressWarning,
                publicBox ? publicBox.row : null,
                confirmBox.row
            ]),
            needsConfirm: function () { return confirmBox.needed && !confirmBox.input.checked ? confirmBox.input : null; },
            willCreate: willCreate,
            makePublic: function () { return !!(publicBox && publicBox.input.checked); },
            onChange: function (fn) { listeners.push(fn); }
        };
    }

    const SECTION_TITLES = {
        columns: 'Columns', filters: 'Filters', exceptionFilters: 'Exception filters', sorting: 'Sorting',
        summary: 'Summary (grouping)', chart: 'Chart', other: 'Description and report options'
    };

    /**
     * Step 2: a checkbox for every item in the report.
     * Returns { element, getSelection() }. Sorts, summary rows and the chart are greyed out while a
     * column they need is unticked.
     */
    function selectionStep(source, buttons) {
        const items = selectableItems(source);
        const columnBoxes = {};      // column key -> checkbox
        const counter = el('span', { style: 'color:#555;' });
        const smallBtn = 'border:none;background:none;color:#1048CA;cursor:pointer;padding:0 4px;font:inherit;text-decoration:underline;';

        items.forEach(function (it, n) {
            it.input = el('input', { type: 'checkbox', id: 'csod-rs-item-' + n, checked: true });
            it.userChoice = true;
            it.note = el('span', { style: 'color:#8a5300;font-size:12px;' });
            if (it.section === 'columns') {
                const c = source.columns[it.index];
                columnBoxes[columnKey(c.id, c.entityId)] = { input: it.input, name: it.label };
            }
        });

        function refresh() {
            items.forEach(function (it) {
                if (!it.needs.length) return;
                const missing = it.needs.filter(function (k) { return columnBoxes[k] && !columnBoxes[k].input.checked; });
                it.input.disabled = missing.length > 0;
                it.input.checked = missing.length ? false : it.userChoice;
                it.note.textContent = missing.length ? ' needs the column ' + missing.map(function (k) { return columnBoxes[k].name; }).join(', ') : '';
            });
            const on = items.filter(function (it) { return it.input.checked; }).length;
            counter.textContent = on + ' of ' + items.length + ' items selected';
        }

        const sections = Object.keys(SECTION_TITLES).map(function (section) {
            const list = items.filter(function (it) { return it.section === section; });
            if (!list.length) return null;
            const setAll = function (value) {
                list.forEach(function (it) { if (!it.input.disabled) { it.input.checked = value; it.userChoice = value; } });
                refresh();
            };
            return el('fieldset', { style: 'border:1px solid #ddd;padding:4px 10px 6px;margin:0 0 8px;' }, [
                el('legend', {}, [
                    el('strong', { text: SECTION_TITLES[section] + ' (' + list.length + ')' }), ' ',
                    el('button', { type: 'button', text: 'All', style: smallBtn, onclick: function () { setAll(true); } }),
                    el('button', { type: 'button', text: 'None', style: smallBtn, onclick: function () { setAll(false); } })
                ]),
                el('div', {}, list.map(function (it) {
                    it.input.addEventListener('change', function () { it.userChoice = it.input.checked; refresh(); });
                    return el('div', { style: 'margin:2px 0;' }, [
                        it.input, ' ',
                        el('label', { htmlFor: it.input.id, text: it.label }),
                        it.detail ? el('span', { text: '  ' + it.detail, style: 'color:#777;font-size:12px;' }) : null,
                        it.note
                    ]);
                }))
            ]);
        });

        refresh();

        const element = el('div', {
            role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'csod-rs-heading2',
            style: 'background:#fff;color:#222;max-width:680px;width:94%;max-height:92vh;overflow:auto;box-sizing:border-box;' +
                'padding:18px 20px;border-radius:6px;' +
                'box-shadow:0 8px 30px rgba(0,0,0,.35);font:13px/1.4 Segoe UI,Arial,sans-serif;'
        }, [
            el('h2', { id: 'csod-rs-heading2', text: 'Choose what to import', style: 'margin:0 0 4px;font-size:17px;' }),
            el('div', { style: 'margin-bottom:10px;' }, [
                'Untick anything you do not want. Unticked report options keep the current value (or the default for a new report). ', counter
            ]),
            el('div', { style: 'max-height:60vh;overflow:auto;padding-right:4px;' }, sections),
            el('div', { style: 'display:flex;justify-content:space-between;gap:8px;margin-top:14px;' }, [
                buttons.back,
                el('div', { style: 'display:flex;gap:8px;' }, [buttons.cancel, buttons.ok])
            ])
        ]);

        function getSelection() {
            const sel = { columns: [], filters: [], sorting: [], summary: [], chart: true, other: {} };
            items.forEach(function (it) {
                const on = it.input.checked;
                if (it.section === 'chart') sel.chart = on;
                else if (it.section === 'other') sel.other[it.index] = on;
                else sel[it.section === 'exceptionFilters' ? 'filters' : it.section][it.index] = on;
            });
            return sel;
        }

        return { element: element, getSelection: getSelection };
    }

    function count(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

    /** sourceFor(willCreate) gives the report as it will be imported, with or without the created fields. */
    function showDialog(file, calc, sourceFor) {
        return new Promise(function (resolve) {
            const r = file.report;
            const s = file.summary || {};
            const openId = designerReportId();
            const deliveryOn = !!(r.deliverySchedule && r.deliverySchedule.isEnabled);
            const sharesCount = (r.shares || []).length;
            const otherPortal = file.source && file.source.portal && file.source.portal !== W.location.host;

            const titleInput = el('input', { type: 'text', id: 'csod-rs-title', value: r.title || '', maxLength: 200,
                style: 'width:100%;box-sizing:border-box;padding:5px;margin-top:4px;' });

            const modeNew = el('input', { type: 'radio', name: 'csod-rs-mode', id: 'csod-rs-mode-new', checked: true });
            const modeReplace = el('input', { type: 'radio', name: 'csod-rs-mode', id: 'csod-rs-mode-replace', disabled: !openId });

            const share = checkbox('csod-rs-share', 'Copy sharing (' + sharesCount + ' share' + (sharesCount === 1 ? '' : 's') + ')', true);
            const delivery = checkbox('csod-rs-delivery', 'Copy delivery schedule' + (deliveryOn ? '' : ' (none set)'), false,
                deliveryOn ? 'Off by default: the copy would email the same people on the same schedule.' : null);
            delivery.input.disabled = !deliveryOn;
            const prefs = checkbox('csod-rs-prefs', 'Copy viewer and snapshot (Excel) settings', !!file.preferences);
            prefs.input.disabled = !file.preferences;

            const calcUi = calculatedFieldsSection(calc);

            // Optional step 2. The choice is remembered in this browser.
            let remembered = false;
            try { remembered = W.localStorage.getItem('csod-rs-configure') === '1'; } catch (e) { /* storage blocked */ }
            const configure = checkbox('csod-rs-configure', 'Choose items before importing', remembered,
                'Shows every column, filter, sort and option with a checkbox before anything is saved.');

            const primary = 'padding:6px 14px;background:#1048CA;color:#fff;border:1px solid #1048CA;border-radius:3px;';
            const cancel = el('button', { type: 'button', text: 'Cancel', style: 'padding:6px 14px;' });
            const ok = el('button', { type: 'button', text: remembered ? 'Next' : 'Import', style: primary });
            configure.input.addEventListener('change', function () {
                ok.textContent = configure.input.checked ? 'Next' : 'Import';
                try { W.localStorage.setItem('csod-rs-configure', configure.input.checked ? '1' : '0'); } catch (e) { /* ignore */ }
            });

            const dialog = el('div', {
                role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'csod-rs-heading',
                style: 'background:#fff;color:#222;max-width:520px;width:92%;max-height:92vh;overflow:auto;box-sizing:border-box;' +
                    'padding:18px 20px;border-radius:6px;' +
                    'box-shadow:0 8px 30px rgba(0,0,0,.35);font:13px/1.4 Segoe UI,Arial,sans-serif;'
            }, [
                el('h2', { id: 'csod-rs-heading', text: 'Import report settings', style: 'margin:0 0 10px;font-size:17px;' }),
                el('div', { style: 'color:#444;margin-bottom:10px;' }, [
                    'From "' + (file.source && file.source.title || r.title) + '" (report ' + (file.source && file.source.reportId) +
                    ', ' + (file.source && file.source.portal) + '), exported ' + (file.exportedAt || '').slice(0, 10) + '.',
                    el('br'),
                    [count(s.columns || r.columns.length, 'column'), count(s.filters || 0, 'filter'),
                        count(s.exceptionFilters || 0, 'exception filter'), count(s.sorting || 0, 'sort')].join(', ') +
                    (s.hasChart ? ', a chart' : '') + '.'
                ]),
                otherPortal ? el('div', {
                    text: 'This file comes from another portal (' + file.source.portal + '). Custom fields and the people, ' +
                        'OUs and trainings named in filters and shares may not exist here.',
                    style: 'background:#fff4e5;border:1px solid #f0b45a;padding:6px 8px;margin-bottom:10px;'
                }) : null,
                calcUi.section,
                el('fieldset', { style: 'border:1px solid #ddd;padding:6px 10px;margin:0 0 10px;' }, [
                    el('legend', { text: 'Apply to' }),
                    el('div', { style: 'margin:4px 0;' }, [modeNew, ' ', el('label', { htmlFor: 'csod-rs-mode-new', text: 'A new report (saved to My Reports)' })]),
                    el('div', { style: 'margin:4px 0;' }, [modeReplace, ' ', el('label', {
                        htmlFor: 'csod-rs-mode-replace',
                        text: openId ? 'The report open now (report ' + openId + '): replace all its settings'
                            : 'The report open now (open a saved report in the designer to use this)'
                    })])
                ]),
                el('label', { htmlFor: 'csod-rs-title', text: 'Report title' }),
                titleInput,
                el('div', { style: 'margin-top:8px;' }, [share.row, delivery.row, prefs.row]),
                el('div', { style: 'margin-top:8px;padding-top:6px;border-top:1px solid #eee;' }, [configure.row]),
                el('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:14px;' }, [cancel, ok])
            ]);

            const overlay = el('div', {
                style: 'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:2147483001;display:flex;align-items:center;justify-content:center;'
            }, [dialog]);

            function close(result) {
                overlay.remove();
                document.removeEventListener('keydown', onKey, true);
                resolve(result);
            }
            function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(null); } }

            /** Last step for both paths: confirm a replace, then hand the choices back. */
            function finish(selection) {
                const replace = modeReplace.checked;
                if (replace && !confirm('Replace ' + (selection ? 'the chosen settings' : 'every setting') + ' of report ' + openId +
                    ' with the imported settings?\n\nUnsaved changes in the designer will be lost. This cannot be undone.')) return;
                close({
                    targetId: replace ? openId : null,
                    title: titleInput.value.trim(),
                    includeSharing: share.input.checked,
                    includeDelivery: delivery.input.checked,
                    includePreferences: prefs.input.checked,
                    selection: selection,
                    createFields: calcUi.willCreate(),
                    publicFields: calcUi.makePublic()
                });
            }

            // Step 2, built once so going Back and Next again keeps the ticks. It is rebuilt when the
            // choice to create calculated fields changes, because that changes which items exist.
            let step2 = null;
            calcUi.onChange(function () { step2 = null; });
            function showStep2() {
                if (!step2) {
                    const source = sourceFor(calcUi.willCreate());
                    const back = el('button', { type: 'button', text: 'Back', style: 'padding:6px 14px;' });
                    const cancel2 = el('button', { type: 'button', text: 'Cancel', style: 'padding:6px 14px;' });
                    const import2 = el('button', { type: 'button', text: 'Import', style: primary });
                    step2 = selectionStep(source, { back: back, cancel: cancel2, ok: import2 });
                    back.addEventListener('click', function () { overlay.replaceChildren(dialog); ok.focus(); });
                    cancel2.addEventListener('click', function () { close(null); });
                    import2.addEventListener('click', function () {
                        const sel = step2.getSelection();
                        if (!sel.columns.some(function (on) { return on; })) { alert('Choose at least one column.'); return; }
                        finish(sel);
                    });
                }
                overlay.replaceChildren(step2.element);
                step2.element.querySelector('input').focus();
            }

            cancel.addEventListener('click', function () { close(null); });
            ok.addEventListener('click', function () {
                const title = titleInput.value.trim();
                if (!title) { alert('Enter a report title.'); titleInput.focus(); return; }
                const unconfirmed = calcUi.needsConfirm();
                if (unconfirmed) {
                    alert('Some calculated fields are not available here. Tick the box under "Calculated fields" to import without them' +
                        (calcUi.willCreate() ? '' : ' (or create them, where that is offered)') + ', or cancel.');
                    unconfirmed.focus();
                    return;
                }
                if (configure.input.checked) showStep2();
                else finish(null);
            });
            document.addEventListener('keydown', onKey, true);
            document.body.appendChild(overlay);
            titleInput.focus();
        });
    }

    // ---------- Import ----------

    async function importSettings(button, fileObj) {
        const label = button.textContent;
        let createdNote = '';   // set once calculated fields have been created, so a later failure can say so
        try {
            const file = validateFile(await readFile(fileObj));

            // Check the calculated fields the report uses against the ones available here.
            let calc = null;
            const refs = calculatedFieldRefs(file.report, file.calculatedFields);
            if (refs.length) {
                try {
                    const matches = matchCalculatedFields(refs, await api('GET', '/calculated-fields'));
                    const plan = planCalculatedFieldCreation(matches);
                    const sourceHost = file.source && file.source.portal;
                    calc = {
                        matches: matches,
                        plan: plan,
                        hasDefinitions: asList(file.calculatedFields).length > 0,
                        sourceHost: sourceHost,
                        sourceAddressFields: fieldsWithSourceAddress(plan.order, sourceHost, W.location.host)
                    };
                } catch (e) {
                    console.warn('[report settings import] Could not read calculated fields:', e);
                    calc = { error: e.message };
                }
            }

            const sourceFor = function (willCreate) {
                if (!calc || !calc.matches) return file.report;
                return applyCalculatedFieldMatches(file.report, willCreate ? matchesWithPlanned(calc.matches, calc.plan) : calc.matches);
            };

            const opts = await showDialog(file, calc, sourceFor);
            if (!opts) return;
            if (!sourceFor(opts.createFields).columns.length) {
                throw new Error('No columns are left after leaving out the missing calculated fields. Nothing was saved.');
            }

            button.disabled = true;
            button.textContent = 'Importing...';

            const target = opts.targetId ? await api('GET', '/report/' + opts.targetId) : null;

            // Create the missing calculated fields first, so the report can use their new IDs.
            if (opts.createFields && calc && calc.plan && calc.plan.order.length) {
                const created = await createCalculatedFields(calc.plan, calc.matches, opts.publicFields, api);
                createdNote = '\n\nCreated calculated field' + (created.length === 1 ? '' : 's') + ': ' + created.join(', ') + '.';
                if (calc.sourceAddressFields.length) {
                    createdNote += '\n\nEdit the formula' + (calc.sourceAddressFields.length === 1 ? ' of ' : 's of ') +
                        calc.sourceAddressFields.map(function (m) { return '"' + m.name + '"'; }).join(', ') +
                        ': ' + (calc.sourceAddressFields.length === 1 ? 'it still contains ' : 'they still contain ') + calc.sourceHost +
                        ', so ' + (calc.sourceAddressFields.length === 1 ? 'its' : 'their') + ' links lead to that portal.';
                }
            }
            const source = sourceFor(false);   // the matches now hold the created fields' IDs
            const chosen = opts.selection ? applySelection(source, opts.selection, target) : source;
            const body = buildSaveBody(chosen, opts, target);
            const saved = target ? await api('PUT', '/report', body) : await api('POST', '/report', body);
            const newId = (saved && saved.id) || (target && target.id);
            if (!newId) throw new Error('The report was saved, but Cornerstone did not return its ID. Look for it in My Reports.');

            let prefsNote = '';
            if (opts.includePreferences && file.preferences) {
                try {
                    let current = null;
                    try { current = await api('GET', '/report/' + newId + '/preferences'); } catch (e) { /* a new report may have none yet */ }
                    await api('POST', '/report/' + newId + '/preferences', mergePreferences(current, file.preferences, newId));
                } catch (e) {
                    console.warn('[report settings import] Preferences were not copied:', e);
                    prefsNote = '\n\nThe viewer and snapshot settings could not be copied: ' + e.message;
                }
            }

            alert((target ? 'Report ' + newId + ' was updated.' : 'Created report ' + newId + '.') +
                createdNote + prefsNote + '\n\nIt will now open in the designer. Check the filters, sharing and delivery before you run it.');
            openInDesigner(newId);
        } catch (e) {
            console.error('[report settings import]', e);
            alert('Import failed. No report was saved unless a report ID is shown below.\n\n' + e.message +
                (createdNote ? createdNote + ' They are kept; delete them in Reporting 2.0 if you do not need them.' : ''));
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
    }

    // ---------- Toolbar (shared with the export script) ----------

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

    const fileInput = el('input', { type: 'file', accept: '.json,application/json', style: 'display:none;' });
    const importBtn = el('button', {
        type: 'button', id: 'csod-rs-import', text: 'Import settings',
        title: 'Create or update a report from a settings JSON file',
        style: 'padding:7px 12px;border:1px solid #1048CA;border-radius:4px;background:#fff;color:#1048CA;' +
            'cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.2);font:inherit;'
    });
    importBtn.addEventListener('click', function () { fileInput.value = ''; fileInput.click(); });
    fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files[0]) importSettings(importBtn, fileInput.files[0]);
    });

    const bar = toolbar();
    bar.appendChild(importBtn);
    bar.appendChild(fileInput);
})();
