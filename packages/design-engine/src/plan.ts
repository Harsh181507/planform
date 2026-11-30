import { catalogItem, finishById, finishMaterial, newSceneId, objectConflicts } from '@planform/scene-geometry';
import { applyOperations, type Room, type SceneDocument, type SceneLight, type SceneMaterial, type SceneObject, type SceneOperation } from '@planform/scene-schema';
import type { DesignAction, DesignIntent, Mood, Surface } from './intent';
import { facing, FLOOR_ITEMS, forward, make, rightOf, RoomSpace, type Spot } from './placement';
import { ITEM_WORDS, PALETTES, PROGRAM_ITEMS, PROGRAM_WORDS, type Palette } from './vocabulary';

export interface Variant { label: string; operations: SceneOperation[]; changes: string[]; skipped: string[] }
export interface Planned { variants: Variant[]; refused: string[]; unclear: string[] }

const SUN = 'light_000000000000sun0', AMBIENT = 'light_00000000ambient0';
const STRUCTURE_NOTE = 'A redesign does not move walls, doors or windows. Change them in the plan or by hand.';
const MAX_OPS = 180;
/** One of these is enough. Asking for a kind by name decides which. */
const FAMILIES = [['sofa-3', 'sofa-l'], ['bed-king', 'bed-single'], ['desk'], ['dining-table'], ['wardrobe'], ['tv-unit'], ['rug'], ['coffee-table'], ['kitchen-island']];
const family = (item: string) => FAMILIES.find((f) => f.includes(item)) ?? [item];
/** Not worth having without what they belong to. */
const NEEDS: Record<string, string[]> = { nightstand: ['bed-king', 'bed-single'], 'coffee-table': ['sofa-3', 'sofa-l'], 'tv-unit': ['sofa-3', 'sofa-l'], chair: ['dining-table'], 'office-chair': ['desk'] };
/** Lower case, but not "tv" or "l-shaped". */
const lower = (name: string) => (/^[A-Z](?:[A-Z]|-)/.test(name) ? name : name[0]!.toLowerCase() + name.slice(1));
const nameOf = (item: string) => lower(catalogItem(item)!.name);

/** Up to three proposals. A request with nothing to vary gets one. */
export function planDesign(intent: DesignIntent, scene: SceneDocument, scopeRoomId: string | null): Planned {
  const refused = intent.refused.map((r) => `“${r}”. ${STRUCTURE_NOTE}`);
  const style = intent.actions.some((a) => a.kind === 'style');
  const places = intent.actions.some((a) => a.kind === 'add' || a.kind === 'furnish');
  const variants: Variant[] = [];
  for (let seed = 0; seed < (style || places ? 3 : 1); seed++) {
    const v = new Planner(scene, intent, scopeRoomId, seed).run();
    if (v.operations.length && !variants.some((x) => signature(x) === signature(v))) variants.push(v);
    else if (!variants.length && seed === 2) variants.push(v);
    else if (!(style || places)) variants.push(v);
  }
  if (variants.length === 1 && !style) variants[0]!.label = 'Proposal';
  return { variants, refused, unclear: intent.unclear };
}
/** Two proposals that do the same thing are one, whatever ids their new elements got. */
const signature = (v: Variant) => JSON.stringify(v.operations).replace(/(?:obj|mat|light)_[0-9a-f]{20}/g, '#');

const listed = (xs: string[]) => [...new Set(xs)].map((x) => { const n = xs.filter((y) => y === x).length; return n > 1 ? `${n} × ${nameOf(x)}` : nameOf(x); }).join(', ');

class Planner {
  private scene: SceneDocument;
  private readonly ops: SceneOperation[] = [];
  private readonly changes: string[] = [];
  private readonly skipped: string[] = [];
  private readonly made = new Map<string, string>();
  private readonly placed = new Set<DesignAction>();
  private palette: Palette | null = null;
  private paletteRooms: Room[] = [];

  constructor(scene: SceneDocument, private readonly intent: DesignIntent, private readonly scopeRoomId: string | null, private readonly seed: number) {
    this.scene = scene;
  }

  run(): Variant {
    const order: DesignAction['kind'][] = ['style', 'remove', 'replace', 'furnish', 'add', 'wallPanels', 'falseCeiling', 'finish', 'refinish', 'light'];
    const actions = [...this.intent.actions].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    for (const a of actions) this.act(a);
    // Last, so that what was just placed takes the palette too, and first choice goes to what was named.
    if (this.palette) this.dress(actions);
    return { label: this.palette?.name ?? `Layout ${this.seed + 1}`, operations: this.ops, changes: this.changes, skipped: this.skipped };
  }

