'use client';

import { STYLE_NAMES } from '@/lib/styles';
import type { Design, PlanResponse, RoomFinish, StyleName, ViewOptions } from '@/lib/types';
import Catalog from './Catalog';
import Chat, { type ChatMsg } from './Chat';
import Icon from './Icons';
import { ColorSwatches, FloorSwatches } from './Swatches';

export type Tab = 'chat' | 'rooms' | 'add' | 'finish' | 'view' | 'info';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'chat', label: 'Assistant', icon: 'chat' },
  { id: 'rooms', label: 'Rooms', icon: 'rooms' },
  { id: 'add', label: 'Furniture', icon: 'add' },
  { id: 'finish', label: 'Finishes', icon: 'paint' },
  { id: 'view', label: 'Display', icon: 'view' },
  { id: 'info', label: 'Plan info', icon: 'info' },
];

interface Props {
  tab: Tab | null;
  onTab: (t: Tab | null) => void;
  plan: PlanResponse | null;
  design: Design | null;
  roomId: number | null;
  focus: number | null;
  options: ViewOptions;
  units: string;
  onRoom: (id: number) => void;
  onFocus: (id: number | null) => void;
  onFinish: (roomId: number, patch: Partial<RoomFinish> | null) => void;
  onAdd: (catalogIndex: number) => void;
  onOptions: (o: ViewOptions) => void;
  onUnits: (u: string) => void;
  onReset: () => void;
  chat: ChatMsg[];
  chatBusy: boolean;
  onChat: (text: string) => void;
  onChatClear: () => void;
}

