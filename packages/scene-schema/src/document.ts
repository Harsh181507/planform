import { z } from 'zod';
import { color, coord, id, measured, num, polygon, positive, provenance, unit, vec2, vec3 } from './primitives';

export const SCENE_SCHEMA_VERSION = 1;

const name = z.string().min(1).max(120);
const len = measured(positive.max(2000));
const elevation = measured(coord);
const matRef = id('mat').nullable();

export const level = z.strictObject({ id: id('lvl'), name, elevation, height: len });

export const wall = z.strictObject({
  id: id('wall'), layer: z.literal('structural'), levelId: id('lvl'),
  start: vec2, end: vec2, thickness: len, height: len, baseElevation: elevation,
  materials: z.strictObject({ left: matRef, right: matRef }),
  provenance,
});

export const opening = z.strictObject({
  id: id('open'), layer: z.literal('structural'), wallId: id('wall'),
  kind: z.enum(['door', 'window', 'void']),
  /** Distance from wall start to the opening's centre. */
  offset: measured(num.min(0).max(2000)),
  width: len, height: len, sillHeight: measured(num.min(0).max(100)),
  swing: z.enum(['left-in', 'left-out', 'right-in', 'right-out', 'double', 'sliding', 'none', 'unknown']).default('unknown'),
  provenance,
});

export const room = z.strictObject({
  id: id('room'), layer: z.literal('structural'), levelId: id('lvl'), name,
  category: z.enum([
    'living', 'bedroom', 'kitchen', 'bathroom', 'dining', 'office', 'hall', 'storage', 'balcony', 'garage', 'other', 'unknown',
  ]),
  boundary: polygon, wallIds: z.array(id('wall')).max(500), provenance,
});

export const slab = z.strictObject({
  id: id('slab'), layer: z.literal('structural'), levelId: id('lvl'), roomId: id('room').nullable(),
  kind: z.enum(['floor', 'ceiling']), polygon, elevation, thickness: len, materialId: matRef, provenance,
});

export const stair = z.strictObject({
  id: id('stair'), layer: z.literal('structural'), fromLevelId: id('lvl'), toLevelId: id('lvl').nullable(),
  footprint: polygon, direction: vec2, totalRise: len, stepCount: z.number().int().min(1).max(200), provenance,
});

export const transform = z.strictObject({
  position: vec3,
  /** XYZ Euler angles, radians. */
  rotation: z.tuple([num, num, num]),
  scale: z.tuple([positive, positive, positive]),
});

export const sceneObject = z.strictObject({
  id: id('obj'), layer: z.literal('decorative'), name,
  category: z.enum(['seating', 'bed', 'table', 'storage', 'lighting', 'appliance', 'sanitary', 'decor', 'plant', 'panel', 'other']),
  levelId: id('lvl'), roomId: id('room').nullable(), transform,
  dimensions: z.strictObject({ width: len, height: len, depth: len }),
  catalogItemId: z.string().max(64).nullable(), meshId: id('mesh').nullable(),
  materials: z.record(z.string().max(64), id('mat')),
  collision: z.enum(['box', 'none']), provenance,
});

/** A texture drawn by rule. `size` is one repeat in metres. */
export const materialPattern = z.strictObject({
  kind: z.enum(['planks', 'marble', 'tile', 'brick', 'concrete', 'terrazzo', 'fabric']), accent: color, size: positive.min(0.05).max(10),
});
export type MaterialPattern = z.infer<typeof materialPattern>;

export const material = z.strictObject({
  id: id('mat'), name, baseColor: color, metalness: unit, roughness: unit, opacity: unit,
  emissive: color.nullable(),
  maps: z.strictObject({
    baseColor: id('tex').nullable(), normal: id('tex').nullable(), roughness: id('tex').nullable(), ao: id('tex').nullable(),
  }),
  /** Real-world size of one texture repeat. */
  tileSize: z.tuple([positive, positive]).nullable(),
  pattern: materialPattern.optional(),
});

export const texture = z.strictObject({
  id: id('tex'), assetId: z.string().max(64), colorSpace: z.enum(['srgb', 'linear']),
  origin: z.enum(['library', 'upload', 'ai-generated', 'projected']),
});

export const light = z.strictObject({
  id: id('light'), layer: z.literal('decorative'), name,
  kind: z.enum(['sun', 'ambient', 'point', 'spot', 'area']),
  color, intensity: num.min(0).max(200_000), position: vec3.nullable(), target: vec3.nullable(),
  castShadow: z.boolean(),
});

export const mesh = z.strictObject({
  id: id('mesh'), assetId: z.string().max(64), format: z.enum(['glb', 'gltf']), node: z.string().max(120).nullable(),
  triangles: z.number().int().nonnegative(),
});

/** A known distance between two pixels on one source asset. */
export const calibration = z.strictObject({
  assetId: z.string().max(64), pointA: z.tuple([num, num]), pointB: z.tuple([num, num]),
  distanceMeters: positive, metersPerPixel: positive,
});

export const sceneShape = z.strictObject({
  schemaVersion: z.literal(SCENE_SCHEMA_VERSION),
  metadata: z.strictObject({
    projectId: z.string().max(64), name, sourceType: z.enum(['FLOOR_PLAN', 'ROOM_PHOTOS']),
    displayUnits: z.enum(['m', 'ft-in']),
    /** unscaled: shape only. approximate: model-estimated scale. metric: tied to a calibration. */
    scaleStatus: z.enum(['unscaled', 'approximate', 'metric']),
    confidence: unit, createdAt: z.iso.datetime(),
    /** Where the scene's origin lies on the drawing, in pixels. Lets a rebuilt plan keep furniture in place. */
    planOrigin: z.tuple([num, num]).optional(),
    /** Metres per draft pixel, also when there is no calibration. */
    planScale: positive.optional(),
  }),
  coordinateSystem: z.strictObject({ up: z.literal('Y'), handedness: z.literal('right'), unit: z.literal('meter') }),
  calibration: z.array(calibration).max(20),
  levels: z.array(level).min(1).max(100),
  rooms: z.array(room).max(2000),
  walls: z.array(wall).max(10_000),
  openings: z.array(opening).max(10_000),
  slabs: z.array(slab).max(5000),
  stairs: z.array(stair).max(200),
  objects: z.array(sceneObject).max(10_000),
  materials: z.array(material).max(2000),
  textures: z.array(texture).max(2000),
  lights: z.array(light).max(500),
  meshes: z.array(mesh).max(5000),
});
export type SceneDocument = z.infer<typeof sceneShape>;
export type Wall = z.infer<typeof wall>;
export type Opening = z.infer<typeof opening>;
export type SceneObject = z.infer<typeof sceneObject>;
export type SceneMaterial = z.infer<typeof material>;
export type SceneLight = z.infer<typeof light>;
export type Room = z.infer<typeof room>;
export type Slab = z.infer<typeof slab>;
