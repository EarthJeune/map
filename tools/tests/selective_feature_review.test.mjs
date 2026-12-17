import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    computeGeometryDiff,
    buildFilteredGeoJsonByKeys,
    buildPartitionSummary
} = require('../../database/geometry_diff');
const { mergeGeoJsonThreeWay } = require('../../database/publish_engine');

const makePoly = (id, name, dx = 0) => ({
    type: 'Feature',
    properties: { id, name },
    geometry: {
        type: 'Polygon',
        coordinates: [[[121.37 + dx, 13.94], [121.371 + dx, 13.94], [121.371 + dx, 13.941], [121.37 + dx, 13.941], [121.37 + dx, 13.94]]]
    }
});

const makeRoad = (id, name, dx = 0) => ({
    type: 'Feature',
    properties: { id, name, type: 'road' },
    geometry: {
        type: 'LineString',
        coordinates: [[121.37 + dx, 13.94], [121.372 + dx, 13.942]]
    }
});

test('Selective Feature Partitioning: 3 added plots split into 2 approved + 1 revision and merge cleanly via 3-way publish', () => {
    const baseGeo = { type: 'FeatureCollection', features: [makePoly('existing_1', 'Existing Plot', 0)] };
    const nextGeo = {
        type: 'FeatureCollection',
        features: [
            makePoly('existing_1', 'Existing Plot', 0),
            makePoly('plot_cacao', 'Cacao under Coconut', 0.002),
            makePoly('plot_chico', 'Chico Area', 0.004),
            makePoly('plot_cassava', 'Lakan Cassava', 0.006)
        ]
    };

    const fullDiff = computeGeometryDiff('plots', baseGeo, nextGeo);
    assert.equal(fullDiff.added.length, 3);

    // Reviewer approves Cacao & Cassava, flags Chico Area for revision
    const approvedGeo = buildFilteredGeoJsonByKeys('plots', baseGeo, nextGeo, new Set(['plot_cacao', 'plot_cassava']));
    const reviseGeo = buildFilteredGeoJsonByKeys('plots', baseGeo, nextGeo, new Set(['plot_chico']));

    assert.deepEqual(approvedGeo.features.map(f => f.properties.id), ['existing_1', 'plot_cacao', 'plot_cassava']);
    assert.deepEqual(reviseGeo.features.map(f => f.properties.id), ['existing_1', 'plot_chico']);

    const approvedDiff = computeGeometryDiff('plots', baseGeo, approvedGeo);
    const reviseDiff = computeGeometryDiff('plots', baseGeo, reviseGeo);
    assert.equal(approvedDiff.added.length, 2);
    assert.equal(reviseDiff.added.length, 1);
    assert.match(buildPartitionSummary('plots', 'qares', approvedDiff), /\+2 added.*DA-QARES/);
    assert.match(buildPartitionSummary('plots', 'qares', reviseDiff, 'Revision from Request #11'), /\+1 added.*Revision from Request #11/);

    // 1. Admin publishes the 2 approved plots first
    const liveAfterApproved = mergeGeoJsonThreeWay(baseGeo, baseGeo, approvedGeo);
    assert.equal(liveAfterApproved.features.length, 3);

    // 2. GIS Editor tweaks Chico Area slightly and Admin publishes the revised request later
    const revisedChicoGeo = {
        type: 'FeatureCollection',
        features: [
            makePoly('existing_1', 'Existing Plot', 0),
            makePoly('plot_chico', 'Chico Area', 0.0045)
        ]
    };
    const liveAfterBoth = mergeGeoJsonThreeWay(liveAfterApproved, baseGeo, revisedChicoGeo);
    const finalIds = liveAfterBoth.features.map(f => f.properties.id).sort();
    assert.deepEqual(finalIds, ['existing_1', 'plot_cacao', 'plot_cassava', 'plot_chico']);
});

test('Selective Feature Partitioning: mixed road added + modified + removed respects per-feature selection', () => {
    const baseGeo = {
        type: 'FeatureCollection',
        features: [
            makeRoad('road_1', 'Main Road', 0),
            makeRoad('road_2', 'Old Walkway', 0.001)
        ]
    };
    const nextGeo = {
        type: 'FeatureCollection',
        features: [
            makeRoad('road_1', 'Main Road', 0.0005), // modified
            makeRoad('road_3', 'New Path', 0.003)    // added; road_2 removed
        ]
    };

    // Approve ONLY road_3 (added), reject road_1 (modified) & road_2 (removed)
    const approvedOnlyNew = buildFilteredGeoJsonByKeys('roads', baseGeo, nextGeo, new Set(['road_3']));
    assert.deepEqual(approvedOnlyNew.features.map(f => f.properties.id), ['road_1', 'road_2', 'road_3']);
    // road_1 stays at original base coordinates (0), road_2 is NOT removed
    assert.equal(approvedOnlyNew.features[0].geometry.coordinates[0][0], 121.37);
});