  private act(a: DesignAction): void {
    switch (a.kind) {
      case 'style': {
        this.palette ??= PALETTES[a.style][this.seed % 3]!;
        this.paletteRooms = this.rooms(a.room);
        return;
      }
      case 'finish': return this.finishSurface(a.surface, a.finish, this.rooms(a.room));
      case 'refinish': return this.refinish(a.item, a.finish, a.room);
      case 'add': {
        if (this.placed.has(a)) {
          // Furnishing the room already placed one.
          if (a.count > 1) for (const room of this.oneRoom(a.room)) this.addItems(Array.from({ length: a.count - 1 }, () => a.item), room, a.finish, true);
          return;
        }
        for (const room of this.oneRoom(a.room)) this.addItems(Array.from({ length: a.count }, () => a.item), room, a.finish, true);
        return;
      }
      case 'furnish': {
        for (const room of this.oneRoom(a.room)) {
          const named = this.intent.actions.filter((x) => x.kind === 'add');
          const items = PROGRAM_ITEMS[a.program].map((item) => {
            const other = FAMILIES.some((f) => f.includes(item)) ? named.find((x) => family(x.item).includes(item)) : undefined;
            if (other) this.placed.add(other);
            return other ? { item: other.item, finish: other.finish } : { item, finish: null };
          });
          this.furnish(items, room);
          if (room.category === 'unknown') this.emit([{ op: 'UPDATE_ROOM', roomId: room.id, patch: { category: a.program } }]);
        }
        return;
      }
      case 'remove': {
        const gone = this.objects(a.item, a.room);
        if (!gone.length) return this.skip(`There is no ${nameOf(a.item)} to remove.`);
        this.emit(gone.map((o) => ({ op: 'REMOVE_OBJECT', objectId: o.id })), `Removed ${gone.length === 1 ? `the ${nameOf(a.item)}` : `${gone.length} of: ${nameOf(a.item)}`}`);
        return;
      }
      case 'replace': return this.replace(a);
      case 'light': return this.light(a.mood);
      case 'wallPanels': {
        for (const room of this.oneRoom(a.room)) this.panels(room, a.finish);
        return;
      }
      case 'falseCeiling': {
        for (const room of this.oneRoom(a.room)) this.falseCeiling(room, a.glow);
      }
    }
  }

  // Applying

  /** Everything is tried on a copy with the same engine and the same limits as the real thing. */
  private emit(ops: SceneOperation[], change?: string): boolean {
    if (this.ops.length + ops.length > MAX_OPS) {
      this.skip('The request is too large for one step. The rest was left out.');
      return false;
    }
    const r = applyOperations(this.scene, ops, 'design-ai');
    if (!r.ok) {
      this.skip(r.issue.message);
      return false;
    }
    this.scene = r.scene;
    this.ops.push(...ops);
    if (change) this.changes.push(change);
    return true;
  }
  private skip(text: string) { if (!this.skipped.includes(text)) this.skipped.push(text); }

  // Rooms

  private match(name: string): Room[] {
    const n = name.toLowerCase();
    const exact = this.scene.rooms.filter((r) => r.name.toLowerCase() === n);
    if (exact.length) return exact;
    const part = this.scene.rooms.filter((r) => r.name.toLowerCase().includes(n) || n.includes(r.name.toLowerCase()));
    if (part.length) return part;
    const program = (Object.entries(PROGRAM_WORDS) as [string, string[]][]).find(([, words]) => words.some((w) => n.includes(w)))?.[0];
    return this.scene.rooms.filter((r) => r.category === program);
  }
  /** Rooms a change of surfaces applies to: the named ones, the chosen one, or all. */
  private rooms(name: string | null): Room[] {
    if (name) {
      const found = this.match(name);
      if (!found.length) this.skip(`No room is called “${name}”. Name rooms in the list, or choose one above.`);
      return found;
    }
    const chosen = this.scene.rooms.find((r) => r.id === this.scopeRoomId);
    return chosen ? [chosen] : this.scene.rooms;
  }
  /** Furniture goes into one room: the named, the chosen, or the largest. */
  private oneRoom(name: string | null): Room[] {
    const list = this.rooms(name);
    if (list.length <= 1) return list;
    return [list.reduce((a, b) => (new RoomSpace(this.scene, b).area > new RoomSpace(this.scene, a).area ? b : a))];
  }
  private objects(item: string, room: string | null): SceneObject[] {
    // "The sofa" is whichever sofa there is.
    const kinds = family(item);
    const ids = room || this.scopeRoomId ? new Set(this.rooms(room).map((r) => r.id)) : null;
    return this.scene.objects.filter((o) => kinds.includes(o.catalogItemId ?? '') && (!ids || (o.roomId !== null && ids.has(o.roomId))));
  }

