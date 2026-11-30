const test = require('node:test');
const assert = require('node:assert/strict');
const { SAMPLE_SCENE, validateScene, applyOperations } = require('@planform/scene-schema');
const g = require('../dist');

const m = (value) => ({ value, source: 'user', confidence: 1 });
const wall = (id, start, end, t = 0.2, h = 2.6) => ({ id, start, end, thickness: m(t), height: m(h), baseElevation: m(0), materials: { left: null, right: null } });
const open = (wallId, kind, offset, width, height, sill = 0) => ({ id: `o${offset}`, wallId, kind, offset: m(offset), width: m(width), height: m(height), sillHeight: m(sill) });
const BOX = [wall('a', [0, 0], [6, 0]), wall('b', [6, 0], [6, 4]), wall('c', [6, 4], [0, 4]), wall('d', [0, 4], [0, 0])];
const AREA = 6.2 * 4.2 - 5.8 * 3.8;
const total = (walls, openings = []) => {
  const spans = g.wallSpans(walls);
  return walls.reduce((s, w) => s + g.volume(g.wallMesh(w, openings.filter((o) => o.wallId === w.id), spans.get(w.id))), 0);
};
const close = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test('walls fill corners exactly, with no overlap', () => close(total(BOX), AREA * 2.6));
test('so do thin walls resting on thick ones, and crossings of three walls', () => {
  close(total([...BOX, wall('e', [3, 0], [3, 4], 0.1)]), (AREA + 3.8 * 0.1) * 2.6);
  const split = [wall('a1', [0, 0], [3, 0]), wall('a2', [3, 0], [6, 0]), ...BOX.slice(1), wall('e', [3, 0], [3, 4], 0.1)];
  close(total(split), (AREA + 3.8 * 0.1) * 2.6);
});
test('openings remove exactly their volume', () => {
  const o = [open('a', 'door', 1.5, 0.9, 2.1), open('a', 'window', 4, 1.4, 1.2, 0.9), open('c', 'void', 3, 1.2, 2.6)];
  close(total(BOX, o), AREA * 2.6 - 0.2 * (0.9 * 2.1 + 1.4 * 1.2 + 1.2 * 2.6));
});
test('walls match the GLB generator on the sample flat', () => {
  const spans = g.wallSpans(SAMPLE_SCENE.walls);
  for (const w of SAMPLE_SCENE.walls) assert.ok(g.volume(g.wallMesh(w, SAMPLE_SCENE.openings.filter((o) => o.wallId === w.id), spans.get(w.id))) > 0);
});
test('every wall mesh is closed', () => {
  const spans = g.wallSpans(BOX);
  const p = g.wallMesh(BOX[0], [open('a', 'window', 4, 1.4, 1.2, 0.9), open('a', 'door', 1.5, 0.9, 2.1)], spans.get('a')).positions;
  const net = [0, 0, 0];
  for (let i = 0; i < p.length; i += 9) {
    const ab = [0, 1, 2].map((k) => p[i + 3 + k] - p[i + k]), ac = [0, 1, 2].map((k) => p[i + 6 + k] - p[i + k]);
    net[0] += ab[1] * ac[2] - ab[2] * ac[1]; net[1] += ab[2] * ac[0] - ab[0] * ac[2]; net[2] += ab[0] * ac[1] - ab[1] * ac[0];
  }
  net.forEach((v) => close(v, 0));
});
test('left and right faces are the sides seen when walking the wall', () => {
  const mesh = g.wallMesh(wall('x', [0, 0], [4, 0]), [], { from: 0, to: 4 });
  const right = mesh.groups.find((x) => x.side === 'right');
  for (let i = right.start; i < right.start + right.count; i++) assert.deepEqual([mesh.normals[i * 3] + 0, mesh.normals[i * 3 + 2]], [0, 1]);
});
test('a door leaf lies in its wall, and stands square to it when open', () => {
  for (const w of [wall('x', [0, 0], [4, 0]), wall('x', [0, 0], [0, 4]), wall('x', [4, 4], [1, 1])]) {
    const o = open('x', 'door', 2, 0.9, 2.1), f = g.frame(w);
    const [shut] = g.openingBoxes(o, w), [ajar] = g.openingBoxes(o, w, true);
    close(shut.center[0], f.origin[0] + f.u[0] * 2); close(shut.center[2], f.origin[1] + f.u[1] * 2);
    const dir = (b) => [Math.cos(b.turn), -Math.sin(b.turn)];
    close(dir(shut)[0], f.u[0]); close(dir(shut)[1], f.u[1]);
    close(dir(ajar)[0] * f.u[0] + dir(ajar)[1] * f.u[1], 0);
  }
});

