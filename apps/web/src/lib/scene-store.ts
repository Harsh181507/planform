'use client';
import type { DesignAppliedDto, WorkingSceneDto } from '@planform/contracts';
import { applyOperations, type SceneDocument, type SceneOperation } from '@planform/scene-schema';
import { catalogProblems } from '@planform/scene-geometry';
import { create } from 'zustand';

export type View = 'orbit' | 'top' | 'walk';
export type WallMode = 'full' | 'low' | 'hidden';
export type Gizmo = 'translate' | 'rotate';
export type Selection = { kind: 'object' | 'wall' | 'opening' | 'slab' | 'room' | 'light'; id: string } | null;
interface Step { ops: SceneOperation[]; inverse: SceneOperation[]; key: string | null }

interface SceneState {
  projectId: string | null; scene: SceneDocument | null; version: number; revision: number; dirty: boolean;
  /** Applied here, not yet accepted by the server. */
  outbox: SceneOperation[]; sending: number;
  past: Step[]; future: Step[];
  /** The real scene, while `scene` shows a proposal. */
  held: SceneDocument | null;
  selected: Selection; view: View; walls: WallMode; ceilings: boolean; photo: boolean; gizmo: Gizmo; message: string | null;
  load: (projectId: string, w: WorkingSceneDto) => void;
  /** Applies at once. Steps with the same key in a row undo together, so dragging a slider is one step. */
  dispatch: (ops: SceneOperation[], key?: string) => boolean;
  undo: () => void;
  redo: () => void;
  select: (s: Selection) => void;
  preview: (scene: SceneDocument) => void;
  endPreview: () => void;
  /** A proposal the server has applied. One undo step, and nothing left to send. */
  adopt: (r: DesignAppliedDto) => void;
  set: (p: Partial<Pick<SceneState, 'view' | 'walls' | 'ceilings' | 'photo' | 'gizmo' | 'message'>>) => void;
  take: () => SceneOperation[];
  accepted: (revision: number, dirty: boolean) => void;
  saved: (version: number) => void;
}

const LIMIT = 200;
function alive(scene: SceneDocument, s: Selection): Selection {
  if (!s) return null;
  const lists = { object: scene.objects, wall: scene.walls, opening: scene.openings, slab: scene.slabs, room: scene.rooms, light: scene.lights };
  return (lists[s.kind] as { id: string }[]).some((x) => x.id === s.id) ? s : null;
}

export const useScene = create<SceneState>((set, get) => {
  const run = (ops: SceneOperation[]) => {
    const { scene, held } = get();
    if (!scene) return null;
    if (held) {
      set({ message: 'Apply or discard the proposal first.' });
      return null;
    }
    const r = applyOperations(scene, ops, 'user');
    if (!r.ok) {
      set({ message: r.issue.message });
      return null;
    }
    const [problem] = catalogProblems(r.scene);
    if (problem) {
      set({ message: problem.message });
      return null;
    }
    set((s) => ({ scene: r.scene, outbox: [...s.outbox, ...ops], selected: alive(r.scene, s.selected), message: null, dirty: true }));
    return r.inverse;
  };
  return {
    projectId: null, scene: null, held: null, version: 0, revision: 0, dirty: false, outbox: [], sending: 0, past: [], future: [],
    selected: null, view: 'orbit', walls: 'full', ceilings: false, photo: false, gizmo: 'translate', message: null,
    load: (projectId, w) => set((s) => ({
      projectId, scene: w.scene, held: null, version: w.version, revision: w.revision, dirty: w.dirty, outbox: [], sending: 0, past: [], future: [],
      selected: s.projectId === projectId ? alive(w.scene, s.selected) : null, message: null, view: s.projectId === projectId ? s.view : 'orbit', photo: false,
    })),
    dispatch: (ops, key) => {
      const inverse = run(ops);
      if (!inverse) return false;
      set((s) => {
        const last = s.past.at(-1);
        if (key && last?.key === key && !s.future.length) return { past: [...s.past.slice(0, -1), { key, ops: [...last.ops, ...ops].slice(-1), inverse: last.inverse }] };
        return { past: [...s.past.slice(-LIMIT + 1), { ops, inverse, key: key ?? null }], future: [] };
      });
      return true;
    },
    undo: () => {
      const step = get().past.at(-1);
      if (step && run(step.inverse)) set((s) => ({ past: s.past.slice(0, -1), future: [step, ...s.future] }));
    },
    redo: () => {
      const step = get().future[0];
      if (step && run(step.ops)) set((s) => ({ future: s.future.slice(1), past: [...s.past, step] }));
    },
    select: (selected) => set({ selected }),
    preview: (scene) => set((s) => ({ scene, held: s.held ?? s.scene, selected: alive(scene, s.selected), message: null })),
    endPreview: () => set((s) => (s.held ? { scene: s.held, held: null, selected: alive(s.held, s.selected), message: null } : {})),
    adopt: (a) => set((s) => {
      const r = applyOperations(s.held ?? s.scene!, a.operations, 'design-ai');
      // The server did the same with the same code. If it ever differs, the reload after the next conflict settles it.
      if (!r.ok) return { scene: s.held ?? s.scene, held: null, message: 'Reload the page to see the new design.' };
      return {
        scene: r.scene, held: null, version: a.version, revision: a.revision, dirty: a.dirty, selected: alive(r.scene, s.selected), message: null,
        past: [...s.past.slice(-LIMIT + 1), { ops: a.operations, inverse: r.inverse, key: null }], future: [],
      };
    }),
    set: (p) => set(p),
    take: () => {
      const batch = get().outbox.slice(0, 200);
      set({ sending: batch.length });
      return batch;
    },
    accepted: (revision, dirty) => set((s) => {
      const outbox = s.outbox.slice(s.sending);
      return { revision, outbox, sending: 0, dirty: dirty || outbox.length > 0 };
    }),
    saved: (version) => set((s) => ({ version, dirty: s.outbox.length > 0 })),
  };
});