  // Finishes

  private material(finish: string): { id: string; ops: SceneOperation[] } {
    const f = finishById(finish)!;
    const had = this.made.get(finish) ?? this.scene.materials.find((m) => m.name === f.name && m.baseColor === f.baseColor)?.id;
    if (had) return { id: had, ops: [] };
    const material: SceneMaterial = finishMaterial(f);
    this.made.set(finish, material.id);
    return { id: material.id, ops: [{ op: 'ADD_MATERIAL', material }] };
  }

  private finishSurface(surface: Surface, finish: string, rooms: Room[], quiet = false): void {
    if (!rooms.length) return;
    if (this.intent.keep.includes(surface)) return this.skip(`The ${surface} stay as they are, as you asked.`);
    const m = this.material(finish), ops: SceneOperation[] = [...m.ops];
    if (surface === 'walls') {
      for (const { wallId, side } of this.wallSides(rooms)) ops.push({ op: 'CHANGE_MATERIAL', target: { kind: 'wall', id: wallId, side }, materialId: m.id });
    } else {
      for (const s of this.scene.slabs) if (s.kind === surface && rooms.some((r) => r.id === s.roomId)) ops.push({ op: 'CHANGE_MATERIAL', target: { kind: 'slab', id: s.id }, materialId: m.id });
    }
    if (ops.length === m.ops.length) return this.skip(`No ${surface} to change there.`);
    this.emit(ops, quiet ? undefined : `${surface === 'walls' ? 'Walls' : surface === 'floor' ? 'Floor' : 'Ceiling'}: ${finishById(finish)!.name.toLowerCase()}${this.where(rooms)}`);
    if (quiet) this.changes.push(`${surface === 'walls' ? 'Walls' : surface === 'floor' ? 'Floor' : 'Ceiling'}: ${finishById(finish)!.name.toLowerCase()}${this.where(rooms)}`);
  }
  private where(rooms: Room[]) { return rooms.length === this.scene.rooms.length ? '' : ` in ${rooms.map((r) => r.name).join(', ')}`; }

  /** The side of each wall that faces into these rooms. With every room chosen, both. */
  private wallSides(rooms: Room[]): { wallId: string; side: 'left' | 'right' }[] {
    if (rooms.length === this.scene.rooms.length) return this.scene.walls.flatMap((w) => [{ wallId: w.id, side: 'left' as const }, { wallId: w.id, side: 'right' as const }]);
    const out = new Map<string, { wallId: string; side: 'left' | 'right' }>();
    for (const r of rooms) {
      for (const e of new RoomSpace(this.scene, r).edges) {
        const w = this.scene.walls.find((x) => x.id === e.wallId);
        if (!w) continue;
        const u = [w.end[0] - w.start[0], w.end[1] - w.start[1]] as const;
        // Left of travel is (u.z, -u.x). The edge's normal points into the room.
        const side = e.n[0] * u[1] - e.n[1] * u[0] > 0 ? ('left' as const) : ('right' as const);
        out.set(`${w.id}${side}`, { wallId: w.id, side });
      }
    }
    return [...out.values()];
  }

  /** The slot that people mean by an object's colour. */
  private mainSlot(item: string, finish: string): string {
    const slots = Object.keys(catalogItem(item)!.slots), g = finishById(finish)!.group;
    const prefer = g === 'Wood' ? ['top', 'frame', 'body', 'cabinet', 'legs', 'panel'] : g === 'Metal' ? ['legs', 'handle', 'base', 'stand', 'frame'] : ['fabric', 'seat', 'cover', 'body', 'front', 'pile', 'shade', 'panel', 'cloth', 'picture'];
    return prefer.find((s) => slots.includes(s)) ?? slots[0]!;
  }
  private refinish(item: string, finish: string, room: string | null): void {
    if (this.intent.keep.includes('furniture')) return this.skip('Furniture stays as it is, as you asked.');
    const list = this.objects(item, room);
    if (!list.length) return this.skip(`There is no ${nameOf(item)} to change.`);
    const m = this.material(finish);
    this.emit([...m.ops, ...list.map((o): SceneOperation => ({ op: 'CHANGE_MATERIAL', target: { kind: 'object', id: o.id, slot: this.mainSlot(o.catalogItemId!, finish) }, materialId: m.id }))], `${catalogItem(item)!.name}: ${finishById(finish)!.name.toLowerCase()}`);
  }

