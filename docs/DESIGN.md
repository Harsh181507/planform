# Redesign by description

```
words -> intent -> operations -> check -> preview -> confirmation -> new version
```

1. **Interpreter.** Words become an *intent*: a short list of actions over fixed names ("finish, floor, marble-white"). It has no ids, coordinates or operations. See `packages/design-engine/src/intent.ts`.
2. **Planner** (`plan.ts`, `placement.ts`). Turns an intent into scene operations by rule. The same request on the same scene gives the same proposals.
3. **Check.** The API applies the operations as the actor `design-ai`, which may not touch walls, doors, windows or openings, and then runs the integrity and catalog checks. A proposal that fails is not offered.
4. **Preview and apply.** The browser names a stored proposal and a variant. It never sends operations back, so what was shown is what gets applied. A proposal fits one revision of the scene and expires after 24 hours.
5. **Version.** Applying makes a scene version and a DesignVersion record with the prompt and the changes. Unsaved hand edits become a version named "Before redesign" first. In the editor the whole design is one undo step.

Finishes on walls, floors and ceilings may change. Their shapes may not: tests compare the structural layer byte for byte, without those finishes, for every example request.

## Who reads the words

**Built-in rules, by default.** No model, no download. They know a fixed vocabulary in English (`vocabulary.ts`): 34 items, 41 finishes, 8 styles, 6 kinds of room, 6 lights, wall panels and false ceilings.
What they do not use from a request is listed to the user. Places ("near the window") and sizes are not read.

Measured on requests written by the same author as the rules, so treat this as an upper bound:

| Set of 20 requests not used while writing the rules | |
|---|---|
| Everything done | 10 |
| Part done or nothing done, and the rest listed as not used | 6 |
| Something wrong done or said | 4 |

The four were then fixed, so this set no longer tests anything.

**A language model, if you run one.** Set in `.env`:

```
DESIGN_LLM_URL=http://your-machine:11434/v1
DESIGN_LLM_MODEL=the-model-name
DESIGN_LLM_KEY=
```

Any OpenAI-compatible server with structured output on your own machines. The request and the room names are sent to that address, so point it only at something you trust. The answer must match the closed intent schema. Otherwise, or on any error,
the rules are used. What the rules refuse stays refused whatever the model says. The interface says which one read the request.
**This adapter has been tested against a stand-in server only. No real model has been run with it.**

## Placement

A spot must be inside the room, clear of walls, other furniture and 85 cm in front of doors, not in front of a window when tall, and must leave the room walkable: its doors reachable from each other and at least
three quarters of the free floor connected. Beds, sofas and storage stand against walls, nightstands by the bed, the television where the sofa can see it. What does not fit is listed, never squeezed in.

Planning runs in a worker thread with a time limit of 25 s, two at a time. On the house plan in ACCURACY.md requests took 0.3 to 1.3 s in the browser.

## Textures

Marble, planks, tile, brick, concrete, terrazzo and carpet are drawn by rule, in TypeScript for the editor and Python for GLB files. A test holds both to the same values. No image files, so nothing to license.
They show on walls, floors and ceilings. Furniture keeps the plain colour, because its parts have no texture coordinates in metres.

## Adding furniture

Add an `item(...)` to `packages/scene-geometry/src/catalog.ts`: id, name, category, size, named material slots, and parts as boxes or cylinders in fractions of the size. Origin at the middle of the bottom, front towards +Z.
Then add words for it in `vocabulary.ts`, run `npm run build:packages`, `npm run catalog:export` and `npm test`, which checks that every item is valid and stays in its box. Position, rotation, bounding box and collision come from the item.

## Not built

- Model files (GLB) as furniture. Items are parametric. `geometry.kind` is there to add another kind.
- AI-generated textures and reference images.
- Moving existing furniture, choosing one wall, exact places and sizes by description.
- Cove lights do not cast shadows, so some of their light passes through walls. Lights are not written to GLB files.
- Words in other languages. A language model may understand them, this is untested.
