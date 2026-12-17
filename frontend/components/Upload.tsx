'use client';

import { useRef, useState } from 'react';
import Icon from './Icons';

const FLOW = [
  ['Plan', 'We read the drawing: rooms, walls, doors, windows, electrical, plumbing, ceiling. You check and correct it.'],
  ['Moodboard', 'Pick a look: colours, materials and furniture style for the home.'],
  ['3D', 'See every room built in 3D with those finishes. Adjust them room by room.'],
  ['Furniture', 'Furnish the rooms automatically, then move, swap or add pieces.'],
];

/** Start screen: drop or choose a DXF floor plan. */
export default function Upload({ error, onFile }: { error: string; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const take = (f?: File | null) => { if (f) onFile(f); };

  return (
    <div className="upload">
      <div
        className={`drop${over ? ' over' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Upload a DXF floor plan"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); take(e.dataTransfer.files[0]); }}
      >
        <span className="drop-ic"><Icon name="open" size={34} /></span>
        <h2>{over ? 'Drop to open the plan' : 'Drag and drop your floor plan here'}</h2>
        <p>or <b className="linkish">choose a file</b> from your computer</p>
        <small>AutoCAD DXF (.dxf), any version. Save a DWG as DXF first. Up to 30 MB.</small>
        <input ref={input} type="file" accept=".dxf" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {error && <p className="up-err" role="alert">{error}</p>}
      <ol className="flow">
        {FLOW.map(([t, d], i) => (
          <li key={t}><span className="n">{i + 1}</span><b>{t}</b><small>{d}</small></li>
        ))}
      </ol>
    </div>
  );
}
