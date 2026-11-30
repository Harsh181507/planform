import type { SceneDocument, SceneObject } from '@planform/scene-schema';

/** Unit-box coordinates: X and Z from -0.5 to 0.5, Y from 0 to 1. Scaled to the object's dimensions. */
export interface CatalogPart { shape: 'box' | 'cylinder'; at: [number, number, number]; size: [number, number, number]; slot: string }
export interface CatalogItem {
  id: string; name: string; category: SceneObject['category']; collision: SceneObject['collision'];
  /** Metres. */
  size: { width: number; height: number; depth: number };
  minSize: { width: number; height: number; depth: number }; maxSize: { width: number; height: number; depth: number };
  /** Finish for each slot when none is chosen. */
  slots: Record<string, { label: string; color: string; roughness: number; metalness: number }>;
  /** Built from primitives for now. A model file would be a second kind here. */
  geometry: { kind: 'parts'; parts: CatalogPart[] };
}

type V3 = [number, number, number];
const b = (slot: string, at: V3, size: V3): CatalogPart => ({ shape: 'box', at, size, slot });
const cyl = (slot: string, at: V3, size: V3): CatalogPart => ({ shape: 'cylinder', at, size, slot });
const legs = (slot: string, h: number, t = 0.06, inset = 0.45): CatalogPart[] =>
  ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, z]) => b(slot, [x * inset, h / 2, z * inset], [t, h, t]));

const FABRIC = { label: 'Fabric', color: '#8c8f88', roughness: 0.95, metalness: 0 };
const WOOD = { label: 'Wood', color: '#9c7550', roughness: 0.6, metalness: 0 };
const DARK = { label: 'Legs', color: '#3a3430', roughness: 0.6, metalness: 0 };
const WHITE = { label: 'Body', color: '#eeece6', roughness: 0.5, metalness: 0 };
const METAL = { label: 'Metal', color: '#b9bcbd', roughness: 0.35, metalness: 0.9 };
const LINEN = { label: 'Linen', color: '#ece7dc', roughness: 0.95, metalness: 0 };

/** Panels are cut to fit, so their limits are not a multiple of their size. */
function panel(i: CatalogItem, min: V3, max: V3): CatalogItem {
  const box = ([width, height, depth]: V3) => ({ width, height, depth });
  return { ...i, minSize: box(min), maxSize: box(max) };
}

function item(id: string, name: string, category: CatalogItem['category'], size: V3, slots: CatalogItem['slots'], parts: CatalogPart[], collision: CatalogItem['collision'] = 'box'): CatalogItem {
  const [width, height, depth] = size;
  return {
    id, name, category, collision, size: { width, height, depth },
    minSize: { width: width * 0.5, height: height * 0.5, depth: depth * 0.5 }, maxSize: { width: width * 2, height: height * 2, depth: depth * 2 },
    slots, geometry: { kind: 'parts', parts },
  };
}