  /** A palette on everything in scope that was not given a finish by name. */
  private dress(actions: DesignAction[]): void {
    const p = this.palette!, rooms = this.paletteRooms;
    if (!rooms.length) return;
    for (const surface of ['walls', 'floor', 'ceiling'] as const) {
      if (this.intent.keep.includes(surface) || actions.some((a) => a.kind === 'finish' && a.surface === surface)) continue;
      this.finishSurface(surface, p[surface], rooms);
    }
    if (!actions.some((a) => a.kind === 'light')) this.light(p.mood);
    if (this.intent.keep.includes('furniture')) return;
    const ids = new Set(rooms.map((r) => r.id)), named = new Set(actions.flatMap((a) => (a.kind === 'refinish' || (a.kind === 'add' && a.finish) ? [a.item] : [])));
    const ops: SceneOperation[] = [];
    const use = (finish: string) => { const m = this.material(finish); ops.push(...m.ops); return m.id; };
    let n = 0;
    for (const o of this.scene.objects) {
      const item = catalogItem(o.catalogItemId);
      if (!item || !o.roomId || !ids.has(o.roomId) || named.has(item.id) || item.category === 'panel') continue;
      let touched = false;
      for (const slot of Object.keys(item.slots)) {
        const finish = ['fabric', 'seat', 'cover', 'cloth'].includes(slot) ? p.fabric : ['top', 'frame', 'cabinet'].includes(slot) || (slot === 'body' && item.slots[slot]!.label === 'Wood') ? p.wood : ['handle', 'base', 'stand'].includes(slot) ? p.metal : null;
        if (!finish) continue;
        ops.push({ op: 'CHANGE_MATERIAL', target: { kind: 'object', id: o.id, slot }, materialId: use(finish) });
        touched = true;
      }
      if (touched) n++;
    }
    if (n) this.emit(ops, `Furniture in ${finishById(p.fabric)!.name.toLowerCase()} and ${finishById(p.wood)!.name.toLowerCase()}`);
  }

  // Furniture

  private replace(a: Extract<DesignAction, { kind: 'replace' }>): void {
    const old = this.objects(a.from, a.room);
    if (!old.length) {
      this.skip(`There is no ${nameOf(a.from)} to replace, so a ${nameOf(a.to)} was added.`);
      for (const room of this.oneRoom(a.room)) this.addItems([a.to], room, a.finish, true);
      return;
    }
    for (const o of old) {
      const room = this.scene.rooms.find((r) => r.id === o.roomId);
      const start = this.scene, count = this.ops.length;
      this.emit([{ op: 'REMOVE_OBJECT', objectId: o.id }]);
      const space = room && new RoomSpace(this.scene, room);
      // The backs line up, so what stood against a wall still does.
      const turn = o.transform.rotation[1], f = forward(turn), back = (o.dimensions.depth.value - catalogItem(a.to)!.size.depth) / 2, [x, y, z] = o.transform.position;
      const at: Spot['position'] = [Math.round((x - f[0] * back) * 1000) / 1000, y, Math.round((z - f[1] * back) * 1000) / 1000];
      const same = make(a.to, o.levelId, { position: at, turn });
      const there = space?.fits(same, this.scene.objects, { window: true }) && space.walkable([...this.scene.objects, same]) ? same : room ? this.find(a.to, room, 0) : same;
      if (!there) {
        this.scene = start;
        this.ops.length = count;
        this.skip(`A ${nameOf(a.to)} does not fit in place of the ${nameOf(a.from)}.`);
        continue;
      }
      this.emit([...this.withFinish(there, a.finish)], `${catalogItem(a.to)!.name} instead of the ${lower(o.name)}${there === same ? '' : ', moved to where it fits'}`);
    }
  }

