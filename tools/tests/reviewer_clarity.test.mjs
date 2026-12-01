import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatHumanRequestTitle } from '../../js/portal/diff-utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');

test('Non-techy Reviewer Titles: stations, map_geometry, plot_subplots, SPLIT, and MERGE have zero raw technical codes', () => {
    const pinTitle = formatHumanRequestTitle({
        target_table: 'stations',
        station_id: 'qares',
        previous_json: JSON.stringify({ kiosk_pin_lng: 121.3711, kiosk_pin_lat: 13.9430 }),
        payload_json: JSON.stringify({ kiosk_pin_lng: 121.3712, kiosk_pin_lat: 13.9432 })
    });
    assert.equal(pinTitle, 'Moved Kiosk "You Are Here" Pin — DA-QARES');

    const roadTitle = formatHumanRequestTitle({
        target_table: 'map_geometry',
        station_id: 'lares',
        target_id: 'roads:lares',
        payload_json: JSON.stringify({ diff_summary: { summaryText: 'Roads & Entrances: +1 added' } })
    });
    assert.equal(roadTitle, 'Roads & Entrances: +1 added (DA-LARES)');
    assert.ok(!roadTitle.includes('roads:lares'));

    const subTitle = formatHumanRequestTitle(
        { target_table: 'plot_subplots', station_id: 'lares', payload_json: JSON.stringify({ name: 'Screenhouse 3' }) },
        'Plot 17'
    );
    assert.equal(subTitle, 'Updated Screenhouse 3 (Plot 17)');

    const splitTitle = formatHumanRequestTitle({
        target_table: 'agricultural_plots',
        action: 'SPLIT',
        previous_json: JSON.stringify({ plot_number: 'Plots 6–12' }),
        payload_json: JSON.stringify({ updated_parent_plot_number: 'Plots 6–8', split_plot_number: 'Plots 9–12' })
    });
    assert.equal(splitTitle, 'Split Plots 6–12 → Plots 6–8 & Plots 9–12');

    const mergeTitle = formatHumanRequestTitle({
        target_table: 'agricultural_plots',
        action: 'MERGE',
        payload_json: JSON.stringify({ source_plot_ids: [14], merged_plot_number: 'Plots 6–12' })
    });
    assert.equal(mergeTitle, 'Merged 2 Plots → Plots 6–12');
});

test('Reviewer Clarity Wiring: landmarks, CRUD spatial maps, office_desc, subplots, photo delete, and LARES/QARES plot_draw', () => {
    const crJs = fs.readFileSync(path.join(rootDir, 'js', 'portal', 'change-requests.js'), 'utf8');
    const serverJs = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
    const plotDrawHtml = fs.readFileSync(path.join(rootDir, 'plot_draw.html'), 'utf8');

    assert.ok(crJs.includes('function addCampusBuildingContextToMap('), 'Campus building context helper missing');
    assert.ok(crJs.includes('function getCrudSpatialDiffInfo('), 'CRUD spatial diff helper missing');
    assert.ok(crJs.includes('function renderCrudSpatialVisualDiffHtml('), 'CRUD spatial diff UI missing');
    assert.ok(crJs.includes('function mountCrudSpatialVisualDiffMap('), 'CRUD spatial diff map missing');
    assert.ok(crJs.includes("m.office_desc ?? m.description"), 'Office card must read office_desc');
    assert.ok(crJs.includes("if (table === 'plot_subplots')"), 'Dedicated Screenhouse Sub-Plot card missing');
    assert.ok(crJs.includes('SCHEDULED FOR REMOVAL'), 'Photo deletion removal badge missing');
    assert.ok(crJs.includes('Authentic 3D Model ('), 'Friendly 3D model diff formatter missing');
    assert.ok(crJs.includes('Adjacent Plots Merged'), 'Human-readable source_plot_ids formatter missing');

    assert.ok(serverJs.includes("id: 'lares', file: 'lares_plots.json'"), 'LARES plots API missing');
    assert.ok(serverJs.includes("id: 'qares', file: 'qares_plots.json'"), 'QARES plots API missing');
    assert.ok(plotDrawHtml.includes("plotsApi: '/api/lares/plots'"), 'plot_draw LARES API missing');
    assert.ok(plotDrawHtml.includes("plotsApi: '/api/qares/plots'"), 'plot_draw QARES API missing');
});

