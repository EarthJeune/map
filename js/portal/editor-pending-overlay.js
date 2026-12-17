/**
 * Shared Pending-Approval & Needs-Revision Overlay for all 5 iGUIDE Visual Map Editors:
 *   draw.html (buildings), plot_draw.html (plots), road_draw.html (roads),
 *   tree_draw.html (trees), pill_adjust.html (pills)
 *
 * Keeps the public 3D map strictly Published-only while letting GIS Editors see
 * their submitted ("⏳ For Approval", amber dashed) and returned ("↺ Needs Revision",
 * rose dashed) shapes right on the editor canvas — plus one-click loading of
 * Needs-Revision shapes directly into MapboxDraw for quick vertex edits.
 */
(function (global) {
    'use strict';

    const TOKEN_KEY = 'da_admin_token';
    const SOURCE_ID = 'iguide-pending-overlay-src';
    const LAYER_IDS = [
        'iguide-pending-overlay-fill',
        'iguide-pending-overlay-line',
        'iguide-pending-overlay-points',
        'iguide-pending-overlay-labels'
    ];

    function detectEditorType() {
        const p = String(global.location?.pathname || '').toLowerCase();
        if (p.includes('plot_draw')) return 'plots';
        if (p.includes('road_draw')) return 'roads';
        if (p.includes('tree_draw')) return 'trees';
        if (p.includes('pill_adjust')) return 'pills';
        if (p.includes('draw.html')) return 'buildings';
        return null;
    }

    const EDITOR_TYPE = detectEditorType();
    if (!EDITOR_TYPE) return;

    let trackedMap = null;
    let trackedDraw = null;
    let detectedFetchStation = '';
    let lastStation = '';
    let lastOverlayData = null;
    let overlayVisible = true;
    let refreshTimer = null;

    function attachMapInstance(m) {
        if (!m || trackedMap === m) return;
        trackedMap = m;
        global.__iguideEditorMap = m;
        try {
            m.on('style.load', () => {
                if (lastOverlayData) mountOverlayOnMap(m, lastOverlayData.geojson);
                else scheduleRefresh(300);
            });
            if (typeof m.isStyleLoaded === 'function' && m.isStyleLoaded()) {
                scheduleRefresh(350);
            } else {
                m.once('load', () => scheduleRefresh(350));
            }
        } catch (_) {}
    }

    // Intercept `new mapboxgl.Map(...)` and `new MapboxDraw(...)` so block-scoped `const map` / `const draw` are captured automatically
    try {
        if (global.mapboxgl && typeof global.mapboxgl.Map === 'function' && !global.mapboxgl.Map.__iguideWrapped) {
            const OrigMap = global.mapboxgl.Map;
            const WrappedMap = new Proxy(OrigMap, {
                construct(target, args, newTarget) {
                    const inst = Reflect.construct(target, args, newTarget);
                    attachMapInstance(inst);
                    return inst;
                }
            });
            WrappedMap.__iguideWrapped = true;
            global.mapboxgl.Map = WrappedMap;
        }
    } catch (_) {}

    try {
        if (typeof global.MapboxDraw === 'function' && !global.MapboxDraw.__iguideWrapped) {
            const OrigDraw = global.MapboxDraw;
            const WrappedDraw = new Proxy(OrigDraw, {
                construct(target, args, newTarget) {
                    const inst = Reflect.construct(target, args, newTarget);
                    trackedDraw = inst;
                    global.__iguideEditorDraw = inst;
                    return inst;
                }
            });
            WrappedDraw.__iguideWrapped = true;
            global.MapboxDraw = WrappedDraw;
        }
    } catch (_) {}

    function detectCurrentStation() {
        if (detectedFetchStation && ['lares', 'qares', 'rares', 'cares'].includes(detectedFetchStation)) {
            return detectedFetchStation;
        }
        const candidates = [
            global.activeStation,
            global.currentStation,
            global.selectedStation,
            global.stationId
        ];
        for (const c of candidates) {
            const s = String(c || '').trim().toLowerCase();
            if (['lares', 'qares', 'rares', 'cares'].includes(s)) return s;
        }
        try {
            const qSt = new URLSearchParams(global.location.search).get('station');
            if (qSt && ['lares', 'qares', 'rares', 'cares'].includes(qSt.toLowerCase())) {
                return qSt.toLowerCase();
            }
        } catch (_) {}
        if (global.iGuideEditorBridge && typeof global.iGuideEditorBridge.getContext === 'function') {
            const ctx = global.iGuideEditorBridge.getContext();
            if (ctx && ctx.lockedStation) return ctx.lockedStation;
        }
        return 'lares';
    }

    function getAuthHeaders() {
        const headers = {};
        try {
            const tok = sessionStorage.getItem(TOKEN_KEY) || '';
            if (tok) headers['Authorization'] = `Bearer ${tok}`;
        } catch (_) {}
        return headers;
    }

    function ensureOverlayStyles() {
        if (document.getElementById('iguide-pending-overlay-styles')) return;
        const style = document.createElement('style');
        style.id = 'iguide-pending-overlay-styles';
        style.textContent = `
            #iguide-pending-hud {
                position: fixed;
                top: 64px;
                right: 54px;
                z-index: 940;
                max-width: 320px;
                padding: 10px 12px;
                border-radius: 12px;
                background: rgba(15, 23, 42, 0.94);
                backdrop-filter: blur(12px);
                border: 1px solid rgba(245, 158, 11, 0.42);
                box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
                color: #f8fafc;
                font-family: 'Inter', system-ui, -apple-system, sans-serif;
                font-size: 12px;
                display: none;
                flex-direction: column;
                gap: 8px;
            }
            #iguide-pending-hud.visible { display: flex; }
            #iguide-pending-hud.has-revision { border-color: rgba(244, 63, 94, 0.62); }
            .iph-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
            .iph-pill {
                display: inline-flex; align-items: center; gap: 5px;
                padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 700;
            }
            .iph-pill-amber { background: rgba(245, 158, 11, 0.18); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.45); }
            .iph-pill-rose { background: rgba(244, 63, 94, 0.18); color: #fb7185; border: 1px solid rgba(244, 63, 94, 0.48); }
            .iph-note {
                font-size: 11px; line-height: 1.4; color: #fde68a;
                background: rgba(244, 63, 94, 0.12); border: 1px solid rgba(244, 63, 94, 0.30);
                border-radius: 8px; padding: 6px 8px; max-height: 90px; overflow-y: auto; white-space: pre-wrap;
            }
            .iph-btn {
                border: 1px solid rgba(148, 163, 184, 0.35); background: rgba(30, 41, 59, 0.9);
                color: #f8fafc; border-radius: 8px; padding: 5px 9px; font-size: 11px; font-weight: 700;
                cursor: pointer; transition: background 0.15s;
            }
            .iph-btn:hover { background: rgba(51, 65, 85, 0.95); }
            .iph-btn-rose {
                background: rgba(244, 63, 94, 0.22); border-color: rgba(244, 63, 94, 0.55); color: #fda4af;
            }
            .iph-btn-rose:hover { background: rgba(244, 63, 94, 0.35); }
        `;
        document.head.appendChild(style);
    }

    function ensureHudElement() {
        ensureOverlayStyles();
        let hud = document.getElementById('iguide-pending-hud');
        if (!hud) {
            hud = document.createElement('div');
            hud.id = 'iguide-pending-hud';
            document.body.appendChild(hud);
        }
        return hud;
    }

    function escapeHtml(s) {
        return String(s || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    function renderHud(data) {
        const hud = ensureHudElement();
        if (!data || !data.counts || (data.counts.forApproval === 0 && data.counts.needsRevision === 0)) {
            hud.classList.remove('visible', 'has-revision');
            return;
        }
        const { forApproval, needsRevision } = data.counts;
        hud.classList.add('visible');
        hud.classList.toggle('has-revision', needsRevision > 0);

        const revReqs = (data.requests || []).filter(r => r.status === 'rejected');
        const revNoteHtml = revReqs.length > 0
            ? `<div class="iph-note">${revReqs.map(r => `<strong>Request #${r.id}:</strong> ${escapeHtml(r.reviewer_comment || r.summary)}`).join('<br>')}</div>`
            : '';

        const drawInst = trackedDraw || global.draw;
        const hasDraw = Boolean(drawInst && typeof drawInst.add === 'function');
        const loadBtnHtml = (needsRevision > 0 && hasDraw)
            ? `<button type="button" class="iph-btn iph-btn-rose" id="iph-load-rev-btn">↺ Load Revision into Editor</button>`
            : '';

        hud.innerHTML = `
            <div class="iph-row">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    ${forApproval > 0 ? `<span class="iph-pill iph-pill-amber">⏳ ${forApproval} For Approval</span>` : ''}
                    ${needsRevision > 0 ? `<span class="iph-pill iph-pill-rose">↺ ${needsRevision} Needs Revision</span>` : ''}
                </div>
                <button type="button" class="iph-btn" id="iph-toggle-vis-btn">${overlayVisible ? 'Hide' : 'Show'}</button>
            </div>
            ${revNoteHtml}
            <div class="iph-row">
                ${loadBtnHtml}
                <button type="button" class="iph-btn" id="iph-refresh-btn">↻ Refresh</button>
            </div>
        `;

        document.getElementById('iph-toggle-vis-btn')?.addEventListener('click', () => {
            overlayVisible = !overlayVisible;
            applyOverlayVisibility();
            renderHud(lastOverlayData);
        });
        document.getElementById('iph-refresh-btn')?.addEventListener('click', () => {
            refreshPendingOverlay(true);
        });
        document.getElementById('iph-load-rev-btn')?.addEventListener('click', () => {
            loadRevisionFeaturesIntoDraw();
        });
    }

    function loadRevisionFeaturesIntoDraw() {
        const drawInst = trackedDraw || global.draw;
        if (!lastOverlayData || !lastOverlayData.revisionGeojson || !drawInst || typeof drawInst.add !== 'function') return;
        const revFeats = lastOverlayData.revisionGeojson.features || [];
        if (revFeats.length === 0) return;

        const existing = (typeof drawInst.getAll === 'function') ? (drawInst.getAll()?.features || []) : [];
        const existingIds = new Set(existing.map(f => String((f.properties && f.properties.id) || f.id || '')));

        let addedCount = 0;
        let firstCoord = null;
        revFeats.forEach(f => {
            if (!f || !f.geometry) return;
            const fid = String((f.properties && f.properties.id) || f.id || '');
            // Remove older duplicate in draw canvas if already present so revision geometry replaces it cleanly
            if (fid && existingIds.has(fid)) {
                existing.forEach(ex => {
                    const exId = String((ex.properties && ex.properties.id) || ex.id || '');
                    if (exId === fid && ex.id) {
                        try { drawInst.delete(ex.id); } catch (_) {}
                    }
                });
            }
            try {
                drawInst.add(f);
                addedCount++;
                if (!firstCoord) firstCoord = extractFirstLngLat(f.geometry);
            } catch (_) {}
        });

        if (firstCoord && trackedMap && typeof trackedMap.flyTo === 'function') {
            trackedMap.flyTo({ center: firstCoord, zoom: Math.max(trackedMap.getZoom(), 18.5), duration: 900 });
        }
        const btn = document.getElementById('iph-load-rev-btn');
        if (btn) {
            btn.textContent = `✓ Loaded ${addedCount} item${addedCount === 1 ? '' : 's'} — Edit & Save`;
            btn.disabled = true;
        }
    }

    function extractFirstLngLat(geom) {
        if (!geom || !geom.coordinates) return null;
        let cur = geom.coordinates;
        while (Array.isArray(cur) && Array.isArray(cur[0])) cur = cur[0];
        if (Array.isArray(cur) && cur.length >= 2 && Number.isFinite(Number(cur[0])) && Number.isFinite(Number(cur[1]))) {
            return [Number(cur[0]), Number(cur[1])];
        }
        return null;
    }

    function applyOverlayVisibility() {
        if (!trackedMap) return;
        const vis = overlayVisible ? 'visible' : 'none';
        LAYER_IDS.forEach(lid => {
            if (trackedMap.getLayer(lid)) {
                try { trackedMap.setLayoutProperty(lid, 'visibility', vis); } catch (_) {}
            }
        });
    }

    function mountOverlayOnMap(mapInstance, geojson) {
        if (!mapInstance || !geojson) return;
        if (typeof mapInstance.isStyleLoaded === 'function' && !mapInstance.isStyleLoaded()) {
            mapInstance.once('style.load', () => mountOverlayOnMap(mapInstance, geojson));
            return;
        }
        try {
            if (!mapInstance.getSource(SOURCE_ID)) {
                mapInstance.addSource(SOURCE_ID, { type: 'geojson', data: geojson });
            } else {
                mapInstance.getSource(SOURCE_ID).setData(geojson);
            }
        } catch (_) { return; }

        const vis = overlayVisible ? 'visible' : 'none';
        const colorExpr = [
            'match', ['get', '_overlayStatus'],
            'needs_revision', '#f43f5e',
            '#f59e0b'
        ];

        if (!mapInstance.getLayer('iguide-pending-overlay-fill')) {
            try {
                mapInstance.addLayer({
                    id: 'iguide-pending-overlay-fill',
                    type: 'fill',
                    source: SOURCE_ID,
                    filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
                    layout: { visibility: vis },
                    paint: {
                        'fill-color': colorExpr,
                        'fill-opacity': ['match', ['get', '_overlayStatus'], 'needs_revision', 0.24, 0.16]
                    }
                });
            } catch (_) {}
        }

        if (!mapInstance.getLayer('iguide-pending-overlay-line')) {
            try {
                mapInstance.addLayer({
                    id: 'iguide-pending-overlay-line',
                    type: 'line',
                    source: SOURCE_ID,
                    filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'], true, false],
                    layout: { visibility: vis, 'line-cap': 'round', 'line-join': 'round' },
                    paint: {
                        'line-color': colorExpr,
                        'line-width': ['match', ['get', '_overlayStatus'], 'needs_revision', 3.4, 2.8],
                        'line-dasharray': [3, 2],
                        'line-opacity': 0.95
                    }
                });
            } catch (_) {}
        }

        if (!mapInstance.getLayer('iguide-pending-overlay-points')) {
            try {
                mapInstance.addLayer({
                    id: 'iguide-pending-overlay-points',
                    type: 'circle',
                    source: SOURCE_ID,
                    filter: ['==', ['geometry-type'], 'Point'],
                    layout: { visibility: vis },
                    paint: {
                        'circle-radius': 7,
                        'circle-color': colorExpr,
                        'circle-stroke-width': 2.2,
                        'circle-stroke-color': '#ffffff'
                    }
                });
            } catch (_) {}
        }

        if (!mapInstance.getLayer('iguide-pending-overlay-labels')) {
            try {
                mapInstance.addLayer({
                    id: 'iguide-pending-overlay-labels',
                    type: 'symbol',
                    source: SOURCE_ID,
                    layout: {
                        visibility: vis,
                        'text-field': ['get', '_overlayBadge'],
                        'text-size': 11.5,
                        'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
                        'text-offset': [0, -1.2],
                        'text-allow-overlap': false
                    },
                    paint: {
                        'text-color': colorExpr,
                        'text-halo-color': '#0f172a',
                        'text-halo-width': 1.8
                    }
                });
            } catch (_) {}
        }
    }

    async function refreshPendingOverlay(force = false) {
        if (!trackedMap) return;
        const st = detectCurrentStation();
        if (!force && st === lastStation && lastOverlayData) {
            mountOverlayOnMap(trackedMap, lastOverlayData.geojson);
            return;
        }
        lastStation = st;
        try {
            const resp = await fetch(`/api/admin/editor-pending-overlay?station=${encodeURIComponent(st)}&editor_type=${encodeURIComponent(EDITOR_TYPE)}&t=${Date.now()}`, {
                headers: getAuthHeaders(),
                credentials: 'same-origin'
            });
            if (!resp.ok) return;
            const data = await resp.json();
            if (!data || !data.success) return;
            lastOverlayData = data;
            mountOverlayOnMap(trackedMap, data.geojson);
            renderHud(data);
        } catch (_) {}
    }

    function scheduleRefresh(delayMs = 450) {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => refreshPendingOverlay(true), delayMs);
    }

    // Intercept POST saves and station file loads so station changes & newly submitted features immediately appear
    const origFetch = global.fetch;
    if (typeof origFetch === 'function') {
        global.fetch = function (input, init) {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = String((init && init.method) || 'GET').toUpperCase();
            const stMatch = url.match(/(?:\/api\/|\/)(lares|qares|rares|cares)(?:\/|_)(?:buildings|plots|roads|trees|pin)/i);
            if (stMatch && stMatch[1]) {
                detectedFetchStation = stMatch[1].toLowerCase();
            }
            const p = origFetch.apply(this, arguments);
            if (method === 'POST' && /\/api\/(save|buildings|plots|roads|trees|qares|rares|lares|cares)/i.test(url)) {
                p.then(r => { if (r && r.ok) scheduleRefresh(600); }).catch(() => {});
            } else if (method === 'GET' && /(buildings|plots|roads|trees)\.json|\/api\/(lares|qares|rares|cares)\/(buildings|plots|roads|trees)/i.test(url)) {
                scheduleRefresh(500);
            }
            return p;
        };
    }

    // Fallback poll in case a page attached window.map directly, plus station button click listener
    let tries = 0;
    const bootTimer = setInterval(() => {
        tries++;
        if (trackedMap) {
            clearInterval(bootTimer);
            return;
        }
        const m = global.map;
        if (m && typeof m.addSource === 'function' && typeof m.on === 'function') {
            clearInterval(bootTimer);
            attachMapInstance(m);
        } else if (tries > 60) {
            clearInterval(bootTimer);
        }
    }, 300);

    document.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (btn && /(lares|qares|rares|cares)/i.test((btn.id || '') + ' ' + (btn.textContent || ''))) {
            const m = ((btn.id || '') + ' ' + (btn.textContent || '')).match(/(lares|qares|rares|cares)/i);
            if (m && m[1]) detectedFetchStation = m[1].toLowerCase();
            scheduleRefresh(550);
        }
    }, true);

    global.refreshEditorPendingOverlay = refreshPendingOverlay;
})(window);