  private withFinish(o: SceneObject, finish: string | null): SceneOperation[] {
    if (!finish) return [{ op: 'ADD_OBJECT', object: o }];
    const m = this.material(finish), slot = this.mainSlot(o.catalogItemId!, finish);
    return [...m.ops, { op: 'ADD_OBJECT', object: { ...o, materials: { ...o.materials, [slot]: m.id } } }];
  }

  private addItems(items: string[], room: Room, finish: string | null, must: boolean): void {
    const added: string[] = [], failed: string[] = [];
    for (const item of items) {
      const o = this.find(item, room, added.length);
      if (o && this.emit(this.withFinish(o, finish))) added.push(item);
      else failed.push(item);
    }
    if (added.length) this.changes.push(`Added ${listed(added)} in ${room.name}${finish ? `, ${finishById(finish)!.name.toLowerCase()}` : ''}`);
    // Curtains go on every window, however many there are.
    if (failed.length && !(added.length && failed.every((f) => f === 'curtains'))) this.skip(`No free place in ${room.name} for: ${listed(failed)}.${must ? ' Doors and walkways are kept clear.' : ''}`);
  }

  /** A program of furniture. What it already has is not added again, and nothing is left without what it belongs to. */
  private furnish(items: { item: string; finish: string | null }[], room: Room): void {
    const has = (ids: string[]) => this.scene.objects.some((o) => o.roomId === room.id && ids.includes(o.catalogItemId ?? ''));
    const added: string[] = [], failed: string[] = [], there: string[] = [], before = new Set(this.scene.objects.map((o) => o.catalogItemId && o.roomId === room.id ? o.catalogItemId : ''));
    for (const { item, finish } of items) {
      if (NEEDS[item] && !has(NEEDS[item]!)) failed.push(item);
      else if (family(item).some((f) => before.has(f))) there.push(item);
      else {
        const o = this.find(item, room, added.length);
        if (o && this.emit(this.withFinish(o, finish))) added.push(item);
        else failed.push(item);
      }
    }
    if (added.length) this.changes.push(`Added ${listed(added)} in ${room.name}`);
    if (there.length) this.skip(`${room.name} already has: ${listed(there)}.`);
    if (failed.length) this.skip(`No good place in ${room.name} for: ${listed(failed)}.`);
  }

