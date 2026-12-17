'use client';

import { useState } from 'react';
import { CATALOG, FABRICS, FLOORS, ITEM_NAMES, PAINTS } from '@/lib/catalog';
import type { Design, FloorChoice, PlanResponse, RoomFinish } from '@/lib/types';

interface Props {
  plan: PlanResponse;
  design: Design;
  editing: boolean;
  selected: number | null;
  roomId: number | null;
  canUndo: boolean;
  onEditing: (on: boolean) => void;
  onRoom: (id: number) => void;
  onFinish: (roomId: number, patch: Partial<RoomFinish> | null) => void;
  onAdd: (catalogIndex: number, roomId: number) => void;
  onRotate: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onDeselect: () => void;
  onUndo: () => void;
  onReset: () => void;
}

const GROUPS = [...new Set(CATALOG.map((c) => c.group))];

export default function DesignPanel(p: Props) {
  const { plan, design, roomId } = p;
  const [pick, setPick] = useState(0);
  const rooms = [...plan.rooms].sort((a, b) => a.name.localeCompare(b.name));
  const room = plan.rooms.find((r) => r.id === roomId) ?? null;
  const fin: RoomFinish = (roomId != null && design.rooms[roomId]) || {};
  const sel = p.selected != null ? design.items.find((i) => i.id === p.selected) : undefined;
  const selRoom = sel ? plan.rooms.find((r) => r.id === sel.room) : undefined;
  const set = (patch: Partial<RoomFinish>) => roomId != null && p.onFinish(roomId, patch);

  return (
    <section className="design">
      <h2>Plan your interior</h2>
      <div className="row">
        <button className="chip" aria-pressed={p.editing} onClick={() => p.onEditing(!p.editing)}>
          {p.editing ? 'Editing furniture' : 'Edit furniture'}
        </button>
        <button className="chip" onClick={p.onUndo} disabled={!p.canUndo}>Undo</button>
        <button className="chip" onClick={() => { if (confirm('Go back to the automatic layout and default finishes? Your changes to this plan will be lost.')) p.onReset(); }}>
          Reset
        </button>
      </div>
      {p.editing && !sel && (
        <p className="note">Click a piece to select it, then drag it to move. Click an empty floor to pick that room.</p>
      )}

      {sel && (
        <div className="sel" aria-live="polite">
          <div>
            <b>{ITEM_NAMES[sel.type] ?? sel.type}</b>
            <small>{sel.w.toFixed(2)} × {sel.d.toFixed(2)} m{selRoom ? ` · ${selRoom.name}` : ''}</small>
          </div>
          <div className="row">
            <button className="btn sm" onClick={p.onRotate} title="Rotate 90° (R)">Rotate</button>
            <button className="btn sm" onClick={p.onDuplicate}>Duplicate</button>
            <button className="btn sm danger" onClick={p.onRemove} title="Remove (Delete)">Remove</button>
            <button className="btn sm" onClick={p.onDeselect} aria-label="Done">Done</button>
          </div>
          <p className="note">Drag to move · R rotates · Delete removes · Ctrl/⌘ Z undoes</p>
        </div>
      )}

      <label className="field">Room
        <select value={roomId ?? ''} onChange={(e) => p.onRoom(Number(e.target.value))}>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.area.toFixed(1)} m²</option>)}
        </select>
      </label>

      {room && (
        <>
          <h3>Floor</h3>
          <div className="swatches">
            {FLOORS.map((f: FloorChoice) => (
              <button key={f.name} className={`sw floor-${f.kind}`} style={{ background: f.color }} title={f.name} aria-label={`Floor: ${f.name}`}
                aria-pressed={fin.floor?.name === f.name} onClick={() => set({ floor: f })} />
            ))}
          </div>

          <h3>Wall paint</h3>
          <div className="swatches">
            {PAINTS.map((c) => (
              <button key={c.name} className="sw" style={{ background: c.color }} title={c.name} aria-label={`Wall paint: ${c.name}`}
                aria-pressed={fin.wall === c.color} onClick={() => set({ wall: c.color })} />
            ))}
            <label className="sw custom" title="Any colour">
              <input type="color" aria-label="Custom wall colour" value={fin.wall ?? '#f1f0ec'} onChange={(e) => set({ wall: e.target.value })} />
            </label>
          </div>

          <h3>Upholstery <span className="note">(sofas, beds, chairs)</span></h3>
          <div className="swatches">
            {FABRICS.map((c) => (
              <button key={c.name} className="sw" style={{ background: c.color }} title={c.name} aria-label={`Upholstery: ${c.name}`}
                aria-pressed={fin.fabric === c.color} onClick={() => set({ fabric: c.color })} />
            ))}
            <label className="sw custom" title="Any colour">
              <input type="color" aria-label="Custom upholstery colour" value={fin.fabric ?? '#50555e'} onChange={(e) => set({ fabric: e.target.value })} />
            </label>
          </div>
          {(fin.floor || fin.wall || fin.fabric) && (
            <button className="link" onClick={() => roomId != null && p.onFinish(roomId, null)}>Use style defaults for {room.name}</button>
          )}

          <h3>Add furniture</h3>
          <div className="add">
            <select value={pick} onChange={(e) => setPick(Number(e.target.value))} aria-label="Furniture to add">
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {CATALOG.map((c, i) => (c.group === g ? <option key={i} value={i}>{c.label}</option> : null))}
                </optgroup>
              ))}
            </select>
            <button className="btn pri sm" onClick={() => roomId != null && p.onAdd(pick, roomId)}>Add to {room.name}</button>
          </div>
        </>
      )}
    </section>
  );
}
