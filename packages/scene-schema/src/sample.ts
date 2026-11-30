import type { SceneDocument } from './document';
import type { Vec2 } from './primitives';

/** A small hand-written flat. Used for demonstration and as a test fixture. It did not come from an upload. */
const id = (kind: string, n: number) => `${kind}_sample${String(n).padStart(10, '0')}`;
const m = (value: number) => ({ value, source: 'user' as const, confidence: 1 });
const provenance = { origin: 'template' as const, confidence: 1, confirmed: true };
const H = 2.6, LEVEL = id('lvl', 1), OUTER = 0.24, INNER = 0.12;

const WALLS: [Vec2, Vec2, number][] = [
  [[0, 0], [10.4, 0], OUTER], [[10.4, 0], [10.4, 7.2], OUTER], [[10.4, 7.2], [0, 7.2], OUTER], [[0, 7.2], [0, 0], OUTER],
  [[6.2, 0], [6.2, 4.1], INNER], [[6.2, 4.1], [10.4, 4.1], INNER], [[3.1, 4.8], [3.1, 7.2], INNER], [[0, 4.8], [3.1, 4.8], INNER],
  [[7.4, 4.1], [7.4, 7.2], INNER],
];
const OPENINGS: [number, 'door' | 'window', number, number, number, number][] = [
  [1, 'window', 1.8, 2.2, 1.6, 0.8], [1, 'window', 4.6, 1.4, 1.6, 0.8], [1, 'window', 8.3, 2.0, 1.4, 0.9], [2, 'window', 2.1, 1.4, 1.4, 0.9],
  [2, 'window', 5.7, 1.0, 1.0, 1.2], [3, 'door', 4.8, 1.0, 2.1, 0], [4, 'window', 1.2, 0.8, 0.8, 1.3], [4, 'window', 5.0, 1.8, 1.6, 0.8],
  [5, 'door', 3.3, 0.9, 2.1, 0], [7, 'door', 1.6, 0.8, 2.1, 0], [9, 'door', 1.0, 0.9, 2.1, 0],
];
const ROOMS: [string, SceneDocument['rooms'][number]['category'], Vec2[], number[]][] = [
  ['Living', 'living', [[0, 0], [6.2, 0], [6.2, 4.1], [7.4, 4.1], [7.4, 7.2], [3.1, 7.2], [3.1, 4.8], [0, 4.8]], [1, 5, 8, 4]],
  ['Bedroom', 'bedroom', [[6.2, 0], [10.4, 0], [10.4, 4.1], [6.2, 4.1]], [1, 2, 6, 5]],
  ['Kitchen', 'kitchen', [[7.4, 4.1], [10.4, 4.1], [10.4, 7.2], [7.4, 7.2]], [2, 3, 6, 9]],
  ['Bath', 'bathroom', [[0, 4.8], [3.1, 4.8], [3.1, 7.2], [0, 7.2]], [3, 4, 7, 8]],
];

export const SAMPLE_SCENE: SceneDocument = {
  schemaVersion: 1,
  metadata: {
    projectId: 'sample', name: 'Sample flat', sourceType: 'FLOOR_PLAN', displayUnits: 'm', scaleStatus: 'metric', confidence: 1,
    createdAt: '2026-01-01T00:00:00Z',
  },
  coordinateSystem: { up: 'Y', handedness: 'right', unit: 'meter' },
  calibration: [{ assetId: 'sample', pointA: [0, 0], pointB: [1040, 0], distanceMeters: 10.4, metersPerPixel: 0.01 }],
  levels: [{ id: LEVEL, name: 'Ground floor', elevation: m(0), height: m(H) }],
  walls: WALLS.map(([start, end, t], i) => ({
    id: id('wall', i + 1), layer: 'structural', levelId: LEVEL, start, end, thickness: m(t), height: m(H), baseElevation: m(0),
    materials: { left: null, right: null }, provenance,
  })),
  openings: OPENINGS.map(([w, kind, offset, width, height, sill], i) => ({
    id: id('open', i + 1), layer: 'structural', wallId: id('wall', w), kind, offset: m(offset), width: m(width), height: m(height),
    sillHeight: m(sill), swing: 'unknown', provenance,
  })),
  rooms: ROOMS.map(([name, category, boundary, walls], i) => ({
    id: id('room', i + 1), layer: 'structural', levelId: LEVEL, name, category, boundary, wallIds: walls.map((w) => id('wall', w)), provenance,
  })),
  slabs: [], stairs: [], objects: [], materials: [], textures: [], lights: [], meshes: [],
};