export const CATALOG: readonly CatalogItem[] = [
  item('sofa-3', 'Three-seat sofa', 'seating', [2.1, 0.8, 0.92], { fabric: FABRIC, legs: DARK }, [
    ...legs('legs', 0.12, 0.03, 0.46), b('fabric', [0, 0.3, 0], [1, 0.36, 1]), b('fabric', [0, 0.72, -0.38], [1, 0.56, 0.24]),
    b('fabric', [-0.455, 0.5, 0.06], [0.09, 0.34, 0.88]), b('fabric', [0.455, 0.5, 0.06], [0.09, 0.34, 0.88]),
    ...[-0.272, 0, 0.272].map((x) => b('fabric', [x, 0.52, 0.1], [0.262, 0.1, 0.76])),
  ]),
  item('armchair', 'Armchair', 'seating', [0.85, 0.82, 0.85], { fabric: FABRIC, legs: DARK }, [
    ...legs('legs', 0.14, 0.06, 0.44), b('fabric', [0, 0.33, 0], [1, 0.38, 1]), b('fabric', [0, 0.74, -0.38], [1, 0.52, 0.24]),
    b('fabric', [-0.42, 0.56, 0.06], [0.16, 0.2, 0.88]), b('fabric', [0.42, 0.56, 0.06], [0.16, 0.2, 0.88]),
  ]),
  item('chair', 'Dining chair', 'seating', [0.46, 0.86, 0.5], { seat: FABRIC, frame: WOOD }, [
    ...legs('frame', 0.5, 0.09, 0.44), b('seat', [0, 0.53, 0], [1, 0.07, 1]), b('frame', [0, 0.78, -0.45], [0.96, 0.44, 0.08]),
  ]),
  item('office-chair', 'Office chair', 'seating', [0.62, 1.1, 0.62], { seat: { ...FABRIC, color: '#3b4146' }, base: METAL }, [
    cyl('base', [0, 0.02, 0], [0.95, 0.04, 0.95]), cyl('base', [0, 0.22, 0], [0.1, 0.36, 0.1]), b('seat', [0, 0.44, 0.04], [0.86, 0.08, 0.84]), b('seat', [0, 0.75, -0.36], [0.8, 0.5, 0.12]),
  ]),
  item('coffee-table', 'Coffee table', 'table', [1.1, 0.4, 0.6], { top: WOOD, legs: DARK }, [...legs('legs', 0.9, 0.05, 0.45), b('top', [0, 0.95, 0], [1, 0.1, 1])]),
  item('dining-table', 'Dining table', 'table', [1.8, 0.75, 0.9], { top: WOOD, legs: WOOD }, [...legs('legs', 0.94, 0.045, 0.45), b('top', [0, 0.97, 0], [1, 0.06, 1])]),
  item('desk', 'Desk', 'table', [1.4, 0.74, 0.7], { top: WOOD, legs: METAL }, [...legs('legs', 0.95, 0.04, 0.46), b('top', [0, 0.975, 0], [1, 0.05, 1]), b('top', [0.32, 0.8, 0], [0.3, 0.26, 0.85])]),
  item('bed-king', 'King bed', 'bed', [1.9, 1.0, 2.1], { frame: WOOD, linen: LINEN, cover: { ...FABRIC, label: 'Cover', color: '#6f7a80' } }, [
    b('frame', [0, 0.5, -0.475], [1, 1, 0.05]), b('frame', [0, 0.16, 0.02], [1, 0.2, 0.96]), b('linen', [0, 0.38, 0.02], [0.97, 0.26, 0.93]),
    b('cover', [0, 0.49, 0.2], [0.985, 0.09, 0.6]), b('linen', [-0.24, 0.56, -0.34], [0.4, 0.12, 0.18]), b('linen', [0.24, 0.56, -0.34], [0.4, 0.12, 0.18]),
  ]),
  item('bed-single', 'Single bed', 'bed', [1.0, 0.9, 2.05], { frame: WOOD, linen: LINEN, cover: { ...FABRIC, label: 'Cover', color: '#7d8577' } }, [
    b('frame', [0, 0.5, -0.475], [1, 1, 0.05]), b('frame', [0, 0.18, 0.02], [1, 0.22, 0.96]), b('linen', [0, 0.42, 0.02], [0.96, 0.28, 0.93]),
    b('cover', [0, 0.55, 0.2], [0.98, 0.08, 0.6]), b('linen', [0, 0.62, -0.34], [0.7, 0.13, 0.18]),
  ]),
  item('nightstand', 'Nightstand', 'storage', [0.45, 0.5, 0.4], { body: WOOD, handle: METAL }, [b('body', [0, 0.5, 0], [1, 1, 1]), b('handle', [0, 0.72, 0.51], [0.3, 0.03, 0.03]), b('handle', [0, 0.3, 0.51], [0.3, 0.03, 0.03])]),
  item('wardrobe', 'Wardrobe', 'storage', [1.6, 2.1, 0.6], { body: WHITE, handle: METAL }, [
    b('body', [0, 0.5, -0.02], [1, 1, 0.96]), b('body', [-0.25, 0.51, 0.47], [0.488, 0.95, 0.05]), b('body', [0.25, 0.51, 0.47], [0.488, 0.95, 0.05]),
    b('handle', [-0.04, 0.5, 0.505], [0.012, 0.12, 0.02]), b('handle', [0.04, 0.5, 0.505], [0.012, 0.12, 0.02]),
  ]),
  item('bookshelf', 'Bookshelf', 'storage', [0.9, 1.9, 0.32], { body: WOOD }, [
    b('body', [-0.485, 0.5, 0], [0.03, 1, 1]), b('body', [0.485, 0.5, 0], [0.03, 1, 1]), b('body', [0, 0.5, -0.48], [0.94, 1, 0.04]),
    ...[0.01, 0.21, 0.41, 0.61, 0.81, 0.99].map((y) => b('body', [0, y, 0.02], [0.94, 0.02, 0.96])),
  ]),
  item('tv-unit', 'TV and unit', 'storage', [1.8, 1.2, 0.42], { body: WOOD, screen: { label: 'Screen', color: '#15181a', roughness: 0.25, metalness: 0.1 } }, [
    b('body', [0, 0.17, 0], [1, 0.34, 1]), b('screen', [0, 0.7, -0.1], [0.72, 0.56, 0.08]), b('screen', [0, 0.38, -0.1], [0.2, 0.08, 0.3]),
  ]),
  item('counter', 'Kitchen counter', 'appliance', [1.2, 0.9, 0.62], { front: WHITE, top: { label: 'Worktop', color: '#5d5f5e', roughness: 0.4, metalness: 0 }, plinth: DARK }, [
    b('plinth', [0, 0.05, -0.04], [0.98, 0.1, 0.9]), b('front', [0, 0.52, -0.01], [1, 0.84, 0.96]), b('top', [0, 0.97, 0], [1, 0.06, 1]),
  ]),
  item('fridge', 'Fridge', 'appliance', [0.6, 1.85, 0.65], { body: METAL, handle: DARK }, [
    b('body', [0, 0.17, 0], [1, 0.33, 0.98]), b('body', [0, 0.67, 0], [1, 0.655, 0.98]), b('handle', [0.4, 0.5, 0.5], [0.03, 0.2, 0.04]),
  ]),
  item('toilet', 'Toilet', 'sanitary', [0.38, 0.8, 0.66], { body: WHITE }, [b('body', [0, 0.72, -0.4], [1, 0.56, 0.2]), b('body', [0, 0.25, 0.05], [0.7, 0.5, 0.6]), cyl('body', [0, 0.51, 0.14], [0.95, 0.06, 0.7])]),
  item('basin', 'Wash basin', 'sanitary', [0.6, 0.85, 0.48], { body: WHITE, cabinet: WOOD }, [b('cabinet', [0, 0.45, -0.02], [0.96, 0.8, 0.94]), b('body', [0, 0.94, 0], [1, 0.12, 1])]),
  item('floor-lamp', 'Floor lamp', 'lighting', [0.42, 1.6, 0.42], { stand: DARK, shade: LINEN }, [cyl('stand', [0, 0.01, 0], [0.7, 0.02, 0.7]), cyl('stand', [0, 0.42, 0], [0.06, 0.82, 0.06]), cyl('shade', [0, 0.9, 0], [1, 0.2, 1])]),
  item('plant', 'Potted plant', 'plant', [0.5, 1.1, 0.5], { pot: { label: 'Pot', color: '#b5694a', roughness: 0.8, metalness: 0 }, leaf: { label: 'Leaves', color: '#4f7a4c', roughness: 0.9, metalness: 0 } }, [
    cyl('pot', [0, 0.14, 0], [0.6, 0.28, 0.6]), cyl('leaf', [0, 0.46, 0], [0.8, 0.36, 0.8]), cyl('leaf', [0.04, 0.72, -0.04], [0.9, 0.24, 0.9]), cyl('leaf', [-0.02, 0.91, 0.04], [0.55, 0.18, 0.55]),
  ]),
  item('sofa-l', 'L-shaped sofa', 'seating', [2.7, 0.8, 1.7], { fabric: FABRIC, legs: DARK }, [
    ...legs('legs', 0.12, 0.025, 0.47), b('fabric', [0, 0.3, -0.23], [1, 0.36, 0.54]), b('fabric', [0, 0.72, -0.44], [1, 0.56, 0.12]),
    b('fabric', [0.32, 0.3, 0.27], [0.36, 0.36, 0.46]), b('fabric', [-0.47, 0.5, -0.2], [0.06, 0.34, 0.5]), b('fabric', [0.47, 0.62, 0.06], [0.06, 0.4, 0.88]),
    ...[-0.3, -0.02].map((x) => b('fabric', [x, 0.52, -0.16], [0.27, 0.1, 0.4])), b('fabric', [0.29, 0.52, 0.06], [0.3, 0.1, 0.84]),
  ]),
  item('bar-stool', 'Bar stool', 'seating', [0.42, 0.95, 0.42], { seat: FABRIC, legs: DARK }, [...legs('legs', 0.7, 0.07, 0.4), b('seat', [0, 0.74, 0], [0.95, 0.08, 0.95]), b('seat', [0, 0.9, -0.42], [0.9, 0.2, 0.1])]),
  item('side-table', 'Side table', 'table', [0.45, 0.55, 0.45], { top: WOOD, legs: DARK }, [cyl('top', [0, 0.96, 0], [1, 0.08, 1]), cyl('legs', [0, 0.48, 0], [0.1, 0.92, 0.1]), cyl('legs', [0, 0.02, 0], [0.7, 0.04, 0.7])]),
  item('sideboard', 'Sideboard', 'storage', [1.6, 0.8, 0.45], { body: WOOD, handle: METAL, legs: DARK }, [...legs('legs', 0.18, 0.03, 0.45), b('body', [0, 0.58, 0], [1, 0.82, 0.98]), ...[-0.25, 0.25].map((x) => b('handle', [x, 0.62, 0.5], [0.2, 0.02, 0.03]))]),
  item('wall-cabinet', 'Wall cabinet', 'appliance', [1.2, 0.7, 0.35], { front: WHITE, handle: METAL }, [b('front', [0, 0.5, 0], [1, 1, 0.98]), b('handle', [0, 0.04, 0.5], [0.3, 0.03, 0.03])]),
  item('kitchen-island', 'Kitchen island', 'appliance', [1.6, 0.92, 0.9], { front: WHITE, top: { label: 'Worktop', color: '#5d5f5e', roughness: 0.4, metalness: 0 }, plinth: DARK }, [b('plinth', [0, 0.05, 0], [0.9, 0.1, 0.86]), b('front', [0, 0.52, 0], [0.96, 0.84, 0.92]), b('top', [0, 0.97, 0], [1, 0.06, 1])]),
  item('stove', 'Stove', 'appliance', [0.6, 0.9, 0.62], { body: METAL, hob: DARK }, [b('body', [0, 0.48, 0], [1, 0.96, 0.98]), b('hob', [0, 0.98, 0], [0.96, 0.03, 0.94]), b('hob', [0, 0.45, 0.49], [0.8, 0.4, 0.02])]),
  item('bathtub', 'Bathtub', 'sanitary', [1.7, 0.56, 0.75], { body: WHITE }, [b('body', [0, 0.12, 0], [0.96, 0.24, 0.94]), b('body', [0, 0.62, -0.46], [1, 0.76, 0.08]), b('body', [0, 0.62, 0.46], [1, 0.76, 0.08]), b('body', [-0.47, 0.62, 0], [0.06, 0.76, 0.9]), b('body', [0.47, 0.62, 0], [0.06, 0.76, 0.9])]),
  item('pendant', 'Pendant light', 'lighting', [0.5, 0.7, 0.5], { shade: { label: 'Shade', color: '#2a2b2c', roughness: 0.5, metalness: 0.4 }, cord: DARK }, [cyl('cord', [0, 0.7, 0], [0.03, 0.6, 0.03]), cyl('shade', [0, 0.2, 0], [1, 0.4, 1])]),
  item('artwork', 'Artwork', 'decor', [0.9, 0.65, 0.035], { frame: DARK, picture: { label: 'Picture', color: '#c9b79a', roughness: 0.9, metalness: 0 } }, [b('frame', [0, 0.5, -0.05], [1, 1, 0.9]), b('picture', [0, 0.5, 0.42], [0.9, 0.86, 0.16])]),
  item('mirror', 'Mirror', 'decor', [0.6, 0.9, 0.035], { frame: METAL, glass: { label: 'Glass', color: '#dfe6e8', roughness: 0.03, metalness: 1 } }, [b('frame', [0, 0.5, -0.05], [1, 1, 0.9]), b('glass', [0, 0.5, 0.42], [0.92, 0.94, 0.16])]),
  panel(item('curtains', 'Curtains', 'decor', [1.8, 2.4, 0.12], { cloth: LINEN, rod: DARK }, [
    b('rod', [0, 0.985, 0], [1, 0.015, 0.2]), ...[-0.46, -0.4, -0.34, -0.28, 0.28, 0.34, 0.4, 0.46].map((x, i) => b('cloth', [x, 0.49, i % 2 ? 0.12 : -0.12], [0.07, 0.97, 0.6])),
  ], 'none'), [0.5, 1, 0.08], [5, 4, 0.2]),
  panel(item('wall-panel', 'Wall panel', 'panel', [1.2, 2.4, 0.03], { panel: WOOD }, [
    b('panel', [0, 0.5, -0.25], [1, 1, 0.5]), ...Array.from({ length: 12 }, (_, i) => b('panel', [-0.5 + (i + 0.5) / 12, 0.5, 0.2], [0.055, 1, 0.6])),
  ]), [0.3, 0.5, 0.02], [3, 4, 0.08]),
  panel(item('ceiling-panel', 'False ceiling', 'panel', [3, 0.08, 3], { panel: { label: 'Panel', color: '#f4f2ee', roughness: 0.9, metalness: 0 } }, [b('panel', [0, 0.5, 0], [1, 1, 1])]), [0.8, 0.04, 0.8], [14, 0.3, 14]),
  item('rug', 'Rug', 'decor', [2.4, 0.012, 1.7], { pile: { label: 'Pile', color: '#a99c86', roughness: 1, metalness: 0 } }, [b('pile', [0, 0.5, 0], [1, 1, 1])], 'none'),
];