const scene = (walls, openings = [], objects = []) => ({ ...SAMPLE_SCENE, walls, openings, objects });
test('a wall stops you at its face, and you slide along it', () => {
  const c = g.walkColliders(scene(BOX));
  const p = g.walk([3, 2], [0, -10], c);
  close(p[1], 0.1 + g.PLAYER.radius, 1e-3);
  const q = g.walk([3, 2], [1.5, -10], c);
  assert.ok(q[0] > 4 && Math.abs(q[1] - 0.1 - g.PLAYER.radius) < 1e-3);
});
test('you cannot get through a wall however fast you go, or squeeze through a corner', () => {
  const c = g.walkColliders(scene(BOX));
  for (let a = 0; a < 360; a += 7) {
    const r = (a * Math.PI) / 180, p = g.walk([3, 2], [Math.cos(r) * 50, Math.sin(r) * 50], c);
    assert.ok(p[0] > 0.3 && p[0] < 5.7 && p[1] > 0.3 && p[1] < 3.7, `${a}: ${p}`);
  }
});
test('you walk through doors and passages, not windows or low gaps', () => {
  const go = (o) => g.walk([3, 2], [0, -5], g.walkColliders(scene(BOX, [o])))[1];
  assert.ok(go(open('a', 'door', 3, 0.9, 2.1)) < -2);
  assert.ok(go(open('a', 'void', 3, 0.9, 2.1)) < -2);
  assert.ok(go(open('a', 'window', 3, 2, 2, 0.1)) > 0.2);
  assert.ok(go(open('a', 'void', 3, 2, 1.2)) > 0.2);
  assert.ok(go(open('a', 'door', 3, 0.35, 2.1)) > 0.2);
});
test('furniture blocks you at its turned outline, rugs and high lamps do not', () => {
  const put = (id, y = 0, turn = 0) => ({ ...g.placeItem(id, 'l', [3, y, 1.5], turn) });
  const go = (o, x = 3) => g.walk([x, 3], [0, -3], g.walkColliders(scene([], [], [o])))[1];
  close(go(put('dining-table')), 1.5 + 0.45 + g.PLAYER.radius, 1e-3);
  close(go(put('dining-table', 0, Math.PI / 2)), 1.5 + 0.9 + g.PLAYER.radius, 1e-3);
  close(go(put('rug')), 0);
  close(go(put('floor-lamp', 2)), 0);
});
test('turned colliders agree with how the renderer turns objects', () => {
  // Rotation by +45 degrees about Y takes local +X towards -Z.
  const c = g.objectCollider(g.placeItem('dining-table', 'l', [0, 0, 0], Math.PI / 4));
  close(c.u[0], Math.SQRT1_2); close(c.u[1], -Math.SQRT1_2);
});
test('conflicts name what an object runs into', () => {
  const a = g.placeItem('wardrobe', 'l', [3, 0, 0.2]), b = g.placeItem('chair', 'l', [3, 0, 0.5]), far = g.placeItem('chair', 'l', [5, 0, 3]);
  const s = scene(BOX, [], [a, b, far]);
  assert.deepEqual(g.objectConflicts(s, a.id), { walls: ['a'], objects: [b.id] });
  assert.deepEqual(g.objectConflicts(s, far.id), { walls: [], objects: [] });
});
test('an object flush against a wall does not conflict', () => {
  const a = g.placeItem('wardrobe', 'l', [3, 0, 0.4]);
  assert.deepEqual(g.objectConflicts(scene(BOX, [], [a]), a.id).walls, []);
});

test('every catalog item makes a valid object, inside its own box', () => {
  for (const i of g.CATALOG) {
    const r = applyOperations(SAMPLE_SCENE, [{ op: 'ADD_OBJECT', object: g.placeItem(i.id, SAMPLE_SCENE.levels[0].id, [8, 0, 2]) }], 'user');
    assert.ok(r.ok && validateScene(r.scene).ok, i.id);
    assert.deepEqual(g.catalogProblems(r.scene), []);
    for (const p of i.geometry.parts) {
      assert.ok(i.slots[p.slot], `${i.id} ${p.slot}`);
      assert.ok(p.at[1] - p.size[1] / 2 > -1e-6 && p.at[1] + p.size[1] / 2 < 1.001, `${i.id} height`);
      for (const k of [0, 2]) assert.ok(Math.abs(p.at[k]) + p.size[k] / 2 < 0.53, `${i.id} side ${JSON.stringify(p)}`);
    }
  }
});
test('the catalog refuses unknown items, sizes and parts', () => {
  const o = g.placeItem('chair', 'l', [0, 0, 0]);
  const bad = (x) => g.catalogProblems(scene([], [], [{ ...o, ...x }])).length;
  assert.equal(bad({}), 0);
  assert.equal(bad({ catalogItemId: 'spaceship' }), 1);
  assert.equal(bad({ dimensions: { ...o.dimensions, width: m(9) } }), 1);
  assert.equal(bad({ materials: { wheels: 'mat_1' } }), 1);
  assert.equal(bad({ materials: { constructor: 'mat_1' } }), 1);
  assert.equal(bad({ collision: 'none' }), 1);
});
