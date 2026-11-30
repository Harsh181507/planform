# Plan reading: measured results

Run on 2026-11-29. Reproduce with `docker run --rm planform-recon-test python -W ignore -m planform_recon.plan.evaluate`.

## What this does and does not show

**Every drawing here is synthetic**, drawn by `planform_recon/plan/synthetic.py` so that the truth is known exactly. They are cleaner and more
regular than real plans. Read these numbers as an upper bound. One real drawing has been read since, see the end. One drawing is not evidence of general accuracy.

- Rows named "clean", "outlined", "rotated", "scan", "light on dark" and "DXF" use four plans that the pipeline was **developed against**. They show that nothing
  has regressed. They do not predict anything.
- Rows named **held out** use 60 random plans (seeds 5000 to 5059) in random scales and styles. They were first run when the pipeline was finished.
  Afterwards only two guards against non-drawings were added, and the results did not change. The generator and the pipeline share an author, so even
  these are kinder than strangers' drawings.

Sizes assume a perfect calibration. In use, an error in the two points you mark scales every length by the same proportion.

| Case | Walls found | False walls | Length error cm, median / 95% / max | Position error cm, median / max | Thickness error cm, median / max | Openings found | Kind right | False openings | Opening width error cm, median / max |
|---|---|---|---|---|---|---|---|---|---|
| clean, 100 px/m | 31/31 | 0 | 0.0 / 0.4 / 0.5 | 0.0 / 0.2 | 0.0 / 1.0 | 35/35 | 35/35 | 0 | 0.0 / 0.4 |
| clean, 50 px/m | 31/31 | 0 | 0.1 / 0.4 / 0.6 | 0.2 / 0.5 | 0.4 / 1.5 | 35/35 | 35/35 | 0 | 0.5 / 1.2 |
| clean, 200 px/m | 31/31 | 0 | 0.0 / 0.5 / 0.8 | 0.0 / 0.4 | 0.0 / 0.2 | 35/35 | 35/35 | 0 | 0.0 / 0.4 |
| outlined walls | 31/31 | 0 | 0.0 / 0.3 / 0.3 | 0.0 / 0.2 | 1.0 / 1.8 | 35/35 | 35/35 | 0 | 1.0 / 1.0 |
| outlined, 180 px/m | 31/31 | 0 | 0.0 / 0.0 / 0.1 | 0.0 / 0.1 | 0.2 / 0.8 | 35/35 | 35/35 | 0 | 0.0 / 0.0 |
| rotated 2.3 degrees | 31/31 | 0 | 0.1 / 0.7 / 1.1 | 0.7 / 1.4 | 0.0 / 0.5 | 35/35 | 35/35 | 0 | 0.0 / 1.0 |
| rotated -4 degrees | 31/31 | 0 | 0.0 / 0.5 / 0.7 | 0.4 / 0.8 | 0.0 / 0.5 | 35/35 | 35/35 | 0 | 0.0 / 0.6 |
| scan: blur, noise, shading | 31/31 | 0 | 0.0 / 0.4 / 0.5 | 0.0 / 0.4 | 0.0 / 0.6 | 35/35 | 35/35 | 0 | 0.0 / 0.4 |
| scan, rotated, 70 px/m | 31/31 | 0 | 0.3 / 0.9 / 0.9 | 1.2 / 2.9 | 0.3 / 0.7 | 35/35 | 34/35 | 0 | 0.2 / 0.7 |
| light on dark | 31/31 | 0 | 0.0 / 0.4 / 0.5 | 0.0 / 0.2 | 0.0 / 1.0 | 35/35 | 35/35 | 0 | 0.0 / 0.4 |
| heavy glazing | 31/31 | 0 | 0.0 / 0.4 / 0.5 | 0.0 / 0.2 | 0.0 / 1.0 | 35/35 | 35/35 | 0 | 0.0 / 0.4 |
| heavy glazing, small | 31/31 | 0 | 0.2 / 0.7 / 1.1 | 0.2 / 0.5 | 0.2 / 1.0 | 35/35 | 35/35 | 0 | 0.5 / 1.1 |
| DXF, wall layers | 31/31 | 0 | 0.1 / 0.6 / 0.8 | 0.1 / 0.4 | 0.1 / 0.8 | 35/35 | 35/35 | 0 | 0.4 / 0.9 |
| Held out, filled walls | 324/326 | 5 | 0.2 / 0.5 / 1.2 | 0.2 / 2.9 | 0.2 / 1.2 | 403/403 | 403/403 | 0 | 0.3 / 2.1 |
| Held out, outlined walls | 173/185 | 21 | 0.1 / 0.3 / 105.7 | 0.1 / 1.9 | 0.4 / 1.9 | 210/231 | 209/210 | 3 | 0.6 / 35.9 |
| Held out, filled walls, second set | 377/378 | 10 | 0.2 / 0.5 / 38.8 | 0.2 / 1.8 | 0.3 / 1.5 | 488/489 | 488/488 | 0 | 0.3 / 2.5 |
| Held out, outlined walls, second set | 135/141 | 11 | 0.2 / 0.8 / 289.3 | 0.1 / 3.4 | 0.3 / 2.9 | 171/189 | 171/171 | 2 | 0.5 / 3.4 |
| DXF, one layer | 31/31 | 0 | 0.1 / 0.6 / 0.8 | 0.1 / 0.4 | 0.1 / 0.8 | 35/35 | 35/35 | 0 | 0.4 / 0.9 |

