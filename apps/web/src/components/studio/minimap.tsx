'use client';
import { walk, walkColliders } from '@planform/scene-geometry';
import { useEffect, useMemo, useRef } from 'react';
import { useScene } from '@/lib/scene-store';
import { bounds } from './lights';
import { player } from './walk';

/** Where you are, and a click to go elsewhere. */
export function Minimap() {
  const scene = useScene((s) => s.scene!);
  const b = useMemo(() => bounds(scene), [scene]);
  const me = useRef<SVGGElement>(null), text = useRef<HTMLOutputElement>(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const [x, z] = player.at;
      me.current?.setAttribute('transform', `translate(${x} ${z}) rotate(${(-player.yaw * 180) / Math.PI})`);
      if (text.current) text.current.value = `${x.toFixed(2)}, ${z.toFixed(2)}`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  const pad = 0.8, x0 = b.cx - b.width / 2 - pad, z0 = b.cz - b.depth / 2 - pad, w = b.width + pad * 2, h = b.depth + pad * 2;
  return (
    <div className="absolute right-3 top-3 rounded-md border border-line bg-panel/90 p-2">
      <svg viewBox={`${x0} ${z0} ${w} ${h}`} className="block max-h-44 w-44 cursor-crosshair" role="img" aria-label="Map. Click to go there." data-testid="minimap"
        data-box={[x0, z0, w, h].join()}
        onClick={(e) => {
          const m = e.currentTarget.getScreenCTM();
          if (!m) return;
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
          player.at = walk([p.x, p.y], [0.001, 0], walkColliders(scene));
        }}>
        {scene.rooms.map((r) => <polygon key={r.id} points={r.boundary.map((p) => p.join()).join(' ')} fill="#2b3538" />)}
        {scene.walls.map((l) => <line key={l.id} x1={l.start[0]} y1={l.start[1]} x2={l.end[0]} y2={l.end[1]} stroke="#ebe8df" strokeWidth={l.thickness.value} strokeLinecap="square" />)}
        {scene.openings.filter((o) => o.kind !== 'window').map((o) => {
          const l = scene.walls.find((x) => x.id === o.wallId)!;
          const len = Math.hypot(l.end[0] - l.start[0], l.end[1] - l.start[1]), u = [(l.end[0] - l.start[0]) / len, (l.end[1] - l.start[1]) / len] as const;
          const at = (d: number) => [l.start[0] + u[0] * d, l.start[1] + u[1] * d] as const;
          const p = at(o.offset.value - o.width.value / 2), q = at(o.offset.value + o.width.value / 2);
          return <line key={o.id} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="#2b3538" strokeWidth={l.thickness.value * 1.15} />;
        })}
        <g ref={me}><path d="M0 -0.42L0.28 0.3L0 0.16L-0.28 0.3Z" fill="#e4cb8c" /></g>
      </svg>
      <output ref={text} className="sr-only" data-testid="player" />
    </div>
  );
}
