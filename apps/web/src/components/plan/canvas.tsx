'use client';
import type { PlanOpening, PlanPoint, PlanWall } from '@planform/contracts';
import {
  addOpening, addWall, draftScale, moveEnd, moveWall, needsReview, pointAt, project, snap, updateOpening, wallLength, type PlanRoom, type Snap,
} from '@planform/plan-geometry';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showArea, showLength } from '@/lib/measure';
import { usePlan } from '@/lib/plan-store';

interface View { x: number; y: number; k: number }
type Drag =
  | { kind: 'pan'; at: PlanPoint; view: View }
  | { kind: 'end'; id: string; end: 'start' | 'end'; from: PlanPoint }
  | { kind: 'wall'; id: string; from: PlanPoint; base: ReturnType<typeof usePlan.getState>['geometry'] }
  | { kind: 'opening'; id: string };

const COLOR = { door: 'var(--color-good)', window: 'var(--color-pencil)', void: 'var(--color-bad)' } as const;
const DEFAULT_WIDTH_M = { door: 0.9, window: 1.2, void: 0.9 } as const;
const CLICK_PX = 4;

interface Props { photo: boolean; imageUrl: string; imageOpacity: number; rooms: PlanRoom[]; badIds: ReadonlySet<string>; onScaleLine: (a: PlanPoint, b: PlanPoint) => void; scaleLine: [PlanPoint, PlanPoint] | null }

