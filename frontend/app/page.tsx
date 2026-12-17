'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AnalysisPanel from '@/components/Analysis';
import Moodboard from '@/components/Moodboard';
import type { ChatMsg } from '@/components/Chat';
import BuildLoader from '@/components/BuildLoader';
import Icon from '@/components/Icons';
import { ItemInspector, RoomInspector } from '@/components/Inspector';
import Sidebar, { Rail, type Tab } from '@/components/Sidebar';
import Viewer3D, { type Viewer3DHandle } from '@/components/Viewer3D';
import { sendChat, uploadPlan } from '@/lib/api';
import Upload from '@/components/Upload';
import { CATALOG, designFromPlan, FLOORS, loadDesign, PAINTS, roomAt, saveDesign } from '@/lib/catalog';
import { emptyReview, loadReview, reviewedPlan, saveReview } from '@/lib/review';
import { clashes } from '@/lib/geom';
import type { Design, PlacedItem, PlanResponse, Review, RoomFinish, StyleName, ViewOptions } from '@/lib/types';
import type { Mode, Tool, ViewerEvents } from '@/lib/viewer';

const HISTORY = 50;
type Step = 'plan' | 'mood' | '3d' | 'furnish';
const STEPS: { id: Step; label: string }[] = [
  { id: 'plan', label: 'Plan' }, { id: 'mood', label: 'Moodboard' }, { id: '3d', label: '3D' }, { id: 'furnish', label: 'Furniture' },
];

