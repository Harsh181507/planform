'use client';
import type { PlanPhoto, PlanPoint, PlanSettings, RoomLabel } from '@planform/contracts';
import { ROOM_CATEGORIES } from '@planform/contracts';
import { draftScale, insidePolygon, needsReview, removeElement, setWallLength, updateOpening, updateWall, wallLength, type PlanIssue, type PlanRoom } from '@planform/plan-geometry';
import { useState } from 'react';
import { parseLength, showArea, showLength } from '@/lib/measure';
import { usePlan } from '@/lib/plan-store';
import { Button } from '../ui/button';
import { LengthField } from './length-field';

const KIND = { door: 'Door', window: 'Window', void: 'Open passage' } as const;

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-b border-line p-4">
      <div className="flex items-center justify-between gap-3"><h2 className="text-base">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}

export function PlanPanel({ photo, rooms, issues, warnings, scaleLine, setScaleLine }: {
  photo: PlanPhoto | null; rooms: PlanRoom[]; issues: PlanIssue[]; warnings: { code: string; message: string }[];
  scaleLine: [PlanPoint, PlanPoint] | null; setScaleLine: (l: [PlanPoint, PlanPoint] | null) => void;
}) {
  const units = usePlan((s) => s.units), setUnits = usePlan((s) => s.setUnits);
  return (
    <div className="h-full overflow-y-auto">
      <Section title="Scale" aside={
        <select aria-label="Units" value={units} onChange={(e) => setUnits(e.target.value as 'm' | 'ft')} className="h-8 rounded-sm border border-line-strong bg-board px-2 text-sm">
          <option value="m">Meters</option><option value="ft">Feet and inches</option>
        </select>
      }>
        <Scale photo={photo} line={scaleLine} setLine={setScaleLine} />
      </Section>
      <Selection />
      {photo && <Seen photo={photo} />}
      <Review issues={issues} warnings={warnings} />
      <Rooms rooms={rooms} />
      <Heights photo={photo} />
    </div>
  );
}

function Scale({ photo, line, setLine }: { photo: PlanPhoto | null; line: [PlanPoint, PlanPoint] | null; setLine: (l: [PlanPoint, PlanPoint] | null) => void }) {
  const { calibration, change, setTool, units, tool } = usePlan();
  const [text, setText] = useState(''), [bad, setBad] = useState(false);
  if (line) {
    return (
      <form className="grid gap-2" onSubmit={(e) => {
        e.preventDefault();
        const m = parseLength(text, units);
        if (m === null || m < 0.05 || m > 1000) return setBad(true);
        change({ calibration: { pointA: line[0], pointB: line[1], distanceMeters: m, source: 'user' } });
        setLine(null);
        setText('');
        setTool('select');
      }}>
        <label className="grid gap-1.5 text-sm">
          Real distance between the two points
          <input autoFocus value={text} placeholder={units === 'm' ? '4.20 m' : '13\' 9"'} onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => { setText(e.target.value); setBad(false); }} aria-invalid={bad} className="h-9 rounded-sm border border-line-strong bg-board px-2 aria-invalid:border-bad" />
        </label>
        {bad && <p role="alert" className="text-sm text-bad">Enter a length such as 3.42 m or 11&apos; 3&quot;</p>}
        <div className="flex gap-2"><Button type="submit" size="sm">Set scale</Button><Button size="sm" variant="ghost" onClick={() => setLine(null)}>Cancel</Button></div>
      </form>
    );
  }
  return (
    <div className="grid gap-2 text-sm">
      {calibration ? (
        <p className="text-muted">
          {calibration.source === 'file-units' ? 'From the units written in the DXF file. Check one distance you know.' : `Set by you: ${showLength(calibration.distanceMeters, units)} between two points.`}
        </p>
      ) : photo ? (
        <p className="text-muted">{photo.scaleSource === 'metric-model' ? 'Estimated from the photos by a model. It can be a quarter out, or more.' : 'Assumes the camera was held 1.5 m above the floor.'} Mark a wall whose length you measured.</p>
      ) : <p className="text-muted">Nothing is measured yet. Mark two points whose distance you know, ideally the longest written dimension.</p>}
      {tool === 'scale' ? <p className="text-trace">Click both ends of a distance you know.</p>
        : <Button size="sm" variant={calibration ? 'outline' : 'primary'} className="justify-self-start" onClick={() => setTool('scale')}>{calibration ? 'Change scale' : 'Set scale'}</Button>}
    </div>
  );
}

