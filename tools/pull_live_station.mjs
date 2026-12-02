/**
 * Pull live published station data (GeoJSON files + MySQL metadata & kiosk pin)
 * from https://iguide.daivcalabarzon.site into the local dev workspace.
 *
 * Usage:
 *   node tools/pull_live_station.mjs qares
 *   node tools/pull_live_station.mjs rares
 *   node tools/pull_live_station.mjs lares
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

const require = createRequire(import.meta.url);
const { syncDrawnBuildingsToDb } = require('../database/publish_engine');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(ROOT, '.env') });

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'kiosk',
    waitForConnections: true,
    connectionLimit: 4
});
async function query(sql, params = []) {
    const [rows] = await pool.execute(sql, params);
    return rows;
}
async function closePool() {
    await pool.end();
}

const LIVE_ORIGIN = (process.env.IGUIDE_LIVE_ORIGIN || 'https://iguide.daivcalabarzon.site').replace(/\/+$/, '');
const station = String(process.argv[2] || 'qares').trim().toLowerCase();

const STATION_MAP = {
    lares: {
        buildingsApi: '/api/buildings', buildingsFile: 'buildings.json',
        roadsApi: '/roads.json', roadsFile: 'roads.json',
        plotsApi: '/api/lares/plots', plotsFile: 'lares_plots.json',
        pinApi: '/api/pin?station=lares', pinFile: 'pin.json', pinKey: 'kiosk_pin'
    },
    qares: {
        buildingsApi: '/api/qares/buildings', buildingsFile: 'qares_buildings.json',
        roadsApi: '/api/qares/roads', roadsFile: 'qares_roads.json',
        plotsApi: '/api/qares/plots', plotsFile: 'qares_plots.json',
        pinApi: '/api/qares/pin', pinFile: 'qares_pin.json', pinKey: 'qares_kiosk_pin'
    },
    rares: {
        buildingsApi: '/api/rares/buildings', buildingsFile: 'rares_buildings.json',
        roadsApi: '/api/rares/roads', roadsFile: 'rares_roads.json',
        plotsApi: '/api/rares/plots', plotsFile: 'rares_plots.json',
        pinApi: '/api/rares/pin', pinFile: 'rares_pin.json', pinKey: 'rares_kiosk_pin'
    }
};

const cfg = STATION_MAP[station];
if (!cfg) {
    console.error(`Unknown station "${station}". Expected: lares | qares | rares`);
    process.exit(1);
}

async function fetchJson(endpoint) {
    const sep = endpoint.includes('?') ? '&' : '?';
    const url = `${LIVE_ORIGIN}${endpoint}${sep}t=${Date.now()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    return res.json();
}

async function main() {
    console.log(`Pulling live DA-${station.toUpperCase()} data from ${LIVE_ORIGIN}...`);

    const [bldgs, roads, plots, pin, boot] = await Promise.all([
        fetchJson(cfg.buildingsApi).catch(e => { console.warn('buildings fetch warn:', e.message); return null; }),
        fetchJson(cfg.roadsApi).catch(e => { console.warn('roads fetch warn:', e.message); return null; }),
        fetchJson(cfg.plotsApi).catch(() => null),
        fetchJson(cfg.pinApi).catch(e => { console.warn('pin fetch warn:', e.message); return null; }),
        fetchJson(`/api/bootstrap?station=${encodeURIComponent(station)}`).catch(e => { console.warn('bootstrap warn:', e.message); return null; })
    ]);

    if (bldgs && Array.isArray(bldgs.features)) {
        fs.writeFileSync(path.join(ROOT, cfg.buildingsFile), JSON.stringify(bldgs, null, 2) + '\n', 'utf8');
        console.log(`  [OK] ${cfg.buildingsFile}: ${bldgs.features.length} features`);
    }
    if (roads && Array.isArray(roads.features)) {
        fs.writeFileSync(path.join(ROOT, cfg.roadsFile), JSON.stringify(roads, null, 2) + '\n', 'utf8');
        console.log(`  [OK] ${cfg.roadsFile}: ${roads.features.length} features`);
    }
    if (plots && Array.isArray(plots.features) && plots.features.length > 0) {
        fs.writeFileSync(path.join(ROOT, cfg.plotsFile), JSON.stringify(plots, null, 2) + '\n', 'utf8');
        console.log(`  [OK] ${cfg.plotsFile}: ${plots.features.length} features`);
    }
    if (pin && Array.isArray(pin.coordinates) && pin.coordinates.length >= 2) {
        fs.writeFileSync(path.join(ROOT, cfg.pinFile), JSON.stringify({ station, coordinates: pin.coordinates }, null, 2) + '\n', 'utf8');
        await query(
            `INSERT INTO settings (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`,
            [cfg.pinKey, JSON.stringify(pin.coordinates)]
        );
        await query(
            `UPDATE stations SET kiosk_pin_lng = ?, kiosk_pin_lat = ? WHERE station_id = ?`,
            [Number(pin.coordinates[0]), Number(pin.coordinates[1]), station]
        );
        console.log(`  [OK] ${cfg.pinFile} & local MySQL pin: [${pin.coordinates[0]}, ${pin.coordinates[1]}]`);
    }

    if (boot && Array.isArray(boot.stations)) {
        const stRow = boot.stations.find(s => s && s.station_id === station);
        if (stRow && Number.isFinite(Number(stRow.kiosk_pin_lng)) && Number.isFinite(Number(stRow.kiosk_pin_lat))) {
            await query(
                `UPDATE stations SET kiosk_pin_lng = ?, kiosk_pin_lat = ?, status = COALESCE(?, status) WHERE station_id = ?`,
                [Number(stRow.kiosk_pin_lng), Number(stRow.kiosk_pin_lat), stRow.status || null, station]
            );
            await query(
                `INSERT INTO settings (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`,
                [cfg.pinKey, JSON.stringify([Number(stRow.kiosk_pin_lng), Number(stRow.kiosk_pin_lat)])]
            );
            console.log(`  [OK] Synced station pin from bootstrap: [${stRow.kiosk_pin_lng}, ${stRow.kiosk_pin_lat}]`);
        }
    }

    if (boot && Array.isArray(boot.buildings)) {
        let upserted = 0;
        for (const b of boot.buildings) {
            if (!b || !b.building_code) continue;
            await query(
                `INSERT INTO buildings (station_id, building_code, building_num, name, category, type_label, description, visual_landmark, key_services, pin_color, icon, marker_lng, marker_lat, footprint_geojson, facility_status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   building_num = VALUES(building_num),
                   name = VALUES(name),
                   category = VALUES(category),
                   type_label = VALUES(type_label),
                   description = VALUES(description),
                   visual_landmark = VALUES(visual_landmark),
                   key_services = VALUES(key_services),
                   pin_color = VALUES(pin_color),
                   icon = VALUES(icon),
                   marker_lng = VALUES(marker_lng),
                   marker_lat = VALUES(marker_lat),
                   footprint_geojson = COALESCE(VALUES(footprint_geojson), footprint_geojson),
                   facility_status = VALUES(facility_status)`,
                [
                    station,
                    b.building_code,
                    b.building_num ?? null,
                    b.name || b.building_code,
                    b.category || 'infrastructure',
                    b.type_label || 'Facility',
                    b.description ?? '',
                    b.visual_landmark ?? '',
                    b.key_services ?? '',
                    b.pin_color || '#dc2626',
                    b.icon || 'building',
                    b.marker_lng ?? null,
                    b.marker_lat ?? null,
                    b.footprint_geojson ? (typeof b.footprint_geojson === 'string' ? b.footprint_geojson : JSON.stringify(b.footprint_geojson)) : null,
                    b.facility_status || 'Existing'
                ]
            );
            upserted++;
        }
        console.log(`  [OK] Local MySQL buildings synced for ${station.toUpperCase()}: ${upserted} rows`);
    }

    if (bldgs && Array.isArray(bldgs.features) && bldgs.features.length > 0 && (station === 'qares' || station === 'rares')) {
        const geoSync = await syncDrawnBuildingsToDb(query, station, bldgs.features, {
            syncMetadata: true,
            insertMissing: true
        });
        if (geoSync.dedupedCount > 0) {
            fs.writeFileSync(path.join(ROOT, cfg.buildingsFile), JSON.stringify(bldgs, null, 2) + '\n', 'utf8');
        }
        console.log(`  [OK] Reconciled ${cfg.buildingsFile} -> local MySQL: +${geoSync.createdCodes.length} created, ${geoSync.updatedCount} updated, ${geoSync.dedupedCount} deduped`);
    }

    await closePool();
    console.log('Done!');
}

main().catch(async (err) => {
    console.error('Sync failed:', err);
    try { await closePool(); } catch (_) {}
    process.exit(1);
});
