'use client';

import { useState, type ReactNode } from 'react';
import { STYLE_NAMES } from '@/lib/styles';
import type { PlanResponse, StyleName, View, ViewOptions } from '@/lib/types';

interface Props {
  plan: PlanResponse | null;
  options: ViewOptions;
  units: string;
  view: View;
  busy: boolean;
  onFile: (f: File) => void;
  onSample: () => void;
  onOptions: (o: ViewOptions) => void;
  onUnits: (u: string) => void;
  onView: (v: View) => void;
  children?: ReactNode;
}

export default function Panel({ plan, options, units, view, busy, onFile, onSample, onOptions, onUnits, onView, children }: Props) {
  const [over, setOver] = useState(false);
  const set = (patch: Partial<ViewOptions>) => onOptions({ ...options, ...patch });
  const rooms = plan ? [...plan.rooms].sort((a, b) => a.name.localeCompare(b.name)) : [];

  return (
    <aside className="panel">
      <section
        className={`drop${over ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
      >
        <p><b>Drop a DXF floor plan here</b><br />or choose a file.</p>
        <div className="row center">
          <label className="btn pri">
            Choose file
            <input type="file" accept=".dxf" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
          </label>
          <button className="btn" onClick={onSample} disabled={busy}>Load sample 2BHK</button>
        </div>
      </section>

      <section>
        <h2>Style</h2>
        <div className="row">
          {STYLE_NAMES.map((s: StyleName) => (
            <button key={s} className="chip" aria-pressed={options.style === s} onClick={() => set({ style: s })}>{s}</button>
          ))}
        </div>
      </section>

      {children}

      <section>
        <h2>View</h2>
        <div className="row">
          <button className="chip" aria-pressed={view.kind === 'overview'} onClick={() => onView({ kind: 'overview' })}>3D overview</button>
          <button className="chip" aria-pressed={view.kind === 'top'} onClick={() => onView({ kind: 'top' })}>Top view</button>
        </div>
        <div className="opts">
          <label>Walls
            <select value={options.walls} onChange={(e) => set({ walls: e.target.value as ViewOptions['walls'] })}>
              <option value="cut">Cutaway</option><option value="full">Full height</option>
            </select>
          </label>
          <label>Furniture
            <select value={options.furniture ? 'on' : 'off'} onChange={(e) => set({ furniture: e.target.value === 'on' })}>
              <option value="on">Show</option><option value="off">Hide</option>
            </select>
          </label>
          <label>Room labels
            <select value={options.labels ? 'on' : 'off'} onChange={(e) => set({ labels: e.target.value === 'on' })}>
              <option value="on">Show</option><option value="off">Hide</option>
            </select>
          </label>
          <label>Drawing units
            <select value={units} onChange={(e) => onUnits(e.target.value)}>
              <option value="auto">Auto-detect</option><option value="mm">mm</option><option value="cm">cm</option>
              <option value="m">m</option><option value="in">inch</option><option value="ft">feet</option>
            </select>
          </label>
        </div>
      </section>

      <section>
        <h2>What the system detected</h2>
        <div className="stats">
          {(['walls', 'doors', 'windows', 'rooms'] as const).map((k) => (
            <div key={k}><b>{plan ? plan.stats[k] : '–'}</b><span>{k === 'walls' ? 'wall runs' : k}</span></div>
          ))}
        </div>
        <p className="meta">
          {plan
            ? `${plan.file} · units ${plan.units.unit} (${plan.units.source}) · drawing ${plan.size[0].toFixed(1)} × ${plan.size[1].toFixed(1)} m · ${plan.stats.ms} ms`
            : 'No plan loaded yet.'}
        </p>
        {plan && plan.warnings.length > 0 && <p className="warn">{plan.warnings.join(' ')}</p>}
      </section>

      <section>
        <h2>Rooms <span className="note">(click to step inside)</span></h2>
        <ul className="rooms">
          {rooms.map((r) => (
            <li key={r.id}>
              <button aria-pressed={view.kind === 'room' && view.roomId === r.id} onClick={() => onView({ kind: 'room', roomId: r.id })}>
                <b>{r.name}</b>
                <small>{r.area.toFixed(1)} m²</small>
                <em>{r.typeGuessed ? 'Type guessed: ' : ''}{r.type} · approx {r.size[0].toFixed(1)} × {r.size[1].toFixed(1)} m</em>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <p className="note">
        PoC limits: the first layout is placed by rules (no AI yet); sizes are measured on a 0.1 m grid.
        Your design is saved in this browser only.
      </p>
    </aside>
  );
}
