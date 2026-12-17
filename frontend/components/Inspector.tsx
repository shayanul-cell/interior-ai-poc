'use client';

import { ITEM_NAMES } from '@/lib/catalog';
import type { PlacedItem, PlanResponse, Room, RoomFinish } from '@/lib/types';
import Icon from './Icons';
import { ColorSwatches } from './Swatches';

interface ItemProps {
  item: PlacedItem;
  plan: PlanResponse;
  clash: string[];
  onChange: (patch: Partial<PlacedItem>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onClose: () => void;
}

const deg = (r: number) => ((Math.round((r * 180) / Math.PI) % 360) + 360) % 360;

/** Properties of the selected piece: size, rotation, colour, clash warning. */
export function ItemInspector({ item, plan, clash, onChange, onDuplicate, onRemove, onClose }: ItemProps) {
  const room = plan.rooms.find((r) => r.id === item.room);
  const cm = (k: 'w' | 'd', v: string) => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 20 && n <= 600) onChange({ [k]: Math.round(n) / 100 });
  };
  return (
    <div className="inspector" role="dialog" aria-label={`${ITEM_NAMES[item.type] ?? item.type} properties`}>
      <header>
        <div>
          <b>{ITEM_NAMES[item.type] ?? item.type}</b>
          <small>{room?.name ?? 'Outside rooms'}</small>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
      </header>
      {clash.length > 0 && <p className="clash" role="status">Overlaps {clash.join(', ')}</p>}
      <div className="grid3">
        <label className="num">Width, cm
          <input type="number" min={20} max={600} step={5} key={`w${item.id}${item.w}`} defaultValue={Math.round(item.w * 100)} onBlur={(e) => cm('w', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && cm('w', e.currentTarget.value)} />
        </label>
        <label className="num">Depth, cm
          <input type="number" min={20} max={600} step={5} key={`d${item.id}${item.d}`} defaultValue={Math.round(item.d * 100)} onBlur={(e) => cm('d', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && cm('d', e.currentTarget.value)} />
        </label>
        <label className="num">Rotation
          <select value={deg(item.rot) % 90 === 0 ? deg(item.rot) : ''} onChange={(e) => onChange({ rot: (Number(e.target.value) * Math.PI) / 180 })}>
            {deg(item.rot) % 90 !== 0 && <option value="">{deg(item.rot)}°</option>}
            {[0, 90, 180, 270].map((a) => <option key={a} value={a}>{a}°</option>)}
          </select>
        </label>
      </div>
      <label className="range">Fine rotation <span>{deg(item.rot)}°</span>
        <input type="range" min={0} max={359} step={5} value={deg(item.rot)} onChange={(e) => onChange({ rot: (Number(e.target.value) * Math.PI) / 180 })} />
      </label>
      <div>
        <h3>Colour</h3>
        <ColorSwatches kind="fabric" value={item.color} fallback="#50555e" onPick={(c) => onChange({ color: c })} />
        {item.color && <button className="link" onClick={() => onChange({ color: undefined })}>Use room colour</button>}
      </div>
      <div className="row">
        <button className="btn sm" onClick={() => onChange({ rot: item.rot + Math.PI / 2 })} title="Rotate 90° (R)"><Icon name="rotate" size={16} />Rotate</button>
        <button className="btn sm" onClick={onDuplicate}><Icon name="copy" size={16} />Duplicate</button>
        <button className="btn sm danger" onClick={onRemove} title="Delete"><Icon name="trash" size={16} />Delete</button>
      </div>
      <p className="note">Drag to move. It snaps to walls; hold Alt to place freely.</p>
    </div>
  );
}

interface RoomProps {
  room: Room;
  finish: RoomFinish;
  focused: boolean;
  items: number;
  onRename: (name: string) => void;
  onFocus: (on: boolean) => void;
  onFinishes: () => void;
  onClose: () => void;
}

/** The picked room: rename it, open it on its own, jump to its finishes. */
export function RoomInspector({ room, finish, focused, items, onRename, onFocus, onFinishes, onClose }: RoomProps) {
  const name = finish.name || room.name;
  return (
    <div className="inspector" role="dialog" aria-label={`${name} properties`}>
      <header>
        <div>
          <b>{name}</b>
          <small>{room.area.toFixed(1)} m² · {room.size[0].toFixed(2)} × {room.size[1].toFixed(2)} m · {items} pieces</small>
        </div>
        {!focused && <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>}
      </header>
      <label className="num">Room name
        <input key={`${room.id}${name}`} defaultValue={name} maxLength={40} onBlur={(e) => onRename(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && onRename(e.currentTarget.value.trim())} />
      </label>
      <div className="row">
        {focused
          ? <button className="btn sm" onClick={() => onFocus(false)}><Icon name="back" size={16} />Whole home</button>
          : <button className="btn sm pri" onClick={() => onFocus(true)}><Icon name="focus" size={16} />Design this room alone</button>}
        <button className="btn sm" onClick={onFinishes}><Icon name="paint" size={16} />Floor &amp; walls</button>
      </div>
    </div>
  );
}
