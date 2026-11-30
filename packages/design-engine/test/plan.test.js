const test = require('node:test');
const assert = require('node:assert/strict');
const { SAMPLE_SCENE: BARE, applyOperations, validateScene } = require('@planform/scene-schema');
const { catalogProblems, objectConflicts, placeItem, walk, walkColliders } = require('@planform/scene-geometry');
const { interpret, planDesign, RoomSpace, PALETTES, PROGRAM_ITEMS, STYLES, PROGRAMS, ITEM_WORDS, FINISH_WORDS } = require('../dist');
const { finishById, catalogItem } = require('@planform/scene-geometry');

const exact = (value) => ({ value, source: 'user', confidence: 1 });
const SAMPLE_SCENE = {
  ...BARE,
  slabs: BARE.rooms.flatMap((r, i) => ['floor', 'ceiling'].map((kind, k) => ({
    id: `slab_${String(i * 2 + k).padStart(20, '0')}`, layer: 'structural', levelId: r.levelId, roomId: r.id, kind, polygon: r.boundary,
    elevation: exact(k ? 2.7 : 0), thickness: exact(0.02), materialId: null, provenance: BARE.walls[0].provenance,
  }))),
};
const room = (name, s = SAMPLE_SCENE) => s.rooms.find((r) => r.name === name);
const design = (text, { scope = null, scene = SAMPLE_SCENE } = {}) => planDesign(interpret(text), scene, scope);
const applied = (text, opts = {}, n = 0) => {
  const p = design(text, opts), v = p.variants[n];
  const r = applyOperations(opts.scene ?? SAMPLE_SCENE, v.operations, 'design-ai');
  assert.ok(r.ok, JSON.stringify(r.issue));
  assert.ok(validateScene(r.scene).ok);
  assert.deepEqual(catalogProblems(r.scene), []);
  return { scene: r.scene, v, p, inverse: r.inverse };
};
/** The structural layer without the finishes on it, which are cosmetic. */
const structure = (s) => JSON.stringify([s.levels, s.rooms.map(({ category, ...r }) => r), s.walls.map(({ materials, ...w }) => w), s.openings, s.slabs.map(({ materialId, ...b }) => b), s.stairs]);
const ADDED = (s) => s.objects.map((o) => o.catalogItemId);