export function PlanCanvas({ photo, imageUrl, imageOpacity, rooms, badIds, onScaleLine, scaleLine }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<PlanPoint | null>(null);
  const [cursor, setCursor] = useState<Snap | null>(null);
  const drag = useRef<{ d: Drag; moved: boolean; screen: PlanPoint } | null>(null);
  const s = usePlan();
  const k = draftScale(s.calibration, s.pixelsPerMeter);

  const fit = useCallback(() => {
    const r = svg.current?.getBoundingClientRect();
    if (!r?.width) return;
    const zoom = Math.min(r.width / s.imageWidth, r.height / s.imageHeight) * 0.94;
    setView({ k: zoom, x: (r.width - s.imageWidth * zoom) / 2, y: (r.height - s.imageHeight * zoom) / 2 });
  }, [s.imageWidth, s.imageHeight]);
  useEffect(() => {
    fit();
    const o = new ResizeObserver(fit);
    if (svg.current) o.observe(svg.current);
    return () => o.disconnect();
  }, [fit]);
  useEffect(() => { setDraft(null); setCursor(null); }, [s.tool]);

  // React attaches wheel listeners passively, which would scroll the page as well.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * 0.0015), mx = e.clientX - r.left, my = e.clientY - r.top;
      setView((v) => {
        if (!v) return v;
        const nk = Math.min(20, Math.max(0.05, v.k * f));
        return { k: nk, x: mx - ((mx - v.x) * nk) / v.k, y: my - ((my - v.y) * nk) / v.k };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setDraft(null); usePlan.getState().setTool('select'); }
      if (e.key === 'Enter') setDraft(null);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const v = view ?? { x: 0, y: 0, k: 1 };
  const toPlan = (e: { clientX: number; clientY: number }): PlanPoint => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left - v.x) / v.k, (e.clientY - r.top - v.y) / v.k];
  };
  const px = (n: number) => n / v.k;
  const tol = px(10);

  const begin = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    svg.current!.setPointerCapture(e.pointerId);
    drag.current = { d, moved: false, screen: [e.clientX, e.clientY] };
  };

  const onMove = (e: React.PointerEvent) => {
    const p = toPlan(e), cur = drag.current;
    if (!cur) {
      if (s.tool === 'wall') setCursor(snap(s.geometry, p, tol, { from: draft }));
      else if (s.tool === 'scale') setCursor({ point: draft ? alignTo(draft, p, tol) : p, kind: 'none' });
      return;
    }
    if (!cur.moved && Math.hypot(e.clientX - cur.screen[0], e.clientY - cur.screen[1]) < CLICK_PX) return;
    const { d } = cur;
    if (!cur.moved) {
      cur.moved = true;
      if (d.kind !== 'pan') s.beginDrag();
    }
    if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + e.clientX - d.at[0], y: d.view.y + e.clientY - d.at[1] });
    } else if (d.kind === 'end') {
      const w = s.geometry.walls.find((x) => x.id === d.id);
      if (w) s.preview(moveEnd(s.geometry, d.id, d.end, snapEnd(w, d, p, tol)));
    } else if (d.kind === 'wall') {
      s.preview(moveWall(d.base, d.id, [p[0] - d.from[0], p[1] - d.from[1]]));
    } else {
      const o = s.geometry.openings.find((x) => x.id === d.id), w = o && s.geometry.walls.find((x) => x.id === o.wallId);
      if (o && w) s.preview(updateOpening(s.geometry, o.id, { offset: project(p, w.start, w.end).along }));
    }
  };

  const snapEnd = (w: PlanWall, d: Extract<Drag, { kind: 'end' }>, p: PlanPoint, t: number): PlanPoint => {
    // Joined walls move along with this end, so their ends are not targets.
    const joined = new Set(s.geometry.walls.filter((o) => [o.start, o.end].some((q) => Math.hypot(q[0] - w[d.end][0], q[1] - w[d.end][1]) <= 1)).map((o) => o.id));
    const others = { ...s.geometry, walls: s.geometry.walls.filter((o) => !joined.has(o.id)) };
    return snap(others, p, t, { from: w[d.end === 'start' ? 'end' : 'start'] }).point;
  };

  const onUp = (e: React.PointerEvent) => {
    const cur = drag.current;
    drag.current = null;
    if (cur?.moved || (cur && cur.d.kind !== 'pan')) return;
    if (e.button !== 0) return;
    click(toPlan(e));
  };

  const click = (p: PlanPoint) => {
    if (s.tool === 'select') return s.select(null);
    if (s.tool === 'scale') {
      if (!draft) return setDraft(p);
      onScaleLine(draft, alignTo(draft, p, tol));
      setDraft(null);
      return;
    }
    if (s.tool === 'wall') {
      const at = snap(s.geometry, p, tol, { from: draft }).point;
      if (!draft) return setDraft(at);
      const walls = s.geometry.walls;
      const typical = walls.length ? [...walls].sort((a, b) => a.thickness - b.thickness)[Math.floor(walls.length / 2)]!.thickness : s.imageWidth / 80;
      const made = addWall(s.geometry, draft, at, k ? 0.12 / k : typical);
      if (made) s.change({ geometry: made.geometry });
      setDraft(at);
      return;
    }
    let best: { w: PlanWall; along: number; away: number } | null = null;
    for (const w of s.geometry.walls) {
      const hit = project(p, w.start, w.end);
      if (hit.away <= w.thickness / 2 + tol && (!best || hit.away < best.away)) best = { w, along: hit.along, away: hit.away };
    }
    if (!best) return;
    const width = k ? DEFAULT_WIDTH_M[s.tool] / k : best.w.thickness * 4;
    const made = addOpening(s.geometry, best.w.id, s.tool, best.along, Math.min(width, wallLength(best.w) * 0.9));
    if (made) {
      s.change({ geometry: made.geometry });
      s.setTool('select');
      s.select(made.id);
    }
  };

  const selecting = s.tool === 'select';
  const selectedWall = s.geometry.walls.find((w) => w.id === s.selected);
  const line = scaleLine ?? (s.calibration ? [s.calibration.pointA, s.calibration.pointB] as const : null);
  const showLine = s.tool === 'scale' || !!scaleLine;
  return (
    <div className="relative size-full overflow-hidden bg-board">
      <svg
        ref={svg} role="application" aria-label="Plan editor" data-testid="plan-canvas" className="size-full touch-none select-none"
        style={{ cursor: selecting ? 'grab' : 'crosshair' }}
        onPointerDown={(e) => { if (e.button <= 1) begin(e, { kind: 'pan', at: [e.clientX, e.clientY], view: v }); }}
        onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}
      >
        {view && (
          <g transform={`translate(${v.x} ${v.y}) scale(${v.k})`} data-scale={v.k}>
            <image href={imageUrl} width={s.imageWidth} height={s.imageHeight} opacity={imageOpacity} preserveAspectRatio="none" style={photo ? undefined : { filter: 'invert(1) hue-rotate(180deg)' }} />
            {rooms.map((r, i) => (
              <g key={i} pointerEvents="none">
                <polygon points={r.boundary.map((p) => p.join()).join(' ')} fill="var(--color-trace)" fillOpacity={0.07} />
                <text x={r.center[0]} y={r.center[1]} textAnchor="middle" fontSize={px(13)} fill="var(--color-text)" paintOrder="stroke" stroke="var(--color-board)" strokeWidth={px(4)}>
                  {r.label?.name ?? `Room ${i + 1}`}
                  {k && <tspan x={r.center[0]} dy={px(16)} fill="var(--color-muted)">{showArea(r.netArea * k * k, s.units)}</tspan>}
                </text>
              </g>
            ))}
            {s.geometry.walls.map((w) => (
              <WallShape key={w.id} w={w} selected={s.selected === w.id} bad={badIds.has(w.id)} px={px} interactive={selecting}
                onDown={(e) => { s.select(w.id); begin(e, { kind: 'wall', id: w.id, from: toPlan(e), base: s.geometry }); }} />
            ))}
            {s.geometry.openings.map((o) => {
              const w = s.geometry.walls.find((x) => x.id === o.wallId);
              return w && <OpeningShape key={o.id} o={o} w={w} selected={s.selected === o.id} bad={badIds.has(o.id)} px={px} interactive={selecting}
                onDown={(e) => { s.select(o.id); begin(e, { kind: 'opening', id: o.id }); }} />;
            })}
            {selectedWall && selecting && (['start', 'end'] as const).map((end) => (
              <circle key={end} cx={selectedWall[end][0]} cy={selectedWall[end][1]} r={px(7)} fill="var(--color-board)" stroke="var(--color-trace)" strokeWidth={px(2.5)}
                style={{ cursor: 'move' }} data-testid={`handle-${end}`}
                onPointerDown={(e) => begin(e, { kind: 'end', id: selectedWall.id, end, from: selectedWall[end] })} />
            ))}
            {selectedWall && k && <LengthTag a={selectedWall.start} b={selectedWall.end} text={showLength(wallLength(selectedWall) * k, s.units)} px={px} />}
            {showLine && line && <ScaleLine a={line[0]} b={line[1]} px={px} />}
            {draft && cursor && (s.tool === 'wall'
              ? <>
                <line x1={draft[0]} y1={draft[1]} x2={cursor.point[0]} y2={cursor.point[1]} stroke="var(--color-trace)" strokeWidth={px(3)} pointerEvents="none" />
                {k && <LengthTag a={draft} b={cursor.point} text={showLength(Math.hypot(cursor.point[0] - draft[0], cursor.point[1] - draft[1]) * k, s.units)} px={px} />}
              </>
              : <ScaleLine a={draft} b={cursor.point} px={px} />)}
            {s.tool === 'wall' && cursor && (
              <circle cx={cursor.point[0]} cy={cursor.point[1]} r={px(cursor.kind === 'none' ? 3 : 6)} pointerEvents="none"
                fill={cursor.kind === 'none' ? 'var(--color-trace)' : 'none'} stroke="var(--color-trace)" strokeWidth={px(2)} />
            )}
          </g>
        )}
      </svg>
      <button type="button" onClick={fit} className="absolute bottom-3 left-3 rounded-sm border border-line-strong bg-panel px-3 py-1.5 text-sm text-muted hover:text-text">Fit to view</button>
    </div>
  );
}

