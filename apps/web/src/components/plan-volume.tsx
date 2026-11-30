'use client';
import { SAMPLE_SCENE, type SceneDocument, type Vec2 } from '@planform/scene-schema';
import { useEffect, useMemo, useState } from 'react';

/**
 * Draws a scene document as a plan, a volume, or anything between. Walls are boxes cut at their openings,
 * projected orthographically and painted back to front.
 */
interface Box { a: Vec2; b: Vec2; t: number; y0: number; y1: number; glass: boolean }
const CHUNK = 0.35;

function boxes(s: SceneDocument): Box[] {
  const out: Box[] = [];
  for (const w of s.walls) {
    const len = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]);
    const dir: Vec2 = [(w.end[0] - w.start[0]) / len, (w.end[1] - w.start[1]) / len];
    const at = (d: number): Vec2 => [w.start[0] + dir[0] * d, w.start[1] + dir[1] * d];
    const t = w.thickness.value, H = w.height.value;
    const push = (from: number, to: number, y0: number, y1: number, glass = false) => {
      if (to - from < 1e-6 || y1 - y0 < 1e-6) return;
      // Short pieces keep back-to-front painting correct where walls meet.
      const n = glass ? 1 : Math.max(1, Math.round((to - from) / CHUNK));
      for (let i = 0; i < n; i++) {
        out.push({ a: at(from + ((to - from) * i) / n), b: at(from + ((to - from) * (i + 1)) / n), t: glass ? t * 0.3 : t, y0, y1, glass });
      }
    };
    let x = -t / 2; // run past the corner so joints close
    for (const o of s.openings.filter((p) => p.wallId === w.id).sort((p, q) => p.offset.value - q.offset.value)) {
      const lo = o.offset.value - o.width.value / 2, hi = lo + o.width.value;
      const sill = o.sillHeight.value, head = sill + o.height.value;
      push(x, lo, 0, H);
      push(lo, hi, 0, sill);
      if (o.kind === 'window') push(lo, hi, sill, head, true);
      push(lo, hi, head, H);
      x = hi;
    }
    push(x, len + t / 2, 0, H);
  }
  return out;
}

const ease = (t: number) => t * t * (3 - 2 * t);

