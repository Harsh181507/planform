# Implementation status

## Phase 1: foundation. Done.

| Area | State |
|---|---|
| Monorepo, shared contracts | Done |
| Accounts: argon2id, revocable sessions, CSRF, lockout | Done |
| Projects: create, list with pages and search, rename, delete | Done |
| Uploads: PNG, JPEG, WebP, PDF, DXF, streamed, checked by content, quotas | Done |
| File inspection in a sandboxed child process: previews, sharpness, contrast, skew, DXF units and extents | Done |
| Jobs: all statuses, progress, cancel, retry, timeout, crash recovery, idempotency | Done |
| Live progress over Server-Sent Events | Done |
| Pages: landing, sign in, register, dashboard, new project, files with progress, settings | Done |
| Scene document: schema, integrity checks, operation schemas, AI permission rule, JSON Schema | Done. Scenes are produced since Phase 2 and edited through operations since Phase 3. |
| Inference interfaces and engine registry | Interfaces only. No engine registered. |
| Docker stack, Nginx, TLS config, backup and restore | Done. See limits below. |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema | 16 tests pass |
| API, against real MongoDB and Redis | 47 tests pass |
| Worker, in its Linux image | 28 tests pass |
| Browser, against the full stack through Nginx | 8 tests pass |
| Recovery drills: no worker, worker SIGKILL mid-job, cancel mid-job, Redis restart, API restart | 5 pass |
| Backup, deliberate data loss, restore | Counts and file hashes identical afterwards |
| Production Nginx config | Valid. HTTPS, HSTS, API routing and redirect confirmed with a temporary certificate |

## Phase 2: floor plan to 3D. Done.

| Area | State |
|---|---|
| Straightening, uneven light, noise, light-on-dark, small scans | Done |
| Walls, solid and outlined, including slanted ones | Done. Outlined walls are weaker, see [ACCURACY.md](docs/ACCURACY.md). |
| Doors with swing, windows, passages, each with a confidence | Done |
| Rooms with net areas, recomputed on every edit | Done |
| Scale from two points, or from DXF units. Metric and imperial input. | Done |
| 2D editor: move, draw, delete, resize, name rooms, heights, undo and redo, autosave, conflict detection | Done |
| Scene versions with provenance: calibrated, user or assumed | Done |
| Procedural walls, openings, floors, ceilings, GLB download | Done |
| 3D preview: orbit, top view, ceilings | Done. The walkthrough and editor are in Phase 3 below. |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema / plan geometry | 16 / 28 tests pass |
| API, against real MongoDB and Redis | 60 tests pass |
| Worker, in its Linux image | 87 tests pass |
| Browser, against the full stack through Nginx | 14 tests pass |
| Recovery drills | 5 pass |
| A 10.64 x 7.44 m flat, uploaded, read, calibrated and built in the browser | 5 cm tolerance from PNG, 3 cm from DXF. Both pass. |
| Plan reading on 60 held-out synthetic drawings | [ACCURACY.md](docs/ACCURACY.md). Not measured on real drawings. |

### Changed from the original specification

- Geometry is generated without Blender. The reason is in ARCHITECTURE.md. Blender is planned for Phase 4.
- Not done although listed in the plan pipeline: OCR of written dimensions, perspective correction, stairs and furniture symbols. See
  [PLAN_PIPELINE.md](docs/PLAN_PIPELINE.md) for all known gaps.

## Phase 3: 3D editor and walkthrough. Done.

| Area | State |
|---|---|
| Scene operations with exact inverses, the same code in browser and API | Done |
| Working copy, optimistic locking, named versions, switching, undo and redo | Done |
| Scene list, selection, properties, move and turn handles, exact values | Done |
| Furniture catalog of 20 parametric items, drag to place, duplicate, conflict notices | Done |
| Finishes for walls, floors, ceilings and furniture parts | Done: colour, roughness, metalness. No texture images. |
| Openings: size, height, position, removal. Wall thickness and height. | Done |
| Sun, daylight, lamps | Done |
| Outside, top and walkthrough views, cut walls, ceilings, full screen | Done |
| First-person walking with collision, sliding, doors, map | Done |
| GLB export with furniture and finishes | Done. Lights are not exported. |
| Rebuilding a plan keeps the design | Done |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema / scene geometry / plan geometry | 38 / 16 / 33 tests pass |
| API, against real MongoDB and Redis | 70 tests pass |
| Worker, in its Linux image | 91 tests pass |
| Browser, against the full stack through Nginx | 22 tests pass |
| Recovery drills | 5 pass |
| Walking into walls from 52 directions at 50 m a step | Never gets through |
| The real plan, furnished with 14 items | 120 frames a second in the walkthrough on the development machine (RTX 3050 laptop) |

Known gaps are in [EDITOR.md](docs/EDITOR.md).

## Phase 4: rooms from photos. Built, not yet measured on real photos.

