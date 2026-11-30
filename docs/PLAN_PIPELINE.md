# From drawing to model

## 1. Read (`VECTORIZE_PLAN`, `planform_recon/plan`)

Deterministic image processing. No learned model and no OCR.

1. **Prepare.** Enlarge small drawings, limit large ones, measure the rotation of the dominant lines and undo it, divide out uneven paper brightness,
   then make two masks: solid ink for measuring, and solid ink plus faint lines for recognising symbols. DXF linework is drawn at a known scale instead.
2. **Walls.** Solid walls are ink clearly wider than the linework. If there are too few, outlined walls are looked for: long narrow regions of
   enclosed paper. Sheet borders, lettering and solid blobs are dropped. Straight bars come from directional openings, slanted walls from what remains.
3. **Joints.** Ends snap to the exact intersection of centrelines. Small groups that touch nothing are dropped as furniture or lettering.
4. **Openings.** Gaps between collinear walls, and between a wall end and a facing wall, are classified by what is drawn in them: a quarter-circle is a door,
   lines along the wall are a window, nothing is an open passage with low confidence. Solid piers inside a gap split it, and mullions do not.
   A bar much thinner than the walls that continue on both sides of it is glazing, or a sliding door when there are rooms on both sides.
5. **Output.** Walls and openings in pixels of the straightened drawing, each with a confidence.

Rooms are not read from the image. They are the faces of the planar graph that wall centrelines form (`packages/plan-geometry/src/rooms.ts`), so they follow
every correction.

## 2. Correct (2D editor)

Pixel coordinates until the user calibrates. Drags carry joined walls, resting walls keep their direction, doors keep their place. Saves use optimistic locking.
The detected geometry is stored unchanged, so corrections can be undone completely and counted.

## 3. Build

`planToScene` converts the draft with one scale factor. It is pure and deterministic. Lengths are `calibrated`. Heights a plan cannot show are `default`
until the user sets them. `validateScene` must accept the result. The scene version is immutable.

`BUILD_MODEL` makes one mesh per wall from non-overlapping footprints, cut by its openings in height bands, then floors, ceilings, door leaves, window frames and
glass. GLB node names are scene ids. X and Z match the drawing, Y is up, units are metres.

## Known gaps

- Walls drawn as single lines cannot be detected. They can be traced by hand.
- Light grey solid walls can be read as outlined ones.
- Two-line window symbols in outlined walls look the same as a piece of wall. Some are missed.
- Curved walls, stairs, furniture symbols and columns are not recognised.
- No perspective correction: photographs of a plan taken at an angle will be wrong. Scan it, or photograph it squarely.
- No OCR. Written dimensions are not read.
- One floor per project, first PDF page only, and PDF vectors are not used.
- Window and door heights are one setting for the whole plan.
- A room that contains a separate closed core counts that core in its area.
- Door swing is detected and shown in the editor, but doors are closed leaves in the model.
