const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PLAN_SETTINGS } = require('@planform/contracts');
const { validateScene } = require('@planform/scene-schema');
const { catalogProblems } = require('@planform/scene-geometry');
const g = require('../dist');

const id = (k, n) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n, start, end) => ({ id: id('wall', n), start, end, thickness: 12, confidence: 0.6, origin: 'detected', confirmed: false });
const walls = [wall(1, [94, 94], [526, 94]), wall(2, [526, 94], [526, 606]), wall(3, [526, 606], [94, 606]), wall(4, [94, 606], [94, 94])];
const open = (n, kind, over) => ({ id: id('open', n), wallId: id('wall', 1), kind, offset: 200, width: 120, hinge: null, side: null, confidence: 0.5, origin: 'detected', confirmed: false, ...over });
const photo = (over = {}) => ({
  pixelsPerMeter: 100, scaleSource: 'metric-model', wallHeight: 255,
  objects: [{ id: id('obj', 1), catalogItemId: 'sofa-3', label: 'sofa', center: [300, 500], turn: Math.PI, size: { width: 210, height: 80, depth: 92 }, confidence: 0.5 }],
  surfaces: { floor: '#886644', ceiling: null, walls: { [id('wall', 1)]: '#ddd0c0' } }, category: 'living', unseenWalls: [id('wall', 3)],
  stats: { images: 1, registered: 1, reprojectionErrorPx: null, points: 1000, planarity: 0.8 }, ...over,
});
const build = (over = {}) => g.planToScene({
  projectId: 'p', projectName: 'Room', assetId: 'a', sourceKind: 'photo-single', createdAt: '2026-01-01T00:00:00.000Z',
  geometry: { walls, openings: [open(1, 'window', { sill: 90, height: 120 })] }, calibration: null, photo: photo(), settings: DEFAULT_PLAN_SETTINGS, labels: [], ...over,
});
const cal = { pointA: [100, 100], pointB: [520, 100], distanceMeters: 8.4, source: 'user' };

test('an unmeasured photo gives a valid scene that says it is approximate', () => {
  const s = build();
  assert.ok(validateScene(s).ok, JSON.stringify(validateScene(s).issues));
  assert.deepEqual([s.metadata.scaleStatus, s.metadata.sourceType, s.calibration.length], ['approximate', 'ROOM_PHOTOS', 0]);
  assert.deepEqual(s.walls[0].end, [4.32, 0]);
  assert.ok(s.walls.every((w) => w.thickness.source === 'estimated' && w.height.source === 'estimated'));
});
test('a drawing still needs a scale', () => assert.throws(() => build({ photo: null, sourceKind: 'plan-cv' })));
test('heights seen in the photo are used, and a height set by hand wins', () => {
  const s = build();
  assert.deepEqual([s.walls[0].height.value, s.openings[0].sillHeight.value, s.openings[0].height.value], [2.55, 0.9, 1.2]);
  const u = build({ settings: { ...DEFAULT_PLAN_SETTINGS, wallHeight: { value: 3, source: 'user' } } });
  assert.deepEqual([u.walls[0].height.value, u.walls[0].height.source], [3, 'user']);
});
test('a measured distance rescales everything, but one photo stays approximate', () => {
  const s = build({ calibration: cal });
  assert.deepEqual([s.walls[0].end, s.walls[0].height.value, s.metadata.scaleStatus], [[8.64, 0], 5.1, 'approximate']);
  assert.equal(s.walls[0].thickness.source, 'estimated');
  assert.equal(build({ calibration: cal, sourceKind: 'photo-multi' }).metadata.scaleStatus, 'metric');
});
test('furniture is placed, marked as estimated, and kept within the catalog', () => {
  const s = build({ calibration: cal });
  assert.deepEqual([s.objects[0].roomId, s.objects[0].provenance.origin, s.objects[0].dimensions.width.source], [s.rooms[0].id, 'photo-single', 'estimated']);
  assert.deepEqual(catalogProblems(s), []);
  assert.equal(build({ photo: photo({ objects: [{ ...photo().objects[0], catalogItemId: 'spaceship' }] }) }).objects.length, 0);
});
test('colours from the photo become finishes', () => {
  const s = build(), by = new Map(s.materials.map((m) => [m.id, m.baseColor]));
  assert.equal(by.get(s.slabs.find((b) => b.kind === 'floor').materialId), '#886644');
  assert.equal(by.get(s.walls[0].materials.left), '#ddd0c0');
});
test('an opening seen reaching above the wall gives way', () => {
  const s = build({ geometry: { walls, openings: [open(1, 'window', { sill: 240, height: 200 })] } });
  assert.ok(validateScene(s).ok, JSON.stringify(validateScene(s).issues));
});
test('reading the photos again replaces the room, correcting it keeps the design', () => {
  const old = build();
  const again = build({ geometry: { walls: walls.map((w, i) => ({ ...w, id: id('wall', 50 + i) })), openings: [] }, photo: photo({ objects: [], surfaces: { floor: null, ceiling: null, walls: {} } }) });
  assert.equal(g.carryOver(old, again).objects.length, 0);
  const scaled = g.carryOver(old, build({ calibration: cal }));
  assert.equal(scaled.objects.length, 1);
  assert.deepEqual(scaled.objects[0].transform.position.map((v) => Math.round(v * 1000) / 1000), old.objects[0].transform.position.map((v) => Math.round(v * 2000) / 1000));
});
