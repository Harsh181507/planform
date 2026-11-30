const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../dist');

const m = (value, source = 'calibrated') => ({ value, source, confidence: 0.9 });
const prov = { origin: 'plan-cv', confidence: 0.9, confirmed: false };
const id = (k, n) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n, start, end) => ({
  id: id('wall', n), layer: 'structural', levelId: id('lvl', 1), start, end, thickness: m(0.2), height: m(2.4, 'default'),
  baseElevation: m(0), materials: { left: null, right: null }, provenance: prov,
});
const opening = (n, w, offset, width = 0.9) => ({
  id: id('open', n), layer: 'structural', wallId: id('wall', w), kind: 'door', offset: m(offset), width: m(width), height: m(2.1),
  sillHeight: m(0), swing: 'unknown', provenance: prov,
});
const scene = (over = {}) => ({
  schemaVersion: 1,
  metadata: {
    projectId: 'p', name: 'Flat', sourceType: 'FLOOR_PLAN', displayUnits: 'm', scaleStatus: 'metric', confidence: 0.8,
    createdAt: '2026-01-01T00:00:00Z',
  },
  coordinateSystem: { up: 'Y', handedness: 'right', unit: 'meter' },
  calibration: [{ assetId: 'a', pointA: [0, 0], pointB: [400, 0], distanceMeters: 4, metersPerPixel: 0.01 }],
  levels: [{ id: id('lvl', 1), name: 'Ground', elevation: m(0), height: m(2.4, 'default') }],
  rooms: [{
    id: id('room', 1), layer: 'structural', levelId: id('lvl', 1), name: 'Room', category: 'unknown',
    boundary: [[0, 0], [4, 0], [4, 3], [0, 3]], wallIds: [id('wall', 1)], provenance: prov,
  }],
  walls: [wall(1, [0, 0], [4, 0]), wall(2, [4, 0], [4, 3])],
  openings: [opening(1, 1, 2)], slabs: [], stairs: [], objects: [], materials: [], textures: [], lights: [], meshes: [],
  ...over,
});
const codes = (d) => { const r = s.validateScene(d); return r.ok ? [] : r.issues.map((i) => i.code); };

test('accepts a valid scene', () => assert.deepEqual(codes(scene()), []));
test('the bundled sample is a valid scene', () => assert.deepEqual(codes(s.SAMPLE_SCENE), []));
test('rejects unknown fields', () => assert.ok(codes({ ...scene(), extra: 1 }).includes('unrecognized_keys')));
test('rejects non-finite and millimeter-sized coordinates', () => {
  assert.ok(codes(scene({ walls: [wall(1, [0, 0], [Infinity, 0])] })).length);
  assert.ok(codes(scene({ walls: [wall(1, [0, 0], [4000, 0])] })).length);
});
test('rejects an opening past the wall end', () =>
  assert.deepEqual(codes(scene({ openings: [opening(1, 1, 3.8)] })), ['opening_outside_wall']));
test('rejects overlapping openings', () =>
  assert.deepEqual(codes(scene({ openings: [opening(1, 1, 2), opening(2, 1, 2.5)] })), ['opening_overlap']));
test('allows openings that only touch', () =>
  assert.deepEqual(codes(scene({ openings: [opening(1, 1, 1), opening(2, 1, 1.9)] })), []));
test('rejects dangling references', () =>
  assert.deepEqual(codes(scene({ openings: [opening(1, 9, 1)] })), ['dangling_reference']));
test('rejects duplicate ids', () =>
  assert.deepEqual(codes(scene({ walls: [wall(1, [0, 0], [4, 0]), wall(1, [4, 0], [4, 3])] })), ['duplicate_id']));
test('rejects zero-length walls', () =>
  assert.deepEqual(codes(scene({ walls: [wall(1, [0, 0], [4, 0]), wall(2, [1, 1], [1, 1])] })), ['zero_length_wall']));
test('rejects a bow-tie room', () => {
  const d = scene();
  d.rooms[0].boundary = [[0, 0], [4, 3], [4, 0], [0, 3]];
  assert.deepEqual(codes(d), ['self_intersection']);
});
test('metric scale needs a calibration', () =>
  assert.deepEqual(codes(scene({ calibration: [] })), ['uncalibrated_metric']));
test('design AI cannot change structure, users can', () => {
  const op = s.sceneOperation.parse({ op: 'UPDATE_WALL', wallId: id('wall', 1), thickness: m(0.3) });
  assert.equal(s.authorizeOperation(op, 'design-ai').allowed, false);
  assert.equal(s.authorizeOperation(op, 'user').allowed, true);
});
test('design AI may refinish a wall', () => {
  const op = s.sceneOperation.parse({
    op: 'CHANGE_MATERIAL', target: { kind: 'wall', id: id('wall', 1), side: 'left' }, materialId: id('mat', 1),
  });
  assert.equal(s.authorizeOperation(op, 'design-ai').allowed, true);
});
test('operations reject smuggled fields', () => {
  const r = s.sceneOperation.safeParse({ op: 'REMOVE_OBJECT', objectId: id('obj', 1), wallId: id('wall', 1) });
  assert.equal(r.success, false);
});
test('feet and inches carry', () => {
  assert.equal(s.formatFeetInches(s.feetToMeters(5, 11.8)), `6' 0"`);
  assert.ok(Math.abs(s.feetToMeters(10, 6) - 3.2004) < 1e-9);
});
