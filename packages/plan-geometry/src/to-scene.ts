import type { PlanCalibration, PlanGeometry, PlanPhoto, PlanPoint, PlanSettings, RoomLabel } from '@planform/contracts';
import { catalogItem } from '@planform/scene-geometry';
import { pointInPolygon, type Measured, type SceneDocument, type SceneMaterial, type SceneObject, type Vec2 } from '@planform/scene-schema';
import { metersPerPixel, wallLength } from './basics';
import { findRooms } from './rooms';

export interface ToSceneInput {
  projectId: string; projectName: string; assetId: string; sourceKind: 'plan-cv' | 'plan-cad' | 'photo-single' | 'photo-multi';
  /** May be missing only for photographs, which have a nominal scale. */
  geometry: PlanGeometry; calibration: PlanCalibration | null; photo?: PlanPhoto | null; settings: PlanSettings; labels: RoomLabel[]; createdAt: string;
}

const SLAB_THICKNESS = 0.15;
const LEVEL = 'lvl_0000000000000001';
const FLOOR_MAT = 'mat_0000000000000floor', WALL_MAT = 'mat_00000000000000wall', CEILING_MAT = 'mat_000000000000ceiling';

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** Deterministic: the same draft always gives the same scene, ids included. */
export function planToScene(i: ToSceneInput): SceneDocument {
  const photo = i.photo ?? null;
  if (!i.calibration && !photo) throw new Error('a drawing needs a calibration');
  const k = i.calibration ? metersPerPixel(i.calibration) : 1 / photo!.pixelsPerMeter;
  // A measured distance sets the size of a photographed room. It does not make every length in it measured.
  const lengthSource = photo ? ('estimated' as const) : ('calibrated' as const);
  const all = i.geometry.walls.flatMap((w) => [w.start, w.end]);
  const x0 = Math.min(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1]));
  const pt = (p: PlanPoint): Vec2 => [round((p[0] - x0) * k), round((p[1] - y0) * k)];
  const len = (px: number, confidence: number): Measured => ({ value: round(px * k), source: lengthSource, confidence });
  const seen = (px: number | undefined | null, or: Measured, confidence: number): Measured => (px === undefined || px === null ? or : { value: round(px * k), source: 'estimated', confidence });
  const set = (s: { value: number; source: 'default' | 'user' }): Measured => ({ value: s.value, source: s.source, confidence: s.source === 'user' ? 1 : 0.3 });
  const wallHeight = i.settings.wallHeight.source === 'user' ? set(i.settings.wallHeight) : seen(photo?.wallHeight, set(i.settings.wallHeight), 0.6);
  const zero: Measured = { value: 0, source: 'default', confidence: 1 };
  const provenance = (e: { origin: 'detected' | 'user'; confidence: number; confirmed: boolean }) => ({
    origin: e.origin === 'user' ? ('user' as const) : i.sourceKind, assetId: i.assetId, confidence: e.confidence,
    confirmed: e.confirmed || e.origin === 'user',
  });

  const rooms = findRooms(i.geometry.walls, i.labels);
  const known = ['living', 'bedroom', 'kitchen', 'bathroom', 'dining', 'office'] as const;
  const photoCategory = known.find((c) => c === photo?.category) ?? 'unknown';
  const key = (n: number) => String(n + 1).padStart(16, '0');
  const derived = { origin: i.sourceKind, assetId: i.assetId, confidence: photo ? 0.5 : 0.8, confirmed: false };
  const lengths = new Map(i.geometry.walls.map((w) => [w.id, round(wallLength(w) * k)]));
  const everything = [...i.geometry.walls, ...i.geometry.openings];

  // Colours seen in the photographs, shared where walls have the same one.
  const photoMaterials: { id: string; name: string; baseColor: string }[] = [];
  const colored = (color: string | null | undefined, name: string, or: string): string => {
    if (!color) return or;
    const found = photoMaterials.find((m) => m.baseColor === color);
    if (found) return found.id;
    const id = `mat_photo${color.slice(1)}${String(photoMaterials.length).padStart(8, '0')}`;
    photoMaterials.push({ id, name: `${name} in the photo`, baseColor: color });
    return id;
  };
  const floorMat = colored(photo?.surfaces.floor, 'Floor', FLOOR_MAT), ceilingMat = colored(photo?.surfaces.ceiling, 'Ceiling', CEILING_MAT);
  const wallFinish = (id: string) => {
    const m = colored(photo?.surfaces.walls[id], 'Wall', WALL_MAT);
    return { left: m, right: m };
  };
  const openingHeights = (o: PlanGeometry['openings'][number], window: boolean) => {
    const room = wallHeight.value - 0.02;
    const sillHeight = window ? seen(o.sill, set(i.settings.windowSill), o.confidence) : zero;
    const height = seen(o.height, set(window ? i.settings.windowHeight : i.settings.doorHeight), o.confidence);
    // An estimate that reaches above the wall gives way. One set by a person is left for the checks to report.
    if (photo && height.source !== 'user') return { sillHeight: { ...sillHeight, value: Math.min(sillHeight.value, room - 0.3) }, height: { ...height, value: round(Math.min(height.value, room - Math.min(sillHeight.value, room - 0.3))) } };
    return { height, sillHeight };
  };
  const objects = (): SceneObject[] => photo!.objects.flatMap((o): SceneObject[] => {
    const item = catalogItem(o.catalogItemId);
    if (!item) return [];
    const [x, z] = pt(o.center);
    const dim = (key: 'width' | 'height' | 'depth'): Measured => ({
      value: round(Math.min(item.maxSize[key], Math.max(item.minSize[key], o.size[key] * k))), source: 'estimated', confidence: o.confidence,
    });
    const home = rooms.findIndex((r) => pointInPolygon([o.center[0], o.center[1]], r.boundary));
    return [{
      id: o.id, layer: 'decorative', name: item.name, category: item.category, levelId: LEVEL, roomId: home >= 0 ? `room_${key(home)}` : null,
      transform: { position: [x, 0, z], rotation: [0, o.turn, 0], scale: [1, 1, 1] }, dimensions: { width: dim('width'), height: dim('height'), depth: dim('depth') },
      catalogItemId: item.id, meshId: null, materials: {}, collision: item.collision,
      provenance: { origin: i.sourceKind, assetId: i.assetId, confidence: o.confidence, confirmed: false },
    }];
  });

  return {
    schemaVersion: 1,
    metadata: {
      projectId: i.projectId, name: i.projectName.slice(0, 120), sourceType: photo ? 'ROOM_PHOTOS' : 'FLOOR_PLAN', displayUnits: 'm',
      scaleStatus: !i.calibration || i.sourceKind === 'photo-single' ? 'approximate' : 'metric',
      confidence: everything.reduce((s, e) => s + (e.confirmed || e.origin === 'user' ? 1 : e.confidence), 0) / Math.max(1, everything.length),
      createdAt: i.createdAt, planOrigin: [x0, y0], planScale: k,
    },
    coordinateSystem: { up: 'Y', handedness: 'right', unit: 'meter' },
    calibration: i.calibration ? [{
      assetId: i.assetId, pointA: i.calibration.pointA, pointB: i.calibration.pointB, distanceMeters: i.calibration.distanceMeters, metersPerPixel: k,
    }] : [],
    levels: [{ id: LEVEL, name: 'Ground floor', elevation: zero, height: wallHeight }],
    walls: i.geometry.walls.map((w) => ({
      id: w.id, layer: 'structural', levelId: LEVEL, start: pt(w.start), end: pt(w.end), thickness: len(w.thickness, w.confidence),
      height: wallHeight, baseElevation: zero, materials: wallFinish(w.id), provenance: provenance(w),
    })),
    openings: i.geometry.openings.map((o) => {
      const window = o.kind === 'window';
      // Rounding to micrometers must not push an opening past its wall.
      const max = lengths.get(o.wallId) ?? 0;
      const width = Math.min(round(o.width * k), max);
      const offset = Math.min(Math.max(round(o.offset * k), width / 2), max - width / 2);
      return {
        id: o.id, layer: 'structural', wallId: o.wallId, kind: o.kind,
        offset: { value: offset, source: lengthSource, confidence: o.confidence }, width: { value: width, source: lengthSource, confidence: o.confidence },
        ...openingHeights(o, window),
        swing: 'unknown' as const, provenance: provenance(o),
      };
    }),
    rooms: rooms.map((r, n) => ({
      id: `room_${key(n)}`, layer: 'structural', levelId: LEVEL, name: r.label?.name ?? `Room ${n + 1}`, category: r.label?.category ?? (rooms.length === 1 ? photoCategory : 'unknown'),
      boundary: r.boundary.map(pt), wallIds: r.wallIds, provenance: derived,
    })),
    slabs: rooms.flatMap((r, n) => (['floor', 'ceiling'] as const).map((kind, m) => ({
      id: `slab_${key(n * 2 + m)}`, layer: 'structural' as const, levelId: LEVEL, roomId: `room_${key(n)}`, kind, polygon: r.boundary.map(pt),
      elevation: kind === 'floor' ? zero : wallHeight,
      thickness: { value: SLAB_THICKNESS, source: 'default' as const, confidence: 0.3 },
      materialId: kind === 'floor' ? floorMat : ceilingMat, provenance: derived,
    }))),
    stairs: [], objects: photo ? objects() : [], textures: [], lights: [], meshes: [],
    materials: [
      { id: WALL_MAT, name: 'Plaster', baseColor: '#e8e4da' }, { id: FLOOR_MAT, name: 'Floor', baseColor: '#b79f82' },
      { id: CEILING_MAT, name: 'Ceiling', baseColor: '#f4f2ee' },
      ...photoMaterials,
    ].map((m) => ({
      ...m, metalness: 0, roughness: 0.85, opacity: 1, emissive: null,
      maps: { baseColor: null, normal: null, roughness: null, ao: null }, tileSize: null,
    } satisfies SceneMaterial)),
  };
}
