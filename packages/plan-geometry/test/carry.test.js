const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PLAN_SETTINGS } = require('@planform/contracts');
const { applyOperations, validateScene } = require('@planform/scene-schema');
const { placeItem } = require('@planform/scene-geometry');
const g = require('../dist');

const id = (k, n) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n, start, end, thickness = 20) => ({ id: id('wall', n), start, end, thickness, confidence: 0.9, origin: 'detected', confirmed: false });
const walls = () => [wall(1, [100, 100], [900, 100]), wall(2, [900, 100], [900, 600]), wall(3, [900, 600], [100, 600]), wall(4, [100, 600], [100, 100]), wall(5, [600, 100], [600, 600], 10)];
const win = { id: id('open', 1), wallId: id('wall', 1), kind: 'window', offset: 200, width: 120, hinge: null, side: null, confidence: 0.9, origin: 'detected', confirmed: false };
const build = (over = {}) => g.planToScene({
  projectId: 'p', projectName: 'Flat', assetId: 'a', sourceKind: 'plan-cv', createdAt: '2026-01-01T00:00:00.000Z', geometry: { walls: walls(), openings: [win] },
  calibration: { pointA: [100, 100], pointB: [900, 100], distanceMeters: 8, source: 'user' }, settings: DEFAULT_PLAN_SETTINGS, labels: [], ...over,
});
const user = (value) => ({ value, source: 'user', confidence: 1 });
const oak = { id: id('mat', 9), name: 'Oak', baseColor: '#aa8855', metalness: 0, roughness: 0.6, opacity: 1, emissive: null, maps: { baseColor: null, normal: null, roughness: null, ao: null }, tileSize: null };
function designed() {
  const s = build();
  const small = s.rooms.find((r) => r.boundary.every((p) => p[0] > 4));
  const r = applyOperations(s, [
    { op: 'ADD_OBJECT', object: placeItem('chair', s.levels[0].id, [6.5, 0, 2]) }, { op: 'ADD_MATERIAL', material: oak },
    { op: 'CHANGE_MATERIAL', target: { kind: 'wall', id: id('wall', 2), side: 'right' }, materialId: oak.id },
    { op: 'CHANGE_MATERIAL', target: { kind: 'slab', id: s.slabs.find((b) => b.roomId === small.id && b.kind === 'floor').id }, materialId: oak.id },
    { op: 'UPDATE_OPENING', openingId: win.id, patch: { sillHeight: user(0.4) } },
    { op: 'UPDATE_LIGHTING', light: { id: id('light', 1), layer: 'decorative', name: 'Lamp', kind: 'point', color: '#ffffff', intensity: 5, position: [6.5, 2, 2], target: null, castShadow: false } },
  ], 'user');
  assert.ok(r.ok, JSON.stringify(r.issue));
  return r.scene;
}
test('furniture, finishes, lights and hand-set sizes survive a rebuild', () => {
  const old = designed(), n = g.carryOver(old, build());
  assert.ok(validateScene(n).ok);
  assert.deepEqual(n.objects, old.objects);
  assert.equal(n.walls.find((w) => w.id === id('wall', 2)).materials.right, oak.id);
  assert.equal(n.openings[0].sillHeight.value, 0.4);
  assert.deepEqual(n.lights, old.lights);
  assert.equal(n.slabs.filter((b) => b.materialId === oak.id).length, 1);
});
test('objects stay where they were on the drawing when the scale changes', () => {
  const n = g.carryOver(designed(), build({ calibration: { pointA: [100, 100], pointB: [900, 100], distanceMeters: 16, source: 'user' } }));
  assert.deepEqual(n.objects[0].transform.position, [13, 0, 4]);
  assert.deepEqual(n.lights[0].position, [13, 2, 4]);
});
test('and when the outermost wall moves the origin', () => {
  const w = walls().map((x) => ({ ...x, start: x.start.map((v, i) => (i === 0 && v === 100 ? 0 : v)), end: x.end.map((v, i) => (i === 0 && v === 100 ? 0 : v)) }));
  const n = g.carryOver(designed(), build({ geometry: { walls: w, openings: [] } }));
  assert.deepEqual(n.objects[0].transform.position, [7.5, 0, 2]);
});
test('structure comes only from the new plan', () => {
  const n = g.carryOver(designed(), build({ geometry: { walls: walls().slice(0, 4), openings: [] } }));
  assert.deepEqual([n.walls.length, n.openings.length, n.rooms.length, n.objects.length], [4, 0, 1, 1]);
  assert.ok(validateScene(n).ok);
});
test('a size set by hand that no longer fits gives way to the new plan', () => {
  const n = g.carryOver(designed(), build({ settings: { ...DEFAULT_PLAN_SETTINGS, wallHeight: { value: 2.2, source: 'user' }, windowHeight: { value: 2.1, source: 'user' }, windowSill: { value: 0.05, source: 'user' } } }));
  assert.ok(validateScene(n).ok);
  assert.equal(n.openings[0].sillHeight.value, 0.05);
  assert.equal(n.objects.length, 1);
});
