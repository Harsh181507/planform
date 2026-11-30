# 3D editor and walkthrough

## Editing

The browser holds the scene document and draws straight from it. An edit is a batch of operations:

1. `applyOperations` runs in the browser. If it refuses, nothing happens and the reason is shown.
2. The result is drawn at once. Unchanged elements keep their identity, so only what changed is rebuilt.
3. The batch is queued and sent with the revision it started from. The API runs the same function on its copy.
4. A stale revision answers 409 and the editor offers to reload. A second tab can never overwrite the first.

Undo sends the inverse batch, so it is an ordinary edit. Steps made by one slider drag undo together. Undo history lasts until the page is left.

The **working copy** is stored on every edit. **Versions** are immutable snapshots, made when asked. Exported files belong to versions, so exporting unsaved
changes saves a version first.

## Rebuilding a plan

`carryOver` (`packages/plan-geometry`) takes structure from the new plan, and furniture, finishes, lights and sizes set by hand from the old scene. Positions are kept
on the drawing, so a new scale or a moved outer wall does not displace furniture. Sizes that no longer fit give way to the plan.

## Walkthrough

Collision is two-dimensional, in `packages/scene-geometry/src/collision.ts`. A person is a circle of 0.22 m radius. Walls are boxes broken at doors and passages, and furniture is
its turned outline. Movement is cut into steps shorter than the circle, so speed cannot carry anyone through a wall. Doors stand open. Windows, passages lower than
1.75 m and gaps narrower than the circle stop you. Rugs and things above head height do not.

The map can be clicked to move elsewhere. Q and E turn, for those without a mouse.

## Two geometry generators

The editor builds walls in TypeScript because an edit must show at once. GLB files are built in Python, in the sandboxed worker. Both are tested against the same exact volumes.
They differ only at corners that are not square, where the editor's walls overlap slightly. Furniture comes from one catalog: after changing `catalog.ts`, run `npm run catalog:export`.

## Known gaps

- Textures are generated patterns, see DESIGN.md. Texture images have a place in the schema and no editor yet.
- Furniture is built from simple shapes. Model files are not supported yet.
- Lamps placed as lights shine. The floor lamp in the catalog is furniture and does not.
- Door swings are not in the scene document, so open doors hang on the side nearer the wall's start whatever the drawing shows.
- Light passes thinly at some wall corners, an artefact of shadow maps. There is no bounced light.
- Walls can be moved only in the plan. One floor only.
- Nothing stops furniture being placed in a wall. It is pointed out.
- Walking needs a keyboard. Touch can look around and use the map, not walk.
- On phones the editor works but is cramped. It is designed for desktop.
- Lights are not written to GLB files.
