const test = require('node:test');
const assert = require('node:assert/strict');
const { interpret, designIntent, parseIntent, merge, systemPrompt, intentJsonSchema } = require('../dist');

const kinds = (t) => interpret(t).actions.map((a) => a.kind).sort();
const has = (t, part) => {
  const i = interpret(t);
  assert.ok(designIntent.safeParse(i).success);
  assert.ok(i.actions.some((a) => Object.entries(part).every(([k, v]) => a[k] === v)), `${t}\n${JSON.stringify(i)}`);
  return i;
};

test('every example of the specification is understood', () => {
  has('Convert this room into a luxury modern interior.', { kind: 'style', style: 'luxury' });
  has('Change the floor to white Italian marble.', { kind: 'finish', surface: 'floor', finish: 'marble-white' });
  has('Use warm wooden wall panels.', { kind: 'wallPanels', finish: 'oak' });
  has('Add a false ceiling with indirect lighting.', { kind: 'falseCeiling', glow: true });
  has('Replace the existing sofa with a modern sectional sofa.', { kind: 'replace', from: 'sofa-3', to: 'sofa-l' });
  has('Add a king-size bed.', { kind: 'add', item: 'bed-king', count: 1 });
  has('Create a minimalist office.', { kind: 'style', style: 'minimalist' });
  has('Create a minimalist office.', { kind: 'furnish', program: 'office' });
  has('Use a Scandinavian interior design.', { kind: 'style', style: 'scandinavian' });
  has('Add natural daylight and realistic shadows.', { kind: 'light', mood: 'daylight' });
  for (const t of ['Use warm wooden wall panels.', 'Add a false ceiling with indirect lighting.']) assert.equal(interpret(t).actions.length, 1, JSON.stringify(interpret(t)));
});
test('the worked example gives exactly its four parts and the style', () => {
  const i = has('Make my room luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa.', { kind: 'style', style: 'luxury' });
  has('Make my room luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa.', { kind: 'finish', surface: 'walls', finish: 'beige' });
  assert.deepEqual(i.actions.map((a) => a.kind).sort(), ['add', 'finish', 'finish', 'light', 'style']);
  assert.ok(i.actions.some((a) => a.kind === 'finish' && a.surface === 'floor' && a.finish === 'marble-white'));
  assert.ok(i.actions.some((a) => a.kind === 'add' && a.item === 'sofa-l'));
  assert.deepEqual([i.unclear, i.refused], [[], []]);
});
test('structure is refused, and only structure', () => {
  for (const t of ['Remove the wall between kitchen and living room', 'move the door to the left', 'make the windows bigger', 'add a window on the north wall', 'knock down that wall', 'Build a new wall here', 'widen the doorway', 'add another door']) {
    const i = interpret(t);
    assert.equal(i.refused.length, 1, t);
    assert.equal(i.actions.length, 0, `${t} ${JSON.stringify(i.actions)}`);
  }
  for (const t of ['add wall panels', 'paint the walls white', 'add a curtain to the window', 'add wall art', 'put a mirror on the wall', 'remove the sofa', 'add a wall cabinet', 'put a desk near the window', 'add a painting to the wall']) {
    assert.deepEqual(interpret(t).refused, [], t);
    assert.ok(interpret(t).actions.length, t);
  }
});
test('a refusal does not swallow the rest of the request', () => {
  const i = interpret('Paint the walls sage. Remove the wall to the kitchen. Add two armchairs.');
  assert.equal(i.refused.length, 1);
  assert.deepEqual(i.actions.map((a) => a.kind).sort(), ['add', 'finish']);
});
test('longer names win', () => {
  has('add a coffee table', { item: 'coffee-table' });
  has('add an office chair', { item: 'office-chair' });
  has('add a bedside table', { item: 'nightstand' });
  has('add a single bed', { item: 'bed-single' });
  assert.equal(interpret('add a coffee table').actions.length, 1);
});
test('counts, plurals and finishes', () => {
  has('add two armchairs in green velvet', { item: 'armchair', count: 2, finish: 'velvet-green' });
  has('add 6 dining chairs', { item: 'chair', count: 6 });
  has('add a pair of nightstands', { item: 'nightstand', count: 2 });
  has('a brown leather sofa', { item: 'sofa-3', finish: 'leather-brown' });
  has('make the sofa navy velvet', { kind: 'refinish', item: 'sofa-3', finish: 'velvet-navy' });
  assert.equal(interpret('add 999 plants').actions[0].count, 12);
});
test('finishes go to their own noun', () => {
  const i = interpret('white walls, dark wood floor and a grey sofa');
  assert.deepEqual(i.actions.map((a) => [a.kind, a.surface ?? a.item, a.finish]).sort(), [['add', 'sofa-3', 'grey'], ['finish', 'floor', 'ebony'], ['finish', 'walls', 'white']]);
});
test('a place or a size that cannot be honoured is said', () => {
  for (const t of ['put a desk near the window', 'add a 3 m sofa', 'add a plant in the corner']) assert.equal(interpret(t).unclear.length, 1, t);
});
test('what a position refers to is not added', () => {
  const one = (t) => interpret(t).actions.filter((a) => a.kind === 'add').map((a) => a.item);
  assert.deepEqual(one('hang a chandelier over the dining table'), ['pendant']);
  assert.deepEqual(one('add six chairs around the dining table'), ['chair']);
  assert.deepEqual(one('add a rug under the sofa'), ['rug']);
});
test('what it becomes wins over what it was', () => {
  has('Please change the wooden floor to carpet', { surface: 'floor', finish: 'carpet' });
  has('replace the marble flooring with oak', { surface: 'floor', finish: 'oak' });
});
test('one wall is not all walls', () => assert.deepEqual(interpret('paint one wall navy').actions, []));
test('moving furniture is neither done nor mistaken for moving walls', () => {
  const i = interpret('Move the sofa to the other wall');
  assert.deepEqual([i.actions.length, i.refused.length, i.unclear.length], [0, 0, 1]);
  assert.equal(interpret('Move the wall behind the sofa').refused.length, 1);
});
test('the one that is there, or a new one', () => {
  has('I want the sofa in brown leather', { kind: 'refinish', item: 'sofa-3', finish: 'leather-brown' });
  has('I want a sofa in brown leather', { kind: 'add', item: 'sofa-3', finish: 'leather-brown' });
});
test('hallways', () => has('repaint the hallway in off-white', { kind: 'finish', surface: 'walls', finish: 'cream', room: 'hallway' }));
test('but', () => {
  const i = interpret("Don't touch the floor but make the rest luxurious");
  assert.deepEqual([i.keep, i.actions.map((a) => a.style)], [['floor'], ['luxury']]);
});
test('words that were not used are said', () => {
  assert.ok(interpret('The kitchen needs dark wood floors and white cabinets').unclear.some((u) => /cabinets/.test(u)));
  assert.deepEqual(interpret('Please make the floor white marble').unclear, []);
});
test('rooms', () => {
  has('make the office chair black leather', { kind: 'refinish', item: 'office-chair', room: null });
  has('paint the bedroom walls sage', { kind: 'finish', surface: 'walls', finish: 'sage', room: 'bedroom' });
  has('add a desk in the guest room', { item: 'desk', room: 'guest room' });
  has('marble floor in the living room', { surface: 'floor', room: 'living room' });
  assert.equal(interpret('make my room white').actions[0].room, null);
  has('turn this room into a home office', { kind: 'furnish', program: 'office', room: null });
});
test('what to keep', () => {
  assert.deepEqual(interpret('Make it scandinavian but nicely. Keep the floor.').keep, ['floor']);
  assert.deepEqual(interpret("don't change the walls").keep, ['walls']);
});
test('what is not understood is said', () => {
  const i = interpret('Make it sparkle like a unicorn');
  assert.deepEqual([i.actions.length, i.unclear.length], [0, 1]);
});
test('odd input is safe', () => {
  for (const t of ['', '   ', '🦄'.repeat(400), '<script>alert(1)</script>', '(((((', 'a'.repeat(5000), '"; drop table', '\\u0000', 'constructor __proto__ toString']) assert.ok(designIntent.safeParse(interpret(t)).success);
});
test('slow patterns do not exist', () => {
  const start = Date.now();
  interpret('make the '.repeat(110));
  interpret('wall '.repeat(200));
  interpret(', and '.repeat(160));
  assert.ok(Date.now() - start < 1500, `${Date.now() - start} ms`);
});
test('a model may only answer with the lists it was given', () => {
  const ok = { actions: [{ kind: 'add', item: 'desk', count: 1, finish: null, room: null }], keep: [], refused: [], unclear: [] };
  assert.deepEqual(parseIntent('```json\n' + JSON.stringify(ok) + '\n```'), ok);
  for (const bad of [{ ...ok, actions: [{ ...ok.actions[0], item: 'tank' }] }, { ...ok, actions: [{ kind: 'UPDATE_WALL', wallId: 'x' }] }, { ...ok, operations: [] }, { ...ok, actions: [{ ...ok.actions[0], position: [0, 0, 0] }] }, { ...ok, actions: [{ ...ok.actions[0], count: 500 }] }]) assert.equal(parseIntent(JSON.stringify(bad)), null);
  assert.equal(parseIntent('Sure! Here you go'), null);
});
test('a model cannot undo a refusal', () => {
  const rules = interpret('remove the wall. paint the walls white');
  const m = merge({ actions: [], keep: [], refused: [], unclear: [] }, rules);
  assert.equal(m.refused.length, 1);
});
test('the model is told the lists, and the schema is closed', () => {
  assert.match(systemPrompt(['Bedroom']), /sofa-l/);
  assert.equal(intentJsonSchema().additionalProperties, false);
});
