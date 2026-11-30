# Scene document

Source of truth: `packages/scene-schema/src`. `npm run schema:export` writes
`services/reconstruction/schema/scene.schema.json` for Python producers.

## Conventions

- Meters, radians, right-handed, **Y up**, floor plane XZ. This matches glTF and three.js, so nothing converts at render time.
- Plan coordinates `[x, z]` are 2D points on the floor plane.
- IDs are `<kind>_<16+ lowercase alphanumerics>` and stable across versions.
- Feet and inches exist only at the display edge (`units.ts`).

## Shape

`metadata, coordinateSystem, calibration, levels[], rooms[], walls[], openings[], slabs[], stairs[], objects[], materials[], textures[], lights[], meshes[]`

| Element | Layer | Geometry |
|---|---|---|
| wall | structural | centreline `start`, `end`, `thickness`, `height`, `baseElevation` |
| opening | structural | `wallId`, `offset` from wall start to its centre, `width`, `height`, `sillHeight`, `kind` door, window or void |
| room | structural | closed boundary polygon, wall ids |
| slab | structural | floor or ceiling polygon, elevation, thickness |
| stair | structural | footprint polygon, rise, step count |
| object | decorative | transform, dimensions, catalog item or mesh |
| material, light | decorative | PBR parameters and an optional generated pattern, photometric values |

Walls are parametric, not meshes. Moving a door changes two numbers, and only that wall is rebuilt.

## Measurements

A field that came from the drawing or a camera is a `Measured` value:

```json
{ "value": 3.42, "source": "calibrated", "confidence": 0.93 }
```

`source` is `measured` (dimension text confirmed geometrically), `calibrated` (pixels times a user calibration), `user`,
`estimated` (model output), or `default` (a convention such as a 2.4 m ceiling). `estimated` and `default` are shown as estimates.
`scaleStatus: "metric"` is rejected unless the document carries a calibration.

## Integrity checks beyond shape

Unique ids, references resolve, openings lie inside their wall, openings on one wall do not overlap, polygons have area and do
not self-intersect, walls have length, metric claims have a calibration.

## Operations

`ADD_OBJECT REMOVE_OBJECT MOVE_OBJECT ROTATE_OBJECT RESIZE_OBJECT CHANGE_MATERIAL CHANGE_TEXTURE ADD_MATERIAL UPDATE_MATERIAL REMOVE_MATERIAL
UPDATE_LIGHTING REMOVE_LIGHT UPDATE_WALL ADD_OPENING UPDATE_OPENING REMOVE_OPENING UPDATE_ROOM`

Each has a strict schema. `authorizeOperation(op, actor)` refuses structural operations from the `design-ai` actor.
`applyOperations` (`apply.ts`) applies a batch, all or nothing, checks integrity, and returns the inverse batch. The browser and the API run this same
function. Walls cannot be moved by an operation: rooms and floors follow from them, so they move in the plan.