| Area | State |
|---|---|
| Model engines behind interfaces, pinned and checksummed, offline, on their own queue and image | Done, CPU. GPU build prepared, untested. |
| One photo: depth, outlines, layout, openings, furniture | Done, approximate by design |
| Several photos: COLMAP, depth fusion, consistency, surface | Done |
| Refusing unrelated, unmoving or inconsistent photos | Done |
| Correction in the 2D editor, scale from one measurement | Done |
| Photographed surfaces over the 3D room | Done |
| Engines reported by the workers that really have them | Done |
| Guided video capture, projected textures, rooms that are not rectangles | Not built |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema / scene geometry / plan geometry | 38 / 16 / 41 tests pass |
| API, against real MongoDB and Redis | 77 tests pass |
| Worker, in its Linux image | 91 tests pass |
| Photo worker, with the real models | 29 tests pass |
| Browser, against the full stack | 26 tests pass, 4 of them on photos |
| Recovery drills | 5 pass |
| Accuracy | [PHOTOS.md](docs/PHOTOS.md). Rendered rooms only. |

## Phase 5: redesign by description. Done, with built-in rules.

| Area | State |
|---|---|
| Request to intent, by rules, with everything unused or refused listed | Done, English |
| Request to intent, by a self-hosted language model | Adapter done, tested against a stand-in only |
| Intent to validated operations: styles, furnishing, finishes, replacing, light, wall panels, false ceilings | Done |
| Placement that keeps walls, doors, windows and walkways clear | Done |
| Up to three variations, preview, confirmation, one undo step, a version and DesignVersion record each | Done |
| Structure byte for byte unchanged | Done, tested |
| Catalog: 34 parametric items. Finishes: 41, 7 kinds of generated texture, also in GLB | Done |
| Furniture from model files, AI-generated textures and references | Not built |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema / scene geometry / plan geometry / design engine | 38 / 16 / 41 / 47 tests pass |
| API, against real MongoDB and Redis | 94 tests pass |
| Worker, in its Linux image | 110 tests pass |
| Browser, against the full stack | 31 tests pass, 4 of them on photos |
| Real house plan | Six requests applied, structure identical. It showed three furnishing faults that no test had, since fixed. |
| Understanding | 10 of 20 fresh requests done completely, see [DESIGN.md](docs/DESIGN.md) |

Recovery drills: 5 pass. The photo worker's own tests were last run in Phase 4.

## Phase 6: production readiness. Built and tested locally, never run on a server.

| Area | State |
|---|---|
| Metrics, dashboard, 16 alert rules, webhook delivery | Done. Seen firing and clearing for a stopped worker. |
| Error tracking for API and browser, operator commands | Done |
| Daily backups, optional encryption, restore drill | Done |
| Accounts: password change, sessions, deletion, reset by operator | Done. No email. |
| Hardening: headers, connection limits, read-only containers, disk guard | Done |
| Deploy with backup and going back, certificate renewal | Written. Going back tested with a stand-in, the rest not on a server. |
| Load test | Done, on the development PC |
| CI | Script run locally, workflow not run on GitHub |

### Verified on 2026-11-29

| Check | Result |
|---|---|
| Scene schema / scene geometry / plan geometry / design engine | 38 / 16 / 41 / 47 tests pass |
| API | 111 tests pass |
| Worker | 112 tests pass |
| Browser | 34 tests pass, 4 of them on photos (the photo tests in a run that otherwise stopped at the registration limit) |
| Recovery drills | 5 pass |
| Restore drill | Plain and encrypted backups restored, 545 files with right checksums, sign-in works. A wrong passphrase stops before anything is replaced. |
| Alert rules | 12 unit tests pass |
| Known vulnerabilities in shipped npm packages | 0. Python packages were not audited. |

## Not built

| Phase | Missing |
|---|---|
| 5 | Furniture model files, AI-generated textures |
| 6 | Alert emails, per-container CPU and memory, a second API instance, Python dependency audit |

Also missing from accounts: password reset by email, email verification, two-factor sign-in. Billing is not started.

## Known limitations

- Backups are complete copies every day. Large installations will want incremental ones.
- **No accuracy is claimed for real drawings in general.** One has been read so far, see ACCURACY.md.
- The deployed stack upgrades the job contract from 1 to 2. Jobs queued before an upgrade are retried by the reconciler after about a minute.
- Blur, contrast and resolution thresholds are starting points that have not been tuned on real scans. They produce advice only.
- PDF: first page only, as a raster. Vector geometry in PDFs is not used yet. DXF: ASCII only. DWG, HEIC and video are refused with a reason.
- The deploy script and Let's Encrypt issuance have not been run on a real VPS.
- The worker runs on CPU. The capability report describes the machine running `recon-api`, not every worker.
- A worker that dies delays its job by up to about 75 seconds (60 s heartbeat limit, 15 s check). Automatic retries: 2.
- Storage quota is checked before an upload starts, so parallel uploads can exceed it by a few files.
- One API instance has been tested. Events and the reconciler are designed for several.
- Register reveals whether an email is taken. Attempts are rate limited.
- Pixels in previews are limited to 80 megapixels per image and 2 GB of memory per task.
