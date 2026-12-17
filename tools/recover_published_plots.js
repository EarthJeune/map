'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const {
    mergeGeoJsonThreeWay,
    syncDrawnPlotsToDb,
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
    const query = async (sql, params = []) => {
        const [rows] = await conn.query(sql, params);
        return rows;
    };

    try {
        const rootDir = path.resolve(__dirname, '..');
        const crs = await query(
            `SELECT id, station_id, summary, payload_json, previous_json, published_at
             FROM change_requests
             WHERE target_table = 'map_geometry'
               AND status = 'published'
             ORDER BY id ASC`
        );

        const plotCrs = crs.filter(cr => {
            try {
                const p = typeof cr.payload_json === 'string' ? JSON.parse(cr.payload_json) : cr.payload_json;
                return p && String(p.editor_type || '').toLowerCase() === 'plots';
            } catch (_) {
                return false;
            }
        });

        if (plotCrs.length === 0) {
            console.log('No published plot map_geometry change requests found in MySQL.');
            return;
        }

        const byFile = new Map();
        for (const cr of plotCrs) {
            const nextPayload = typeof cr.payload_json === 'string' ? JSON.parse(cr.payload_json) : cr.payload_json;
            const prevPayload = cr.previous_json
                ? (typeof cr.previous_json === 'string' ? JSON.parse(cr.previous_json) : cr.previous_json)
                : null;
            const relFile = String(nextPayload.file_path || `${cr.station_id}_plots.json`).replace(/^\/+/, '');
            if (!byFile.has(relFile)) {
                const absFile = path.join(rootDir, relFile);
                let liveGeo = { type: 'FeatureCollection', station: cr.station_id, features: [] };
                if (fs.existsSync(absFile)) {
                    try {
                        const parsed = JSON.parse(fs.readFileSync(absFile, 'utf8'));
                        if (parsed && Array.isArray(parsed.features)) liveGeo = parsed;
                    } catch (_) {}
                }
                byFile.set(relFile, { stationId: cr.station_id, geo: liveGeo, appliedIds: [] });
            }

            const entry = byFile.get(relFile);
            const nextGeo = nextPayload.geojson;
            const baseGeo = prevPayload && prevPayload.geojson && Array.isArray(prevPayload.geojson.features)
                ? prevPayload.geojson
                : null;
            if (nextGeo && Array.isArray(nextGeo.features)) {
                entry.geo = baseGeo
                    ? mergeGeoJsonThreeWay(entry.geo, baseGeo, nextGeo)
                    : nextGeo;
                entry.appliedIds.push(cr.id);
            }
        }

        for (const [relFile, entry] of byFile.entries()) {
            const absFile = path.join(rootDir, relFile);
            fs.writeFileSync(absFile, JSON.stringify(entry.geo, null, 2), 'utf8');
            const syncRes = await syncDrawnPlotsToDb(query, entry.stationId, entry.geo.features);
            console.log(
                `Recovered ${relFile} (station=${entry.stationId}, CRs=[${entry.appliedIds.join(', ')}]): ` +
                `${entry.geo.features.length} plot feature(s) | MySQL: +${syncRes.createdCodes.length} created, ${syncRes.updatedCount} updated`
            );
        }

        const version = await bumpDataVersion(query);
        console.log(`Done! data_version=${version}`);
    } finally {
        await conn.end();
    }
}

main().catch(err => {
    console.error('Recovery failed:', err);
    process.exit(1);
});
