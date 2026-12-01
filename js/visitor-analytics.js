// Privacy-Safe Public Visitor & Wayfinding Counter for iGUIDE 3D Map
// Records anonymous station visits & destination route taps (no IP, no cookies, excludes staff sessions).

const SESSION_KEY_STORAGE = 'iguide_visit_sid';
const VISITED_STATIONS_STORAGE = 'iguide_visited_stations';

function isStaffOrPreviewSession() {
    try {
        const params = new URLSearchParams(window.location.search || '');
        if (params.get('preview_role') === 'visitor' || params.get('dev') === '1') return true;
        if (sessionStorage.getItem('da_admin_token')) return true;
    } catch (_) {}
    return false;
}

function getOrCreateSessionKey() {
    try {
        let sid = sessionStorage.getItem(SESSION_KEY_STORAGE);
        if (!sid || sid.length < 8) {
            sid = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
            sessionStorage.setItem(SESSION_KEY_STORAGE, sid);
        }
        return sid;
    } catch (_) {
        return `v_${Date.now().toString(36)}`;
    }
}

export function resetVisitorSession() {
    try {
        sessionStorage.removeItem(SESSION_KEY_STORAGE);
        sessionStorage.removeItem(VISITED_STATIONS_STORAGE);
    } catch (_) {}
}

export function detectVisitorDeviceType() {
    try {
        const params = new URLSearchParams(window.location.search || '');
        if (params.get('kiosk') === '1') return 'kiosk';
        if (document.body?.classList.contains('kiosk-mode')) return 'kiosk';
        if (document.body?.classList.contains('phone-mode') || window.innerWidth <= 768) return 'mobile';
        const isPortraitTotem = window.innerHeight > window.innerWidth && window.innerWidth >= 900;
        if (isPortraitTotem) return 'kiosk';
    } catch (_) {}
    return 'desktop';
}

function sendAnalyticsEvent(payload) {
    if (typeof window === 'undefined' || isStaffOrPreviewSession()) return;
    try {
        const body = JSON.stringify(payload);
        if (navigator.sendBeacon) {
            const blob = new Blob([body], { type: 'application/json' });
            navigator.sendBeacon('/api/analytics/event', blob);
            return;
        }
        fetch('/api/analytics/event', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true
        }).catch(() => {});
    } catch (_) {}
}

export function trackStationVisit(stationId = 'lares') {
    if (isStaffOrPreviewSession()) return;
    const st = String(stationId || 'lares').trim().toLowerCase();
    const sid = getOrCreateSessionKey();
    try {
        const visited = JSON.parse(sessionStorage.getItem(VISITED_STATIONS_STORAGE) || '{}');
        if (visited[st]) return; // Already counted this station during this visitor session
        visited[st] = Date.now();
        sessionStorage.setItem(VISITED_STATIONS_STORAGE, JSON.stringify(visited));
    } catch (_) {}

    sendAnalyticsEvent({
        station_id: st,
        event_type: 'visit',
        device_type: detectVisitorDeviceType(),
        session_key: sid
    });
}

let lastNavStamp = { key: '', ts: 0 };

export function trackDestinationNavigate(stationId = 'lares', targetCode = '', targetName = '') {
    if (isStaffOrPreviewSession() || !targetCode) return;
    const st = String(stationId || 'lares').trim().toLowerCase();
    const code = String(targetCode).trim();
    const dedupeKey = `${st}:${code}`;
    const now = Date.now();
    if (lastNavStamp.key === dedupeKey && now - lastNavStamp.ts < 8000) return;
    lastNavStamp = { key: dedupeKey, ts: now };

    sendAnalyticsEvent({
        station_id: st,
        event_type: 'navigate',
        device_type: detectVisitorDeviceType(),
        target_code: code.slice(0, 120),
        target_name: String(targetName || code).trim().slice(0, 180),
        session_key: getOrCreateSessionKey()
    });
}
