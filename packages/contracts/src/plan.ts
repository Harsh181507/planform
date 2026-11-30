import { z } from 'zod';

/**
 * A plan draft lives in pixels of the straightened drawing: X right, Y down, pixel n covers [n, n + 1].
 * Nothing here is metric until a calibration is applied.
 */
const px = z.number().min(-20_000).max(20_000);
export const planPoint = z.tuple([px, px]);
export type PlanPoint = z.infer<typeof planPoint>;

const unit = z.number().min(0).max(1);
/** Same format as scene ids, so an element keeps its id from detection to 3D. */
const id = (kind: string) => z.string().regex(new RegExp(`^${kind}_[0-9a-z]{16,32}$`));
const origin = z.enum(['detected', 'user']);

export const planWall = z.strictObject({
  id: id('wall'), start: planPoint, end: planPoint, thickness: z.number().positive().max(1000),
  confidence: unit, origin, confirmed: z.boolean(),
});
export type PlanWall = z.infer<typeof planWall>;

export const OPENING_KINDS = ['door', 'window', 'void'] as const;
export const planOpening = z.strictObject({
  id: id('open'), wallId: id('wall'), kind: z.enum(OPENING_KINDS),
  /** Distance from the wall's start to the opening's centre. */
  offset: z.number().min(0).max(20_000), width: z.number().positive().max(20_000),
  hinge: z.enum(['start', 'end', 'both']).nullable(), side: z.enum(['left', 'right']).nullable(),
  confidence: unit, origin, confirmed: z.boolean(),
  /** Seen in photos. Plans do not show heights, so there they are missing. */
  sill: z.number().min(0).max(5000).optional(), height: z.number().positive().max(5000).optional(),
});
export type PlanOpening = z.infer<typeof planOpening>;

export const planGeometry = z.strictObject({ walls: z.array(planWall).max(2000), openings: z.array(planOpening).max(4000) });
export type PlanGeometry = z.infer<typeof planGeometry>;

export const MIN_CALIBRATION_PX = 10;
export const planCalibration = z.strictObject({
  pointA: planPoint, pointB: planPoint, distanceMeters: z.number().min(0.05).max(1000),
  /** file-units: the units written in a DXF. Still shown to the user for confirmation. */
  source: z.enum(['user', 'file-units']),
}).refine(
  (c) => Math.hypot(c.pointA[0] - c.pointB[0], c.pointA[1] - c.pointB[1]) >= MIN_CALIBRATION_PX, 'The two points are too close together',
);
export type PlanCalibration = z.infer<typeof planCalibration>;

const height = (min: number, max: number) => z.strictObject({ value: z.number().min(min).max(max), source: z.enum(['default', 'user']) });
/** A plan does not show heights. Defaults are marked as such and stay marked in the 3D scene. */
export const planSettings = z.strictObject({
  wallHeight: height(1.5, 20), doorHeight: height(1, 20), windowSill: height(0, 10), windowHeight: height(0.1, 20),
});
export type PlanSettings = z.infer<typeof planSettings>;
export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  wallHeight: { value: 2.6, source: 'default' }, doorHeight: { value: 2.1, source: 'default' },
  windowSill: { value: 0.9, source: 'default' }, windowHeight: { value: 1.2, source: 'default' },
};

export const ROOM_CATEGORIES = [
  'living', 'bedroom', 'kitchen', 'bathroom', 'dining', 'office', 'hall', 'storage', 'balcony', 'garage', 'other', 'unknown',
] as const;
/** Rooms are recomputed from walls after every edit. A label belongs to whichever room contains its point. */
export const roomLabel = z.strictObject({
  point: planPoint, name: z.string().trim().min(1).max(60), category: z.enum(ROOM_CATEGORIES),
});
export type RoomLabel = z.infer<typeof roomLabel>;

export const planWarning = z.strictObject({ code: z.string().max(64), message: z.string().max(300) });

const hex = z.string().regex(/^#[0-9a-f]{6}$/);
export const PLAN_MODES = ['filled', 'hollow', 'none', 'photo-single', 'photo-multi'] as const;
export type PlanMode = (typeof PLAN_MODES)[number];
export const isPhotoMode = (m: PlanMode) => m === 'photo-single' || m === 'photo-multi';

/** What photographs add to a draft. Lengths are in draft pixels, so one scale applies to everything. */
export const planPhoto = z.strictObject({
  /** Used until someone measures something. */
  pixelsPerMeter: z.number().positive(), scaleSource: z.enum(['metric-model', 'camera-height']),
  wallHeight: z.number().positive().max(5000).nullable(),
  objects: z.array(z.strictObject({
    id: z.string().regex(/^obj_[0-9a-z]{16,32}$/), catalogItemId: z.string().max(64), label: z.string().max(40), center: planPoint, turn: z.number(),
    size: z.strictObject({ width: z.number().positive(), height: z.number().positive(), depth: z.number().positive() }), confidence: unit,
  })).max(200),
  surfaces: z.strictObject({ floor: hex.nullable(), ceiling: hex.nullable(), walls: z.record(z.string(), hex) }),
  category: z.string().max(40), unseenWalls: z.array(z.string()).max(50),
  stats: z.strictObject({
    images: z.number().int(), registered: z.number().int(), reprojectionErrorPx: z.number().nullable(), points: z.number().int(), planarity: z.number(),
  }),
});
export type PlanPhoto = z.infer<typeof planPhoto>;

/** What the reading workers return. */
export const planResult = z.strictObject({
  imageWidth: z.number().int().min(1).max(20_000), imageHeight: z.number().int().min(1).max(20_000),
  mode: z.enum(PLAN_MODES), rotationDegrees: z.number(),
  geometry: planGeometry, suggestedCalibration: planCalibration.nullable(), warnings: z.array(planWarning).max(20),
  photo: planPhoto.optional(),
});
export type PlanResult = z.infer<typeof planResult>;

export const modelResult = z.strictObject({
  triangles: z.number().int().nonnegative(), nodes: z.number().int().nonnegative(),
  bounds: z.strictObject({ width: z.number(), height: z.number(), depth: z.number() }),
});
export type ModelResult = z.infer<typeof modelResult>;

export const savePlanSchema = z.strictObject({
  revision: z.number().int().positive(), geometry: planGeometry, calibration: planCalibration.nullable(),
  settings: planSettings, labels: z.array(roomLabel).max(500),
});
export type SavePlanInput = z.infer<typeof savePlanSchema>;

export const revisionSchema = z.strictObject({ revision: z.number().int().positive() });
const assetId = z.string().regex(/^[0-9a-f]{24}$/);
export const MIN_PHOTOS = 5;
export const MAX_PHOTOS = 40;
export const startReconstructionSchema = z.strictObject({ assetIds: z.array(assetId).min(1).max(MAX_PHOTOS) })
  .refine((v) => new Set(v.assetIds).size === v.assetIds.length, 'The same file is listed twice');
export type StartReconstructionInput = z.infer<typeof startReconstructionSchema>;

export interface PlanDto extends Omit<SavePlanInput, 'revision'> {
  projectId: string; assetId: string; revision: number; imageWidth: number; imageHeight: number; mode: PlanResult['mode'];
  rotationDegrees: number; warnings: { code: string; message: string }[]; detected: PlanGeometry; photo: PlanPhoto | null; updatedAt: string;
}
export interface SceneVersionDto {
  version: number; name: string; createdAt: string; active: boolean; rooms: number; walls: number; openings: number; objects: number;
  model: ExportDto | null;
}
export interface ExportDto { id: string; sceneVersion: number; format: 'glb'; fileSize: number; stats: ModelResult; createdAt: string }