## After the second real drawing (2026-11-29)

The table above is from after windows drawn as heavy lines were added. The first 60 held-out plans (seeds 5000 to 5059) have now been seen while changing the pipeline. On them, solid walls went from
326 to 324 of 326 found while the worst length error went from 40 to 1.2 cm, and false walls from 7 to 5. **"Second set" is 60 fresh plans (seeds 9000 to 9059)**, first run once the main rules were in place: solid 377 of 378, 11 false
walls, 488 of 489 openings. Outlined 135 of 141, 11 false. Two late changes, merging mullions and a relative step test, moved only the false solid walls, to 10.

## Reading the held-out rows (first report)

- Solid walls: every wall and opening was found. False walls are short fragments. One wall of 326 was 40 cm out.
- Outlined walls are clearly weaker. One drawing of 22 failed completely, a blurred one with a sheet border and four-line windows, and accounts for 10 of the
  12 missed walls and 16 of the 22 false ones. The other 8 missed openings are all in drawings that use two-line window symbols, which can look the same as a piece of outlined wall. They were not inspected one by one.
- Every result goes through the correction editor before anything is built.

## First real drawing (2026-11-29, pipeline unchanged)

One JPEG, 532 x 591 px, solid walls, exported from a drawing app, no written lengths. Judged by eye on an overlay: 9 of 9 walls, 5 of 5 doors and all windows
found, none invented. A left-hand window with a thin centre bar was read as one opening, while two pairs with thick bars were read as two each.

The drawing prints room areas. Scaled from any one enclosed room, the other two enclosed rooms are within 0.7% in area (0.4% in length). The open hall, kitchen
and living area measures 1.4 to 2.1% larger than its three printed areas together. The likely reason is that those areas leave out strips between the zones, but this
is not confirmed. Areas are printed by the drawing program, so this checks consistency with the drawing and not with the building.

## Second real drawing (2026-11-29)

One PNG, 551 x 557 px, a house with grey walls outlined in black, furniture, stairs, a deck and written dimensions.

| | In the drawing | Before | After |
|---|---|---|---|
| Walls | 18 | 18, with 12 window lines and fragments as extra walls | 18, none extra |
| Hinged doors | 6 | 6 | 6 |
| Sliding closet door | 1 | read as a wall | found, 50% sure |
| Windows and glass doors | 7 | 1 | 7. The sliding glass door to the deck is called a window. |

Scaled from the written 28'-0" across the outside:

| Written | Measured | Difference |
|---|---|---|
| 32'-0" overall depth | 32.08 ft | +0.9 in, +0.2% |
| 13'-4" bedroom 3 width | 13.14 ft | -2.4 in, -1.5% |
| 9'-0" bedroom 3 depth | 8.92 ft | -1.0 in, -0.9% |
| 13'-4" living room width | 13.14 ft (13.03 before) | -2.4 in, -1.5% |
| 18'-2" living room depth | 17.85 ft | -3.8 in, -1.8% |
| 13'-6" kitchen width | 13.34 ft | -1.9 in, -1.2% |

One pixel of the original is 0.9 in. Rooms come out short because walls come out thick: the written widths leave 14 in for three walls, and the drawing shows 18. Whether the written sizes are to
framing, or the outlines and soft edges add a pixel each, cannot be told from this image. The chimney was read as a tiny room, and the stairs are not modelled.

This drawing was used to change the pipeline, so it is no longer a test of it.

### Apartment with a long window (612 px, no written sizes)

Read as drawn: 5 of 5 doors, 5 of 6 windows. The missed one, a row of panes 29 wall thicknesses wide, exceeded the limit for openings and left its room open. Gaps that wide are now windows
when three lines run the whole way. All 5 rooms and 6 windows are then found, with no correction. The accuracy tables above did not change. Sizes could not be checked: the drawing has none.
This drawing was used to change the pipeline, so it is no longer a test of it.

## Next measurement needed

More real plans with known dimensions, outlined walls in particular, from several sources, with the number of corrections each one needed. The draft stores the detected geometry beside the
corrected one, so that count can be computed.
