'use client';

import { useEffect, useMemo, useState } from 'react';
import { CATALOG } from '@/lib/catalog';
import Icon from './Icons';

const GROUPS = ['All', ...new Set(CATALOG.map((c) => c.group))];
export const DRAG_TYPE = 'application/x-interior-item';

/** Picture cards of every piece. Drag one onto the plan, or click to drop it into the current room. */
export default function Catalog({ roomName, onAdd }: { roomName: string | null; onAdd: (index: number) => void }) {
  const [group, setGroup] = useState('All');
  const [q, setQ] = useState('');
  const [pics, setPics] = useState<Record<number, string>>({});

  useEffect(() => {
    // Render thumbnails a few at a time so the panel stays responsive.
    let alive = true;
    import('@/lib/thumbs').then(async ({ thumbnail }) => {
      for (let i = 0; i < CATALOG.length && alive; i++) {
        const c = CATALOG[i];
        const url = thumbnail(c.type, c.w, c.d);
        if (!alive) return;
        setPics((p) => ({ ...p, [i]: url }));
        await new Promise((r) => setTimeout(r, 0));
      }
    });
    return () => { alive = false; };
  }, []);

  const shown = useMemo(
    () => CATALOG.map((c, i) => ({ ...c, i })).filter((c) => (group === 'All' || c.group === group) && c.label.toLowerCase().includes(q.trim().toLowerCase())),
    [group, q],
  );

  return (
    <div className="catalog">
      <label className="search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Search furniture" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search furniture" />
      </label>
      <div className="tabs" role="tablist" aria-label="Furniture groups">
        {GROUPS.map((g) => (
          <button key={g} role="tab" aria-selected={group === g} className="tab" onClick={() => setGroup(g)}>{g}</button>
        ))}
      </div>
      <p className="note">Drag a piece onto the plan, or click to add it to {roomName ?? 'the selected room'}.</p>
      <div className="cards">
        {shown.map((c) => (
          <button
            key={c.i}
            className="card"
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, String(c.i)); e.dataTransfer.effectAllowed = 'copy'; }}
            onClick={() => onAdd(c.i)}
            title={`${c.label} · ${(c.w * 100).toFixed(0)} × ${(c.d * 100).toFixed(0)} cm`}
          >
            {pics[c.i] ? <img src={pics[c.i]} alt="" draggable={false} /> : <span className="ph" />}
            <b>{c.label}</b>
            <small>{(c.w * 100).toFixed(0)} × {(c.d * 100).toFixed(0)} cm</small>
          </button>
        ))}
        {!shown.length && <p className="note">Nothing matches “{q}”.</p>}
      </div>
    </div>
  );
}
