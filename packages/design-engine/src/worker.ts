import type { SceneDocument } from '@planform/scene-schema';
import { parentPort, workerData } from 'node:worker_threads';
import type { DesignIntent } from './intent';
import { interpret } from './interpret';
import { planDesign } from './plan';

/** Planning a home takes seconds of computing, so it runs beside the server and not inside it. */
const { prompt, intent, scene, roomId } = workerData as { prompt: string; intent: DesignIntent | null; scene: SceneDocument | null; roomId: string | null };
const read = intent ?? interpret(prompt);
parentPort!.postMessage({ intent: read, planned: scene ? planDesign(read, scene, roomId) : null });