  /** A place for an item, related to what it belongs with, or null. */
  private find(item: string, room: Room, k: number): SceneObject | null {
    const space = new RoomSpace(this.scene, room), c = catalogItem(item)!, level = this.scene.levels[0]!.id;
    const here = this.scene.objects.filter((o) => o.roomId === room.id), all = this.scene.objects;
    const tall = c.size.height > 0.95;
    const free = (o: SceneObject, window = false) => space.fits(o, all, { window: window || (!tall && c.size.height < 0.95) });
    const from = (spots: Iterable<Spot>, limit: number, window = false): SceneObject | null => {
      let tried = 0;
      for (const s of spots) {
        const o = make(item, level, s);
        if (!free(o, window)) continue;
        // Checking that one can still walk is the slow part, so only for places that fit.
        if (o.collision === 'none' || o.transform.position[1] > 1.8 || space.walkable([...all, o])) return o;
        if (++tried >= limit) break;
      }
      return null;
    };
    const last = (...ids: string[]) => here.filter((o) => ids.includes(o.catalogItemId ?? '')).at(-1);
    const rel = (o: SceneObject, ahead: number, side: number, turn: number, y = 0): Spot => {
      const f = forward(o.transform.rotation[1]), r = rightOf(o.transform.rotation[1]), [x, , z] = o.transform.position;
      return { position: [x + f[0] * ahead + r[0] * side, y, z + f[1] * ahead + r[1] * side].map((v) => Math.round(v * 1000) / 1000) as [number, number, number], turn };
    };
    const depth = (o: SceneObject) => o.dimensions.depth.value, width = (o: SceneObject) => o.dimensions.width.value;
    const back = (t: number) => Math.atan2(Math.sin(t + Math.PI), Math.cos(t + Math.PI));

    if (item === 'nightstand') {
      const bed = last('bed-king', 'bed-single');
      if (bed) {
        const t = bed.transform.rotation[1], ahead = -depth(bed) / 2 + c.size.depth / 2, s = width(bed) / 2 + c.size.width / 2 + 0.05;
        const o = from([rel(bed, ahead, k % 2 ? -s : s, t), rel(bed, ahead, k % 2 ? s : -s, t)], 2, true);
        if (o) return o;
      }
    }
    if (item === 'coffee-table') {
      const sofa = last('sofa-3', 'sofa-l');
      if (sofa) { const o = from([0.4, 0.5, 0.35].map((g) => rel(sofa, depth(sofa) / 2 + g + c.size.depth / 2, 0, sofa.transform.rotation[1])), 3, true); if (o) return o; }
    }
    if (item === 'rug') {
      const anchor = last('coffee-table', 'sofa-3', 'sofa-l', 'bed-king', 'bed-single', 'dining-table');
      if (anchor) { const o = from([0, 0.3, 0.6].map((a) => rel(anchor, anchor.category === 'table' ? a : depth(anchor) / 2 + a, 0, anchor.transform.rotation[1])), 3, true); if (o) return o; }
    }
    if (item === 'tv-unit') {
      const sofa = last('sofa-3', 'sofa-l');
      if (sofa) {
        const f = forward(sofa.transform.rotation[1]);
        const spots = space.alongWalls(c, c.size, this.seed).filter((s) => { const n = forward(s.turn); return n[0] * f[0] + n[1] * f[1] < -0.9; })
          .map((s) => { const r = rightOf(sofa.transform.rotation[1]); return { s, off: Math.abs((s.position[0] - sofa.transform.position[0]) * r[0] + (s.position[2] - sofa.transform.position[2]) * r[1]) }; }).sort((a, b) => a.off - b.off).map((x) => x.s)
          .filter((s) => space.sees(sofa.transform.position, s.position));
        // Where it cannot be seen from the sofa it is of no use.
        return from(spots, 12);
      }
    }
    if (item === 'chair' || item === 'bar-stool') {
      const table = last(item === 'chair' ? 'dining-table' : 'kitchen-island', 'desk');
      if (table) {
        const w = width(table), d = depth(table) / 2 + c.size.depth * 0.28, t = table.transform.rotation[1], n = Math.max(1, Math.floor(w / 0.65));
        const spots: Spot[] = [];
        for (let i = 0; i < n; i++) {
          const s = (i - (n - 1) / 2) * (w / n);
          spots.push(rel(table, d + 0.18, s, back(t)), rel(table, -d - 0.18, s, t));
        }
        const o = from(spots, 12, true);
        if (o) return o;
      }
    }
    if (item === 'office-chair') {
      const desk = last('desk');
      if (desk) { const o = from([0.12, 0.25].map((g) => rel(desk, depth(desk) / 2 + g + c.size.depth / 2, 0, back(desk.transform.rotation[1]))), 2, true); if (o) return o; }
    }
    if (item === 'armchair') {
      const t = last('coffee-table');
      if (t) { const s = width(t) / 2 + 0.45 + c.size.depth / 2, r = t.transform.rotation[1]; const o = from([rel(t, 0, s, r - Math.PI / 2), rel(t, 0, -s, r + Math.PI / 2)], 2, true); if (o) return o; }
    }
    if (item === 'pendant') {
      const over = last('dining-table', 'kitchen-island', 'coffee-table', 'bed-king');
      const y = Math.max(1.9, space.ceiling - c.size.height);
      if (over) { const o = from([rel(over, 0, 0, 0, y)], 1, true); if (o) return o; }
      return from(space.onFloor(this.seed).map((s) => ({ ...s, position: [s.position[0], y, s.position[2]] as [number, number, number] })), 20, true);
    }
    if (item === 'artwork' || item === 'mirror' || item === 'wall-cabinet') return from(space.alongWalls(c, c.size, this.seed, item === 'wall-cabinet' ? 1.45 : item === 'mirror' ? 1.0 : 1.3), 30);
    if (item === 'curtains') return this.curtain(space, c.size.width, all, level);
    if (FLOOR_ITEMS.has(item)) return from(space.onFloor(this.seed), 25, true) ?? null;
    return from(space.alongWalls(c, c.size, this.seed), 25) ?? (c.size.width < 1 ? from(space.onFloor(this.seed), 25) : null);
  }

