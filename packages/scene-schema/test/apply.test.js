const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../dist');

const base = s.SAMPLE_SCENE;
const m = (value) => ({ value, source: 'user', confidence: 1 });
const id = (k, n) => `${k}_${String(n).padStart(16, '0')}`;
const W1 = base.walls[0].id, O1 = base.openings[0].id, LVL = base.levels[0].id, BED = base.rooms.find((r) => r.name === 'Bedroom').id;
const object = (n = 1, position = [8, 0, 2]) => ({
  id: id('obj', n), layer: 'decorative', name: 'Chair', category: 'seating', levelId: LVL, roomId: null,
  transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, dimensions: { width: m(0.5), height: m(0.9), depth: m(0.5) },
  catalogItemId: 'chair', meshId: null, materials: {}, collision: 'box', provenance: { origin: 'user', confidence: 1, confirmed: true },
});
const mat = (n = 1) => ({
  id: id('mat', n), name: 'Oak', baseColor: '#aa8855', metalness: 0, roughness: 0.6, opacity: 1, emissive: null,
  maps: { baseColor: null, normal: null, roughness: null, ao: null }, tileSize: null,
});
const light = (intensity = 2) => ({ id: id('light', 1), layer: 'decorative', name: 'Sun', kind: 'sun', color: '#ffffff', intensity, position: null, target: null, castShadow: true });
const run = (ops, scene = base, actor = 'user') => s.applyOperations(scene, ops.map((o) => s.sceneOperation.parse(o)), actor);
const ok = (ops, scene) => { const r = run(ops, scene); assert.ok(r.ok, JSON.stringify(r.issue)); return r; };
const sorted = (d) => JSON.parse(JSON.stringify(d, (k, v) => (Array.isArray(v) && v[0]?.id ? [...v].sort((a, b) => a.id.localeCompare(b.id)) : v)));
const opening = { ...base.openings[0], id: id('open', 99), offset: m(9.8), width: m(0.4), kind: 'window' };

const CASES = {
  ADD_OBJECT: [{ op: 'ADD_OBJECT', object: object() }],
  REMOVE_OBJECT: [{ op: 'REMOVE_OBJECT', objectId: id('obj', 7) }],
  MOVE_OBJECT: [{ op: 'MOVE_OBJECT', objectId: id('obj', 7), position: [1, 0.2, 1] }],
  ROTATE_OBJECT: [{ op: 'ROTATE_OBJECT', objectId: id('obj', 7), rotation: [0, 1.2, 0] }],
  RESIZE_OBJECT: [{ op: 'RESIZE_OBJECT', objectId: id('obj', 7), dimensions: { width: 1, height: 1, depth: 1 } }],
  CHANGE_MATERIAL: [
    { op: 'CHANGE_MATERIAL', target: { kind: 'wall', id: W1, side: 'left' }, materialId: id('mat', 7) },
    { op: 'CHANGE_MATERIAL', target: { kind: 'object', id: id('obj', 7), slot: 'seat' }, materialId: id('mat', 7) },
  ],
  ADD_MATERIAL: [{ op: 'ADD_MATERIAL', material: mat(8) }],
  UPDATE_MATERIAL: [{ op: 'UPDATE_MATERIAL', materialId: id('mat', 7), patch: { baseColor: '#000000', roughness: 0.1 } }],
  REMOVE_MATERIAL: [{ op: 'REMOVE_MATERIAL', materialId: id('mat', 7) }],
  UPDATE_LIGHTING: [{ op: 'UPDATE_LIGHTING', light: light() }, { op: 'UPDATE_LIGHTING', light: light(5) }],
  REMOVE_LIGHT: [{ op: 'UPDATE_LIGHTING', light: light() }, { op: 'REMOVE_LIGHT', lightId: id('light', 1) }],
  UPDATE_WALL: [{ op: 'UPDATE_WALL', wallId: W1, thickness: m(0.4) }],
  ADD_OPENING: [{ op: 'ADD_OPENING', opening }],
  UPDATE_OPENING: [{ op: 'UPDATE_OPENING', openingId: O1, patch: { width: m(1.1), sillHeight: m(0.5) } }],
  REMOVE_OPENING: [{ op: 'REMOVE_OPENING', openingId: O1 }],
  UPDATE_ROOM: [{ op: 'UPDATE_ROOM', roomId: BED, patch: { name: 'Study' } }],
};
// Objects get their room when added, so the starting scene is one the engine produced.
const start = ok([{ op: 'ADD_OBJECT', object: object(7) }, { op: 'ADD_MATERIAL', material: mat(7) }]).scene;

for (const [name, ops] of Object.entries(CASES)) {
  test(`${name} changes the scene, and its inverse restores it exactly`, () => {
    const done = ok(ops, start);
    if (name !== 'REMOVE_LIGHT') assert.notDeepEqual(sorted(done.scene), sorted(start));
    const undone = ok(done.inverse, done.scene);
    assert.deepEqual(sorted(undone.scene), sorted(start).constructor === Object ? sorted(name === 'RESIZE_OBJECT' ? start : start) : start);
    const redone = ok(undone.inverse, undone.scene);
    assert.deepEqual(sorted(redone.scene), sorted(done.scene));
    assert.equal(s.validateScene(done.scene).ok, true);
  });
}
test('a batch is all or nothing and names the operation that failed', () => {
  const r = run([{ op: 'ADD_OBJECT', object: object() }, { op: 'REMOVE_OBJECT', objectId: id('obj', 55) }]);
  assert.deepEqual([r.ok, r.index, r.issue.code], [false, 1, 'not_found']);
  assert.equal(base.objects.length, 0);
});
test('only the touched element changes identity', () => {
  const r = ok([{ op: 'UPDATE_WALL', wallId: W1, thickness: m(0.3) }]);
  assert.notEqual(r.scene.walls[0], base.walls[0]);
  assert.equal(r.scene.walls[1], base.walls[1]);
  assert.equal(r.scene.rooms, base.rooms);
});
test('objects know which room they are in', () => {
  const r = ok([{ op: 'ADD_OBJECT', object: object() }]);
  assert.equal(r.scene.objects[0].roomId, BED);
  const out = ok([{ op: 'MOVE_OBJECT', objectId: id('obj', 1), position: [50, 0, 50] }], r.scene);
  assert.equal(out.scene.objects[0].roomId, null);
});
test('integrity is enforced after the batch', () => {
  assert.equal(run([{ op: 'UPDATE_OPENING', openingId: O1, patch: { width: m(9) } }]).issue.code, 'opening_outside_wall');
  assert.equal(run([{ op: 'UPDATE_WALL', wallId: W1, height: m(1) }]).issue.code, 'opening_above_wall');
  const used = ok([{ op: 'CHANGE_MATERIAL', target: { kind: 'wall', id: W1, side: 'left' }, materialId: id('mat', 7) }], start).scene;
  assert.equal(run([{ op: 'REMOVE_MATERIAL', materialId: id('mat', 7) }], used).issue.code, 'dangling_reference');
});
test('the design AI may furnish and refinish but not touch structure', () => {
  assert.ok(run([{ op: 'ADD_OBJECT', object: object() }], base, 'design-ai').ok);
  for (const name of ['UPDATE_WALL', 'ADD_OPENING', 'UPDATE_OPENING', 'REMOVE_OPENING']) assert.equal(run(CASES[name], start, 'design-ai').issue.code, 'forbidden');
});
test('walls cannot be moved by an operation', () => {
  assert.equal(s.sceneOperation.safeParse({ op: 'UPDATE_WALL', wallId: W1, end: [9, 9] }).success, false);
});
