'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import BuildLoader from '@/components/BuildLoader';
import DesignPanel from '@/components/DesignPanel';
import Panel from '@/components/Panel';
import Viewer3D, { type Viewer3DHandle } from '@/components/Viewer3D';
import { samplePlan, uploadPlan } from '@/lib/api';
import { CATALOG, designFromPlan, loadDesign, saveDesign } from '@/lib/catalog';
import type { Design, PlacedItem, PlanResponse, RoomFinish, View, ViewOptions } from '@/lib/types';
import type { ViewerEvents } from '@/lib/viewer';

const HISTORY = 50;

export default function Home() {
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [history, setHistory] = useState<Design[]>([]);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [roomId, setRoomId] = useState<number | null>(null);
  const [options, setOptions] = useState<ViewOptions>({ style: 'Modern', walls: 'cut', furniture: true, labels: true });
  const [units, setUnits] = useState('auto');
  const [view, setView] = useState<View>({ kind: 'overview' });
  const [status, setStatus] = useState('Building the sample plan');
  const [busy, setBusy] = useState(true);
  const viewer = useRef<Viewer3DHandle>(null);
  const lastSource = useRef<File | 'sample'>('sample');

  const run = useCallback(async (src: File | 'sample', u: string) => {
    lastSource.current = src;
    setBusy(true);
    setStatus(src === 'sample' ? 'Building the sample plan' : `Building ${src.name}`);
    try {
      const p = src === 'sample' ? await samplePlan(u) : await uploadPlan(src, u);
      const biggest = [...p.rooms].sort((a, b) => b.area - a.area)[0];
      setPlan(p);
      setDesign(loadDesign(p) ?? designFromPlan(p));
      setHistory([]);
      setSelected(null);
      setRoomId(biggest?.id ?? null);
      setView({ kind: 'overview' });
      setStatus('');
    } catch (e) {
      setStatus(`Could not read this plan: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { run('sample', 'auto'); }, [run]);

  // Keep the design in this browser so a refresh doesn't lose it.
  useEffect(() => {
    if (plan && design) saveDesign(plan, design);
  }, [plan, design]);

  const commit = (next: Design) => {
    if (design && design !== next) setHistory((h) => [...h.slice(-(HISTORY - 1)), design]);
    setDesign(next);
  };

  const updateItems = (fn: (items: PlacedItem[]) => PlacedItem[]) => {
    if (design) commit({ ...design, items: fn(design.items) });
  };

  const rotate = () => {
    if (selected != null) updateItems((items) => items.map((i) => (i.id === selected ? { ...i, rot: (i.rot + Math.PI / 2) % (2 * Math.PI), user: true } : i)));
  };
  const remove = () => {
    if (selected == null) return;
    updateItems((items) => items.filter((i) => i.id !== selected));
    setSelected(null);
  };
  const duplicate = () => {
    if (!design || selected == null) return;
    const src = design.items.find((i) => i.id === selected);
    if (!src) return;
    const id = Math.max(0, ...design.items.map((i) => i.id)) + 1;
    commit({ ...design, items: [...design.items, { ...src, id, cx: src.cx + 0.4, cy: src.cy - 0.4, user: true }] });
    setSelected(id);
  };
  const undo = () => {
    if (!history.length) return;
    setDesign(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    setSelected(null);
  };

  const setFinish = (rid: number, patch: Partial<RoomFinish> | null) => {
    if (!design) return;
    const rooms = { ...design.rooms };
    if (patch) rooms[rid] = { ...rooms[rid], ...patch };
    else delete rooms[rid];
    commit({ ...design, rooms });
  };

  const addItem = (index: number, rid: number) => {
    if (!design || !plan) return;
    const c = CATALOG[index], room = plan.rooms.find((r) => r.id === rid);
    if (!c || !room) return;
    const id = Math.max(0, ...design.items.map((i) => i.id)) + 1;
    commit({ ...design, items: [...design.items, { id, type: c.type, room: rid, cx: room.center[0], cy: room.center[1], rot: 0, w: c.w, d: c.d, user: true }] });
    setEditing(true);
    setSelected(id);
    if (!options.furniture) setOptions({ ...options, furniture: true });
  };

  // Keyboard shortcuts (not while typing in a field). Latest handlers via ref, so the listener is added once.
  const keys = useRef({ editing, selected, rotate, remove, undo });
  keys.current = { editing, selected, rotate, remove, undo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      const k = keys.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        k.undo();
        return;
      }
      if (!k.editing || k.selected == null) return;
      if (e.key === 'r' || e.key === 'R') k.rotate();
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        k.remove();
      } else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const events: ViewerEvents = {
    onSelect: (id) => {
      setSelected(id);
      const it = id != null ? design?.items.find((i) => i.id === id) : undefined;
      if (it) setRoomId(it.room);
    },
    onRoomPick: (id) => setRoomId(id),
    onDesign: (d) => commit(d),
  };

  const goto = (v: View) => {
    setView(v);
    viewer.current?.setView(v);
  };

  return (
    <>
      <header className="band">
        <h1>CAD floor plan to 3D interior</h1>
        <p>Upload a floor plan, then plan the interior: move furniture, add pieces, choose floors, paint and fabrics.</p>
      </header>
      <main className="layout">
        <Panel
          plan={plan} options={options} units={units} view={view} busy={busy}
          onFile={(f) => run(f, units)}
          onSample={() => run('sample', units)}
          onOptions={setOptions}
          onUnits={(u) => { setUnits(u); run(lastSource.current, u); }}
          onView={goto}
        >
          {plan && design && (
            <DesignPanel
              plan={plan} design={design} editing={editing} selected={selected} roomId={roomId} canUndo={history.length > 0}
              onEditing={(on) => { setEditing(on); if (!on) setSelected(null); }}
              onRoom={setRoomId}
              onFinish={setFinish}
              onAdd={addItem}
              onRotate={rotate}
              onDuplicate={duplicate}
              onRemove={remove}
              onDeselect={() => setSelected(null)}
              onUndo={undo}
              onReset={() => { commit(designFromPlan(plan)); setSelected(null); }}
            />
          )}
        </Panel>
        <section className="view">
          <Viewer3D ref={viewer} plan={plan} design={design} options={options} editing={editing} selected={selected} events={events} />
          {busy && <BuildLoader title={status} />}
          {!busy && status && <div className="status" role="status">{status}</div>}
          <div className="hint">{editing ? 'Editing: click a piece and drag to move · drag empty space to orbit' : 'Drag to orbit · scroll to zoom · right-drag to pan'}</div>
        </section>
      </main>
    </>
  );
}