  private curtain(space: RoomSpace, _w: number, all: readonly SceneObject[], level: string): SceneObject | null {
    for (const e of space.edges) {
      const wall = this.scene.walls.find((w) => w.id === e.wallId);
      for (const o of wall ? this.scene.openings.filter((x) => x.wallId === wall.id && x.kind === 'window') : []) {
        const len = Math.hypot(wall!.end[0] - wall!.start[0], wall!.end[1] - wall!.start[1]), t = o.offset.value / len;
        const p = [wall!.start[0] + (wall!.end[0] - wall!.start[0]) * t, wall!.start[1] + (wall!.end[1] - wall!.start[1]) * t] as const;
        const s = (p[0] - e.a[0]) * e.u[0] + (p[1] - e.a[1]) * e.u[1];
        if (s < 0 || s > e.length) continue;
        const c = make('curtains', level, { position: [0, 0, 0], turn: facing(e.n) });
        const width = Math.min(Math.max(o.width.value + 0.4, catalogItem('curtains')!.minSize.width), Math.min(catalogItem('curtains')!.maxSize.width, e.length - 0.04)), height = Math.min(space.ceiling - 0.05, catalogItem('curtains')!.maxSize.height);
        const at = Math.min(Math.max(s, width / 2 + 0.02), e.length - width / 2 - 0.02), d = c.dimensions.depth.value / 2 + 0.012;
        const set = (v: number) => ({ value: Math.round(v * 1000) / 1000, source: 'user' as const, confidence: 1 });
        const out: SceneObject = {
          ...c, dimensions: { ...c.dimensions, width: set(width), height: set(height) },
          transform: { ...c.transform, position: [e.a[0] + e.u[0] * at + e.n[0] * d, 0.02, e.a[1] + e.u[1] * at + e.n[1] * d].map((v) => Math.round(v * 1000) / 1000) as [number, number, number] },
        };
        if (!all.some((x) => x.catalogItemId === 'curtains' && Math.hypot(x.transform.position[0] - out.transform.position[0], x.transform.position[2] - out.transform.position[2]) < 0.3)) return out;
      }
    }
    return null;
  }

  // Panels, ceilings, light

  private panels(room: Room, finish: string): void {
    if (this.intent.keep.includes('walls')) return this.skip('The walls stay as they are, as you asked.');
    const space = new RoomSpace(this.scene, room), c = catalogItem('wall-panel')!;
    // One feature wall reads better than four: the longest unbroken stretches of the wall with most of them.
    const spans = space.wallSpans(c.minSize.width), by = new Map<string, number>();
    for (const s of spans) by.set(key(s.edge), (by.get(key(s.edge)) ?? 0) + (s.to - s.from));
    const best = [...by.entries()].sort((a, b) => b[1] - a[1])[this.seed % Math.max(1, Math.min(by.size, 3))]?.[0];
    const height = Math.min(c.maxSize.height, space.ceiling - 0.02), ops: SceneOperation[] = [], m = this.material(finish);
    const placed: SceneObject[] = [];
    for (const s of spans.filter((x) => key(x.edge) === best)) {
      const n = Math.ceil((s.to - s.from) / c.maxSize.width), w = (s.to - s.from) / n;
      for (let i = 0; i < n; i++) {
        const at = s.from + w * (i + 0.5), d = c.size.depth / 2 + 0.004, set = (v: number) => ({ value: Math.round(v * 1000) / 1000, source: 'user' as const, confidence: 1 });
        const o = make('wall-panel', this.scene.levels[0]!.id, { position: [s.edge.a[0] + s.edge.u[0] * at + s.edge.n[0] * d, 0, s.edge.a[1] + s.edge.u[1] * at + s.edge.n[1] * d].map((v) => Math.round(v * 1000) / 1000) as [number, number, number], turn: facing(s.edge.n) });
        placed.push({ ...o, dimensions: { width: set(w - 0.004), height: set(height), depth: o.dimensions.depth }, materials: { panel: m.id } });
      }
    }
    if (!placed.length) return this.skip(`No wall in ${room.name} is long enough for panels.`);
    ops.push(...m.ops, ...placed.map((object): SceneOperation => ({ op: 'ADD_OBJECT', object })));
    this.emit(ops, `${finishById(finish)!.name} panels on one wall of ${room.name}`);
  }