export default function Home() {
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [past, setPast] = useState<Design[]>([]);
  const [future, setFuture] = useState<Design[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [roomId, setRoomId] = useState<number | null>(null);
  const [roomCard, setRoomCard] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>('3d');
  const [tool, setTool] = useState<Tool>('select');
  const [tab, setTab] = useState<Tab | null>(null);
  const [clash, setClash] = useState<string[]>([]);
  const [measure, setMeasure] = useState<number | null>(null);
  const [options, setOptions] = useState<ViewOptions>({ style: 'Modern', walls: 'cut', furniture: true, labels: true });
  const [units, setUnits] = useState('auto');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [review, setReview] = useState<Review>(emptyReview());
  const [step, setStep] = useState<Step>('mood');
  const showAnalysis = step === 'plan';
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const viewer = useRef<Viewer3DHandle>(null);
  const lastSource = useRef<File | null>(null);

  const run = useCallback(async (src: File | null, u: string) => {
    if (!src) return;
    if (!/\.dxf$/i.test(src.name)) {
      setStatus(`${src.name} is not a DXF file. Save the drawing as DXF (File → Save As → DXF in AutoCAD) and try again.`);
      return;
    }
    lastSource.current = src;
    setBusy(true);
    setStatus(`Reading ${src.name}`);
    try {
      const p = await uploadPlan(src, u);
      const biggest = [...p.rooms].sort((a, b) => b.area - a.area)[0];
      setPlan(p);
      setDesign(loadDesign(p) ?? designFromPlan(p));
      setPast([]);
      setFuture([]);
      setSelected(null);
      setFocus(null);
      setRoomCard(false);
      setMode('3d');
      setTool('select');
      setRoomId(biggest?.id ?? null);
      setReview(loadReview(p));
      setChat([]);
      // A new upload opens on its analysis; then moodboard, 3D, furniture.
      setStep(p.analysis ? 'plan' : 'mood');
      setTab(null);
      setStatus('');
    } catch (e) {
      setStatus(`Could not read this plan: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }, []);


  // Keep the design in this browser so a refresh doesn't lose it.
  useEffect(() => {
    if (plan && design) saveDesign(plan, design);
  }, [plan, design]);

  useEffect(() => {
    if (plan) saveReview(plan, review);
  }, [plan, review]);
  // The views show the plan as reviewed: doors and windows the user rejected are taken out.
  const rejected = Object.keys(review.marks).filter((k) => review.marks[k].state === 'rejected').sort().join();
  const viewPlan = useMemo(() => (plan ? reviewedPlan(plan, review) : null), [plan, rejected]); // eslint-disable-line react-hooks/exhaustive-deps

  const style: StyleName = design?.style ?? 'Modern';
  const setStyle = (st: StyleName) => { if (design && design.style !== st) commit({ ...design, style: st }); };
  // The 3D step shows the shell with the moodboard's finishes; furniture comes in the next step.
  const viewOptions = useMemo(() => ({ ...options, style, furniture: step === 'furnish' && options.furniture }), [options, style, step]);
  const goStep = (st: Step) => {
    setStep(st);
    setSelected(null);
    setTool('select');
    if (st === 'furnish') { setTab('add'); setOptions((o) => ({ ...o, furniture: true })); }
    else if (st === '3d') setTab((t) => (t === 'chat' ? t : 'finish'));
    else setTab((t) => (t === 'chat' ? t : null));
    if (st === 'plan' || st === 'mood') setMode('3d');
  };

  const commit = (next: Design) => {
    if (design && design !== next) {
      setPast((h) => [...h.slice(-(HISTORY - 1)), design]);
      setFuture([]);
    }
    setDesign(next);
  };
  const undo = () => {
    if (!past.length || !design) return;
    setFuture((f) => [design, ...f].slice(0, HISTORY));
    setDesign(past[past.length - 1]);
    setPast(past.slice(0, -1));
  };
  const redo = () => {
    if (!future.length || !design) return;
    setPast((h) => [...h, design].slice(-HISTORY));
    setDesign(future[0]);
    setFuture(future.slice(1));
  };

  const sel = selected != null ? design?.items.find((i) => i.id === selected) : undefined;
  useEffect(() => {
    if (selected != null && design && !design.items.some((i) => i.id === selected)) setSelected(null);
  }, [design, selected]);
  // Clash list for the inspector (recomputed after edits that come from the panel).
  useEffect(() => {
    setClash(sel && plan && design ? clashes(sel, design.items, plan) : []);
  }, [sel, plan, design]);

  const updateItem = (id: number, patch: Partial<PlacedItem>) => {
    if (!design) return;
    commit({ ...design, items: design.items.map((i) => (i.id === id ? { ...i, ...patch, user: true } : i)) });
  };
  const remove = () => {
    if (!design || selected == null) return;
    commit({ ...design, items: design.items.filter((i) => i.id !== selected) });
    setSelected(null);
  };
  const duplicate = () => {
    if (!design || !sel) return;
    const id = Math.max(0, ...design.items.map((i) => i.id)) + 1;
    commit({ ...design, items: [...design.items, { ...sel, id, cx: sel.cx + 0.4, cy: sel.cy - 0.4, user: true }] });
    setSelected(id);
  };
  const rotate = () => sel && updateItem(sel.id, { rot: (sel.rot + Math.PI / 2) % (2 * Math.PI) });

  const setFinish = (rid: number, patch: Partial<RoomFinish> | null) => {
    if (!design) return;
    const rooms = { ...design.rooms };
    if (patch) {
      const next: RoomFinish = { ...rooms[rid], ...patch };
      for (const k of Object.keys(next) as (keyof RoomFinish)[]) if (next[k] === undefined || next[k] === '') delete next[k];
      if (Object.keys(next).length) rooms[rid] = next;
      else delete rooms[rid];
    } else delete rooms[rid];
    commit({ ...design, rooms });
  };

  const addItem = (index: number, at?: { x: number; y: number; room: number | null }) => {
    if (!design || !plan) return;
    const c = CATALOG[index];
    const rid = at?.room ?? focus ?? roomId ?? plan.rooms[0]?.id;
    const room = plan.rooms.find((r) => r.id === rid);
    if (!c || !room) return;
    const id = Math.max(0, ...design.items.map((i) => i.id)) + 1;
    const [cx, cy] = at ? [Math.round(at.x * 20) / 20, Math.round(at.y * 20) / 20] : room.center;
    commit({ ...design, items: [...design.items, { id, type: c.type, room: room.id, cx, cy, rot: 0, w: c.w, d: c.d, user: true }] });
    setSelected(id);
    setRoomId(room.id);
    if (!options.furniture) setOptions({ ...options, furniture: true });
    setStep('furnish');
  };

  const pickRoom = (id: number | null) => {
    if (id == null) {
      setRoomCard(false);
      return;
    }
    setRoomId(id);
    setRoomCard(true);
    setSelected(null);
  };
  const focusRoom = (id: number | null) => {
    setFocus(id);
    setSelected(null);
    if (id != null) {
      setRoomId(id);
      setRoomCard(true);
    }
  };
  const switchMode = (m: Mode) => {
    if (step === 'plan' || step === 'mood') goStep('3d');
    setMode(m);
    if (m === 'walk') setTool('select');
    setSelected(null);
  };

  // Keyboard shortcuts (not while typing in a field). Latest handlers via ref, so the listener is added once.
  const keys = useRef({ selected, mode, rotate, remove, undo, redo });
  keys.current = { selected, mode, rotate, remove, undo, redo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      const k = keys.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) k.redo();
        else k.undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        k.redo();
        return;
      }
      if (k.mode === 'walk') return;
      if (e.key === 'Escape') {
        setTool('select');
        setSelected(null);
        return;
      }
      if (e.key === 'm' || e.key === 'M') setTool((t) => (t === 'measure' ? 'select' : 'measure'));
      if (k.selected == null) return;
      if (e.key === 'r' || e.key === 'R') k.rotate();
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        k.remove();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const events: ViewerEvents = {
    onSelect: (id) => {
      setSelected(id);
      if (id != null) setRoomCard(false);
      const it = id != null ? design?.items.find((i) => i.id === id) : undefined;
      if (it) setRoomId(it.room);
    },
    onRoomPick: pickRoom,
    onRoomOpen: (id) => focusRoom(id),
    onDesign: (d) => commit(d),
    onMode: (m) => setMode(m),
    onClash: setClash,
    onMeasure: setMeasure,
  };

  const askAssistant = async (text: string) => {
    if (!plan || !design) return;
    setChat((c) => [...c, { role: 'user', text }]);
    setChatBusy(true);
    try {
      const { drawing: _drawing, ...analysis } = plan.analysis ?? ({} as NonNullable<PlanResponse['analysis']>);
      const r = await sendChat({
        message: text, rooms: plan.rooms.map((r) => ({ ...r, camera: undefined, name: design.rooms[r.id]?.name || r.name })),
        design, analysis: plan.analysis ? analysis : null, catalog: CATALOG, floors: FLOORS, paints: PAINTS,
        style, roomId: focus ?? (roomCard ? roomId : null), selected,
      });
      if (r.design) {
        commit(r.style ? { ...r.design, style: r.style as StyleName } : r.design);
        // furniture changes belong to the furniture step; finish changes show in 3D
        if (r.highlight?.item != null) { setStep('furnish'); setOptions((o) => ({ ...o, furniture: true })); }
        else if (step === 'plan' || step === 'mood') setStep('3d');
      }
      if (r.highlight?.item != null && r.design) {
        setSelected(r.highlight.item);
        setRoomCard(false);
      } else if (r.highlight?.room != null) {
        setRoomId(r.highlight.room);
        setRoomCard(true);
        setSelected(null);
      }
      setChat((c) => [...c, { role: 'assistant', text: r.reply, changes: r.design ? r.changes.length : 0 }]);
    } catch (e) {
      setChat((c) => [...c, { role: 'assistant', text: (e as Error).message, error: true }]);
    } finally {
      setChatBusy(false);
    }
  };

  const nameOf = (id: number) => design?.rooms[id]?.name || plan?.rooms.find((r) => r.id === id)?.name || 'Room';
  const room = plan?.rooms.find((r) => r.id === roomId);
  const hint =
    mode === 'walk' ? 'W A S D or arrows to walk · drag to look around · Shift to go faster · Esc to leave'
    : tool === 'measure' ? 'Click two points to measure · click again to start over · M or Esc to stop'
    : mode === '2d' ? 'Click a piece to edit, drag to move · drag empty space to pan · scroll to zoom'
    : 'Click a piece to edit, drag to move · drag empty space to orbit · right-drag to pan · scroll to zoom';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <b>Interior planner</b>
          <small>{plan ? plan.file : 'CAD floor plan to 3D'}</small>
        </div>
        <div className="tb-group">
          <label className="tb-btn" title="Open a DXF floor plan">
            <Icon name="open" size={20} /><span>{plan ? 'New plan' : 'Open DXF'}</span>
            <input type="file" accept=".dxf" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) run(f, units); e.target.value = ''; }} />
          </label>
        </div>
        <nav className="steps" aria-label="Steps">
          {STEPS.map((st, i) => (
            <button key={st.id} aria-current={plan && step === st.id ? 'step' : undefined} onClick={() => goStep(st.id)} disabled={!plan || (st.id === 'plan' && !plan.analysis)}>
              <span className="n">{i + 1}</span>{st.label}{st.id === 'plan' && review.approved && <i className="dot-ok" aria-label="approved" />}
            </button>
          ))}
        </nav>
        <div className="seg" role="radiogroup" aria-label="View mode">
          {([['2d', '2D'], ['3d', '3D'], ['walk', 'Walk']] as [Mode, string][]).map(([m, l]) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => switchMode(m)} disabled={!plan}>
              {m === 'walk' && <Icon name="walk" size={18} />}{l}
            </button>
          ))}
        </div>
        <div className="tb-group">
          <button className="tb-icon" onClick={undo} disabled={!past.length} title="Undo (Ctrl/⌘ Z)" aria-label="Undo"><Icon name="undo" /></button>
          <button className="tb-icon" onClick={redo} disabled={!future.length} title="Redo (Ctrl/⌘ Shift Z)" aria-label="Redo"><Icon name="redo" /></button>
          <button className="tb-icon" aria-pressed={tool === 'measure'} onClick={() => setTool(tool === 'measure' ? 'select' : 'measure')} disabled={mode === 'walk' || !plan} title="Measure (M)" aria-label="Measure"><Icon name="measure" /></button>
          <button className="tb-icon" onClick={() => viewer.current?.resetCamera()} disabled={!plan} title="Fit to screen" aria-label="Fit to screen"><Icon name="fit" /></button>
        </div>
      </header>

      <div className="work">
        {plan && <Rail tab={tab} onTab={setTab} hide={step === 'furnish' ? [] : ['add']} />}
        {plan && <Sidebar
          tab={tab} onTab={setTab} plan={plan} design={design} roomId={roomId} focus={focus} options={viewOptions} units={units}
          onRoom={(id) => pickRoom(id)}
          onFocus={focusRoom}
          onFinish={setFinish}
          onAdd={(i) => addItem(i)}
          onOptions={(o) => { if (o.style !== style) setStyle(o.style); setOptions({ ...o, furniture: step === 'furnish' ? o.furniture : options.furniture }); }}
          onUnits={(u) => { setUnits(u); run(lastSource.current, u); }}
          onReset={() => { if (plan) { commit(designFromPlan(plan)); setSelected(null); } }}
          chat={chat} chatBusy={chatBusy} onChat={askAssistant} onChatClear={() => setChat([])}
        />}
        <section
          className={`view${over ? ' over' : ''}`}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { const f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); setOver(false); run(f, units); } }}
        >
          <Viewer3D
            ref={viewer} plan={viewPlan} design={design} options={viewOptions} mode={mode} tool={tool} focus={focus} roomId={roomCard ? roomId : null} selected={selected}
            events={events}
            onDropItem={(i, x, y) => {
              const at = viewer.current?.planPoint(x, y);
              if (!at || !plan) return;
              addItem(i, { ...at, room: at.room ?? (focus ?? roomAt(plan, at.x, at.y)) });
            }}
          />

          {focus != null && plan && (
            <div className="focusbar" role="status">
              <span>Designing <b>{nameOf(focus)}</b> on its own</span>
              <button className="btn sm" onClick={() => focusRoom(null)}><Icon name="back" size={16} />Whole home</button>
            </div>
          )}
          {measure != null && tool === 'measure' && <div className="readout" role="status">{measure.toFixed(2)} m</div>}

          {plan && design && mode !== 'walk' && (sel ? (
            <ItemInspector
              item={sel} plan={plan} clash={clash}
              onChange={(patch) => updateItem(sel.id, patch)}
              onDuplicate={duplicate} onRemove={remove} onClose={() => setSelected(null)}
            />
          ) : roomCard && room ? (
            <RoomInspector
              room={room} finish={design.rooms[room.id] ?? {}} focused={focus === room.id}
              items={design.items.filter((i) => i.room === room.id).length}
              onRename={(n) => setFinish(room.id, { name: n && n !== room.name ? n : undefined })}
              onFocus={(on) => focusRoom(on ? room.id : null)}
              onFinishes={() => setTab('finish')}
              onClose={() => setRoomCard(false)}
            />
          ) : null)}

          {showAnalysis && plan?.analysis && design && (
            <AnalysisPanel
              plan={plan} design={design} review={review} onReview={setReview}
              onRename={(id, n) => setFinish(id, { name: n && n !== plan.rooms.find((r) => r.id === id)?.name ? n : undefined })}
              onClose={() => goStep('mood')}
              onOpenRoom={(id) => { goStep('3d'); focusRoom(id); }}
            />
          )}
          {step === 'mood' && plan && design && (
            <Moodboard plan={plan} design={design} current={style} onApply={setStyle} onNext={() => goStep('3d')} onBack={() => goStep(plan.analysis ? 'plan' : 'mood')} />
          )}
          {step === '3d' && plan && !busy && (
            <button className="btn pri nextcta" onClick={() => goStep('furnish')}>Next: add furniture →</button>
          )}
          {!plan && !busy && <Upload error={status} onFile={(f) => run(f, units)} />}
          {busy && <BuildLoader title={status} />}
          {plan && !busy && status && <div className="status" role="status">{status}</div>}
          {over && plan && <div className="dropzone">Drop the DXF file to open it</div>}
          {plan && <div className="hint">{hint}</div>}
        </section>
      </div>
    </div>
  );
}
