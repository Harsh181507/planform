# Rooms from photos

Results become the same editable draft as a floor plan, seen from above. They are corrected in the same editor and built into the same scene. Every length is marked
`estimated`, and a scene from one photo is `approximate` for good.

## One photo

Grounding DINO finds doors, windows and furniture, SAM 2 outlines them, Depth Anything V2 estimates depth. The outlines are left out while a room is fitted: gravity from level surfaces,
floor and ceiling heights, the wall direction, then the outermost strong plane on each side. Walls that are not in the photo are assumed, given 15% confidence and listed.
Confidence never exceeds 65%. If the fitted box explains under 30% of the surfaces, the photo is refused.

## Several photos

COLMAP finds the camera positions. One lens is assumed for photos of one size: given a lens per photo, COLMAP can explain turning on the spot as walking. Then, in order, the set is refused if

- fewer than 60% of the photos join together,
- they agree to worse than 2 px,
- a pure rotation explains how points move between photos, or the camera hardly moved.

Each depth map is fitted to COLMAP's points, and points are kept only where another photo agrees. Doors, windows and furniture must be recognised in at least two photos.
Open3D makes the coloured surface that the editor can show over the room.

## Scale

Photos carry none. The metric model guesses one, or the camera is assumed to be 1.5 m above the floor. In the test below the guess was 25% out while the proportions were within 0.5%, so
one measured distance matters more than anything else.

## Measured, on rendered rooms with known size

| Case | True | Result |
|---|---|---|
| 24 photos, ideal depth | 4.200 x 5.000 x 2.600 m | 4.199 x 4.999 x 2.600 m |
| 24 photos, real networks, before measuring | 4.20 x 5.00 x 2.60 m | 3.16 x 3.77 x 1.96 m: 75.2%, 75.4%, 75.4% |
| The same, after marking 4.20 m, in the browser | 5.32 m outside | 5.31 m |
| One photo, three rooms, metric model | | 3.65 x 4.35, 1.77 x 3.02, 1.78 x 2.86 m for 4.20 x 5.00, 5.50 x 4.00, 4.20 x 5.00 |
| One photo, three rooms, relative model | | 4.08 x 5.15, refused, 3.09 x 4.51 m |
| Photos of different rooms, turning on the spot | | refused |

**These rooms are covered in noise so that COLMAP has something to match. The networks were never trained on anything like it**, so the rows with real networks say little about real photos, for better
or worse. Doors and furniture recognised in them were mostly false. **Nothing has been measured on real photos yet.**

## Time and memory

Development machine, CPU only, 8 threads: 20 to 26 s for one photo, 153 s for 24. Peak 4.1 GB. The GPU build is prepared in `Dockerfile.photo` and untested.

## Models

Pinned by revision and SHA-256 in `infra/models.lock.json`. The worker never reaches the network.

| Model | Licence | Use |
|---|---|---|
| Depth Anything V2 Small | Apache-2.0 | default |
| Grounding DINO tiny | Apache-2.0 | default |
| SAM 2.1 tiny | Apache-2.0 | default |
| Depth Anything V2 Metric Indoor Small | **not stated** on its page | off unless `ALLOW_METRIC_DEPTH=true`. Settle the licence before commercial use. |

Grounding DINO is an addition to the specification. SAM 2 outlines things but does not name them, and the common indoor segmentation checkpoints forbid commercial use.

## Known gaps

- Rooms are rectangles. L-shapes, slanted walls and alcoves need correcting by hand.
- One room at a time. Rooms are not joined into a home.
- Guided video capture is not built.
- HEIC photos must be exported as JPEG.
- The coloured surface has colours per vertex, not projected textures. One photo is draped as a real texture.
- Surfaces in the editable room take one colour each from the photos.
- COLMAP's dense stereo needs an NVIDIA build and is not used.
- Mirrors, glass and bare white walls defeat matching and depth alike.
- Furniture size and direction are rough, and limited to the catalog.
