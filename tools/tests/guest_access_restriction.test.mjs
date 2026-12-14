import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..', '..');

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('Guest Access Restriction: HttpOnly session cookies, server-side bootstrap/plot filtering, and Staff Role UI wiring', () => {
    const adminApi = read('database/admin_api.js');
    const serverJs = read('server.js');
    const appJs = read('js/app.js');
    const stateJs = read('js/data/state.js');
    const stationsJs = read('js/stations.js');
    const mapSettingsJs = read('js/map-settings.js');
    const indexHtml = read('index.html');
    const kioskCss = read('css/kiosk.css');

    // 1. HttpOnly session cookie & token resolution in admin_api.js
    assert.match(adminApi, /SESSION_COOKIE_NAME\s*=\s*'iguide_session'/);
    assert.match(adminApi, /HttpOnly/);
    assert.match(adminApi, /SameSite=Lax/);
    assert.match(adminApi, /function parseCookies\(req\)/);
    assert.match(adminApi, /function setSessionCookie\(res,\s*req,\s*token/);
    assert.match(adminApi, /function clearSessionCookie\(res,\s*req\)/);
    assert.match(adminApi, /async function resolveRequestSession\(req\)/);
    assert.match(adminApi, /router\.resolveRequestSession\s*=\s*resolveRequestSession/);

    // 2. Separate guest vs full cache keys & strict private no-store cache headers on /api/bootstrap
    assert.match(adminApi, /GUEST_HIDDEN_CATEGORIES\s*=\s*new Set\(\['trial_sites',\s*'orchard'/);
    assert.match(adminApi, /const cacheKey = `\$\{stationId\}:\$\{isFullAccess \? 'full' : 'guest'\}`/);
    assert.match(adminApi, /Cache-Control',\s*'private, no-store, max-age=0'/);
    assert.match(adminApi, /Vary',\s*'Cookie, Accept-Encoding'/);
    assert.match(adminApi, /accessMode:\s*isFullAccess \? 'full' : 'guest'/);

    // 3. Server-side gating of /api/*/plots and direct static plot JSON / JS module assets
    assert.match(serverJs, /app\.get\('\/api\/rares\/plots',\s*async \(req, res\)/);
    assert.match(serverJs, /app\.get\(`\/api\/\$\{stPlot\.id\}\/plots`,\s*async \(req, res\)/);
    assert.match(serverJs, /isPlotJson\s*=\s*\/\^\\\/\(lares\|qares\|rares\|cares\)_plots\\\.json\$\//);
    assert.match(serverJs, /isPlotsModule\s*=\s*p === '\/js\/data\/plots\.js'/);
    assert.match(serverJs, /export const FIELD_COMMODITY_ZONES = \[\];/);

    // 4. Frontend safe-by-default guest state & Staff Role Strip above Search/Filter
    assert.match(stateJs, /accessMode:\s*'guest'/);
    assert.match(stateJs, /authenticatedViewer:\s*null/);
    assert.match(stateJs, /plotsVisible:\s*false/);
    assert.match(appJs, /export function applyAccessModeUI\(/);
    assert.match(appJs, /export async function signOutFromMap\(/);
    assert.match(appJs, /applyAccessModeUI\(boot\.accessMode \|\| 'guest', boot\.viewer \|\| null\)/);
    assert.match(appJs, /credentials:\s*'same-origin'/);
    assert.match(indexHtml, /<body class="guest-restricted-mode">/);
    assert.match(indexHtml, /id="msp-row-plots"/);
    assert.match(indexHtml, /id="staff-role-strip"/);
    assert.match(indexHtml, /id="phone-staff-role-strip"/);
    assert.match(stationsJs, /ft\.id !== 'trial_sites' && ft\.id !== 'orchard'/);
    assert.match(mapSettingsJs, /if \(state\.accessMode !== 'full'\)/);

    // 5. CSS rules & brace balance in css/kiosk.css
    assert.match(kioskCss, /\.staff-role-strip\s*\{/);
    assert.match(kioskCss, /body\.guest-restricted-mode #msp-row-plots/);
    const opens = (kioskCss.match(/\{/g) || []).length;
    const closes = (kioskCss.match(/\}/g) || []).length;
    assert.equal(opens, closes, 'css/kiosk.css curly braces must be balanced');
});