const BY_ID = new Map(CATALOG.map((i) => [i.id, i]));
export const catalogItem = (id: string | null): CatalogItem | undefined => (id === null ? undefined : BY_ID.get(id));

export function newSceneId(kind: 'obj' | 'mat' | 'light'): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(10));
  return `${kind}_${[...bytes].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function placeItem(itemId: string, levelId: string, position: V3, turn = 0): SceneObject {
  const i = BY_ID.get(itemId);
  if (!i) throw new Error(`unknown catalog item ${itemId}`);
  const m = (value: number) => ({ value, source: 'user' as const, confidence: 1 });
  return {
    id: newSceneId('obj'), layer: 'decorative', name: i.name, category: i.category, levelId, roomId: null,
    transform: { position, rotation: [0, turn, 0], scale: [1, 1, 1] }, dimensions: { width: m(i.size.width), height: m(i.size.height), depth: m(i.size.depth) },
    catalogItemId: i.id, meshId: null, materials: {}, collision: i.collision, provenance: { origin: 'user', confidence: 1, confirmed: true },
  };
}

/** Objects the catalog does not allow: unknown items, impossible sizes, slots an item does not have. */
export function catalogProblems(scene: SceneDocument): { objectId: string; message: string }[] {
  const out: { objectId: string; message: string }[] = [];
  for (const o of scene.objects) {
    const i = catalogItem(o.catalogItemId);
    if (!i) {
      out.push({ objectId: o.id, message: 'This item is not in the catalog' });
      continue;
    }
    for (const k of ['width', 'height', 'depth'] as const) {
      const v = o.dimensions[k].value;
      if (v < i.minSize[k] - 1e-6 || v > i.maxSize[k] + 1e-6) out.push({ objectId: o.id, message: `${i.name}: ${k} must be between ${i.minSize[k].toFixed(2)} and ${i.maxSize[k].toFixed(2)} m` });
    }
    if (Object.keys(o.materials).some((s) => !Object.hasOwn(i.slots, s))) out.push({ objectId: o.id, message: `${i.name} has no such part` });
    if (o.collision !== i.collision || o.transform.scale.some((v) => v !== 1)) out.push({ objectId: o.id, message: `${i.name} cannot be changed that way` });
  }
  return out;
}