const REQUESTS = [
  'Convert this room into a luxury modern interior.', 'Change the floor to white Italian marble.', 'Use warm wooden wall panels.', 'Add a false ceiling with indirect lighting.',
  'Add a king-size bed.', 'Create a minimalist office.', 'Use a Scandinavian interior design.', 'Add natural daylight and realistic shadows.',
  'Make my room luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa.', 'Remove the wall and make the windows bigger, paint the walls navy',
];
test('whatever is asked, structure is byte for byte the same', () => {
  for (const t of REQUESTS) {
    for (const r of [null, ...SAMPLE_SCENE.rooms.map((x) => x.id)]) {
      for (const v of design(t, { scope: r }).variants) {
        const a = applyOperations(SAMPLE_SCENE, v.operations, 'design-ai');
        assert.ok(a.ok, `${t}: ${JSON.stringify(a.issue)}`);
        assert.equal(structure(a.scene), structure(SAMPLE_SCENE), t);
        assert.ok(v.operations.every((o) => !['UPDATE_WALL', 'ADD_OPENING', 'UPDATE_OPENING', 'REMOVE_OPENING'].includes(o.op)));
      }
    }
  }
});
test('the worked example does what it says', () => {
  const { scene, v } = applied(REQUESTS[8], { scope: room('Living').id });
  const by = new Map(scene.materials.map((m) => [m.id, m.name]));
  assert.equal(by.get(scene.slabs.find((s) => s.roomId === room('Living').id && s.kind === 'floor').materialId), 'White marble');
  assert.ok(ADDED(scene).includes('sofa-l'));
  assert.ok(v.changes.some((c) => /Walls: warm beige/.test(c)) && v.changes.some((c) => /Warm light/.test(c)), v.changes.join('; '));
});
test('furniture stands clear of walls, of each other, of doors and of tall windows', () => {
  for (const program of PROGRAMS) {
    for (const r of SAMPLE_SCENE.rooms) {
      const p = planDesign({ actions: [{ kind: 'furnish', program, room: null }], keep: [], refused: [], unclear: [] }, SAMPLE_SCENE, r.id);
      for (const v of p.variants) {
        const s = applyOperations(SAMPLE_SCENE, v.operations, 'design-ai').scene, space = new RoomSpace(s, r);
        for (const o of s.objects) {
          const hit = objectConflicts(s, o.id);
          assert.deepEqual(hit.walls, [], `${program} in ${r.name}: ${o.name}`);
          assert.deepEqual(hit.objects.map((x) => s.objects.find((y) => y.id === x).name), [], `${program} in ${r.name}: ${o.name}`);
          assert.equal(o.roomId, r.id, `${o.name} left ${r.name}`);
        }
        assert.ok(space.walkable(s.objects), `${program} in ${r.name} can be walked`);
      }
    }
  }
});
test('the scene used here is valid', () => assert.ok(validateScene(SAMPLE_SCENE).ok, JSON.stringify(validateScene(SAMPLE_SCENE))));
test('one can walk from the front door into a furnished room', () => {
  const { scene } = applied('furnish as a living room', { scope: room('Living').id });
  // The front door is at x = 5.6 in the bottom wall.
  const p = walk([5.6, 7.9], [0, -1.6], walkColliders(scene));
  assert.ok(p[1] < 6.6, String(p));
});
test('things go with what they belong to', () => {
  const { scene } = applied('create a bedroom', { scope: room('Bedroom').id });
  const bed = scene.objects.find((o) => o.catalogItemId === 'bed-king'), stands = scene.objects.filter((o) => o.catalogItemId === 'nightstand');
  assert.ok(bed && stands.length >= 1);
  for (const s of stands) assert.ok(Math.hypot(s.transform.position[0] - bed.transform.position[0], s.transform.position[2] - bed.transform.position[2]) < 1.9);
  const back = [-Math.sin(bed.transform.rotation[1]), -Math.cos(bed.transform.rotation[1])];
  const head = [bed.transform.position[0] + back[0] * 1.06, bed.transform.position[2] + back[1] * 1.06];
  const edges = new RoomSpace(scene, room('Bedroom')).edges;
  assert.ok(edges.some((e) => Math.abs((head[0] - e.a[0]) * e.n[0] + (head[1] - e.a[1]) * e.n[1]) < 0.03), 'headboard against a wall');
});
test('a named kind takes the place of the usual one', () => {
  const { scene } = applied('furnish as a living room with an L-shaped sofa in green velvet', { scope: room('Living').id });
  assert.deepEqual(ADDED(scene).filter((x) => x.startsWith('sofa')), ['sofa-l']);
  const sofa = scene.objects.find((o) => o.catalogItemId === 'sofa-l');
  assert.equal(scene.materials.find((m) => m.id === sofa.materials.fabric).name, 'Forest velvet');
});
test('furnishing twice does not double anything', () => {
  const one = applied('furnish as a living room', { scope: room('Living').id }).scene;
  const p = planDesign(interpret('furnish as a living room'), one, room('Living').id);
  const two = applyOperations(one, p.variants[0].operations, 'design-ai').scene ?? one;
  assert.equal(ADDED(two).filter((x) => x === 'sofa-3').length, 1);
});
test('nothing is placed without what it belongs to', () => {
  // A room too small for a bed.
  const { scene } = applied('create a bedroom', { scope: room('Bath').id });
  if (!ADDED(scene).some((x) => x?.startsWith('bed'))) assert.ok(!ADDED(scene).includes('nightstand'));
});
test('the television can be seen from the sofa', () => {
  for (const r of SAMPLE_SCENE.rooms) for (const v of planDesign({ actions: [{ kind: 'furnish', program: 'living', room: null }], keep: [], refused: [], unclear: [] }, SAMPLE_SCENE, r.id).variants) {
    const s = applyOperations(SAMPLE_SCENE, v.operations, 'design-ai').scene, at = (i) => s.objects.find((o) => o.catalogItemId === i)?.transform.position;
    if (at('tv-unit')) assert.ok(new RoomSpace(s, r).sees(at('sofa-3'), at('tv-unit')));
  }
});
test('what does not fit is said, not squeezed in', () => {
  const { v, scene } = applied('add 12 wardrobes', { scope: room('Bath').id });
  assert.ok(scene.objects.length < 12);
  assert.ok(v.skipped.some((s) => /No free place/.test(s)), v.skipped.join());
});
test('replacing keeps the place when it fits', () => {
  const lvl = SAMPLE_SCENE.levels[0].id;
  const first = applied('add a sofa', { scope: room('Living').id });
  const sofa = first.scene.objects[0];
  const { scene, v } = applied('replace the sofa with an armchair', { scene: first.scene });
  assert.deepEqual(ADDED(scene), ['armchair']);
  assert.ok(Math.hypot(scene.objects[0].transform.position[0] - sofa.transform.position[0], scene.objects[0].transform.position[2] - sofa.transform.position[2]) < 0.3);
  assert.match(v.changes[0], /instead of/);
  const none = applied('replace the bathtub with a wardrobe', { scope: room('Bedroom').id });
  assert.ok(none.v.skipped.some((s) => /no bathtub to replace/.test(s)));
  assert.ok(lvl);
});
test('what replaces something keeps its back to the wall', () => {
  const first = applied('add an L-shaped sofa', { scope: room('Living').id });
  const { scene, v } = applied('replace the sofa with an armchair', { scene: first.scene });
  const o = scene.objects[0], f = [Math.sin(o.transform.rotation[1]), Math.cos(o.transform.rotation[1])];
  const p = [o.transform.position[0] - (f[0] * o.dimensions.depth.value) / 2, o.transform.position[2] - (f[1] * o.dimensions.depth.value) / 2];
  assert.ok(new RoomSpace(scene, room('Living')).edges.some((e) => Math.abs((p[0] - e.a[0]) * e.n[0] + (p[1] - e.a[1]) * e.n[1]) < 0.03));
  assert.match(v.changes[0], /instead of the L-shaped sofa/);
});
test('removing only removes in scope', () => {
  const two = applyOperations(SAMPLE_SCENE, [{ op: 'ADD_OBJECT', object: placeItem('chair', SAMPLE_SCENE.levels[0].id, [8, 0, 2]) }, { op: 'ADD_OBJECT', object: placeItem('chair', SAMPLE_SCENE.levels[0].id, [2, 0, 2]) }], 'user').scene;
  assert.equal(applied('remove the chair', { scene: two, scope: room('Bedroom').id }).scene.objects.length, 1);
  assert.equal(applied('remove the chairs in the living room', { scene: two }).scene.objects[0].roomId, room('Bedroom').id);
});
test('one room can be painted without its neighbours', () => {
  const { scene } = applied('paint the bedroom walls navy');
  const navy = scene.materials.find((m) => m.name === 'Navy').id;
  const sides = scene.walls.flatMap((w) => [w.materials.left, w.materials.right]).filter((m) => m === navy).length;
  assert.equal(sides, 4);
});
test('what is to be kept is kept', () => {
  const { scene, v } = applied('Use a scandinavian design. Keep the walls.');
  assert.ok(scene.walls.every((w) => w.materials.left === null && w.materials.right === null));
  assert.ok(v.changes.every((c) => !/^Walls/.test(c)));
});
test('styles come in three palettes, and an explicit finish wins', () => {
  const p = design('Make it scandinavian with navy walls');
  assert.deepEqual(p.variants.map((v) => v.label), PALETTES.scandinavian.map((x) => x.name));
  for (const v of p.variants) assert.ok(v.changes.some((c) => /Walls: navy/.test(c)) && v.changes.filter((c) => /^Walls/.test(c)).length === 1);
});
test('a request with nothing to vary gives one proposal', () => assert.equal(design('Change the floor to marble').variants.length, 1));
test('wall panels avoid doors and windows, and a false ceiling hangs below the real one', () => {
  const { scene } = applied('warm wooden wall panels. Add a false ceiling with cove lighting', { scope: room('Bedroom').id });
  const panels = scene.objects.filter((o) => o.catalogItemId === 'wall-panel'), c = scene.objects.find((o) => o.catalogItemId === 'ceiling-panel');
  assert.ok(panels.length >= 1 && c && c.transform.position[1] > 2.3);
  assert.equal(scene.lights.filter((l) => /^Cove/.test(l.name)).length, 4);
  for (const o of [...panels, c]) assert.deepEqual(objectConflicts(scene, o.id).walls, [], o.name);
});
test('an unknown room is said', () => assert.ok(design('paint the dungeon room walls black').variants[0].skipped.some((s) => /dungeon/.test(s))));
test('everything a proposal does can be undone exactly', () => {
  for (const t of REQUESTS) {
    const v = design(t).variants[0], r = applyOperations(SAMPLE_SCENE, v.operations, 'design-ai');
    const back = applyOperations(r.scene, r.inverse, 'user');
    assert.ok(back.ok, t);
    assert.equal(JSON.stringify(back.scene), JSON.stringify(SAMPLE_SCENE), t);
  }
});
test('every word list points at something real', () => {
  for (const k of Object.keys(ITEM_WORDS)) assert.ok(catalogItem(k), k);
  for (const k of Object.keys(FINISH_WORDS)) assert.ok(finishById(k), k);
  for (const s of STYLES) for (const p of PALETTES[s]) for (const k of ['walls', 'floor', 'ceiling', 'fabric', 'wood', 'metal']) assert.ok(finishById(p[k]), `${s} ${p[k]}`);
  for (const p of PROGRAMS) for (const i of PROGRAM_ITEMS[p]) assert.ok(catalogItem(i), i);
});
test('planning is quick', () => {
  const start = Date.now();
  design('furnish as a living room with a luxury style', { scope: room('Living').id });
  assert.ok(Date.now() - start < 4000, `${Date.now() - start} ms`);
});
