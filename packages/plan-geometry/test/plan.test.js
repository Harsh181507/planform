const test = require('node:test');
const assert = require('node:assert/strict');
const { validateScene } = require('@planform/scene-schema');
const { DEFAULT_PLAN_SETTINGS } = require('@planform/contracts');
const g = require('../dist');

const id = (k, n) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n, start, end, thickness = 20) => ({ id: id('wall', n), start, end, thickness, confidence: 0.9, origin: 'detected', confirmed: false });
const open = (n, w, offset, width, kind = 'door') => ({
  id: id('open', n), wallId: id('wall', w), kind, offset, width, hinge: null, side: null, confidence: 0.9, origin: 'detected', confirmed: false,
});
// 800 x 500 outer, divided at x = 500
const box = () => [
  wall(1, [0, 0], [800, 0]), wall(2, [800, 0], [800, 500]), wall(3, [800, 500], [0, 500]), wall(4, [0, 500], [0, 0]), wall(5, [500, 0], [500, 500], 10),
];
const areas = (walls) => g.findRooms(walls).map((r) => Math.round(r.netArea));

test('a closed box divided by a wall has two rooms with net areas', () => {
  // left: from face x=10 to 495, y 10 to 490. right: 505 to 790.
  assert.deepEqual(areas(box()), [485 * 480, 285 * 480]);
});
test('direction and order of walls do not matter', () => {
  const flipped = box().reverse().map((w, i) => (i % 2 ? w : { ...w, start: w.end, end: w.start }));
  assert.deepEqual(areas(flipped), [485 * 480, 285 * 480]);
});
test('ends that stop at the face of a wall still close a room', () => {
  const w = box();
  w[4] = wall(5, [500, 9], [500, 491], 10);
  assert.equal(g.findRooms(w).length, 2);
});
test('corners that overshoot still close', () => {
  const w = [wall(1, [-8, 0], [808, 0]), wall(2, [800, -9], [800, 508]), wall(3, [807, 500], [-6, 500]), wall(4, [0, 506], [0, -7])];
  assert.deepEqual(areas(w), [780 * 480]);
});
test('a real gap leaves the room open', () => {
  const w = box().slice(0, 4);
  w[0] = wall(1, [0, 0], [700, 0]);
  assert.deepEqual(areas(w), []);
});
test('a dangling wall does not split or remove a room', () => {
  assert.deepEqual(areas([...box().slice(0, 4), wall(9, [400, 0], [400, 200])]), [780 * 480]);
});
test('crossing walls make four rooms', () => {
  assert.equal(g.findRooms([...box().slice(0, 4), wall(5, [400, 0], [400, 500]), wall(6, [0, 250], [800, 250])]).length, 4);
});
test('an L-shaped room is one room and its name point is inside', () => {
  const w = [wall(1, [0, 0], [800, 0]), wall(2, [800, 0], [800, 200]), wall(3, [800, 200], [200, 200]), wall(4, [200, 200], [200, 600]), wall(5, [200, 600], [0, 600]), wall(6, [0, 600], [0, 0])];
  const [r, ...rest] = g.findRooms(w);
  assert.equal(rest.length, 0);
  assert.equal(r.boundary.length, 6);
  assert.ok(g.insidePolygon(r.center, r.boundary));
  assert.equal(Math.round(r.netArea), 780 * 180 + 180 * 400);
});
test('diagonal walls work', () => {
  const [r] = g.findRooms([wall(1, [0, 0], [600, 0]), wall(2, [600, 0], [0, 600]), wall(3, [0, 600], [0, 0])]);
  assert.equal(r.boundary.length, 3);
});
test('labels follow the room that contains them', () => {
  const rooms = g.findRooms(box(), [{ point: [700, 100], name: 'Kitchen', category: 'kitchen' }]);
  assert.deepEqual(rooms.map((r) => r.label?.name), [undefined, 'Kitchen']);
});

const input = (over = {}) => ({
  projectId: 'p', projectName: 'Flat', assetId: 'a', sourceKind: 'plan-cv', createdAt: '2026-01-01T00:00:00.000Z',
  geometry: { walls: box(), openings: [open(1, 5, 250, 90), open(2, 1, 100, 150, 'window')] },
  calibration: { pointA: [0, 0], pointB: [800, 0], distanceMeters: 8, source: 'user' }, settings: DEFAULT_PLAN_SETTINGS, labels: [], ...over,
});
test('a calibrated plan becomes a valid metric scene of the right size', () => {
  const s = g.planToScene(input());
  const r = validateScene(s);
  assert.ok(r.ok, JSON.stringify(r.issues));
  assert.deepEqual(s.walls[0].end, [8, 0]);
  assert.equal(s.walls[4].thickness.value, 0.1);
  assert.equal(s.rooms.length, 2);
});
test('lengths are calibrated, heights stay marked as defaults', () => {
  const s = g.planToScene(input());
  assert.equal(s.walls[0].thickness.source, 'calibrated');
  assert.equal(s.walls[0].height.source, 'default');
  assert.equal(s.openings[0].height.source, 'default');
  const u = g.planToScene(input({ settings: { ...DEFAULT_PLAN_SETTINGS, wallHeight: { value: 3, source: 'user' } } }));
  assert.equal(u.walls[0].height.source, 'user');
});
test('conversion is deterministic', () => assert.deepEqual(g.planToScene(input()), g.planToScene(input())));
test('an opening as wide as its wall survives rounding', () => {
  const cal = { pointA: [0, 0], pointB: [333, 0], distanceMeters: 1.234567, source: 'user' };
  const r = validateScene(g.planToScene(input({ calibration: cal, geometry: { walls: box(), openings: [open(1, 5, 250, 500)] } })));
  assert.ok(r.ok, JSON.stringify(r.issues));
});
test('plan problems are reported against their element', () => {
  const geometry = { walls: [...box(), wall(6, [5, 5], [5, 5])], openings: [open(1, 5, 480, 90), open(2, 1, 100, 100), open(3, 1, 150, 100), open(4, 77, 1, 1)] };
  const found = g.checkPlan(geometry, { ...DEFAULT_PLAN_SETTINGS, doorHeight: { value: 3, source: 'user' } }).map((i) => i.code).sort();
  assert.deepEqual(found, ['door_too_tall', 'opening_outside_wall', 'opening_overlap', 'orphan_opening', 'zero_length_wall']);
});