function Seen({ photo }: { photo: PlanPhoto }) {
  const st = photo.stats;
  const names = new Map<string, number>();
  for (const o of photo.objects) names.set(o.label, (names.get(o.label) ?? 0) + 1);
  return (
    <Section title="In the photos">
      <p className="text-sm text-muted">
        {st.images === 1 ? 'One photo.' : `${st.registered} of ${st.images} photos joined, matching to ${st.reprojectionErrorPx?.toFixed(1)} px.`} {Math.round(st.planarity * 100)}% of the surfaces fit the room.
      </p>
      <p className="text-sm text-muted">{names.size ? `Furniture: ${[...names].map(([n, c]) => (c > 1 ? `${c} × ${n}` : n)).join(', ')}. It is placed when you build, and can be changed in the 3D editor.` : 'No furniture was recognised.'}</p>
    </Section>
  );
}

function Selection() {
  const { selected, geometry, calibration, pixelsPerMeter, change } = usePlan();
  const wall = geometry.walls.find((w) => w.id === selected), opening = geometry.openings.find((o) => o.id === selected);
  if (!wall && !opening) return null;
  const k = draftScale(calibration, pixelsPerMeter);
  const e = (wall ?? opening)!;
  const confirm = () => change({ geometry: wall ? updateWall(geometry, wall.id, { confirmed: true }) : updateOpening(geometry, opening!.id, { confirmed: true }) });
  return (
    <Section title={wall ? 'Wall' : KIND[opening!.kind]} aside={<span className="text-sm text-muted">{e.origin === 'user' ? 'Drawn by you' : e.confirmed ? 'Checked' : `${Math.round(e.confidence * 100)}% sure`}</span>}>
      {wall && k && <>
        <LengthField label="Length" meters={wallLength(wall) * k} onCommit={(m) => change({ geometry: setWallLength(geometry, wall.id, m / k) })} />
        <LengthField label="Thickness" meters={wall.thickness * k} max={3} onCommit={(m) => change({ geometry: updateWall(geometry, wall.id, { thickness: m / k }) })} />
      </>}
      {opening && <>
        <label className="grid grid-cols-[1fr_7.5rem] items-center gap-3 text-sm">Type
          <select value={opening.kind} className="h-8 rounded-sm border border-line-strong bg-board px-2" onChange={(ev) => change({ geometry: updateOpening(geometry, opening.id, { kind: ev.target.value as keyof typeof KIND }) })}>
            {Object.entries(KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {k && <LengthField label="Width" meters={opening.width * k} onCommit={(m) => change({ geometry: updateOpening(geometry, opening.id, { width: m / k }) })} />}
      </>}
      {!k && <p className="text-sm text-muted">Set the scale to see and edit sizes.</p>}
      <div className="flex gap-2">
        {needsReview(e) && <Button size="sm" variant="outline" onClick={confirm}>Looks right</Button>}
        <Button size="sm" variant="danger" onClick={() => change({ geometry: removeElement(geometry, e.id) })}>Delete</Button>
      </div>
    </Section>
  );
}

function Review({ issues, warnings }: { issues: PlanIssue[]; warnings: { code: string; message: string }[] }) {
  const { geometry, select, setTool } = usePlan();
  const unsure = [...geometry.walls.map((w) => ({ e: w, label: 'Wall' })), ...geometry.openings.map((o) => ({ e: o, label: KIND[o.kind] }))].filter((x) => needsReview(x.e));
  if (!issues.length && !unsure.length && !warnings.length) return null;
  const go = (id: string) => { setTool('select'); select(id); };
  return (
    <Section title="To check" aside={<span className="text-sm text-muted">{issues.length + unsure.length || ''}</span>}>
      {warnings.map((w) => <p key={w.code} className="text-sm text-muted">{w.message}</p>)}
      <ul className="grid gap-1 text-sm">
        {issues.map((i, n) => (
          <li key={n}>{i.elementId ? <button type="button" onClick={() => go(i.elementId!)} className="text-left text-bad underline underline-offset-4">{i.message}</button> : <span className="text-bad">{i.message}</span>}</li>
        ))}
        {unsure.slice(0, 30).map(({ e, label }) => (
          <li key={e.id}><button type="button" onClick={() => go(e.id)} className="text-left underline decoration-line-strong underline-offset-4 hover:decoration-text">{label}, {Math.round(e.confidence * 100)}% sure</button></li>
        ))}
      </ul>
    </Section>
  );
}

function Rooms({ rooms }: { rooms: PlanRoom[] }) {
  const { calibration, pixelsPerMeter, units, labels, change } = usePlan();
  const k = draftScale(calibration, pixelsPerMeter);
  const put = (r: PlanRoom, patch: Partial<RoomLabel>, i: number) => {
    const rest = labels.filter((l) => !insidePolygon(l.point, r.boundary));
    const name = (patch.name ?? r.label?.name ?? `Room ${i + 1}`).trim();
    if (name) change({ labels: [...rest, { point: r.label?.point ?? r.center, category: r.label?.category ?? 'unknown', ...patch, name }] });
  };
  return (
    <Section title="Rooms" aside={<span className="text-sm text-muted">{rooms.length}</span>}>
      {rooms.length === 0 ? <p className="text-sm text-muted">No closed rooms. Walls must meet all the way around.</p> : (
        <ul className="grid gap-2">
          {rooms.map((r, i) => (
            <li key={`${r.wallIds.join()}${i}`} className="grid grid-cols-[minmax(0,1fr)_6.5rem_4.5rem] items-center gap-2 text-sm">
              <input aria-label={`Name of room ${i + 1}`} defaultValue={r.label?.name ?? `Room ${i + 1}`} key={r.label?.name ?? i} maxLength={60} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }}
                onBlur={(e) => e.target.value !== (r.label?.name ?? `Room ${i + 1}`) && put(r, { name: e.target.value }, i)} className="h-8 rounded-sm border border-line-strong bg-board px-2" />
              <select aria-label={`Kind of room ${i + 1}`} value={r.label?.category ?? 'unknown'} onChange={(e) => put(r, { category: e.target.value as RoomLabel['category'] }, i)} className="h-8 rounded-sm border border-line-strong bg-board px-1 capitalize">
                {ROOM_CATEGORIES.map((c) => <option key={c} value={c}>{c === 'unknown' ? 'Not set' : c}</option>)}
              </select>
              <span className="text-right tabular-nums text-muted">{k ? showArea(r.netArea * k * k, units) : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Heights({ photo }: { photo: PlanPhoto | null }) {
  const { settings, change, calibration, pixelsPerMeter } = usePlan();
  const k = draftScale(calibration, pixelsPerMeter);
  const seen = photo?.wallHeight && k && settings.wallHeight.source === 'default' ? photo.wallHeight * k : null;
  const row = (key: keyof PlanSettings, label: string, min: number, max: number) => (
    <LengthField label={label} note={key === 'wallHeight' && seen ? 'From the photos' : settings[key].source === 'default' ? 'Assumed' : 'Set by you'} meters={key === 'wallHeight' && seen ? seen : settings[key].value} min={min} max={max}
      onCommit={(m) => change({ settings: { ...settings, [key]: { value: m, source: 'user' } } })} />
  );
  return (
    <Section title="Heights">
      <p className="text-sm text-muted">{photo ? 'Doors and windows keep the heights seen in the photos. These are used for the rest.' : 'A plan does not show heights.'} Assumed values stay marked as estimates in the 3D model.</p>
      {row('wallHeight', 'Walls', 1.5, 20)}
      {row('doorHeight', 'Doors and passages', 1, 20)}
      {row('windowSill', 'Window sill', 0.01, 10)}
      {row('windowHeight', 'Windows', 0.1, 20)}
    </Section>
  );
}