test('Visitor Analytics & Map Display Settings Persistence wiring', () => {
    const adminApi = fs.readFileSync(path.join(rootDir, 'database', 'admin_api.js'), 'utf8');
    const dashJs = fs.readFileSync(path.join(rootDir, 'js', 'portal', 'dashboard.js'), 'utf8');
    const mapSetup = fs.readFileSync(path.join(rootDir, 'js', 'map-setup.js'), 'utf8');
    const mapSettings = fs.readFileSync(path.join(rootDir, 'js', 'map-settings.js'), 'utf8');

    assert.ok(fs.existsSync(path.join(rootDir, 'database', 'migrations', '0008_visitor_analytics.mjs')), 'Migration 0008 missing');
    assert.ok(fs.existsSync(path.join(rootDir, 'js', 'visitor-analytics.js')), 'visitor-analytics.js missing');
    assert.ok(adminApi.includes("router.post('/analytics/event'"), 'POST /analytics/event missing');
    assert.ok(adminApi.includes("router.get('/admin/analytics/summary'"), 'GET /admin/analytics/summary missing');
    assert.ok(dashJs.includes('/api/admin/analytics/summary'), 'Dashboard analytics summary fetch missing');
    assert.ok(mapSetup.includes("state.lightingMode === 'auto'"), 'Lighting timer guard missing');
    assert.ok(mapSetup.includes("da_map_style_mode"), 'Map style persistence missing');
    assert.ok(mapSettings.includes('reapplySavedMapSettings'), 'Post-load map settings reapply missing');
});

test('DA-RARES Agricultural Plots live 3D map parity', () => {
    const raresPlots = JSON.parse(fs.readFileSync(path.join(rootDir, 'rares_plots.json'), 'utf8'));
    const stationsJs = fs.readFileSync(path.join(rootDir, 'js', 'stations.js'), 'utf8');
    const bldgPanel = fs.readFileSync(path.join(rootDir, 'js', 'building-panel.js'), 'utf8');
    const phoneUi = fs.readFileSync(path.join(rootDir, 'js', 'phone-ui.js'), 'utf8');
    const routingJs = fs.readFileSync(path.join(rootDir, 'js', 'routing.js'), 'utf8');
    const mapSettings = fs.readFileSync(path.join(rootDir, 'js', 'map-settings.js'), 'utf8');
    const appJs = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const plotLayers = fs.readFileSync(path.join(rootDir, 'js', 'plot-layers.js'), 'utf8');

    assert.equal(raresPlots.features.length, 28, 'rares_plots.json should contain 28 drawn plots');
    assert.ok(stationsJs.includes("promoteId: 'id'"), 'rares-plots-source must set promoteId for hover/selected feature-state');
    assert.ok(stationsJs.includes('export function selectRARESPlot'), 'selectRARESPlot handler missing');
    assert.ok(stationsJs.includes('export function createRARESPlotMarkers'), 'createRARESPlotMarkers missing');
    assert.ok(stationsJs.includes('export function syncRARESPlotsFromDb'), 'syncRARESPlotsFromDb missing');
    assert.ok(stationsJs.includes('AGRICULTURAL PLOTS (${plots.length})'), 'RARES directory agricultural plots section missing');
    assert.ok(bldgPanel.includes('window.RARES_PLOT_ZONES'), 'showPlotPanel must resolve RARES plot zones');
    assert.ok(phoneUi.includes('window.RARES_PLOT_ZONES'), 'showPhonePlotDetails must resolve RARES plot zones');
    assert.ok(routingJs.includes('window.RARES_PLOT_ZONES'), 'routing.js must resolve RARES plots for Get Directions');
    assert.ok(mapSettings.includes('window.updateRARESPlotLayerStyles'), 'Map Display Settings must toggle RARES plot styles');
    assert.ok(appJs.includes('window.syncRARESPlotsFromDb'), 'app.js must sync RARES plots from MySQL bootstrap');
    assert.ok(plotLayers.includes('window.removePlotMarkers = removePlotMarkers'), 'plot-layers.js must expose removePlotMarkers for station switches');
});
