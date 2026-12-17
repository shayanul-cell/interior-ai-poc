'use client';

import { FABRICS, FLOORS, PAINTS } from '@/lib/catalog';
import type { FloorChoice } from '@/lib/types';

export function FloorSwatches({ value, onPick }: { value?: string; onPick: (f: FloorChoice) => void }) {
  return (
    <div className="swatches">
      {FLOORS.map((f) => (
        <button key={f.name} className={`sw floor-${f.kind}`} style={{ background: f.color }} title={f.name} aria-label={`Floor: ${f.name}`}
          aria-pressed={value === f.name} onClick={() => onPick(f)} />
      ))}
    </div>
  );
}

export function ColorSwatches({ kind, value, fallback, onPick }: { kind: 'paint' | 'fabric'; value?: string; fallback: string; onPick: (c: string) => void }) {
  const list = kind === 'paint' ? PAINTS : FABRICS;
  const what = kind === 'paint' ? 'Wall paint' : 'Colour';
  return (
    <div className="swatches">
      {list.map((c) => (
        <button key={c.name} className="sw" style={{ background: c.color }} title={c.name} aria-label={`${what}: ${c.name}`}
          aria-pressed={value === c.color} onClick={() => onPick(c.color)} />
      ))}
      <label className="sw custom" title="Any colour">
        <input type="color" aria-label={`Custom ${what.toLowerCase()}`} value={value ?? fallback} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  );
}
