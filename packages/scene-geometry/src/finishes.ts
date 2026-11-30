import type { MaterialPattern, SceneMaterial } from '@planform/scene-schema';
import { newSceneId } from './catalog';

export interface Finish {
  id: string; name: string; group: 'Paint' | 'Wood' | 'Stone' | 'Tile' | 'Fabric' | 'Metal';
  baseColor: string; roughness: number; metalness: number; pattern?: MaterialPattern;
}
const paint = (id: string, name: string, baseColor: string): Finish => ({ id, name, group: 'Paint', baseColor, roughness: 0.9, metalness: 0 });
const wood = (id: string, name: string, baseColor: string, accent: string): Finish => ({
  id, name, group: 'Wood', baseColor, roughness: 0.55, metalness: 0, pattern: { kind: 'planks', accent, size: 1.2 },
});
const fabric = (id: string, name: string, baseColor: string): Finish => ({ id, name, group: 'Fabric', baseColor, roughness: 0.95, metalness: 0 });

/** Shared by the editor, the design engine and the interpreter's vocabulary. */
export const FINISHES: readonly Finish[] = [
  paint('white', 'White paint', '#f1efea'), paint('beige', 'Warm beige', '#d9c9b0'), paint('cream', 'Cream', '#ede3cf'), paint('greige', 'Greige', '#c4bbac'),
  paint('grey', 'Soft grey', '#b9bab8'), paint('charcoal', 'Charcoal', '#3c4043'), paint('black', 'Black', '#1d1f20'), paint('sage', 'Sage', '#a9b5a0'),
  paint('green', 'Forest green', '#3f5a48'), paint('blue', 'Slate blue', '#6d7f90'), paint('navy', 'Navy', '#2c3a4f'), paint('terracotta', 'Terracotta', '#b9826a'),
  paint('blush', 'Blush', '#dcc0b4'), paint('yellow', 'Ochre', '#cda85a'),
  wood('oak', 'Light oak', '#c8a878', '#a8845a'), wood('walnut', 'Walnut', '#6b4a34', '#4c3222'), wood('ash', 'Ash grey', '#a39a8c', '#867d70'),
  wood('teak', 'Teak', '#9c6b41', '#7c5130'), wood('ebony', 'Dark wood', '#3a2d25', '#261c16'), wood('bleached', 'Bleached pine', '#ddcbb0', '#c5ae8c'),
  { id: 'marble-white', name: 'White marble', group: 'Stone', baseColor: '#ebeae8', roughness: 0.15, metalness: 0, pattern: { kind: 'marble', accent: '#9d9c9b', size: 1.6 } },
  { id: 'marble-black', name: 'Black marble', group: 'Stone', baseColor: '#26272a', roughness: 0.15, metalness: 0, pattern: { kind: 'marble', accent: '#b8b2a6', size: 1.6 } },
  { id: 'marble-beige', name: 'Beige marble', group: 'Stone', baseColor: '#dccdb4', roughness: 0.18, metalness: 0, pattern: { kind: 'marble', accent: '#b39a75', size: 1.6 } },
  { id: 'concrete', name: 'Concrete', group: 'Stone', baseColor: '#9b9b98', roughness: 0.85, metalness: 0, pattern: { kind: 'concrete', accent: '#82827f', size: 2 } },
  { id: 'terrazzo', name: 'Terrazzo', group: 'Stone', baseColor: '#dcd8d0', roughness: 0.35, metalness: 0, pattern: { kind: 'terrazzo', accent: '#a0664c', size: 0.8 } },
  { id: 'brick', name: 'Brick', group: 'Stone', baseColor: '#9a5a44', roughness: 0.9, metalness: 0, pattern: { kind: 'brick', accent: '#c9c0b4', size: 0.9 } },
  { id: 'tile-white', name: 'White tile', group: 'Tile', baseColor: '#eceded', roughness: 0.25, metalness: 0, pattern: { kind: 'tile', accent: '#c2c4c4', size: 1.2 } },
  { id: 'tile-grey', name: 'Grey tile', group: 'Tile', baseColor: '#8e9191', roughness: 0.35, metalness: 0, pattern: { kind: 'tile', accent: '#6f7272', size: 1.2 } },
  { id: 'tile-dark', name: 'Dark tile', group: 'Tile', baseColor: '#4a4d4e', roughness: 0.3, metalness: 0, pattern: { kind: 'tile', accent: '#333637', size: 1.2 } },
  { id: 'carpet', name: 'Carpet', group: 'Fabric', baseColor: '#b5aa98', roughness: 1, metalness: 0, pattern: { kind: 'fabric', accent: '#9c917f', size: 0.5 } },
  fabric('linen', 'Linen', '#e2dccf'), fabric('fabric-grey', 'Grey fabric', '#8c8f88'), fabric('fabric-beige', 'Beige fabric', '#cdbfa8'), fabric('fabric-blue', 'Blue fabric', '#5b7186'),
  fabric('velvet-green', 'Forest velvet', '#34503f'), fabric('velvet-navy', 'Navy velvet', '#2b3954'), fabric('leather-brown', 'Brown leather', '#6e4a33'), fabric('leather-black', 'Black leather', '#26262a'),
  { id: 'brass', name: 'Brass', group: 'Metal', baseColor: '#b9954f', roughness: 0.3, metalness: 0.95 },
  { id: 'steel', name: 'Brushed steel', group: 'Metal', baseColor: '#b9bcbd', roughness: 0.35, metalness: 0.9 },
  { id: 'black-metal', name: 'Black metal', group: 'Metal', baseColor: '#222425', roughness: 0.45, metalness: 0.8 },
];
const BY_ID = new Map(FINISHES.map((f) => [f.id, f]));
export const finishById = (id: string): Finish | undefined => BY_ID.get(id);

export function finishMaterial(f: Finish): SceneMaterial {
  return {
    id: newSceneId('mat'), name: f.name, baseColor: f.baseColor, metalness: f.metalness, roughness: f.roughness, opacity: 1, emissive: null,
    maps: { baseColor: null, normal: null, roughness: null, ao: null }, tileSize: null, ...(f.pattern ? { pattern: f.pattern } : {}),
  };
}