export function Rail({ tab, onTab, hide = [] }: { tab: Tab | null; onTab: (t: Tab | null) => void; hide?: Tab[] }) {
  return (
    <nav className="rail" aria-label="Tools">
      {TABS.filter((t) => !hide.includes(t.id)).map((t) => (
        <button key={t.id} aria-pressed={tab === t.id} onClick={() => onTab(tab === t.id ? null : t.id)} title={t.label}>
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

export default function Sidebar(p: Props) {
  const { plan, design, tab, roomId } = p;
  if (!tab || !plan || !design) return null;
  const nameOf = (id: number) => design.rooms[id]?.name || plan.rooms.find((r) => r.id === id)?.name || 'Room';
  const room = plan.rooms.find((r) => r.id === roomId) ?? null;
  const fin: RoomFinish = (roomId != null && design.rooms[roomId]) || {};
  const set = (patch: Partial<RoomFinish>) => roomId != null && p.onFinish(roomId, patch);
  const opt = (patch: Partial<ViewOptions>) => p.onOptions({ ...p.options, ...patch });
  const title = TABS.find((t) => t.id === tab)!.label;

  return (
    <aside className="drawer" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="icon-btn" onClick={() => p.onTab(null)} aria-label="Close panel"><Icon name="close" size={18} /></button>
      </header>

      {tab === 'chat' && <Chat messages={p.chat} busy={p.chatBusy} onSend={p.onChat} onClear={p.onChatClear} />}

      {tab === 'rooms' && (
        <>
          <p className="note">Pick a room to edit it, or open it on its own to design it without the rest of the home around it.</p>
          <ul className="rooms">
            {[...plan.rooms].sort((a, b) => b.area - a.area).map((r) => {
              const n = design.items.filter((i) => i.room === r.id).length;
              return (
                <li key={r.id} className={roomId === r.id ? 'on' : ''}>
                  <button className="pick" onClick={() => p.onRoom(r.id)} aria-pressed={roomId === r.id}>
                    <b>{nameOf(r.id)}</b>
                    <small>{r.area.toFixed(1)} m² · {r.size[0].toFixed(1)} × {r.size[1].toFixed(1)} m · {n} pieces</small>
                  </button>
                  <button className="icon-btn" aria-label={`Design ${nameOf(r.id)} alone`} title="Design this room alone"
                    aria-pressed={p.focus === r.id} onClick={() => p.onFocus(p.focus === r.id ? null : r.id)}>
                    <Icon name="focus" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {tab === 'add' && <Catalog roomName={room ? nameOf(room.id) : null} onAdd={p.onAdd} />}

      {tab === 'finish' && (
        <>
          <label className="field">Room
            <select value={roomId ?? ''} onChange={(e) => p.onRoom(Number(e.target.value))}>
              {[...plan.rooms].sort((a, b) => b.area - a.area).map((r) => <option key={r.id} value={r.id}>{nameOf(r.id)} · {r.area.toFixed(1)} m²</option>)}
            </select>
          </label>
          {room && (
            <>
              <h3>Floor</h3>
              <FloorSwatches value={fin.floor?.name} onPick={(f) => set({ floor: f })} />
              <h3>Wall paint</h3>
              <ColorSwatches kind="paint" value={fin.wall} fallback="#f1f0ec" onPick={(c) => set({ wall: c })} />
              <h3>Upholstery <span className="note">(sofas, beds, chairs in this room)</span></h3>
              <ColorSwatches kind="fabric" value={fin.fabric} fallback="#50555e" onPick={(c) => set({ fabric: c })} />
              {(fin.floor || fin.wall || fin.fabric) && (
                <button className="link" onClick={() => p.onFinish(room.id, fin.name ? { floor: undefined, wall: undefined, fabric: undefined } : null)}>
                  Use style defaults for {nameOf(room.id)}
                </button>
              )}
            </>
          )}
          <h3>Style for the whole home</h3>
          <div className="row">
            {STYLE_NAMES.map((s: StyleName) => (
              <button key={s} className="chip" aria-pressed={p.options.style === s} onClick={() => opt({ style: s })}>{s}</button>
            ))}
          </div>
        </>
      )}

      {tab === 'view' && (
        <div className="opts">
          <label>Walls in 3D
            <select value={p.options.walls} onChange={(e) => opt({ walls: e.target.value as ViewOptions['walls'] })}>
              <option value="cut">Cutaway</option><option value="full">Full height</option>
            </select>
          </label>
          <label>Furniture
            <select value={p.options.furniture ? 'on' : 'off'} onChange={(e) => opt({ furniture: e.target.value === 'on' })}>
              <option value="on">Show</option><option value="off">Hide</option>
            </select>
          </label>
          <label>Room labels
            <select value={p.options.labels ? 'on' : 'off'} onChange={(e) => opt({ labels: e.target.value === 'on' })}>
              <option value="on">Show</option><option value="off">Hide</option>
            </select>
          </label>
          <label>Drawing units
            <select value={p.units} onChange={(e) => p.onUnits(e.target.value)}>
              <option value="auto">Auto-detect</option><option value="mm">mm</option><option value="cm">cm</option>
              <option value="m">m</option><option value="in">inch</option><option value="ft">feet</option>
            </select>
          </label>
        </div>
      )}

      {tab === 'info' && (
        <>
          <div className="stats">
            {(['walls', 'doors', 'windows', 'rooms'] as const).map((k) => (
              <div key={k}><b>{plan.stats[k]}</b><span>{k === 'walls' ? 'wall runs' : k}</span></div>
            ))}
          </div>
          <p className="meta">{plan.file} · units {plan.units.unit} ({plan.units.source}) · drawing {plan.size[0].toFixed(1)} × {plan.size[1].toFixed(1)} m · {plan.stats.ms} ms</p>
          {plan.warnings.length > 0 && <p className="warn">{plan.warnings.join(' ')}</p>}
          <button className="btn sm danger" onClick={() => { if (confirm('Go back to the automatic layout and default finishes? Your changes to this plan will be lost.')) p.onReset(); }}>
            Reset design to automatic layout
          </button>
          <p className="note">The first layout is placed by rules (no AI yet); sizes are measured on a 0.1 m grid. Your design is saved in this browser only.</p>
        </>
      )}
    </aside>
  );
}
