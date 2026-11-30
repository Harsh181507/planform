const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../dist');

const wall = (n, start, end, thickness = 20) => ({ id: `w${n}`, start, end, thickness, confidence: 0.9, origin: 'detected', confirmed: false });
const open = (n, w, offset, width) => ({ id: `o${n}`, wallId: `w${w}`, kind: 'door', offset, width, hinge: null, side: null, confidence: 0.9, origin: 'detected', confirmed: false });
const box = (openings = []) => ({
  walls: [wall(1, [0, 0], [800, 0]), wall(2, [800, 0], [800, 500]), wall(3, [800, 500], [0, 500]), wall(4, [0, 500], [0, 0]), wall(5, [400, 0], [400, 500], 10)], openings,
});
const at = (geo, id) => geo.walls.find((w) => w.id === id);
const areas = (geo) => g.findRooms(geo.walls).map((r) => Math.round(r.netArea));

test('moving a corner takes the joined wall with it and keeps both rooms', () => {
  const n = g.moveEnd(box(), 'w1', 'end', [900, 0]);
  assert.deepEqual(at(n, 'w2').start, [900, 0]);
  assert.equal(areas(n).length, 2);
});
test('moving an end keeps doors where they are on the drawing', () => {
  const n = g.moveEnd(box([open(1, 1, 600, 90)]), 'w1', 'start', [-100, 0]);
  assert.equal(n.openings[0].offset, 700);
});
test('shortening a wall pushes its doors inside it', () => {
  const n = g.moveEnd(box([open(1, 1, 760, 80)]), 'w1', 'end', [700, 0]);
  assert.equal(n.openings[0].offset, 660);
});
test('sliding a wall takes corners and resting walls along', () => {
  const n = g.moveWall(box(), 'w1', [30, 50]);
  assert.deepEqual([at(n, 'w1').start, at(n, 'w1').end], [[0, 50], [800, 50]]);
  assert.deepEqual([at(n, 'w4').end, at(n, 'w2').start, at(n, 'w5').start], [[0, 50], [800, 50], [400, 50]]);
  assert.deepEqual(areas(n), areas(box()).map((a) => (a / 480) * 430));
});
test('a wall resting on a moved one stays on it', () => {
  const n = g.moveEnd(box(), 'w1', 'end', [800, 100]);
  assert.deepEqual(at(n, 'w5').start, [400, 50]);
});
test('an edit that would erase a wall is refused', () => {
  const before = box();
  assert.equal(g.moveEnd(before, 'w1', 'end', [1, 0]), before);
});
test('edits mark what they touch as checked, and nothing else', () => {
  const n = g.moveEnd(box(), 'w1', 'end', [900, 0]);
  assert.deepEqual(n.walls.map((w) => w.confirmed), [true, true, false, false, false]);
});
test('setting a length moves the far end', () => assert.deepEqual(at(g.setWallLength(box(), 'w1', 640), 'w1').end, [640, 0]));
test('removing a wall removes its openings', () => {
  const n = g.removeElement(box([open(1, 1, 100, 90), open(2, 2, 100, 90)]), 'w1');
  assert.deepEqual([n.walls.length, n.openings.map((o) => o.id)], [4, ['o2']]);
});
test('openings are placed in free space', () => {
  const b = box([open(1, 1, 100, 100)]);
  assert.equal(g.placeOpening(b, 'w1', 110, 80), 190);
  assert.equal(g.placeOpening(b, 'w1', -50, 40), 20);
  assert.equal(g.placeOpening(b, 'w1', 790, 60), 770);
  assert.equal(g.placeOpening(b, 'w1', 400, 790), null);
});
test('an opening cannot be dragged over its neighbour or widened past it', () => {
  const b = box([open(1, 1, 100, 100), open(2, 1, 300, 100)]);
  assert.equal(g.updateOpening(b, 'o1', { offset: 280 }).openings[0].offset, 200);
  assert.equal(g.updateOpening(b, 'o1', { width: 900 }), b);
});
test('snapping prefers ends, then walls, then alignment', () => {
  const b = box();
  assert.deepEqual(g.snap(b, [795, 4], 10), { point: [800, 0], kind: 'end' });
  assert.deepEqual(g.snap(b, [200, 6], 10), { point: [200, 0], kind: 'wall' });
  assert.deepEqual(g.snap(b, [203, 250], 10, { from: [200, 100] }), { point: [200, 250], kind: 'axis' });
  assert.deepEqual(g.snap(b, [204, 496], 10, { from: [200, 100] }), { point: [200, 500], kind: 'wall' });
  assert.equal(g.snap(b, [200, 250], 10).kind, 'none');
});
test('new ids are valid scene ids', () => assert.match(g.newId('wall'), /^wall_[0-9a-z]{16,32}$/));
