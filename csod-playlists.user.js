// ==UserScript==
// @name         Cornerstone Playlists - Export and import playlists
// @namespace    report-settings-toolkit
// @homepageURL  https://github.com/willswordsatwork/cornerstone-userscripts
// @supportURL   https://github.com/willswordsatwork/cornerstone-userscripts/issues
// @version      1.3.5
// @description  Adds "Export playlist" (on a playlist), "Export playlists" (on My Playlists) and "Import playlist(s)" buttons to the learner playlist pages. Export saves a playlist's title, description, privacy setting, cover image and every item in order (catalog trainings and links, with their comments) as a JSON file; "Export playlists" saves several of your playlists in one file, chosen from a searchable list. Import reads either kind of file, checks which trainings this portal has, and creates new playlists from it (one, or all of them in one go) or adds one playlist's items to the playlist open now. Exports can be saved as a JSON file, a readable HTML document, an Excel summary, or any of them, with a preview first.
// @match        https://*.csod.com/ui/lms-learner-playlist/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works
 * ------------
 * The playlist pages define a global `csod.context` object that holds the user ID and a
 * session token, sent as "Authorization: Bearer {token}". This script sends the same
 * requests the playlist pages send:
 *
 * Export
 *     GET   /services/api/lms/user/{userId}/Playlist/{id}/MetaData/            title, description, privacy
 *     GET   /services/api/lms/user/{userId}/Playlist/{id}/TrainingItems        items, in playlist order
 *     GET   {thumbnailUrl}  (e.g. /clientimg/{client}/LoThumbnail_Upload/...)  a custom cover image
 * The file holds the playlist settings, the items, and the raw responses with personal data
 * (your transcript status, followers, action links) removed.
 * Cornerstone does not give a link item's web address to anything a learner can read (only
 * launching the link, which records it on your transcript, reveals it). So each link is saved
 * with "url": "" and a "urlNote"; type the address in before importing on another portal.
 *
 * Import
 *     POST  /services/api/lms/Playlist/Create                               create the playlist
 *     PATCH /services/x/playlist-service/v1/playlists/{id}                  description, privacy
 *     GET   /services/api/lms/TrainingInfoForPredictiveSearch?SearchText=   find trainings ("Add From Catalog")
 *     POST  /services/api/lms/user/{userId}/Playlist/{id}/TrainingItems     add a catalog training
 *     POST  /services/api/lms/user/{userId}/Playlist/{id}/ExternalContent   add a link
 *     PATCH /services/x/playlist-service/v1/playlists/{id}/items/{itemId}   item comment
 *     PATCH /services/x/playlist-service/v1/playlists/{id}/thumbnail?isThumbnailDelete=false
 *           multipart form, one field "thumbnailFile" (the image file)      cover image
 * On the same portal every training is added by its own ID, with no catalog search. On another
 * portal each title is searched (the whole title, then shorter forms without punctuation, as the
 * search misses long titles) and matched by ID first (content shared between portals, or a pilot
 * copied from production), then by title. The dialog shows that check before anything is created. Items are added in the
 * file's order, so no reordering is needed.
 *
 * Cover images
 * A custom cover image is read while exporting (it lives on the source portal, which the import
 * may not be able to reach) and saved in the JSON file as base64, with its file name and type.
 * In a several-playlist file each image is saved once, in "images", and each playlist points to
 * it ({ ref }). Import uploads it to the new playlist the way the "Change image" dialog does.
 * An image over 120 KB is made smaller first (canvas). If the upload is refused, it is tried
 * once more re-saved as a plain JPEG/PNG; if that fails too, the playlist is still created and the
 * result says so. Exports made before
 * version 1.3.0 have no image in them.
 *
 * Several playlists at once
 *     GET   /services/api/lms/user/{userId}/Playlists?pageNum=N            My playlists, 24 a page
 *     GET   /services/api/lms/user/{userId}/Followed/Playlists?pageNum=N   playlists you follow
 * "Export playlists" lists your playlists (searching loads every page, then filters by title),
 * keeps your ticks across searches and pages, then reads each ticked playlist the same way as a
 * single export and saves them all in one file (format csod-learner-playlists). A playlist that
 * cannot be read is listed in the file's "failed" list; Stop saves the ones read so far.
 * "Import playlist(s)" takes either file. With several playlists in it, you can import one (as
 * before) or all: set each title, check them all against the catalog (search results are shared,
 * so a training used by many playlists is looked up once), review, then create every one you keep.
 * Stop finishes the playlist being created; a playlist that was not created can be tried again.
 *
 * Save as
 * Both exports first ask how to save (HTML document, JSON file, Excel summary, or any of them;
 * the choice is remembered), then show the HTML document in a preview before anything is saved.
 * Only the JSON file can be imported. The Excel summary has a Playlists sheet, an Items sheet
 * (one row per item, with its playlist's ID) and, when some could not be read, Not Exported.
 */
(function () {
    'use strict';

    const FORMAT = 'csod-learner-playlist';
    const MULTI_FORMAT = 'csod-learner-playlists';
    const FORMAT_VERSION = 1;
    const SCRIPT_VERSION = '1.3.5';   // keep in step with @version; shown in exports to spot an old copy
    const DEFAULT_ITEM_LIMIT = 50;
    const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : (typeof window !== 'undefined' ? window : {});

    // ---------- API helpers (mirror the playlist page's own request code) ----------

    function context() {
        const c = W.csod && W.csod.context;
        if (!c || !c.token) throw new Error('Cornerstone page data not found. Reload the page and try again.');
        return c;
    }

    function requestHeaders(withBody) {
        const c = context();
        const h = {
            'Authorization': 'Bearer ' + c.token,
            'CSOD-Accept-Language': c.cultureName || 'en-US',
            'Accept': 'application/json; q=1.0, text/*; q=0.8, */*; q=0.1',
            'X-Requested-With': 'XMLHttpRequest',
            'Cache-Control': 'no-cache'
        };
        if (withBody) h['Content-Type'] = 'application/json';
        return h;
    }

    /** Gets a fresh session token the way the page does when its token runs out. */
    async function renewToken() {
        try {
            const res = await W.fetch(W.location.origin + '/services/x/session/v1/session/refresh',
                { method: 'POST', credentials: 'include', headers: requestHeaders(true) });
            if (!res.ok) return false;
            const json = await res.json();
            if (json && typeof json.data === 'string' && json.data) { W.csod.context.token = json.data; return true; }
        } catch (e) { /* fall through */ }
        return false;
    }

    /** Readable text for an error body in any of the shapes the playlist services use. */
    function errorText(json) {
        if (!json || typeof json !== 'object') return '';
        const e = json.error || json.errors || json.message || json.Message || json.title;
        if (!e) return '';
        if (typeof e === 'string') return e;
        if (Array.isArray(e)) return e.map(function (x) { return typeof x === 'string' ? x : (x.message || x.userFriendlyMessage || JSON.stringify(x)); }).join('; ');
        return e.message || e.userFriendlyMessage || e.description || JSON.stringify(e);
    }

    async function api(method, path, body, retried) {
        // A FormData body (the cover image) is sent as it is; the browser sets its multipart Content-Type.
        const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
        const init = { method: method, credentials: 'include', headers: requestHeaders(body !== undefined && !isForm) };
        if (body !== undefined) init.body = isForm ? body : JSON.stringify(body);
        const res = await W.fetch(W.location.origin + path, init);
        if (res.status === 304) return null;   // the playlist service answers 304 when nothing changed
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (res.status === 401 && !retried && await renewToken()) return api(method, path, body, true);
        if (!res.ok) {
            if (res.status === 401) throw new Error('Your Cornerstone session has expired. Reload the page and try again.');
            const detail = errorText(json) || (text && !json ? text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '');
            const err = new Error(res.status + ' ' + (res.statusText || '') + (detail ? ': ' + detail : ''));
            err.status = res.status;
            throw err;
        }
        if (json && typeof json.status === 'string' && /^(error|fail)/i.test(json.status)) {
            throw new Error(errorText(json) || 'Cornerstone reported an error.');
        }
        return json;
    }

    function dataList(json) { return json && Array.isArray(json.data) ? json.data : []; }
    function has(v) { return v !== null && v !== undefined; }
    function norm(s) { return String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim(); }
    function count(n, word, many) { return n + ' ' + (n === 1 ? word : (many || word + 's')); }

    const playlistPath = function (id) { return '/services/x/playlist-service/v1/playlists/' + id; };
    const userPlaylistPath = function (id) { return '/services/api/lms/user/' + context().user + '/Playlist/' + id; };
    // ---------- Page helpers ----------

    function currentPlaylistId() {
        if (!/\/PlaylistDetails/i.test(W.location.pathname)) return null;
        const m = W.location.search.match(/[?&]playlistId=([0-9a-f-]{36})/i);
        return m ? m[1] : null;
    }

    function safeFileName(s) {
        return String(s || 'playlist').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
    }

    /** Saves text or a Blob as a file. */
    function download(fileName, content, type) {
        const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/octet-stream' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    function openPlaylist(id) {
        W.location.assign('/ui/lms-learner-playlist/PlaylistDetails?playlistId=' + encodeURIComponent(id));
    }

    // ========== EXPORT ==========

    // ---------- Reading a playlist ----------

    const PERSONAL_ITEM_FIELDS = ['trainingActionsForUser', 'status', 'statusId', 'isComplete', 'isInUserTranscript', 'occurrence',
        'dueDateString', 'isPastDue', 'isDueSoon', 'offlineStatusId'];

    function isLinkItem(it) {
        return it.trainingTypeId === 512 || /external content/i.test(String(it.trainingType || ''));
    }

    /** "Video | External Content" -> "Video"; "14 minutes" / "1 hour 5 minutes" -> { hours, minutes }. */
    function mediaTypeName(trainingType) { return String(trainingType || '').split('|')[0].trim(); }
    function parseDuration(s) {
        const t = String(s || '').toLowerCase();
        const h = t.match(/(\d+)\s*(h|hr|hrs|hour|hours)\b/), m = t.match(/(\d+)\s*(m|min|mins|minute|minutes)\b/);
        return { hours: h ? parseInt(h[1], 10) : 0, minutes: m ? parseInt(m[1], 10) : 0 };
    }

    function mediaTypeId(meta, name) {
        const types = (meta && meta.mediaTypes) || {};
        const key = Object.keys(types).find(function (k) { return String(types[k]).toLowerCase() === String(name).toLowerCase(); });
        return key ? parseInt(key, 10) : null;
    }

    /** First http(s) address found under a key named url/Url/contentUrl... in a response. */
    function findUrl(obj) {
        let found = null;
        (function walk(o, depth) {
            if (found || !o || typeof o !== 'object' || depth > 6) return;
            Object.keys(o).forEach(function (k) {
                if (found) return;
                const v = o[k];
                if (typeof v === 'string' && /url$/i.test(k) && !/thumbnail|image|icon|details|action/i.test(k) && /^https?:\/\//i.test(v)) found = v;
                else if (v && typeof v === 'object') walk(v, depth + 1);
            });
        })(obj, 0);
        return found;
    }

    const URL_NOTE = 'Cornerstone does not give a link\'s web address, so it is not in this file. To import this link on another ' +
        'portal, type it between the quotes in url, e.g. "url": "https://www.example.com/page". On the same portal it is added by its ID.';
    function isWebAddress(v) { return /^https?:\/\/\S+$/i.test(String(v || '').trim()); }

    async function readItems(userId, playlistId) {
        const items = [];
        for (let page = 1; page <= 20; page++) {
            const json = await api('GET', '/services/api/lms/user/' + userId + '/Playlist/' + playlistId + '/TrainingItems?pageNum=' + page + '&pageSize=50');
            const list = dataList(json);
            Array.prototype.push.apply(items, list);
            const total = json && typeof json.totalRecords === 'number' ? json.totalRecords : items.length;
            if (!list.length || items.length >= total) break;
        }
        return items.sort(function (a, b) { return (a.orderId || 0) - (b.orderId || 0); });
    }

    function appVersion() {
        const m = ((W.document && W.document.body && W.document.body.innerText) || '').match(/Version:\s*([\d.]+)/);
        return m ? m[1] : null;
    }

    // ---------- Cover image ----------

    const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
    const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };

    function toBase64(bytes) {
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(bin);
    }
    function fromBase64(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
    }

    /** Reads a cover image: { url, fileName, type, size, data (base64) }. */
    async function readImage(url) {
        const abs = new URL(url, W.location.origin);
        const same = abs.origin === W.location.origin;
        const res = await W.fetch(abs.href, { method: 'GET', credentials: same ? 'include' : 'omit', headers: { 'Accept': 'image/*' } });
        if (!res.ok) throw new Error('the image could not be read (' + res.status + ')');
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!bytes.length) throw new Error('the image is empty');
        if (bytes.length > MAX_IMAGE_BYTES) throw new Error('the image is larger than ' + (MAX_IMAGE_BYTES / 1048576) + ' MB');
        let fileName = decodeURIComponent(abs.pathname.split('/').pop() || '') || 'cover';
        const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [])[1];
        const header = String((res.headers && res.headers.get && res.headers.get('content-type')) || '').split(';')[0].trim().toLowerCase();
        if (header && !/^image\//.test(header) && header !== 'application/octet-stream') throw new Error('the address did not return an image (' + header + ')');
        // The bytes decide the type (a server may send a different format than the name says).
        const type = sniffImage(bytes) || (/^image\//.test(header) ? header : IMAGE_TYPES[String(ext || '').toLowerCase()]);
        if (!type) throw new Error('the address did not return an image');
        return { url: url, fileName: nameForType(fileName, type), type: type, size: bytes.length, data: toBase64(bytes) };
    }

    /** The image type from its first bytes, or null. */
    function sniffImage(b) {
        const at = function (i, hex) { return hex.every(function (x, n) { return b[i + n] === x; }); };
        if (at(0, [0xFF, 0xD8, 0xFF])) return 'image/jpeg';
        if (at(0, [0x89, 0x50, 0x4E, 0x47])) return 'image/png';
        if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
        if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
        if (at(4, [0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])) return 'image/avif';
        if (at(0, [0x42, 0x4D])) return 'image/bmp';
        return null;
    }
    /** A file name whose extension matches the type. */
    function nameForType(name, type) {
        const want = { 'image/jpeg': ['jpeg', 'jpg'], 'image/png': ['png'], 'image/gif': ['gif'], 'image/webp': ['webp'], 'image/avif': ['avif'], 'image/bmp': ['bmp'] }[type];
        const base = String(name || 'cover').replace(/\.[a-z0-9]{2,5}$/i, '');
        const ext = (String(name || '').match(/\.([a-z0-9]{2,5})$/i) || [])[1];
        return !want ? (name || 'cover') : ext && want.indexOf(ext.toLowerCase()) >= 0 ? name : base + '.' + want[want.length - 1];
    }

    /** The image for the upload form: a File-like Blob with its file name, typed by its bytes. */
    function imageForm(img) {
        const bytes = fromBase64(img.data);
        const type = sniffImage(bytes) || img.type || 'image/jpeg';
        const form = new FormData();
        form.append('thumbnailFile', new Blob([bytes], { type: type }), nameForType(img.fileName || 'cover.jpg', type));
        return form;
    }

    // Cornerstone may refuse cover images over about 120 KB (not confirmed): larger ones are made
    // smaller before uploading.
    const MAX_UPLOAD_BYTES = 120 * 1024;

    /**
     * The image drawn again and saved as a plain file: no camera or editor data, standard format.
     * Without maxBytes: same size, JPEG (PNG when it may have transparency). With maxBytes: made
     * smaller until it fits (lower JPEG quality, then fewer pixels; a PNG tries staying PNG first).
     * Null where the browser cannot do it, or when it cannot be made small enough.
     */
    async function resaveImage(img, maxBytes) {
        if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
        const bmp = await createImageBitmap(new Blob([fromBase64(img.data)], { type: img.type || 'image/jpeg' }));
        const png = /png|gif|webp|avif/.test(img.type || '');
        const encode = async function (scale, type, quality) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bmp.width * scale));
            canvas.height = Math.max(1, Math.round(bmp.height * scale));
            const ctx = canvas.getContext('2d');
            if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            return new Promise(function (done) { canvas.toBlob(done, type, quality); });
        };
        let blob = null;
        if (!maxBytes) blob = await encode(1, png ? 'image/png' : 'image/jpeg', 0.92);
        else {
            const tries = [];
            if (png) [1, 0.8, 0.6].forEach(function (sc) { tries.push([sc, 'image/png']); });
            [1, 0.85, 0.7, 0.55, 0.4, 0.3].forEach(function (sc) { [0.9, 0.8, 0.7].forEach(function (q) { tries.push([sc, 'image/jpeg', q]); }); });
            for (let i = 0; i < tries.length; i++) {
                const b = await encode(tries[i][0], tries[i][1], tries[i][2]);
                if (b && b.size <= maxBytes) { blob = b; break; }
            }
        }
        if (!blob) return null;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { fileName: nameForType(img.fileName || 'cover', blob.type), type: blob.type, size: bytes.length, data: toBase64(bytes) };
    }

    const pause = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };

    /**
     * Uploads the cover image, made smaller first when it is over MAX_UPLOAD_BYTES. If Cornerstone
     * refuses it, waits a moment and tries once more with the image re-saved as a plain JPEG or PNG.
     * Resolves 'uploaded', 'shrunk' or 'resaved'.
     */
    async function uploadCoverImage(playlistId, img) {
        let shrunk = false;
        if ((img.size || fromBase64(img.data).length) > MAX_UPLOAD_BYTES) {
            let small = null;
            try { small = await resaveImage(img, MAX_UPLOAD_BYTES); } catch (e) { console.warn('[playlist import] Could not make the image smaller:', e); }
            if (small) { img = small; shrunk = true; }
        }
        const send = async function (image) {
            const res = await api('PATCH', playlistPath(playlistId) + '/thumbnail?isThumbnailDelete=false', imageForm(image));
            if (res && res.data === false) throw new Error('Cornerstone did not accept the image.');
        };
        try { await send(img); return shrunk ? 'shrunk' : 'uploaded'; }
        catch (first) {
            console.warn('[playlist import] Cover image upload failed; trying again re-saved:', first);
            await pause(1500);
            let again = null;
            try { again = await resaveImage(img, MAX_UPLOAD_BYTES); } catch (e) { console.warn('[playlist import] Could not re-save the image:', e); }
            try { await send(again || img); return again ? 'resaved' : 'uploaded'; }
            catch (second) {
                const e = new Error(first.message + (again ? ' (also when re-saved as a plain ' + (again.type === 'image/png' ? 'PNG' : 'JPEG') + ')' : ' (also on a second try)'));
                e.status = first.status;
                throw e;
            }
        }
    }

    function megabytes(bytes) { return bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'; }

    /**
     * The export file for a playlist.
     * opts.images: false leaves the cover image out. opts.imageCache: { url: promise } shared by a
     * several-playlist export, so an image used by many playlists is read once.
     */
    async function readExport(playlistId, opts) {
        opts = opts || {};
        const c = context();
        const meta = dataList(await api('GET', '/services/api/lms/user/' + c.user + '/Playlist/' + playlistId + '/MetaData/?numFollowers=11'))[0];
        if (!meta) throw new Error('Cornerstone did not return this playlist. It may have been deleted, or you may not have access to it.');
        const raw = await readItems(c.user, playlistId);

        const items = [];
        for (let i = 0; i < raw.length; i++) {
            const it = raw[i];
            const link = isLinkItem(it);
            const item = {
                order: i + 1,
                kind: link ? 'link' : 'training',
                trainingId: it.id,
                playlistItemId: it.playlistItemId || it.id,
                title: it.title,
                trainingType: it.trainingType,
                trainingTypeId: it.trainingTypeId,
                comment: it.annotation || '',
                duration: it.durationString || '',
                description: plain(it.description),
                isActive: it.isActive !== false
            };
            if (link) {
                const media = mediaTypeName(it.trainingType);
                const d = parseDuration(it.durationString);
                const known = findUrl(it);   // in case Cornerstone starts sending it with the item
                item.link = {
                    url: known || '',
                    urlNote: known ? undefined : URL_NOTE,
                    description: it.description || '',
                    mediaType: media,
                    mediaTypeId: mediaTypeId(meta, media),
                    durationHours: d.hours,
                    durationMinutes: d.minutes
                };
            }
            items.push(item);
        }

        const cleanItems = raw.map(function (it) {
            const out = Object.assign({}, it);
            PERSONAL_ITEM_FIELDS.forEach(function (k) { delete out[k]; });
            return out;
        });
        const cleanMeta = Object.assign({}, meta);
        delete cleanMeta.actions;   // admin links carry encrypted query strings
        delete cleanMeta.follow;    // followers' names

        const visibility = meta.visibility || {};
        const thumb = meta.thumbnailUrl || '';
        const customImage = !!thumb && thumb !== meta.defaultThumbnailUrl;
        let coverImage = null, coverImageError = null;
        if (customImage && opts.images !== false) {
            try {
                const cache = opts.imageCache || {};
                if (!cache[thumb]) cache[thumb] = readImage(thumb);
                coverImage = await cache[thumb];
            } catch (e) {
                console.warn('[playlist export] Cover image not read:', e);
                coverImageError = e.message;
            }
        }
        return {
            format: FORMAT,
            formatVersion: FORMAT_VERSION,
            script: SCRIPT_VERSION,
            exportedAt: new Date().toISOString(),
            source: {
                portal: W.location.host,
                playlistId: playlistId,
                title: meta.title && meta.title.text,
                appVersion: appVersion(),
                playlistAppVersion: c.version || null
            },
            summary: {
                items: items.length,
                trainings: items.filter(function (x) { return x.kind === 'training'; }).length,
                links: items.filter(function (x) { return x.kind === 'link'; }).length,
                linksWithoutAddress: items.filter(function (x) { return x.kind === 'link' && !x.link.url; }).length,
                comments: items.filter(function (x) { return x.comment; }).length,
                inactiveItems: items.filter(function (x) { return !x.isActive; }).length,
                coverImage: coverImage ? 'included' : !customImage ? 'default' : coverImageError ? 'failed' : 'left out'
            },
            playlist: {
                title: meta.title && meta.title.text,
                description: (meta.description && meta.description.text) || '',
                isPrivate: visibility.value === true,
                thumbnailUrl: thumb,
                hasCustomImage: customImage,
                coverImage: coverImage,
                coverImageError: coverImageError,
                itemLimit: meta.playlistItemMaxLimit || null
            },
            items: items,
            raw: { metadata: cleanMeta, items: cleanItems }
        };
    }

    // ---------- Several playlists ----------

    const LIST_SOURCES = {
        mine: { label: 'My playlists', path: '/Playlists' },
        followed: { label: 'Playlists I follow', path: '/Followed/Playlists' }
    };

    /** One page of a playlist list, the way My Playlists asks for it (24 a page). */
    async function listPage(source, pageNum) {
        const src = LIST_SOURCES[source] || LIST_SOURCES.mine;
        const d = dataList(await api('GET', '/services/api/lms/user/' + context().user + src.path + '?pageNum=' + pageNum))[0] || {};
        const items = (d.playlistItems || []).filter(function (x) { return x && x.id; }).map(function (x) {
            return { id: x.id, title: x.title || '', followers: x.followersCount || 0 };
        });
        return { items: items, pageCount: Math.max(1, d.pageCount || 1), totalCount: has(d.totalCount) ? d.totalCount : items.length };
    }

    /**
     * Reads several playlists into one file. list: [{ id, title }]. stop.cancelled ends it after
     * the playlist being read; what was read so far is returned (summary.stopped is true).
     */
    async function readExportMany(list, onProgress, stop, opts) {
        const playlists = [], failed = [];
        const readOpts = { images: !(opts && opts.images === false), imageCache: {} };
        let stopped = false;
        for (let i = 0; i < list.length; i++) {
            if (stop && stop.cancelled) { stopped = true; break; }
            if (onProgress) onProgress(i + 1, list.length, list[i].title);
            try {
                playlists.push(await readExport(list[i].id, readOpts));
            } catch (e) {
                console.warn('[playlist export] Could not read "' + list[i].title + '":', e);
                failed.push({ playlistId: list[i].id, title: list[i].title, error: e.message });
                if (/session has expired/i.test(e.message)) { stopped = true; break; }   // the rest would fail the same way
            }
        }
        const total = function (k) { return playlists.reduce(function (n, p) { return n + ((p.summary && p.summary[k]) || 0); }, 0); };
        const c = context();
        // Each image once, in "images"; each playlist keeps a reference to it.
        const images = {};
        playlists.forEach(function (p) {
            const img = p.playlist.coverImage;
            if (!img) return;
            const key = img.url;
            if (!images[key]) images[key] = img;
            p.playlist.coverImage = { ref: key, fileName: img.fileName, type: img.type, size: img.size };
        });
        const keys = Object.keys(images);
        return {
            format: MULTI_FORMAT,
            formatVersion: FORMAT_VERSION,
            script: SCRIPT_VERSION,
            exportedAt: new Date().toISOString(),
            source: { portal: W.location.host, appVersion: appVersion(), playlistAppVersion: c.version || null },
            summary: {
                requested: list.length,
                playlists: playlists.length,
                failed: failed.length,
                stopped: stopped,
                items: total('items'),
                linksWithoutAddress: total('linksWithoutAddress'),
                inactiveItems: total('inactiveItems'),
                coverImages: keys.length,
                coverImageBytes: keys.reduce(function (n, k) { return n + (images[k].size || 0); }, 0),
                coverImagesNotRead: playlists.filter(function (p) { return p.playlist.coverImageError; }).length,
                coverImagesLeftOut: !!(opts && opts.images === false)
            },
            playlists: playlists,
            images: images,
            failed: failed
        };
    }

    // ---------- Reports: HTML document and Excel summary ----------
    //
    // Made from the export file, the same way as the group export in the learning assignments script:
    //   HTML document   readable and printable (one playlist per page when printed)
    //   Excel summary   Playlists, Items and (when some failed) Not Exported sheets, one row each,
    //                   for Excel, Power BI or a database. Written as a plain .xlsx (stored zip) with no library.

    const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    function playlistsOf(file) { return file && file.format === MULTI_FORMAT ? (file.playlists || []) : [file]; }
    function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    /** Text without any markup, for descriptions that may hold HTML. */
    function plain(s) {
        return String(s == null ? '' : s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
            .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
    }
    const yn = function (v) { return v === true ? 'Yes' : v === false ? 'No' : ''; };

    function portalUrl(p) {
        const src = p.source || {};
        return src.portal && src.playlistId ? 'https://' + src.portal + playlistUrl(src.playlistId) : '';
    }

    /** Each item's description: from the item (newer files) or the raw items saved with it. */
    function itemDescription(p, it) {
        if (it.description) return plain(it.description);
        if (it.link && it.link.description) return plain(it.link.description);
        const raw = ((p.raw && p.raw.items) || []).find(function (r) { return r.id === it.trainingId; });
        return raw ? plain(raw.description) : '';
    }

    function itemTarget(it) {
        return it.kind === 'link' ? (it.link && it.link.url) || '(web address not available)' : it.trainingId || '';
    }

    function playlistFacts(p) {
        const pl = p.playlist || {}, sum = p.summary || {}, src = p.source || {};
        return [
            ['Playlist ID', src.playlistId],
            ['Privacy', pl.isPrivate ? 'Private' : 'Public'],
            ['Items', count(sum.items || 0, 'item') + ' (' + count(sum.trainings || 0, 'training') + ', ' + count(sum.links || 0, 'link') + ')'],
            ['Item comments', String(sum.comments || 0)],
            ['Cover image', pl.hasCustomImage ? 'Custom image' : 'Default image'],
            ['Exported from', src.portal]
        ].filter(function (f) { return f[1]; });
    }

    function playlistHtml(p, i, many) {
        const pl = p.playlist || {}, sum = p.summary || {};
        let html = '<section class="pl" id="p' + i + '">' + (many ? '<h2>' + esc(pl.title || 'Untitled playlist') + '</h2>' : '');
        if (pl.description) html += '<p class="lead">' + esc(plain(pl.description)).replace(/\n/g, '<br>') + '</p>';
        html += '<table class="kv"><tbody>' + playlistFacts(p).map(function (f) { return '<tr><th>' + esc(f[0]) + '</th><td>' + esc(f[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
        const url = portalUrl(p);
        if (url) html += '<p class="small"><a href="' + esc(url) + '">Open the playlist in Cornerstone</a></p>';
        if (sum.linksWithoutAddress) html += '<p class="warn">' + count(sum.linksWithoutAddress, 'link item') + ' without a web address: Cornerstone does not provide it. ' +
            'To import on another portal, type each address into the JSON file or enter it when importing.</p>';
        if (sum.inactiveItems) html += '<p class="warn">' + count(sum.inactiveItems, 'item') + ' are inactive and may not import.</p>';
        html += '<h3>Items</h3>';
        if (!p.items.length) return html + '<p>No items.</p></section>';
        html += '<table class="grid"><thead><tr><th>#</th><th>Item</th><th>Type</th><th>Duration</th><th>Comment</th><th>Training ID or web address</th></tr></thead><tbody>';
        p.items.forEach(function (it, n) {
            const desc = itemDescription(p, it);
            const target = itemTarget(it);
            html += '<tr><td>' + (n + 1) + '</td><td><b>' + esc(it.title || '(untitled)') + '</b>' +
                (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') + (it.isActive === false ? '<div class="desc"><i>Inactive</i></div>' : '') + '</td>' +
                '<td>' + esc(it.trainingType || it.kind) + '</td><td>' + esc(it.duration) + '</td><td>' + esc(it.comment) + '</td>' +
                '<td class="id">' + (it.kind === 'link' && it.link && it.link.url ? '<a href="' + esc(it.link.url) + '">' + esc(it.link.url) + '</a>' : esc(target)) + '</td></tr>';
        });
        return html + '</tbody></table></section>';
    }

    const DOC_CSS = 'body{font:14px/1.45 "Segoe UI",Aptos,Arial,sans-serif;color:#161616;max-width:72rem;margin:2rem auto;padding:0 1rem}' +
        'h1{font-size:24px;margin:0 0 4px}h2{font-size:20px;margin:32px 0 6px;padding-top:12px;border-top:2px solid #0f62fe}' +
        'h3{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;margin:4px 0 8px}' +
        'th,td{border:1px solid #c6c6c6;padding:4px 8px;text-align:left;vertical-align:top}' +
        '.kv th{background:#f4f4f4;font-weight:600;width:16rem}.grid th{background:#f4f4f4}' +
        '.desc{color:#525252;font-size:12px;margin-top:2px}.lead{font-size:15px}.small{color:#525252;font-size:12px}.id{font-size:12px;word-break:break-all}' +
        '.warn{background:#fff8e1;border-left:3px solid #f1c21b;padding:4px 8px}.toc{columns:2}' +
        '@media print{body{margin:0;max-width:none}section.pl{break-before:page}section.pl:first-of-type{break-before:auto}a{color:inherit;text-decoration:none}.toc{display:none}}';

    function renderHtml(file) {
        const list = playlistsOf(file);
        const many = file.format === MULTI_FORMAT;
        const title = many ? 'Playlists (' + list.length + ')' : 'Playlist: ' + ((list[0].playlist && list[0].playlist.title) || 'untitled');
        const src = file.source || {};
        let body = '<h1>' + esc(title) + '</h1><p class="small">Exported ' + esc(new Date(file.exportedAt).toLocaleString()) + ' from ' + esc(src.portal) +
            (file.script ? ' (script ' + esc(file.script) + ')' : '') + '.' +
            (many && file.summary && file.summary.stopped ? ' Export stopped after ' + (list.length + (file.failed || []).length) + ' of ' + file.summary.requested + ' playlists.' : '') + '</p>';
        const failed = many ? (file.failed || []) : [];
        if (failed.length) {
            body += '<p class="warn">' + count(failed.length, 'playlist') + ' could not be exported:</p><table class="grid"><thead><tr><th>Playlist</th><th>Playlist ID</th><th>Reason</th></tr></thead><tbody>' +
                failed.map(function (f) { return '<tr><td>' + esc(f.title) + '</td><td class="id">' + esc(f.playlistId) + '</td><td>' + esc(f.error) + '</td></tr>'; }).join('') + '</tbody></table>';
        }
        if (list.length > 1) {
            body += '<ol class="toc">' + list.map(function (p, i) {
                return '<li><a target="_self" href="#p' + i + '">' + esc((p.playlist && p.playlist.title) || 'Untitled') + '</a> (' + count(p.items.length, 'item') + ')</li>';
            }).join('') + '</ol>';
        }
        body += list.map(function (p, i) { return playlistHtml(p, i, many); }).join('\n');
        return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + DOC_CSS + '</style></head><body>\n' + body + '\n</body></html>\n';
    }

    /** The rows of each sheet: [{ name, columns, rows }]. */
    function summarySheets(file) {
        const list = playlistsOf(file);
        const plRows = [], itemRows = [];
        list.forEach(function (p) {
            const pl = p.playlist || {}, sum = p.summary || {}, src = p.source || {};
            plRows.push([src.playlistId || '', pl.title || '', plain(pl.description), pl.isPrivate ? 'Private' : 'Public',
                sum.items || 0, sum.trainings || 0, sum.links || 0, sum.comments || 0, sum.inactiveItems || 0, sum.linksWithoutAddress || 0,
                pl.itemLimit || '', pl.hasCustomImage ? 'Custom' : 'Default', src.portal || '', portalUrl(p)]);
            p.items.forEach(function (it, n) {
                itemRows.push([src.playlistId || '', pl.title || '', n + 1, it.kind === 'link' ? 'Link' : 'Training', it.title || '', it.trainingType || '',
                    has(it.trainingTypeId) ? it.trainingTypeId : '', it.duration || '', it.comment || '', itemDescription(p, it),
                    it.kind === 'link' ? '' : it.trainingId || '', it.playlistItemId || '', it.kind === 'link' ? (it.link && it.link.url) || '' : '',
                    it.kind === 'link' && it.link ? it.link.mediaType || '' : '', yn(it.isActive !== false)]);
            });
        });
        const sheets = [
            { name: 'Playlists', columns: ['Playlist ID', 'Title', 'Description', 'Privacy', 'Items', 'Trainings', 'Links', 'Comments', 'Inactive Items',
                'Links Without Address', 'Item Limit', 'Cover Image', 'Portal', 'URL'], rows: plRows },
            { name: 'Items', columns: ['Playlist ID', 'Playlist', '#', 'Kind', 'Title', 'Type', 'Type ID', 'Duration', 'Comment', 'Description',
                'Training ID', 'Playlist Item ID', 'Web Address', 'Link Media Type', 'Active'], rows: itemRows }
        ];
        const failed = file.format === MULTI_FORMAT ? (file.failed || []) : [];
        if (failed.length) {
            sheets.push({ name: 'Not Exported', columns: ['Playlist ID', 'Title', 'Reason'],
                rows: failed.map(function (f) { return [f.playlistId || '', f.title || '', f.error || '']; }) });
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
        const title = file.format === MULTI_FORMAT ? 'Playlists' : 'Playlist: ' + ((file.playlist && file.playlist.title) || '');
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
                '<dc:title>' + xmlText(title) + '</dc:title><dc:creator>' + xmlText('Playlist export script ' + (file.script || SCRIPT_VERSION)) + '</dc:creator>' +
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

    // ========== IMPORT ==========

    // ---------- File ----------

    function validateFile(file) {
        if (!file || typeof file !== 'object') throw new Error('This file is not valid JSON.');
        if (file.format !== FORMAT) {
            throw new Error(file.format === 'csod-reporting20-report-settings'
                ? 'This is a Reporting 2.0 settings file. Import it in Reporting 2.0.'
                : 'This is not a playlist file made by the playlist export script.');
        }
        if (!file.playlist || !Array.isArray(file.items)) throw new Error('The file has no playlist or items. It may be damaged.');
        file.items.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        return file;
    }

    /** Every playlist in a file: a single export, or each one in a several-playlist export. */
    function playlistsInFile(obj) {
        if (!obj || typeof obj !== 'object' || obj.format !== MULTI_FORMAT) return [validateFile(obj)];
        if (!Array.isArray(obj.playlists)) throw new Error('The file has no playlists in it. It may be damaged.');
        const seen = {}, list = [], images = obj.images && typeof obj.images === 'object' ? obj.images : {};
        obj.playlists.forEach(function (p) {
            let f;
            try { f = validateFile(p); } catch (e) { console.warn('[playlist import] Skipped a playlist in the file:', e.message); return; }
            const ref = f.playlist.coverImage && f.playlist.coverImage.ref;
            if (ref) f.playlist.coverImage = images[ref] && images[ref].data ? Object.assign({}, images[ref]) : null;
            const key = (f.source && f.source.playlistId) || '';
            if (key && seen[key]) return;
            if (key) seen[key] = true;
            list.push(f);
        });
        if (!list.length) throw new Error('The file has no playlists in it' + (obj.failed && obj.failed.length ? ' (none could be read when it was exported).' : '.'));
        return list;
    }

    function readFile(fileObj) {
        return new Promise(function (resolve, reject) {
            const r = new FileReader();
            r.onload = function () {
                try { resolve(JSON.parse(r.result)); } catch (e) { reject(new Error('This file is not valid JSON.')); }
            };
            r.onerror = function () { reject(new Error('The file could not be read.')); };
            r.readAsText(fileObj);
        });
    }

    // ---------- Matching trainings ----------

    let searchSize = 50;   // the page asks for 10; fall back to 25 if the service refuses 50
    async function searchCatalog(text, playlistId) {
        const q = function (n) {
            return '/services/api/lms/TrainingInfoForPredictiveSearch?SearchText=' + encodeURIComponent(text) +
                (playlistId ? '&PlaylistId=' + encodeURIComponent(playlistId) : '') + '&NumberOfResultsToFetch=' + n;
        };
        try { return dataList(await api('GET', q(searchSize))); }
        catch (e) {
            if (searchSize === 25 || e.status !== 400) throw e;
            searchSize = 25;
            return dataList(await api('GET', q(searchSize)));
        }
    }

    function sourceIds(item) {
        return [item.trainingId, item.playlistItemId].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    }

    function unescapeHtml(v) {
        return String(v || '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&apos;/g, "'");
    }
    /** A title with only its letters and numbers, for comparing titles that differ in punctuation or spacing. */
    function loose(v) { return norm(unescapeHtml(v)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

    /** Pick the match for an item from search results. */
    function pickMatch(item, results) {
        const ids = sourceIds(item);
        const byId = results.find(function (r) { return ids.indexOf(r.id) >= 0; });
        if (byId) return { status: 'id', trainingId: byId.id, candidates: [byId] };
        const want = norm(unescapeHtml(item.title));
        let exact = results.filter(function (r) { return norm(unescapeHtml(r.title)) === want; });
        if (!exact.length) exact = results.filter(function (r) { return loose(r.title) && loose(r.title) === loose(item.title); });
        const sameType = exact.filter(function (r) { return r.trainingTypeId === item.trainingTypeId; });
        if (sameType.length) exact = sameType;
        if (exact.length === 1) return { status: 'title', trainingId: exact[0].id, candidates: exact };
        if (exact.length > 1) return { status: 'choose', trainingId: exact[0].id, candidates: exact };
        return null;
    }

    /**
     * Search texts to try for a title, until one finds the training: the whole title; the title
     * without punctuation (& : - [ ] and so on); that cut to 40 characters (long titles find
     * nothing); its longest part between " - " or ":"; its first four words.
     */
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

    /**
     * The import plan: one row per item, with what will happen to it.
     * status: same (same portal: added by its ID) | id | title | choose | missing (training not found; the original ID is still tried)
     *         link (has a web address) | linkById (same portal: by ID, then the address if any) | linkNoUrl
     */
    async function buildPlan(file, searchPlaylistId, onProgress, shared) {
        // shared (optional, for several playlists): search results and whether the search works,
        // so a training used by many playlists is looked up once.
        shared = shared || { results: {}, searchWorks: true };
        shared.results = shared.results || {};
        const samePortal = file.source && file.source.portal === W.location.host;
        let searchWorks = shared.searchWorks !== false;
        const rows = [];
        for (let i = 0; i < file.items.length; i++) {
            const item = file.items[i];
            const row = { item: item, include: true, status: null, trainingId: null, candidates: [], url: null };
            if (item.kind === 'link') {
                // An address typed into the file is used on another portal; on the same portal the link
                // is added by its ID (no duplicate link content), with the address as a fallback.
                const typed = String(item.link && item.link.url || '').trim();
                row.url = isWebAddress(typed) ? typed : null;
                row.typedUrl = typed && !row.url ? typed : '';
                row.status = samePortal ? 'linkById' : (row.url ? 'link' : 'linkNoUrl');
                if (row.status === 'linkNoUrl') row.include = false;
            } else if (samePortal) {
                row.status = 'same';
                row.trainingId = item.trainingId;
            } else {
                let match = null;
                row.searched = [];
                if (searchWorks) {
                    const texts = searchTexts(item.title);
                    for (let t = 0; t < texts.length && !match; t++) {
                        const key = texts[t] + '|' + (searchPlaylistId || '');
                        try {
                            if (!shared.results[key]) shared.results[key] = await searchCatalog(texts[t], searchPlaylistId);
                            row.searched.push({ text: texts[t], results: shared.results[key].length });
                            match = pickMatch(item, shared.results[key]);
                        } catch (e) {
                            console.warn('[playlist import] Catalog search failed:', e);
                            searchWorks = shared.searchWorks = false;
                            break;
                        }
                    }
                }
                if (match) { row.status = match.status; row.trainingId = match.trainingId; row.candidates = match.candidates; }
                else { row.status = searchWorks ? 'missing' : 'unchecked'; row.trainingId = item.trainingId; }
            }
            rows.push(row);
            if (onProgress) onProgress(i + 1, file.items.length);
        }
        return { rows: rows, samePortal: samePortal, searchWorks: searchWorks };
    }

    /** Before importing: a link given a web address in the dialog is added as a link; one without is left out. */
    function finalizePlan(plan) {
        plan.rows.forEach(function (r) {
            if (r.status === 'linkNoUrl' && r.include) {
                if (r.url) r.status = 'link'; else r.include = false;
            }
        });
        return plan;
    }

    /** Rows that need a look before importing: not found, not checked, a choice to make, a link left out. */
    function reviewCount(plan) {
        return plan.rows.filter(function (r) {
            return (r.include && /^(missing|unchecked|choose)$/.test(r.status)) || (r.status === 'linkNoUrl' && !r.url);
        }).length;
    }

    // ---------- Import ----------

    async function readPlaylistItems(playlistId) {
        const items = [];
        for (let page = 1; page <= 20; page++) {
            const json = await api('GET', userPlaylistPath(playlistId) + '/TrainingItems?pageNum=' + page + '&pageSize=50');
            const list = dataList(json);
            Array.prototype.push.apply(items, list);
            const total = json && typeof json.totalRecords === 'number' ? json.totalRecords : items.length;
            if (!list.length || items.length >= total) break;
        }
        return items;
    }

    async function linkThumbnail(url) {
        try {
            const json = await api('GET', '/services/x/externalcontent-service/v1/urlscraper/metadata?url=' + encodeURIComponent(url));
            const d = json && (Array.isArray(json.data) ? json.data[0] : json.data);
            return d && Array.isArray(d.thumbnails) && d.thumbnails[0] || null;
        } catch (e) { return null; }
    }

    async function addLink(playlistId, row, comment) {
        const item = row.item, link = item.link || {};
        const body = {
            Url: row.url,
            Annotation: comment,
            Title: item.title,
            Description: link.description || '',
            DurationHour: link.durationHours || 0,
            DurationMinute: String(link.durationMinutes || 0),
            Languages: [context().cultureName || 'en-US'],
            MediaTypeId: link.mediaTypeId || 7    // 7 = Website
        };
        const thumb = await linkThumbnail(row.url);
        if (thumb) body.ThumbnailUrl = thumb;
        return dataList(await api('POST', userPlaylistPath(playlistId) + '/ExternalContent', body))[0] || {};
    }

    /**
     * Creates the playlist (or uses opts.targetId) and adds the planned items.
     * opts: { title, targetId, description, privacy, comments, coverImage }
     * Returns a report; on a failure after the playlist exists, the error carries err.report.
     */
    async function runImport(file, plan, opts, onProgress) {
        const report = { playlistId: opts.targetId || null, created: false, added: [], skipped: [], failed: [], warnings: [], coverImage: false };
        try {
            if (!report.playlistId) {
                const res = dataList(await api('POST', '/services/api/lms/Playlist/Create', { playlistTitle: opts.title, userId: context().user }))[0];
                report.playlistId = res && res.playlistId;
                if (!report.playlistId) throw new Error('Cornerstone did not return the new playlist\'s ID.');
                report.created = true;
            }
            const id = report.playlistId;

            if (opts.description && file.playlist.description) {
                try { await api('PATCH', playlistPath(id), { description: file.playlist.description }); }
                catch (e) { report.warnings.push('The description was not copied: ' + e.message); }
            }
            if (opts.privacy && has(file.playlist.isPrivate)) {
                try { await api('PATCH', playlistPath(id), { isPrivate: !!file.playlist.isPrivate }); }
                catch (e) { report.warnings.push('The privacy setting was not copied: ' + e.message); }
            }
            const img = file.playlist.coverImage;
            if (opts.coverImage && img && img.data) {
                try {
                    report.coverImage = await uploadCoverImage(id, img);
                    if (report.coverImage === 'shrunk') report.warnings.push('The cover image was over 120 KB, so a smaller copy was uploaded.');
                }
                catch (e) { report.coverImageFailed = true; report.warnings.push('The cover image was not copied: ' + e.message); }
            }

            const existing = {}, existingLinks = {};
            if (opts.targetId) {
                (await readPlaylistItems(id)).forEach(function (x) {
                    existing[x.id] = true;
                    if (x.playlistItemId) existing[x.playlistItemId] = true;
                    if (x.trainingTypeId === 512) existingLinks[norm(x.title)] = true;
                });
            }

            const rows = plan.rows.filter(function (r) { return r.include; });
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i], item = row.item;
                const comment = opts.comments ? (item.comment || '') : '';
                if (onProgress) onProgress(i + 1, rows.length, item.title);
                let added = null, lastError = null;

                if (row.status === 'link' && existingLinks[norm(item.title)]) {
                    report.skipped.push({ title: item.title, reason: 'a link with this title is already in the playlist' });
                    continue;
                }
                if (row.status === 'link') {
                    try { added = await addLink(id, row, comment); } catch (e) { lastError = e; }
                } else {
                    const ids = [row.trainingId].concat(sourceIds(item)).filter(function (x, n, a) { return x && a.indexOf(x) === n; });
                    if (ids.some(function (x) { return existing[x]; })) {
                        report.skipped.push({ title: item.title, reason: 'already in the playlist' });
                        continue;
                    }
                    for (let n = 0; n < ids.length && !added; n++) {
                        try {
                            added = dataList(await api('POST', userPlaylistPath(id) + '/TrainingItems', { trainingId: ids[n], annotation: comment }))[0] || {};
                        } catch (e) { lastError = e; }
                    }
                    if (!added && row.status === 'linkById' && row.url) {
                        try { added = await addLink(id, row, comment); } catch (e) { lastError = e; }
                    }
                }
                if (!added) {
                    report.failed.push({ title: item.title, reason: lastError ? lastError.message : 'not added' });
                    continue;
                }
                report.added.push({ title: item.title, matchedBy: row.status });
                if (comment && (added.annotation || '') !== comment) {
                    const itemId = added.playlistItemId || added.id;
                    try { if (itemId) await api('PATCH', playlistPath(id) + '/items/' + itemId, { annotation: comment }); }
                    catch (e) { report.warnings.push('Comment on "' + item.title + '" was not copied: ' + e.message); }
                }
            }
            plan.rows.filter(function (r) { return !r.include; }).forEach(function (r) {
                report.skipped.push({ title: r.item.title, reason: r.status === 'linkNoUrl' ? 'link without a web address' : 'left out' });
            });
            return report;
        } catch (e) {
            e.report = report;
            throw e;
        }
    }

    // Test hook (Node only): expose the export and import functions without touching the page.
    if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
        module.exports = { readExport: readExport, parseDuration: parseDuration, findUrl: findUrl, isLinkItem: isLinkItem,
            validateFile: validateFile, pickMatch: pickMatch, searchTexts: searchTexts, buildPlan: buildPlan, runImport: runImport,
            renderHtml: renderHtml, summarySheets: summarySheets, buildXlsx: buildXlsx, plain: plain,
            listPage: listPage, readExportMany: readExportMany, readImage: readImage, imageForm: imageForm, uploadCoverImage: uploadCoverImage, resaveImage: resaveImage, sniffImage: sniffImage, nameForType: nameForType, playlistsInFile: playlistsInFile, finalizePlan: finalizePlan, reviewCount: reviewCount };
        return;
    }

    // ---------- Export ----------

    async function exportPlaylist(button) {
        const id = currentPlaylistId();
        if (!id) { alert('Open a playlist first.'); return; }
        if (busy) return;
        const fmt = await chooseFormat(1);
        if (!fmt) return;
        const label = button.textContent;
        setBusy(true);
        button.textContent = 'Exporting...';
        try {
            previewFiles(await readExport(id, { images: fmt.json && fmt.images !== false }), fmt);
        } catch (e) {
            console.error('[playlist export]', e);
            alert('Export failed.\n\n' + e.message);
        } finally {
            setBusy(false);
            button.textContent = label;
        }
    }

    // ---------- Dialog ----------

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

    const STATUS_TEXT = {
        id: ['Found', '#0E6027'],
        title: ['Matched by title (different ID)', '#0E6027'],
        choose: ['Several trainings have this title. Choose one:', '#8E6A00'],
        same: ['This portal: added by its ID', '#0E6027'],
        missing: ['Not found by the catalog search. It will be added by its original ID, which works if this portal has the same training ID (a pilot copied from production usually does).', '#8E6A00'],
        unchecked: ['Not checked (catalog search unavailable). The original ID will be tried.', '#8E6A00'],
        link: ['Link', '#0E6027'],
        linkById: ['Link (this portal: added by its ID)', '#0E6027'],
        linkNoUrl: ['Link with no web address. Enter it to include this item:', '#A2191F']
    };

    /** The item check table: include box, item, type, and what the check found (with a choice or address box where needed). */
    function itemsTable(plan, onChange) {
        const tbody = el('tbody');
        plan.rows.forEach(function (row, i) {
            const item = row.item;
            const inc = el('input', { type: 'checkbox', checked: row.include, 'aria-label': 'Include ' + item.title });
            inc.addEventListener('change', function () { row.include = inc.checked; if (onChange) onChange(); });
            const st = row.status === 'linkNoUrl' && row.typedUrl
                ? ['The address in the file is not a web address (it must start with https://). Correct it to include this item:', '#A2191F']
                : STATUS_TEXT[row.status] || [row.status, '#161616'];
            const check = el('td', { style: CELL }, [el('div', { text: st[0], style: 'color:' + st[1] + ';' })]);
            if (row.status === 'choose') {
                const sel = el('select', { style: 'font:inherit;max-width:300px;', 'aria-label': 'Training to use for ' + item.title });
                row.candidates.forEach(function (c) {
                    sel.appendChild(el('option', { value: c.id, text: c.title + ' (' + (c.trainingType || 'training') + (c.trainingDuration ? ', ' + c.trainingDuration : '') + ')' }));
                });
                sel.addEventListener('change', function () { row.trainingId = sel.value; if (onChange) onChange(); });
                check.appendChild(sel);
            }
            if (row.status === 'linkNoUrl') {
                const url = el('input', { type: 'url', placeholder: 'https://', value: row.typedUrl || '', style: 'font:inherit;width:260px;', 'aria-label': 'Web address for ' + item.title });
                url.addEventListener('input', function () {
                    const v = url.value.trim();
                    row.url = /^https?:\/\/\S+$/i.test(v) ? v : null;
                    if (row.url && !row.include) { row.include = true; inc.checked = true; }
                    if (onChange) onChange();
                });
                check.appendChild(url);
            }
            if (row.status === 'missing' && row.searched && row.searched.length) {
                check.appendChild(el('div', { style: 'color:#525252;font-size:12px;', text: 'Searched: ' + row.searched.map(function (x) {
                    return '"' + x.text + '" (' + count(x.results, 'result') + ')';
                }).join(', ') }));
            }
            if (row.status === 'title' && row.candidates[0]) {
                check.appendChild(el('div', { text: (row.candidates[0].trainingType || '') + (row.candidates[0].trainingDuration ? ', ' + row.candidates[0].trainingDuration : ''), style: 'color:#525252;' }));
            }
            tbody.appendChild(el('tr', {}, [
                el('td', { style: CELL }, [inc]),
                el('td', { style: CELL, text: String(i + 1) }),
                el('td', { style: CELL }, [el('div', { text: item.title || '(untitled)' })].concat(item.comment
                    ? [el('div', { text: 'Comment: ' + item.comment, style: 'color:#525252;font-size:12px;' })] : [])),
                el('td', { style: CELL, text: item.trainingType || item.kind }),
                check
            ]));
        });
        return el('table', { style: 'border-collapse:collapse;width:100%;font-size:13px;' }, [
            el('thead', {}, [el('tr', {}, ['Include', '#', 'Item', 'Type', 'Check'].map(function (h) {
                return el('th', { text: h, scope: 'col', style: CELL + 'background:#f4f4f4;position:sticky;top:0;' });
            }))]), tbody]);
    }

    function overlayBox(titleText) {
        const overlay = el('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483600;display:flex;align-items:center;justify-content:center;font:14px/1.4 Segoe UI,Arial,sans-serif;' });
        const box = el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'csod-pl-dlg-title',
            style: 'background:#fff;color:#161616;border-radius:6px;padding:20px 24px;width:min(900px,94vw);max-height:92vh;display:flex;flex-direction:column;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,.35);' },
            [el('h2', { id: 'csod-pl-dlg-title', text: titleText, style: 'margin:0;font-size:20px;' })]);
        overlay.appendChild(box);
        return { overlay: overlay, box: box };
    }

    /** Resolves with the chosen options, or null when cancelled. */
    function showDialog(file, target) {
        return new Promise(function (resolve) {
            const d = overlayBox('Import playlist');
            const box = d.box;
            const src = file.source || {};
            const pl = file.playlist;
            const samePortal = src.portal === W.location.host;

            box.appendChild(el('p', { style: 'margin:0;' }, [
                el('b', { text: pl.title || 'Untitled playlist' }),
                ' · ' + count(file.items.length, 'item') + ' · exported from ' + (src.portal || 'unknown portal') +
                ' on ' + String(file.exportedAt || '').slice(0, 10) + (samePortal ? ' (this portal)' : '')
            ]));

            // Where to import
            const modeNew = el('input', { type: 'radio', name: 'csod-pl-mode', id: 'csod-pl-mode-new', checked: true });
            const titleInput = el('input', { type: 'text', id: 'csod-pl-title', value: samePortal ? (pl.title || '') + ' (copy)' : (pl.title || ''),
                style: 'font:inherit;padding:4px 6px;width:min(520px,70vw);border:1px solid #8d8d8d;border-radius:3px;' });
            const where = el('fieldset', { style: 'border:1px solid #c6c6c6;border-radius:4px;padding:8px 12px;margin:0;display:flex;flex-direction:column;gap:6px;' }, [
                el('legend', { text: 'Import into' }),
                el('div', {}, [modeNew, el('label', { for: 'csod-pl-mode-new', text: ' A new playlist' })]),
                el('div', { style: 'padding-left:22px;' }, [el('label', { for: 'csod-pl-title', text: 'Title ' }), titleInput])
            ]);
            let modeTarget = null;
            if (target) {
                modeTarget = el('input', { type: 'radio', name: 'csod-pl-mode', id: 'csod-pl-mode-target' });
                where.appendChild(el('div', {}, [modeTarget, el('label', { for: 'csod-pl-mode-target',
                    text: ' The playlist open now: "' + target.title + '" (items are added at the end; items already in it are skipped)' })]));
            }
            box.appendChild(where);

            // What to copy
            const cbDesc = el('input', { type: 'checkbox', id: 'csod-pl-desc', checked: !!pl.description, disabled: !pl.description });
            const cbPriv = el('input', { type: 'checkbox', id: 'csod-pl-priv', checked: true });
            const nComments = file.items.filter(function (x) { return x.comment; }).length;
            const cbComm = el('input', { type: 'checkbox', id: 'csod-pl-comm', checked: nComments > 0, disabled: !nComments });
            const hasImage = !!(pl.coverImage && pl.coverImage.data);
            const cbCover = el('input', { type: 'checkbox', id: 'csod-pl-cover', checked: hasImage, disabled: !hasImage });
            box.appendChild(el('div', { style: 'display:flex;flex-wrap:wrap;gap:6px 20px;' }, [
                el('span', {}, [cbDesc, el('label', { for: 'csod-pl-desc', text: ' Description' + (pl.description ? '' : ' (none)') })]),
                el('span', {}, [cbPriv, el('label', { for: 'csod-pl-priv', text: ' Privacy (' + (pl.isPrivate ? 'Private' : 'Public') + ')' })]),
                el('span', {}, [cbComm, el('label', { for: 'csod-pl-comm', text: ' Item comments (' + nComments + ')' })]),
                el('span', {}, [cbCover, el('label', { for: 'csod-pl-cover', text: ' Cover image' + (hasImage ? '' : pl.hasCustomImage ? ' (not in the file)' : ' (default)') })])
            ]));

            const status = el('div', { role: 'status', text: 'Checking the catalog...', style: 'color:#525252;' });
            box.appendChild(status);

            // Items table (filled in once the catalog check is done)
            const tableWrap = el('div', { style: 'flex:1;min-height:160px;overflow:auto;border:1px solid #c6c6c6;' });
            box.appendChild(tableWrap);

            const notes = [];
            if (pl.hasCustomImage && !hasImage) notes.push('The playlist has its own cover image, but the file does not include it' +
                (pl.coverImageError ? ' (it could not be read when exported)' : '') + '. Replace the image on the new playlist by hand.');
            notes.push('Items are added in the order shown. Trainings you cannot see in the catalog cannot be added.');
            box.appendChild(el('p', { style: 'margin:0;color:#525252;font-size:12px;', text: notes.join(' ') }));

            const cancel = el('button', { type: 'button', text: 'Cancel', style: BTN_SECONDARY });
            const ok = el('button', { type: 'button', text: 'Import', style: BTN_PRIMARY, disabled: true });
            box.appendChild(el('div', { style: 'display:flex;justify-content:flex-end;gap:8px;' }, [cancel, ok]));

            let plan = null;
            function close(result) {
                d.overlay.remove();
                document.removeEventListener('keydown', onKey, true);
                resolve(result);
            }
            function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(null); } }

            function limitNote() {
                if (!plan) return;
                const n = plan.rows.filter(function (r) { return r.include; }).length;
                const limit = (target && modeTarget && modeTarget.checked ? target.limit - target.count : (pl.itemLimit || DEFAULT_ITEM_LIMIT));
                const found = plan.rows.filter(function (r) { return r.include && /^(same|id|title|choose|link|linkById)$/.test(r.status); }).length;
                status.textContent = count(n, 'item') + ' will be imported (' + found + ' confirmed). ' +
                    (n > limit ? 'That is more than the ' + limit + ' this playlist can hold; the rest will fail. ' : '') +
                    (plan.searchWorks ? '' : 'The catalog search did not work, so trainings could not be checked first. ');
            }

            cancel.addEventListener('click', function () { close(null); });
            ok.addEventListener('click', function () {
                const intoTarget = !!(modeTarget && modeTarget.checked);
                const title = titleInput.value.trim();
                if (!intoTarget && !title) { alert('Enter a playlist title.'); titleInput.focus(); return; }
                finalizePlan(plan);
                if (!plan.rows.some(function (r) { return r.include; }) && !confirm('No items are selected. Create an empty playlist?')) return;
                close({ plan: plan, title: title, targetId: intoTarget ? target.id : null,
                    description: cbDesc.checked, privacy: cbPriv.checked, comments: cbComm.checked, coverImage: cbCover.checked });
            });
            if (modeTarget) {
                // Replacing the open playlist's own image is left off unless ticked again.
                [modeNew, modeTarget].forEach(function (r) { r.addEventListener('change', function () {
                    titleInput.disabled = modeTarget.checked;
                    if (hasImage) cbCover.checked = !modeTarget.checked;
                    limitNote();
                }); });
            }

            document.addEventListener('keydown', onKey, true);
            document.body.appendChild(d.overlay);
            titleInput.focus();

            buildPlan(file, target ? target.id : null, function (n, total) {
                status.textContent = 'Checking the catalog... ' + n + ' of ' + total;
            }).then(function (p) {
                plan = p;
                tableWrap.appendChild(itemsTable(plan, limitNote));
                limitNote();
                ok.disabled = false;
            }, function (e) {
                status.textContent = 'The check failed: ' + e.message;
            });
        });
    }

    function showResult(report, created) {
        const d = overlayBox(report.created ? 'Playlist created' : 'Items added');
        const box = d.box;
        const lines = [count(report.added.length, 'item') + ' added.'];
        if (report.failed.length) lines.push(count(report.failed.length, 'item') + ' could not be added.');
        if (report.skipped.length) lines.push(count(report.skipped.length, 'item') + ' skipped.');
        box.appendChild(el('p', { style: 'margin:0;', text: lines.join(' ') }));
        const list = el('ul', { style: 'margin:0;overflow:auto;max-height:50vh;' });
        report.failed.forEach(function (x) { list.appendChild(el('li', { text: 'Not added: ' + x.title + ' (' + x.reason + ')' })); });
        report.skipped.forEach(function (x) { list.appendChild(el('li', { text: 'Skipped: ' + x.title + ' (' + x.reason + ')' })); });
        report.warnings.forEach(function (x) { list.appendChild(el('li', { text: x })); });
        if (list.childNodes.length) box.appendChild(list);
        if (created && created.hasCustomImage && report.created && !report.coverImage && !report.coverImageFailed) {
            box.appendChild(el('p', { style: 'margin:0;', text: 'The cover image was not copied. Replace it by hand if you want it.' }));
        }
        const close = el('button', { type: 'button', text: 'Close', style: BTN_SECONDARY });
        const open = el('button', { type: 'button', text: 'Open playlist', style: BTN_PRIMARY });
        close.addEventListener('click', function () { d.overlay.remove(); });
        open.addEventListener('click', function () { openPlaylist(report.playlistId); });
        box.appendChild(el('div', { style: 'display:flex;justify-content:flex-end;gap:8px;' }, [close, open]));
        document.body.appendChild(d.overlay);
        open.focus();
    }

    /** The playlist open now, if items can be added to it. */
    async function currentTarget() {
        const id = currentPlaylistId();
        if (!id) return null;
        try {
            const meta = dataList(await api('GET', userPlaylistPath(id) + '/MetaData/?numFollowers=11'))[0];
            if (!meta || meta.allowAddTrainings === false) return null;
            const total = await api('GET', userPlaylistPath(id) + '/TrainingItems?pageNum=1&pageSize=1');
            return { id: id, title: meta.title && meta.title.text, limit: meta.playlistItemMaxLimit || DEFAULT_ITEM_LIMIT,
                count: (total && total.totalRecords) || 0 };
        } catch (e) {
            console.warn('[playlist import] Could not read the open playlist:', e);
            return null;
        }
    }

    async function importPlaylist(button, fileObj) {
        if (busy) return;
        let list;
        try {
            list = playlistsInFile(await readFile(fileObj));
        } catch (e) {
            console.error('[playlist import]', e);
            alert('Import failed.\n\n' + e.message + '\n\nNo playlist was created.');
            return;
        }
        if (list.length === 1) return importOne(button, list[0]);
        const choice = await importChoice(fileObj.name || 'the file', list);
        if (!choice) return;
        if (!choice.all) return importOne(button, list[choice.index] || list[0]);
        const setup = await importAllDialog(fileObj.name || 'the file', list);
        if (setup) await importAll(setup.chosen, setup.opts);
    }

    async function importOne(button, file) {
        const label = button.textContent;
        try {
            const opts = await showDialog(file, await currentTarget());
            if (!opts) return;
            button.disabled = true;
            const report = await runImport(file, opts.plan, opts, function (n, total) { button.textContent = 'Importing ' + n + ' of ' + total + '...'; });
            showResult(report, file.playlist);
        } catch (e) {
            console.error('[playlist import]', e);
            const r = e.report;
            alert('Import failed.\n\n' + e.message + (r && r.playlistId
                ? '\n\n' + (r.created ? 'The playlist was created' : 'The playlist was changed') + ' before the error (' + count(r.added.length, 'item') +
                  ' added). Open it from My Playlists to finish it by hand or delete it.'
                : '\n\nNo playlist was created.'));
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
    }

    // ---------- Several playlists: shared dialog pieces ----------

    let busy = false;
    function setBusy(on) {
        busy = on;
        [exportBtn, exportManyBtn, importBtn].forEach(function (b) { if (b) b.disabled = on; });
    }

    /** A dialog with a body and a button row. onEscape runs when Escape is pressed. */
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

    const LIST_BOX = 'flex:1;min-height:160px;overflow:auto;border:1px solid #c6c6c6;border-radius:4px;padding:2px 8px;';
    const PICK_ROW = 'display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px solid #f0f0f0;cursor:pointer;';
    const BAR_ROW = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
    const MUTED = 'color:#525252;font-size:12px;';
    const MARK = { ok: '#0E6027', warn: '#8E6A00', bad: '#A2191F', none: '#525252' };

    function playlistUrl(id) { return '/ui/lms-learner-playlist/PlaylistDetails?playlistId=' + encodeURIComponent(id); }

    // ---------- Export playlists: choose them from your playlist list, then read each one ----------

    const PICK_SIZE = 50;

    /** Resolves with [{ id, title }] in the order ticked, or null when cancelled. */
    function pickPlaylists() {
        return new Promise(function (resolve) {
            const chosen = new Map();   // id -> title, kept across searches, pages and lists
            const lists = {};           // source -> { pageCount, total, pages: { n: items } }
            let source = 'mine', keyword = '', page = 1, shown = [], matches = null, loading = 0;

            const d = modal('Export playlists', function () { finish(null); });
            const sourceSel = el('select', { style: 'font:inherit;padding:4px;', 'aria-label': 'Which playlists' },
                Object.keys(LIST_SOURCES).map(function (k) { return el('option', { value: k, text: LIST_SOURCES[k].label }); }));
            const search = el('input', { type: 'search', placeholder: 'Words in the title (blank for all)', 'aria-label': 'Search playlists',
                style: 'flex:1;min-width:180px;font:inherit;padding:4px 6px;border:1px solid #8d8d8d;border-radius:3px;' });
            const rows = el('div', { style: LIST_BOX });
            const prev = dlgButton('Previous', false), next = dlgButton('Next', false);
            const pageInfo = el('span', { style: MUTED });
            const all = dlgButton('Select all on this page', false);
            const allMatches = dlgButton('Select all matches', false);
            const none = dlgButton('Clear selection', false);
            const countEl = el('span', { role: 'status', style: MUTED });
            const cancel = dlgButton('Cancel', false, function () { finish(null); });
            const go = dlgButton('Export', true, function () {
                if (!chosen.size) return;
                finish(Array.from(chosen, function (x) { return { id: x[0], title: x[1] }; }));
            });

            d.body.appendChild(el('p', { style: 'margin:0;', text: 'Search, tick the playlists you want (ticks are kept when you search again, change page or switch lists), then click Export. Searching reads every page of the list first.' }));
            d.body.appendChild(el('div', { style: BAR_ROW }, [sourceSel, search, dlgButton('Search', false, doSearch)]));
            d.body.appendChild(rows);
            d.body.appendChild(el('div', { style: BAR_ROW }, [prev, next, pageInfo]));
            d.body.appendChild(el('div', { style: BAR_ROW }, [all, allMatches, none, countEl]));
            d.foot.appendChild(cancel);
            d.foot.appendChild(go);

            function finish(result) { loading++; d.close(); resolve(result); }
            function say(t) { rows.textContent = ''; rows.appendChild(el('p', { style: MUTED, text: t })); }
            function refresh() {
                countEl.textContent = chosen.size ? chosen.size + ' selected' : 'Tick the playlists to export';
                go.disabled = !chosen.size;
                go.textContent = chosen.size ? 'Export ' + count(chosen.size, 'playlist') : 'Export';
            }

            function draw(pages, totalText) {
                rows.textContent = '';
                if (!shown.length) say(keyword ? 'No playlists match "' + keyword + '".' : 'No playlists.');
                shown.forEach(function (p) {
                    const box = el('input', { type: 'checkbox', checked: chosen.has(p.id), 'aria-label': 'Export ' + (p.title || 'untitled playlist') });
                    box.addEventListener('change', function () { if (box.checked) chosen.set(p.id, p.title); else chosen.delete(p.id); refresh(); });
                    rows.appendChild(el('label', { style: PICK_ROW }, [box, el('span', {}, [
                        el('b', { text: p.title || '(untitled)' }),
                        el('div', { style: MUTED, text: count(p.followers, 'follower') })
                    ])]));
                });
                pageInfo.textContent = 'Page ' + page + ' of ' + pages + ' (' + totalText + ')';
                prev.disabled = page <= 1;
                next.disabled = page >= pages;
                allMatches.style.display = matches && matches.length > shown.length ? '' : 'none';
                allMatches.textContent = 'Select all ' + (matches ? matches.length : '') + ' matches';
            }

            async function getPage(src, n) {
                const l = lists[src] = lists[src] || { pageCount: 1, total: 0, pages: {} };
                if (!l.pages[n]) {
                    const r = await listPage(src, n);
                    l.pages[n] = r.items;
                    l.pageCount = r.pageCount;
                    l.total = r.totalCount;
                }
                return l;
            }

            async function getAll(src, mine) {
                let l = await getPage(src, 1);
                for (let n = 2; n <= l.pageCount; n++) {
                    if (mine !== loading) return null;
                    if (!l.pages[n]) say('Reading ' + LIST_SOURCES[src].label.toLowerCase() + '... page ' + n + ' of ' + l.pageCount);
                    l = await getPage(src, n);
                }
                const seen = {}, out = [];
                for (let n = 1; n <= l.pageCount; n++) {
                    (l.pages[n] || []).forEach(function (p) { if (!seen[p.id]) { seen[p.id] = true; out.push(p); } });
                }
                return out;
            }

            async function load() {
                const mine = ++loading;
                say('Loading...');
                try {
                    if (keyword) {
                        const everything = await getAll(source, mine);
                        if (mine !== loading || !everything) return;
                        const words = norm(keyword).split(' ');
                        matches = everything.filter(function (p) {
                            const t = norm(p.title);
                            return p.id.toLowerCase() === keyword.toLowerCase() || words.every(function (w) { return t.indexOf(w) >= 0; });
                        });
                        const pages = Math.max(1, Math.ceil(matches.length / PICK_SIZE));
                        if (page > pages) page = pages;
                        shown = matches.slice((page - 1) * PICK_SIZE, page * PICK_SIZE);
                        draw(pages, count(matches.length, 'match', 'matches') + ' in ' + everything.length);
                    } else {
                        matches = null;
                        const l = await getPage(source, page);
                        if (mine !== loading) return;
                        shown = l.pages[page];
                        draw(l.pageCount, count(l.total, 'playlist'));
                    }
                } catch (e) {
                    if (mine === loading) say('Could not load the playlists: ' + e.message);
                }
            }

            function doSearch() { keyword = search.value.trim(); page = 1; load(); }
            search.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
            sourceSel.addEventListener('change', function () { source = sourceSel.value; page = 1; load(); });
            prev.addEventListener('click', function () { if (page > 1) { page--; load(); } });
            next.addEventListener('click', function () { page++; load(); });
            all.addEventListener('click', function () { shown.forEach(function (p) { chosen.set(p.id, p.title); }); load(); refresh(); });
            allMatches.addEventListener('click', function () { (matches || []).forEach(function (p) { chosen.set(p.id, p.title); }); load(); refresh(); });
            none.addEventListener('click', function () { chosen.clear(); load(); refresh(); });

            refresh();
            load();
            search.focus();
        });
    }

    async function exportMany() {
        if (busy) return;
        const list = await pickPlaylists();
        if (!list || !list.length) return;
        const fmt = await chooseFormat(list.length);
        if (!fmt) return;
        setBusy(true);
        const stop = { cancelled: false };
        let running = true;
        const d = modal('Export ' + count(list.length, 'playlist'), function () { if (running) halt(); else d.close(); });
        const status = el('div', { role: 'status', text: 'Starting...' });
        const bar = el('progress', { max: list.length, value: 0, style: 'width:100%;' });
        const stopBtn = dlgButton('Stop', false, function () { if (running) halt(); else d.close(); });
        d.body.appendChild(status);
        d.body.appendChild(bar);
        d.foot.appendChild(stopBtn);
        function halt() { stop.cancelled = true; status.textContent = 'Stopping after the playlist being read...'; }
        try {
            const file = await readExportMany(list, function (n, total, title) {
                status.textContent = 'Reading ' + n + ' of ' + total + ': ' + title + '...';
                bar.value = n - 1;
            }, stop, { images: fmt.json && fmt.images !== false });
            running = false;
            bar.value = list.length;
            if (file.summary.playlists) {
                d.close();
                previewFiles(file, fmt);
                return;
            }
            status.textContent = 'No playlists were read, so there is nothing to save.';
            const notes = exportNotes(file);
            if (notes.length) d.body.appendChild(el('ul', { style: 'margin:0;' }, notes.map(function (t) { return el('li', { text: t }); })));
        } catch (e) {
            running = false;
            console.error('[playlist export]', e);
            status.textContent = 'Export failed: ' + e.message;
        } finally {
            running = false;
            stopBtn.textContent = 'Close';
            setBusy(false);
        }
    }

    // ---------- Save as: choose formats, preview, save ----------

    const FMT_KEY = 'csod-pl-format';

    /** How to save an export of n playlists. Resolves { html, json, xlsx } or null. Remembers the choice. */
    function chooseFormat(n) {
        return new Promise(function (resolve) {
            let saved = { html: true, json: true, xlsx: false, images: true };
            try { saved = Object.assign(saved, JSON.parse(W.localStorage.getItem(FMT_KEY) || '{}')); } catch (e) { /* default */ }
            const d = modal(n > 1 ? 'Export ' + n + ' playlists' : 'Export playlist', function () { done(null); });
            const html = el('input', { type: 'checkbox', checked: !!saved.html });
            const json = el('input', { type: 'checkbox', checked: !!saved.json });
            const xlsx = el('input', { type: 'checkbox', checked: !!saved.xlsx });
            const images = el('input', { type: 'checkbox', checked: saved.images !== false, disabled: !saved.json });
            json.addEventListener('change', function () { images.disabled = !json.checked; });
            const warn = el('div', { role: 'alert', style: 'color:#A2191F;' });
            const option = function (box, title, text) {
                return el('label', { style: PICK_ROW }, [box, el('span', {}, [el('b', { text: title }), el('div', { style: MUTED, text: text })])]);
            };
            d.body.appendChild(el('p', { style: 'margin:0;', text: (n > 1 ? 'Export ' + n + ' playlists' : 'Export this playlist') +
                ': title, description, privacy setting, cover image and every item in order, with comments. The script only reads; it changes nothing.' }));
            d.body.appendChild(el('p', { style: 'margin:6px 0 0;font-weight:600;', text: 'Save as' }));
            d.body.appendChild(option(html, 'HTML document', n > 1 ? 'Readable, and prints with one playlist per page.' : 'Readable and printable.'));
            d.body.appendChild(option(json, 'JSON file', 'Every value. This is the file "Import playlist(s)" uses, so tick it to copy ' + (n > 1 ? 'these playlists' : 'this playlist') + '.'));
            d.body.appendChild(el('label', { style: PICK_ROW + 'margin-left:26px;' }, [images, el('span', {}, [el('b', { text: 'Include cover images in the JSON file' }),
                el('div', { style: MUTED, text: 'So import can copy them. Each custom image adds its size to the file' + (n > 1 ? ' (an image used by several playlists is saved once)' : '') + '.' })])]));
            d.body.appendChild(option(xlsx, 'Excel summary', 'A Playlists sheet and an Items sheet, one row each. For Excel, Power BI or a database.'));
            d.body.appendChild(el('p', { style: 'margin:0;' + MUTED, text: 'You see a preview before anything is saved.' }));
            d.body.appendChild(warn);
            d.foot.appendChild(dlgButton('Cancel', false, function () { done(null); }));
            d.foot.appendChild(dlgButton('Export', true, function () {
                const fmt = { html: html.checked, json: json.checked, xlsx: xlsx.checked, images: images.checked };
                if (!fmt.html && !fmt.json && !fmt.xlsx) { warn.textContent = 'Tick at least one.'; return; }
                try { W.localStorage.setItem(FMT_KEY, JSON.stringify(fmt)); } catch (e) { /* not remembered */ }
                done(fmt);
            }));
            function done(r) { d.close(); resolve(r); }
        });
    }

    function exportBaseName(file) {
        const date = new Date().toISOString().slice(0, 10);
        if (file.format === MULTI_FORMAT) return 'Playlists (' + file.playlists.length + ') ' + date;
        return safeFileName(file.playlist.title) + ' (playlist) ' + date;
    }

    function saveFiles(file, fmt) {
        const name = exportBaseName(file);
        const saved = [];
        let delay = 0;
        // Browsers may drop downloads started at the same moment: space them out.
        const later = function (fn) { setTimeout(fn, delay); delay += 400; };
        if (fmt.html) { saved.push(name + '.html'); later(function () { download(name + '.html', renderHtml(file), 'text/html'); }); }
        if (fmt.json) { saved.push(name + '.json'); later(function () { download(name + '.json', JSON.stringify(file, null, 2), 'application/json'); }); }
        if (fmt.xlsx) { saved.push(name + '.xlsx'); later(function () { download(name + '.xlsx', buildXlsx(file), XLSX_MIME); }); }
        return saved;
    }

    /** Notes about an export: what failed, was stopped, or may not import. */
    function exportNotes(file) {
        const notes = [];
        const sum = file.summary || {};
        if (file.format === MULTI_FORMAT) {
            if (sum.stopped) notes.push('Stopped after ' + (sum.playlists + sum.failed) + ' of ' + sum.requested + ' playlists.');
            (file.failed || []).forEach(function (f) { notes.push('Not exported: ' + f.title + ' (' + f.error + ')'); });
        }
        if (sum.linksWithoutAddress) notes.push(count(sum.linksWithoutAddress, 'link item') + ' without a web address: Cornerstone does not provide it. ' +
            'On this portal they import by ID. For another portal, type each address into the JSON file (look for "url": "") or enter it when importing.');
        if (sum.inactiveItems) notes.push(count(sum.inactiveItems, 'item') + ' are inactive and may not import.');
        if (file.format === MULTI_FORMAT) {
            if (sum.coverImages) notes.push('The JSON file includes ' + count(sum.coverImages, 'cover image') + ' (' + megabytes(sum.coverImageBytes || 0) + ').');
            const big = Object.keys(file.images || {}).filter(function (k) { return (file.images[k].size || 0) > MAX_UPLOAD_BYTES; }).length;
            if (big) notes.push(count(big, 'cover image') + ' over 120 KB: the import uploads a smaller copy.');
            if (sum.coverImagesNotRead) notes.push(count(sum.coverImagesNotRead, 'cover image') + ' could not be read, so ' + (sum.coverImagesNotRead === 1 ? 'that playlist imports' : 'those playlists import') + ' with the default image.');
        } else {
            const pl = file.playlist || {};
            if (pl.coverImage && pl.coverImage.data) notes.push('The JSON file includes the cover image (' + megabytes(pl.coverImage.size || 0) + ')' +
                (pl.coverImage.size > MAX_UPLOAD_BYTES ? '. It is over 120 KB, so the import uploads a smaller copy.' : '.'));
            if (pl.coverImageError) notes.push('The cover image could not be read (' + pl.coverImageError + '), so the playlist imports with the default image.');
        }
        return notes;
    }

    // Shows the HTML document before anything is saved. The frame is sandboxed: no scripts run in it, and links open
    // in a new tab. A srcdoc page resolves "#p1" against this page's address, so the contents links would load
    // Cornerstone in the frame: this page scrolls the frame to the playlist instead.
    function previewFiles(file, fmt) {
        const list = playlistsOf(file);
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
        frame.srcdoc = renderHtml(file).replace('<head>', '<head><base target="_blank">');
        const kinds = [fmt.html ? 'HTML' : '', fmt.json ? 'JSON' : '', fmt.xlsx ? 'Excel' : ''].filter(Boolean);
        const what = kinds.length > 1 ? kinds.slice(0, -1).join(', ') + ' and ' + kinds[kinds.length - 1] : kinds[0];
        const sheets = fmt.xlsx ? summarySheets(file) : [];
        d.body.appendChild(el('p', { style: 'margin:0;', text: (list.length > 1 ? 'The ' + list.length + ' playlists' : 'The playlist') +
            ' as the HTML document shows ' + (list.length > 1 ? 'them' : 'it') + '. Check it, then save.' +
            (fmt.html ? '' : ' The HTML document will not be saved, as you chose.') +
            (fmt.json ? '' : ' No JSON file will be saved, so this export cannot be imported.') +
            (sheets.length ? ' The Excel summary has ' + sheets.map(function (sh) { return sh.name + ' (' + count(sh.rows.length, 'row') + ')'; }).join(', ') + '.' : '') }));
        const notes = exportNotes(file);
        if (notes.length) {
            d.body.appendChild(el('ul', { style: 'margin:0;max-height:20vh;overflow:auto;' }, notes.map(function (t) { return el('li', { text: t }); })));
        }
        d.body.appendChild(frame);
        d.foot.appendChild(dlgButton('Close without saving', false, function () { d.close(); }));
        d.foot.appendChild(dlgButton('Save ' + what, true, function () { d.close(); saveFiles(file, fmt); }));
    }

    // ---------- Import playlist(s): one, or all of them ----------

    /** A file with several playlists: resolves { all: true }, { index }, or null. */
    function importChoice(fileName, list) {
        return new Promise(function (resolve) {
            const d = modal('Import playlists', function () { done(null); });
            const all = el('input', { type: 'radio', name: 'csod-pl-imp', checked: true });
            const one = el('input', { type: 'radio', name: 'csod-pl-imp' });
            const sel = el('select', { style: 'font:inherit;max-width:100%;margin-top:4px;', 'aria-label': 'Playlist to import' },
                list.map(function (f, i) { return el('option', { value: String(i), text: (f.playlist.title || 'Untitled') + ' (' + count(f.items.length, 'item') + ')' }); }));
            sel.addEventListener('change', function () { one.checked = true; });
            d.body.appendChild(el('p', { style: 'margin:0;', text: '"' + fileName + '" has ' + count(list.length, 'playlist') + '.' }));
            d.body.appendChild(el('label', { style: PICK_ROW }, [all, el('span', {}, [
                el('b', { text: 'Import all ' + list.length + ' playlists' }),
                el('div', { style: MUTED, text: 'Set each title, check them all against the catalog, then create every one you keep. Each becomes a new playlist.' })])]));
            d.body.appendChild(el('label', { style: PICK_ROW }, [one, el('span', {}, [
                el('b', { text: 'Import one playlist' }),
                el('div', { style: MUTED, text: 'Create a new playlist from it, or add its items to the playlist open now.' }), sel])]));
            d.foot.appendChild(dlgButton('Cancel', false, function () { done(null); }));
            d.foot.appendChild(dlgButton('Continue', true, function () { done(one.checked ? { index: parseInt(sel.value, 10) || 0 } : { all: true }); }));
            function done(r) { d.close(); resolve(r); }
        });
    }

    /** Titles and options for importing several playlists. Resolves { chosen: [{ file, title }], opts } or null. */
    function importAllDialog(fileName, list) {
        return new Promise(function (resolve) {
            const d = modal('Import ' + count(list.length, 'playlist'), function () { done(null); });
            const defaultTitle = function (f, suffix) {
                const same = f.source && f.source.portal === W.location.host;
                return (f.playlist.title || '') + (suffix !== undefined ? suffix : (same ? ' (copy)' : ''));
            };
            const lines = list.map(function (f) {
                const use = el('input', { type: 'checkbox', checked: true, 'aria-label': 'Import ' + (f.playlist.title || 'this playlist') });
                const title = el('input', { type: 'text', value: defaultTitle(f), 'aria-label': 'Title for ' + (f.playlist.title || 'this playlist'),
                    style: 'font:inherit;width:100%;padding:4px 6px;border:1px solid #8d8d8d;border-radius:3px;box-sizing:border-box;' });
                use.addEventListener('change', function () { title.disabled = !use.checked; refresh(); });
                const info = count(f.items.length, 'item') + (f.items.some(function (x) { return x.comment; }) ? ', with comments' : '') +
                    ' · ' + (f.playlist.isPrivate ? 'Private' : 'Public') + ' · from ' + ((f.source && f.source.portal) || 'unknown portal');
                return { f: f, use: use, title: title, row: el('div', { style: PICK_ROW + 'cursor:default;' }, [use,
                    el('div', { style: 'flex:1;' }, [title, el('div', { style: MUTED, text: info })])]) };
            });
            const suffix = el('input', { type: 'text', value: ' (copy)', 'aria-label': 'Text to add to each title', style: 'font:inherit;width:120px;padding:4px 6px;' });
            const apply = dlgButton('Apply to all titles', false, function () { lines.forEach(function (l) { l.title.value = defaultTitle(l.f, suffix.value); }); });
            const cbDesc = el('input', { type: 'checkbox', checked: true });
            const cbPriv = el('input', { type: 'checkbox', checked: true });
            const cbComm = el('input', { type: 'checkbox', checked: true });
            const nImages = list.filter(function (f) { return f.playlist.coverImage && f.playlist.coverImage.data; }).length;
            const nNoImage = list.filter(function (f) { return f.playlist.hasCustomImage && !(f.playlist.coverImage && f.playlist.coverImage.data); }).length;
            const cbCover = el('input', { type: 'checkbox', checked: nImages > 0, disabled: !nImages });
            const warn = el('div', { role: 'alert', style: 'color:#A2191F;' });
            const go = dlgButton('Check playlists', true, function () {
                const chosen = lines.filter(function (l) { return l.use.checked; }).map(function (l) { return { file: l.f, title: l.title.value.trim() }; });
                if (!chosen.length) { warn.textContent = 'Tick at least one playlist.'; return; }
                if (chosen.some(function (c) { return !c.title; })) { warn.textContent = 'Every ticked playlist needs a title.'; return; }
                done({ chosen: chosen, opts: { description: cbDesc.checked, privacy: cbPriv.checked, comments: cbComm.checked, coverImage: cbCover.checked } });
            });
            function refresh() {
                const n = lines.filter(function (l) { return l.use.checked; }).length;
                go.textContent = n ? 'Check ' + count(n, 'playlist') : 'Check playlists';
            }
            function done(r) { d.close(); resolve(r); }

            d.body.appendChild(el('p', { style: 'margin:0;', text: 'From "' + fileName + '". Untick any you do not want and set each title. Next, the script checks every item against the catalog and shows what it found; nothing is created until you click Create.' }));
            d.body.appendChild(el('div', { style: BAR_ROW }, [el('span', { text: 'Add to each original title:' }), suffix, apply]));
            d.body.appendChild(el('div', { style: LIST_BOX }, lines.map(function (l) { return l.row; })));
            d.body.appendChild(el('div', { style: 'display:flex;flex-wrap:wrap;gap:6px 20px;' }, [
                el('label', {}, [cbDesc, ' Descriptions']), el('label', {}, [cbPriv, ' Privacy settings']), el('label', {}, [cbComm, ' Item comments']),
                el('label', {}, [cbCover, ' Cover images (' + nImages + ')'])]));
            if (nNoImage) d.body.appendChild(el('p', { style: 'margin:0;' + MUTED, text: count(nNoImage, 'playlist') + ' in the file ' +
                (nNoImage === 1 ? 'has its own cover image' : 'have their own cover images') + ' that the file does not include. Replace ' + (nNoImage === 1 ? 'it' : 'those') + ' by hand.' }));
            d.body.appendChild(warn);
            d.foot.appendChild(dlgButton('Cancel', false, function () { done(null); }));
            d.foot.appendChild(go);
            refresh();
        });
    }

    /** Check every chosen playlist, then create the ones kept. chosen: [{ file, title }]. */
    async function importAll(chosen, opts) {
        setBusy(true);
        const stop = { cancelled: false };
        let phase = 'checking';
        const d = modal('Import ' + count(chosen.length, 'playlist'), onCancel);
        const status = el('div', { role: 'status', text: 'Checking the catalog...' });
        const listBox = el('div', { style: LIST_BOX });
        const cancelBtn = dlgButton('Stop', false, onCancel);
        const createBtn = dlgButton('Create playlists', true, function () { if (phase === 'ready' && !createBtn.disabled) createAll(); });
        createBtn.disabled = true;
        d.body.appendChild(status);
        d.body.appendChild(listBox);
        d.body.appendChild(el('p', { style: 'margin:0;' + MUTED, text: 'Open a playlist for its items. You can untick items, choose between trainings with the same title, or enter a missing link address before creating. Items not found are still tried by their original ID.' }));
        d.foot.appendChild(cancelBtn);
        d.foot.appendChild(createBtn);
        const say = function (t) { status.textContent = t; };

        function onCancel() {
            if (phase === 'checking' || phase === 'creating') {
                stop.cancelled = true;
                say(phase === 'creating' ? 'Stopping after the playlist being created...' : 'Stopping...');
                return;
            }
            d.close();
            setBusy(false);
        }

        const view = chosen.map(function (c) {
            const mark = el('span', { text: 'waiting', style: 'margin-left:8px;color:' + MARK.none + ';' });
            const use = el('input', { type: 'checkbox', checked: true, disabled: true, 'aria-label': 'Create ' + c.title });
            const detail = el('div', { style: 'padding:6px 0 6px 24px;' });
            const box = el('details', { style: 'border-bottom:1px solid #f0f0f0;padding:6px 0;' }, [
                el('summary', { style: 'cursor:pointer;' }, [use, ' ', el('b', { text: c.title }),
                    el('span', { style: MUTED, text: ' · ' + count(c.file.items.length, 'item') }), mark]), detail]);
            listBox.appendChild(box);
            const v = { c: c, mark: mark, use: use, detail: detail, box: box, plan: null, done: false };
            use.addEventListener('change', updateButton);
            return v;
        });
        const setMark = function (v, text, kind) { v.mark.textContent = text; v.mark.style.color = MARK[kind] || MARK.none; };

        function checkMark(v) {
            const inc = v.plan.rows.filter(function (r) { return r.include; }).length;
            const review = reviewCount(v.plan);
            const limit = v.c.file.playlist.itemLimit || DEFAULT_ITEM_LIMIT;
            const over = inc > limit ? '; more than the ' + limit + ' a playlist can hold' : '';
            if (review || over) setMark(v, '⚠ ' + count(inc, 'item') + (review ? ', ' + review + ' to review' : '') + over, 'warn');
            else setMark(v, '✓ ready · ' + count(inc, 'item'), 'ok');
        }
        function updateButton() {
            const n = view.filter(function (v) { return v.plan && v.use.checked && !v.done; }).length;
            createBtn.textContent = 'Create ' + count(n, 'playlist');
            createBtn.disabled = phase !== 'ready' || !n;
        }

        const shared = { results: {}, searchWorks: true };
        for (let i = 0; i < view.length; i++) {
            const v = view[i];
            if (stop.cancelled) { setMark(v, 'not checked', 'none'); v.use.checked = false; continue; }
            setMark(v, 'checking...', 'none');
            try {
                v.plan = await buildPlan(v.c.file, null, function (n, total) {
                    say('Checking ' + (i + 1) + ' of ' + view.length + ': ' + v.c.title + ' · item ' + n + ' of ' + total);
                }, shared);
                v.detail.appendChild(itemsTable(v.plan, function () { checkMark(v); }));
                v.use.disabled = false;
                checkMark(v);
                if (reviewCount(v.plan)) v.box.open = true;
            } catch (e) {
                v.use.checked = false;
                setMark(v, '✗ could not be checked: ' + e.message, 'bad');
            }
        }
        const checked = view.filter(function (v) { return v.plan; }).length;
        phase = 'ready';
        stop.cancelled = false;
        cancelBtn.textContent = 'Cancel';
        if (!checked) {
            say('None of the playlists could be checked. Nothing was created.');
            createBtn.style.display = 'none';
            cancelBtn.textContent = 'Close';
            return;
        }
        const toReview = view.filter(function (v) { return v.plan && reviewCount(v.plan); }).length;
        say(count(checked, 'playlist') + ' checked' + (checked < view.length ? ' of ' + view.length : '') +
            (toReview ? '; ' + count(toReview, 'playlist') + ' marked ⚠ ' + (toReview === 1 ? 'has' : 'have') + ' items to review (opened below)' : '; every item was found') +
            (shared.searchWorks ? '' : '. The catalog search did not work, so trainings could not be checked first') +
            '. Nothing has been created yet.');
        updateButton();

        async function createAll() {
            phase = 'creating';
            createBtn.disabled = true;
            cancelBtn.textContent = 'Stop';
            const todo = view.filter(function (v) { return v.plan && v.use.checked && !v.done; });
            todo.forEach(function (v) { v.use.disabled = true; });
            let made = 0, partly = 0, failed = 0;
            for (let k = 0; k < todo.length; k++) {
                const v = todo[k];
                if (stop.cancelled) break;
                setMark(v, 'creating...', 'none');
                const opt = { title: v.c.title, targetId: null, description: opts.description, privacy: opts.privacy, comments: opts.comments, coverImage: opts.coverImage };
                let report = null, error = null;
                try {
                    report = await runImport(v.c.file, finalizePlan(v.plan), opt, function (n, total) {
                        say('Creating ' + (k + 1) + ' of ' + todo.length + ': ' + v.c.title + ' · item ' + n + ' of ' + total);
                    });
                } catch (e) {
                    console.error('[playlist import]', e);
                    error = e;
                    report = e.report && e.report.playlistId ? e.report : null;
                }
                if (!report) {
                    failed++;
                    v.use.disabled = false;
                    setMark(v, '✗ not created: ' + error.message, 'bad');
                    continue;
                }
                v.done = true;
                made++;
                const trouble = report.failed.length || error;
                if (trouble) partly++;
                setMark(v, (trouble ? '⚠ created · ' : '✓ created · ') + count(report.added.length, 'item') + ' added' +
                    (report.failed.length ? ', ' + report.failed.length + ' not added' : '') + (error ? ', then stopped' : ''), trouble ? 'warn' : 'ok');
                const notes = el('ul', { style: 'margin:4px 0 0;' });
                if (error) notes.appendChild(el('li', { text: 'Stopped with an error: ' + error.message }));
                report.failed.forEach(function (x) { notes.appendChild(el('li', { text: 'Not added: ' + x.title + ' (' + x.reason + ')' })); });
                report.skipped.forEach(function (x) { notes.appendChild(el('li', { text: 'Skipped: ' + x.title + ' (' + x.reason + ')' })); });
                report.warnings.forEach(function (x) { notes.appendChild(el('li', { text: x })); });
                if (v.c.file.playlist.hasCustomImage && !report.coverImage && !report.coverImageFailed) notes.appendChild(el('li', { text: 'The cover image was not copied; replace it by hand if you want it.' }));
                v.detail.textContent = '';
                v.detail.appendChild(el('a', { href: playlistUrl(report.playlistId), target: '_blank', rel: 'noopener', text: 'Open the new playlist' }));
                if (notes.childNodes.length) { v.detail.appendChild(notes); if (trouble) v.box.open = true; }
            }
            const left = todo.filter(function (v) { return !v.done; });
            say('Created ' + count(made, 'playlist') + (partly ? ' (' + partly + ' with items not added: open them for details)' : '') +
                (failed ? '; ' + failed + ' could not be created' : '') +
                (stop.cancelled && left.length > failed ? '; stopped with ' + (left.length - failed) + ' not created' : '') + '.');
            stop.cancelled = false;
            phase = 'ready';
            cancelBtn.textContent = 'Close';
            if (left.length) {
                updateButton();
                createBtn.textContent = 'Try the ' + count(left.length, 'playlist') + ' again';
            } else {
                createBtn.style.display = 'none';
                phase = 'done';
            }
        }
    }

    // ---------- Toolbar ----------

    function toolbar() {
        let bar = document.getElementById('csod-pl-toolbar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'csod-pl-toolbar';
            bar.setAttribute('role', 'toolbar');
            bar.setAttribute('aria-label', 'Playlist import and export');
            bar.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483000;display:flex;gap:8px;' +
                'font:13px/1.2 Segoe UI,Arial,sans-serif;';
            document.body.appendChild(bar);
        }
        return bar;
    }

    const TOOLBAR_BTN = 'padding:7px 12px;border:1px solid #1048CA;border-radius:4px;background:#fff;color:#1048CA;' +
        'cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.2);font:inherit;';

    const exportBtn = el('button', { type: 'button', id: 'csod-pl-export', text: 'Export playlist',
        title: 'Save this playlist and its items as an HTML document, a JSON file or an Excel summary', style: TOOLBAR_BTN });
    exportBtn.addEventListener('click', function () { if (!busy) exportPlaylist(exportBtn); });

    const exportManyBtn = el('button', { type: 'button', id: 'csod-pl-export-many', text: 'Export playlists',
        title: 'Choose several of your playlists and save them as an HTML document, a JSON file or an Excel summary', style: TOOLBAR_BTN });
    exportManyBtn.addEventListener('click', function () { exportMany(); });

    const fileInput = el('input', { type: 'file', accept: '.json,application/json', style: 'display:none;' });
    const importBtn = el('button', { type: 'button', id: 'csod-pl-import', text: 'Import playlist(s)',
        title: 'Create playlists from a playlist JSON file (one or several), or add one playlist\'s items to the playlist open now', style: TOOLBAR_BTN });
    importBtn.addEventListener('click', function () { if (busy) return; fileInput.value = ''; fileInput.click(); });
    fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files[0]) importPlaylist(importBtn, fileInput.files[0]);
    });

    const bar = toolbar();
    bar.appendChild(exportBtn);
    bar.appendChild(exportManyBtn);
    bar.appendChild(importBtn);
    bar.appendChild(fileInput);

    // "Export playlist" on a playlist's page; "Export playlists" on My Playlists. The pages change
    // without reloading, so check the address whenever it may have changed.
    function onMyPlaylists() { return /\/UsersPlaylists/i.test(W.location.pathname); }
    let lastHref = null;
    function refresh() {
        if (W.location.href === lastHref) return;
        lastHref = W.location.href;
        exportBtn.style.display = currentPlaylistId() ? '' : 'none';
        exportManyBtn.style.display = onMyPlaylists() ? '' : 'none';
    }
    W.addEventListener('popstate', refresh);
    ['pushState', 'replaceState'].forEach(function (k) {
        const orig = W.history && W.history[k];
        if (typeof orig !== 'function') return;
        W.history[k] = function () { const r = orig.apply(this, arguments); setTimeout(refresh, 0); return r; };
    });
    setInterval(refresh, 1000);   // fallback for any other way the page changes its address
    refresh();
})();