/** Scale lines along walls are nearly always meant to be straight. */
function alignTo(a: PlanPoint, p: PlanPoint, tol: number): PlanPoint {
  if (Math.abs(p[0] - a[0]) < tol) return [a[0], p[1]];
  if (Math.abs(p[1] - a[1]) < tol) return [p[0], a[1]];
  return p;
}

function strip(w: PlanWall, d0: number, d1: number, half: number): string {
  const l = wallLength(w) || 1, a = pointAt(w, d0), b = pointAt(w, d1);
  const n = [-(w.end[1] - w.start[1]) / l * half, (w.end[0] - w.start[0]) / l * half] as const;
  return [[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]], [b[0] - n[0], b[1] - n[1]], [a[0] - n[0], a[1] - n[1]]].map((p) => p.join()).join(' ');
}

interface ShapeProps { selected: boolean; bad: boolean; px: (n: number) => number; interactive: boolean; onDown: (e: React.PointerEvent) => void }

function WallShape({ w, selected, bad, px, interactive, onDown }: ShapeProps & { w: PlanWall }) {
  const review = needsReview(w);
  const color = bad ? 'var(--color-bad)' : selected ? 'var(--color-trace)' : review ? 'var(--color-bad)' : 'var(--color-text)';
  const l = wallLength(w);
  return (
    <g data-wall={w.id} pointerEvents={interactive ? 'auto' : 'none'} onPointerDown={onDown} style={{ cursor: 'pointer' }}>
      <polygon points={strip(w, -w.thickness / 2, l + w.thickness / 2, Math.max(w.thickness / 2, px(7)))} fill="transparent" />
      <polygon points={strip(w, 0, l, w.thickness / 2)} fill={color} fillOpacity={selected ? 0.55 : 0.32} stroke={color} strokeWidth={px(1.5)}
        strokeDasharray={review ? `${px(6)} ${px(4)}` : undefined} />
    </g>
  );
}

