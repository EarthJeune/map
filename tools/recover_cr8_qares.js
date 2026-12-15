/**
 * One-time safe recovery script for DA-QARES Change Request #8 (Chicken Grower House)
 * that was overwritten by concurrent Request #9 prior to the 3-way GeoJSON merge fix.
 *
 * Run on the live Server PC after `update_server.ps1`:
 *   docker compose exec -T iguide-app node tools/recover_cr8_qares.mjs
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const {
    mergeGeoJsonThreeWay,
    dedupeGeoFeatureIds,
    syncDrawnBuildingsToDb,
    bumpDataVersion
} = require('../database/publish_engine');

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'kiosk'
    });

    try {
        // Locate Request #8 (or any published QARES map_geometry CR containing "Chicken Grower House")
        const [rows] = await conn.query(
            `SELECT id, summary, previous_json, payload_json
             FROM change_requests
             WHERE target_table = 'map_geometry'
               AND station_id = 'qares'
               AND (id = 8 OR payload_json LIKE '%Chicken Grower House%')
             ORDER BY id ASC
             LIMIT 1`
        );
        if (!rows.length) {
            console.error('Could not find Request #8 / Chicken Grower House in change_requests.');
            process.exit(1);
        }

        const cr = rows[0];
        const prevPayload = cr.previous_json ? JSON.parse(cr.previous_json) : null;
        const nextPayload = cr.payload_json ? JSON.parse(cr.payload_json) : null;
        const baseGeo = prevPayload && prevPayload.geojson;
        const nextGeo = nextPayload && nextPayload.geojson;
        if (!baseGeo || !nextGeo) {
            console.error(`CR #${cr.id} is missing geojson snapshots.`);
            process.exit(1);
        }

        const rootDir = path.resolve(__dirname, '..');
        const absFile = path.join(rootDir, 'qares_buildings.json');
        const liveGeo = JSON.parse(fs.readFileSync(absFile, 'utf8'));
        const beforeCount = liveGeo.features.length;

        // Apply 3-way merge of CR #8 onto live qares_buildings.json (preserves Unknown Building #5!)
        const merged = mergeGeoJsonThreeWay(liveGeo, baseGeo, nextGeo);
        dedupeGeoFeatureIds(merged.features, 'qares');

        // Backup current file before writing
        const bDir = path.join(rootDir, 'archive', 'backups');
        if (!fs.existsSync(bDir)) fs.mkdirSync(bDir, { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        fs.copyFileSync(absFile, path.join(bDir, `qares_buildings_pre_recover_cr8_${ts}.json`));

        fs.writeFileSync(absFile, JSON.stringify(merged, null, 2), 'utf8');

        const execQuery = async (sql, params = []) => {
            const [res] = await conn.query(sql, params);
            return res;
        };
        const syncRes = await syncDrawnBuildingsToDb(execQuery, 'qares', merged.features, {
            syncMetadata: true,
            insertMissing: true
        });
        const ver = await bumpDataVersion(execQuery);

        const hasGrower = merged.features.some(f => /chicken grower house/i.test(f.properties?.name || ''));
        const hasUnk5 = merged.features.some(f => /unknown building #5/i.test(f.properties?.name || ''));

        console.log(`Recovered CR #${cr.id} (${cr.summary}):`);
        console.log(`  qares_buildings.json: ${beforeCount} -> ${merged.features.length} features`);
        console.log(`  Chicken Grower House present: ${hasGrower}`);
        console.log(`  Unknown Building #5 present:  ${hasUnk5}`);
        console.log(`  MySQL sync: +${syncRes.createdCodes.length} created, ${syncRes.updatedCount} updated | data_version=${ver}`);
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('Recovery failed:', err);
    process.exit(1);
});
