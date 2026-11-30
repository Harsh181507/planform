'use client';
import type { PlanCalibration, PlanDto, PlanGeometry, PlanSettings, RoomLabel, SavePlanInput } from '@planform/contracts';
import { create } from 'zustand';

export type Tool = 'select' | 'wall' | 'door' | 'window' | 'void' | 'scale';
export type Units = 'm' | 'ft';
interface Content { geometry: PlanGeometry; calibration: PlanCalibration | null; settings: PlanSettings; labels: RoomLabel[] }

interface PlanState extends Content {
  /** Nominal scale of photographs, until something is measured. */
  pixelsPerMeter: number | null;
  projectId: string | null; revision: number; imageWidth: number; imageHeight: number;
  tool: Tool; selected: string | null; units: Units; past: Content[]; future: Content[];
  /** Counts content changes, so a save knows whether more happened while it ran. */
  edits: number; savedEdits: number;
  load: (p: PlanDto) => void;
  setTool: (t: Tool) => void;
  select: (id: string | null) => void;
  setUnits: (u: Units) => void;
  /** One undo step. */
  change: (patch: Partial<Content>) => void;
  /** Continuous dragging: begin once, preview often, and the whole drag is one undo step. */
  beginDrag: () => void;
  preview: (geometry: PlanGeometry) => void;
  undo: () => void;
  redo: () => void;
  saved: (revision: number, edits: number) => void;
}

const LIMIT = 100;
const content = (s: PlanState): Content => ({ geometry: s.geometry, calibration: s.calibration, settings: s.settings, labels: s.labels });
const stillThere = (c: Content, id: string | null) => (id && [...c.geometry.walls, ...c.geometry.openings].some((e) => e.id === id) ? id : null);

export const usePlan = create<PlanState>((set, get) => ({
  pixelsPerMeter: null, projectId: null, revision: 0, imageWidth: 1, imageHeight: 1, geometry: { walls: [], openings: [] }, calibration: null,
  settings: null as unknown as PlanSettings, labels: [], tool: 'select', selected: null, units: 'm', past: [], future: [], edits: 0, savedEdits: 0,
  load: (p) => set({
    pixelsPerMeter: p.photo?.pixelsPerMeter ?? null, projectId: p.projectId, revision: p.revision, imageWidth: p.imageWidth, imageHeight: p.imageHeight, geometry: p.geometry,
    calibration: p.calibration, settings: p.settings, labels: p.labels, selected: null, tool: 'select', past: [], future: [], edits: 0, savedEdits: 0,
  }),
  setTool: (tool) => set({ tool, selected: tool === 'select' ? get().selected : null }),
  select: (selected) => set({ selected }),
  setUnits: (units) => set({ units }),
  change: (patch) => set((s) => {
    if (patch.geometry === s.geometry && Object.keys(patch).length === 1) return s;
    const next = { ...content(s), ...patch };
    return { ...next, past: [...s.past.slice(-LIMIT + 1), content(s)], future: [], edits: s.edits + 1, selected: stillThere(next, s.selected) };
  }),
  beginDrag: () => set((s) => ({ past: [...s.past.slice(-LIMIT + 1), content(s)], future: [] })),
  preview: (geometry) => set((s) => ({ geometry, edits: s.edits + 1 })),
  undo: () => set((s) => {
    const prev = s.past.at(-1);
    return prev ? { ...prev, past: s.past.slice(0, -1), future: [content(s), ...s.future], edits: s.edits + 1, selected: stillThere(prev, s.selected) } : s;
  }),
  redo: () => set((s) => {
    const next = s.future[0];
    return next ? { ...next, future: s.future.slice(1), past: [...s.past, content(s)], edits: s.edits + 1, selected: stillThere(next, s.selected) } : s;
  }),
  saved: (revision, edits) => set({ revision, savedEdits: edits }),
}));

export const toSaveInput = (): SavePlanInput => {
  const s = usePlan.getState();
  return { revision: s.revision, ...content(s) };
};