  private falseCeiling(room: Room, glow: boolean): void {
    const space = new RoomSpace(this.scene, room), c = catalogItem('ceiling-panel')!;
    if (this.intent.keep.includes('ceiling')) return this.skip('The ceiling stays as it is, as you asked.');
    if (this.objects('ceiling-panel', room.name).length) return this.skip(`${room.name} already has a false ceiling.`);
    if (space.ceiling < 2.4) return this.skip(`The ceiling of ${room.name} is too low for a false one.`);
    const xs = space.polygon.map((p) => p[0]), zs = space.polygon.map((p) => p[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], inset = 0.3, y = space.ceiling - 0.14;
    const set = (v: number) => ({ value: Math.round(v * 1000) / 1000, source: 'user' as const, confidence: 1 });
    const fit = (w: number, d: number, x: number, z: number): SceneObject => {
      const o = make('ceiling-panel', this.scene.levels[0]!.id, { position: [x, y, z].map((v) => Math.round(v * 1000) / 1000) as [number, number, number], turn: 0 });
      return { ...o, dimensions: { width: set(w), height: o.dimensions.height, depth: set(d) } };
    };
    // Rooms that are not rectangles get the largest panel around their middle that stays inside.
    let panel: SceneObject | null = null;
    for (let k = 0; k < 12 && !panel; k++) {
      const s = 1 - k * 0.06, w = Math.min(c.maxSize.width, (x1 - x0 - inset * 2) * s), d = Math.min(c.maxSize.depth, (z1 - z0 - inset * 2) * s);
      if (w < c.minSize.width || d < c.minSize.depth) break;
      const o = fit(w, d, (x0 + x1) / 2, (z0 + z1) / 2);
      if (space.fits(o, this.scene.objects, { window: true })) panel = o;
    }
    if (!panel) return this.skip(`A false ceiling does not fit in ${room.name}.`);
    const ops: SceneOperation[] = [{ op: 'ADD_OBJECT', object: panel }];
    if (glow) {
      const w = panel.dimensions.width.value / 2, d = panel.dimensions.depth.value / 2, [px, , pz] = panel.transform.position;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        ops.push({ op: 'UPDATE_LIGHTING', light: { id: newSceneId('light'), layer: 'decorative', name: `Cove light, ${room.name}`, kind: 'point', color: '#ffd9a8', intensity: 3.5, position: [px + sx * w * 0.8, y - 0.12, pz + sz * d * 0.8], target: null, castShadow: false } });
      }
    }
    this.emit(ops, `False ceiling in ${room.name}${glow ? ', with indirect light' : ''}`);
  }

  private light(mood: Mood): void {
    const set = { warm: [0.8, '#ffe3bf', 1.4, '#ffd2a0', 0.9], cool: [1.3, '#eaf2ff', 1.8, '#f2f6ff', 1], bright: [1.7, '#ffffff', 2.8, '#fff6e8', 1], dim: [0.45, '#f3e2cc', 0.5, '#ffd9b0', 0.5], daylight: [1.1, '#ffffff', 2.8, '#fff3e0', 0.8], evening: [0.5, '#e8d6cc', 1.8, '#ffab6b', 0.3] }[mood] as [number, string, number, string, number];
    const ambient: SceneLight = { id: AMBIENT, layer: 'decorative', name: 'Daylight', kind: 'ambient', color: set[1], intensity: set[0], position: null, target: null, castShadow: false };
    const sun: SceneLight = { id: SUN, layer: 'decorative', name: 'Sun', kind: 'sun', color: set[3], intensity: set[2], position: [-0.45, set[4], 0.55], target: null, castShadow: true };
    const ops: SceneOperation[] = [{ op: 'UPDATE_LIGHTING', light: ambient }, { op: 'UPDATE_LIGHTING', light: sun }];
    // Lamps that are already there follow.
    for (const l of this.scene.lights) if (l.kind === 'point' && (mood === 'warm' || mood === 'cool')) ops.push({ op: 'UPDATE_LIGHTING', light: { ...l, color: mood === 'warm' ? '#ffd2a0' : '#eef4ff' } });
    this.emit(ops, { warm: 'Warm light', cool: 'Cool light', bright: 'Brighter light', dim: 'Dimmer light', daylight: 'Daylight with sun and shadows', evening: 'Evening light' }[mood]);
  }
}
const key = (e: { a: readonly number[]; b: readonly number[] }) => [...e.a, ...e.b].join();

/** For callers that want to show what a proposal would run into. */
export function proposalConflicts(scene: SceneDocument, operations: SceneOperation[]): string[] {
  const r = applyOperations(scene, operations, 'design-ai');
  if (!r.ok) return [r.issue.message];
  return operations.flatMap((o) => (o.op === 'ADD_OBJECT' && objectConflicts(r.scene, o.object.id).walls.length ? [`${o.object.name} touches a wall`] : []));
}
export { ITEM_WORDS };