function OpeningShape({ o, w, selected, bad, px, interactive, onDown }: ShapeProps & { o: PlanOpening; w: PlanWall }) {
  const color = bad ? 'var(--color-bad)' : selected ? 'var(--color-trace)' : COLOR[o.kind];
  const d0 = o.offset - o.width / 2, d1 = o.offset + o.width / 2;
  return (
    <g data-opening={o.id} data-kind={o.kind} pointerEvents={interactive ? 'auto' : 'none'} onPointerDown={onDown} style={{ cursor: 'ew-resize' }}>
      <polygon points={strip(w, d0, d1, Math.max(w.thickness / 2, px(8)))} fill="transparent" />
      <polygon points={strip(w, d0, d1, w.thickness / 2)} fill="var(--color-board)" stroke={color} strokeWidth={px(selected ? 3 : 2)}
        strokeDasharray={needsReview(o) ? `${px(6)} ${px(4)}` : undefined} />
      {o.kind === 'window' && <polygon points={strip(w, d0, d1, px(1))} fill={color} />}
      {o.kind === 'door' && <Swing o={o} w={w} color={color} px={px} />}
    </g>
  );
}

function Swing({ o, w, color, px }: { o: PlanOpening; w: PlanWall; color: string; px: (n: number) => number }) {
  if (!o.hinge || !o.side) return null;
  const l = wallLength(w) || 1;
  const left: PlanPoint = [(w.end[1] - w.start[1]) / l, -(w.end[0] - w.start[0]) / l];
  const sgn = o.side === 'left' ? 1 : -1;
  const leaf = (at: number, r: number, along: number) => {
    const h = pointAt(w, at), tip: PlanPoint = [h[0] + left[0] * sgn * r, h[1] + left[1] * sgn * r], far = pointAt(w, at + along * r);
    const sweep = (along > 0) === (sgn > 0) ? 1 : 0;
    return <path key={at} d={`M${h} L${tip} A${r} ${r} 0 0 ${sweep} ${far}`} fill="none" stroke={color} strokeWidth={px(1.2)} />;
  };
  const a = o.offset - o.width / 2, b = o.offset + o.width / 2;
  if (o.hinge === 'both') return <>{leaf(a, o.width / 2, 1)}{leaf(b, o.width / 2, -1)}</>;
  return o.hinge === 'start' ? leaf(a, o.width, 1) : leaf(b, o.width, -1);
}

function LengthTag({ a, b, text, px }: { a: PlanPoint; b: PlanPoint; text: string; px: (n: number) => number }) {
  return (
    <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - px(14)} textAnchor="middle" fontSize={px(14)} fill="var(--color-pencil)" paintOrder="stroke"
      stroke="var(--color-board)" strokeWidth={px(5)} pointerEvents="none">{text}</text>
  );
}

function ScaleLine({ a, b, px }: { a: PlanPoint; b: PlanPoint; px: (n: number) => number }) {
  return (
    <g stroke="var(--color-pencil)" strokeWidth={px(2)} pointerEvents="none" data-testid="scale-line">
      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
      {[a, b].map((p, i) => <path key={i} d={`M${p[0] - px(7)} ${p[1] + px(7)}l${px(14)} ${-px(14)}`} />)}
    </g>
  );
}