export function PlanVolume() {
  const [t, setT] = useState(1);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const start = performance.now() + 500;
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / 1900));
      setT(ease(p));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const parts = useMemo(() => boxes(SAMPLE_SCENE), []);
  const yaw = (-32 * Math.PI * t) / 180;
  const pitch = ((90 - 52 * t) * Math.PI) / 180;
  const cx = 5.2, cz = 3.6, scale = 58 - 4 * t;
  const rot = (x: number, z: number): Vec2 => {
    const dx = x - cx, dz = z - cz;
    return [dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw)];
  };
  const pt = (x: number, y: number, z: number) => {
    const [rx, rz] = rot(x, z);
    // Rounded so the server and the browser print identical attributes.
    return `${(400 + rx * scale).toFixed(1)},${(285 + (rz * Math.sin(pitch) - y * t * Math.cos(pitch)) * scale + 55 * t).toFixed(1)}`;
  };

  const faces = parts
    .map((b) => {
      const mid = rot((b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2);
      return { b, depth: mid[1] };
    })
    .sort((p, q) => p.depth - q.depth || p.b.y0 - q.b.y0)
    .flatMap(({ b }, i) => {
      const len = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]);
      const ux = (b.b[0] - b.a[0]) / len, uz = (b.b[1] - b.a[1]) / len;
      const nx = (-uz * b.t) / 2, nz = (ux * b.t) / 2;
      const c: Vec2[] = [[b.a[0] + nx, b.a[1] + nz], [b.b[0] + nx, b.b[1] + nz], [b.b[0] - nx, b.b[1] - nz], [b.a[0] - nx, b.a[1] - nz]];
      const normals: Vec2[] = [[-uz, ux], [ux, uz], [uz, -ux], [-ux, -uz]];
      const out: React.ReactNode[] = [];
      normals.forEach((n, k) => {
        const rn = [n[0] * Math.cos(yaw) - n[1] * Math.sin(yaw), n[0] * Math.sin(yaw) + n[1] * Math.cos(yaw)] as const;
        if (rn[1] <= 0.01 || t < 0.02) return;
        const p = c[k]!, q = c[(k + 1) % 4]!;
        const shade = Math.round(118 + 62 * Math.abs(rn[0]));
        const fill = b.glass ? 'rgb(147 191 211 / 0.28)' : `rgb(${shade} ${shade - 3} ${shade - 16})`;
        out.push(
          <polygon key={`${i}-${k}`} fill={fill} stroke={b.glass ? 'none' : fill} strokeWidth={0.7}
            points={`${pt(p[0], b.y0, p[1])} ${pt(q[0], b.y0, q[1])} ${pt(q[0], b.y1, q[1])} ${pt(p[0], b.y1, p[1])}`} />,
        );
      });
      const top = b.glass ? 'rgb(147 191 211 / 0.75)' : 'rgb(235 232 223)';
      // In plan, the pieces above and below an opening would cover the glass. Raised, the lintel covers it.
      if (b.glass ? t <= 0.05 : b.y1 - b.y0 > 2 || t > 0.05) {
        out.push(<polygon key={`${i}-t`} fill={top} stroke={top} strokeWidth={0.7} points={c.map((p) => pt(p[0], b.y1, p[1])).join(' ')} />);
      }
      return out;
    });

  const note = Math.max(0, 1 - t * 2.2);
  const dims: [Vec2, Vec2, string][] = [
    [[0, -0.75], [6.2, -0.75], '6.20'], [[6.2, -0.75], [10.4, -0.75], '4.20'],
    [[11.15, 0], [11.15, 4.1], '4.10'], [[11.15, 4.1], [11.15, 7.2], '3.10'],
  ];
  return (
    <figure className="grid gap-4">
      <svg viewBox="0 0 800 580" className="w-full" role="img" aria-label="A sample flat drawn between floor plan and 3D volume">
        {SAMPLE_SCENE.rooms.map((r) => (
          <polygon key={r.id} points={r.boundary.map((p) => pt(p[0], 0, p[1])).join(' ')} fill="#222b2e" stroke="#222b2e" />
        ))}
        <g opacity={note}>
          {SAMPLE_SCENE.rooms.map((r) => {
            const n = r.boundary.length;
            const x = r.name === 'Living' ? 3.1 : r.boundary.reduce((s, p) => s + p[0], 0) / n;
            const z = r.name === 'Living' ? 2.4 : r.boundary.reduce((s, p) => s + p[1], 0) / n;
            const [px, py] = pt(x, 0, z).split(',');
            return <text key={r.id} x={px} y={py} textAnchor="middle" fontSize="16" fill="var(--color-muted)">{r.name}</text>;
          })}
          {dims.map(([a, b, label]) => {
            const [x1, y1] = pt(a[0], 0, a[1]).split(','), [x2, y2] = pt(b[0], 0, b[1]).split(',');
            const vertical = a[0] === b[0];
            const mx = (Number(x1) + Number(x2)) / 2, my = (Number(y1) + Number(y2)) / 2;
            return (
              <g key={label + a[0]} stroke="var(--color-pencil)" strokeWidth="1">
                <line x1={x1} y1={y1} x2={x2} y2={y2} />
                {[[x1, y1], [x2, y2]].map(([x, y]) => <path key={`${x}${y}`} d={`M${Number(x) - 5} ${Number(y) + 5}l10 -10`} />)}
                <text x={mx} y={my} stroke="none" fill="var(--color-pencil)" fontSize="15" textAnchor="middle"
                  transform={vertical ? `rotate(-90 ${mx} ${my}) translate(0 -8)` : 'translate(0 -8)'}>{label}</text>
              </g>
            );
          })}
        </g>
        {faces}
      </svg>
      <figcaption className="mx-auto grid w-full max-w-md gap-2">
        <label className="grid grid-cols-[auto_1fr_auto] items-center gap-4 text-sm text-muted">
          <span>Plan</span>
          <input type="range" min={0} max={1} step={0.01} value={t} onChange={(e) => setT(Number(e.target.value))} aria-label="Raise the plan into a volume" className="accent-trace" />
          <span>Volume</span>
        </label>
        <p className="text-center text-sm text-muted">
          Sample scene: {SAMPLE_SCENE.walls.length} walls, {SAMPLE_SCENE.openings.length} openings, drawn live from measurements.
        </p>
      </figcaption>
    </figure>
  );
}
