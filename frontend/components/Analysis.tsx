'use client';

import { Fragment, useMemo, useState } from 'react';
import { addMissing, mark } from '@/lib/review';
import type { Analysis, Design, El, PlanResponse, Review, RoomReport, RoomType, Status } from '@/lib/types';
import DrawingCanvas, { CAT_COLOR, type Mark } from './DrawingCanvas';
import Icon from './Icons';

type Sec = 'summary' | 'rooms' | 'walls' | 'doors' | 'windows' | 'columns' | 'electrical' | 'plumbing' | 'ceiling' | 'furniture' | 'finishes' | 'missing' | 'layers' | 'review';

const SECS: { id: Sec; label: string }[] = [
  { id: 'summary', label: 'Summary' }, { id: 'rooms', label: 'Rooms' }, { id: 'walls', label: 'Walls' }, { id: 'doors', label: 'Doors' },
  { id: 'windows', label: 'Windows' }, { id: 'columns', label: 'Columns' }, { id: 'electrical', label: 'Electrical' },
  { id: 'plumbing', label: 'Plumbing' }, { id: 'ceiling', label: 'Ceiling' }, { id: 'furniture', label: 'Furniture shown' },
  { id: 'finishes', label: 'Finishes' }, { id: 'missing', label: 'Missing & conflicts' }, { id: 'layers', label: 'CAD layers' },
  { id: 'review', label: 'Review log' },
];
const ROOM_TYPES: RoomType[] = ['living', 'bedroom', 'kitchen', 'dining', 'bath', 'study', 'balcony', 'pooja', 'utility', 'corridor', 'garage', 'closet'];
const STATUS_TEXT: Record<string, string> = {
  detected: 'Detected', calculated: 'Calculated', inferred: 'Inferred', uncertain: 'Uncertain', conflicting: 'Conflicting', 'not available': 'Not available',
};

export function StatusChip({ s }: { s: Status | string }) {
  return <span className={`st st-${s.replace(' ', '-')}`}>{STATUS_TEXT[s] ?? s}</span>;
}

const m2 = (v: number) => `${v.toFixed(2)} m`;
const src = (e: { layer: string | null; handle: string | null }) => (e.layer ? `${e.layer}${e.handle ? ` · #${e.handle}` : ''}` : '—');

interface Props {
  plan: PlanResponse;
  design: Design;
  review: Review;
  onReview: (r: Review) => void;
  onRename: (roomId: number, name: string) => void;
  onClose: () => void;
  onOpenRoom: (roomId: number) => void;
}

interface Col<T> { h: string; v: (e: T) => React.ReactNode; edit?: { field: string; kind: 'number' | 'text' | 'type'; get: (e: T) => string | number } }

export default function AnalysisPanel({ plan, design, review, onReview, onRename, onClose, onOpenRoom }: Props) {
  const a = plan.analysis as Analysis;
  const [sec, setSec] = useState<Sec>('summary');
  const [pick, setPick] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set(['hatch', 'grid']));
  const [miss, setMiss] = useState({ kind: 'Window', room: '', note: '' });
  const [vals, setVals] = useState<Record<string, string>>({});

  const roomName = (id: number | null | undefined) => (id == null ? '—' : design.rooms[id]?.name || plan.rooms.find((r) => r.id === id)?.name || '—');
  const corrected = (id: string, field: string) => review.marks[id]?.value?.[field];
  const counts: Record<string, number> = {
    rooms: a.rooms.length, walls: a.walls.length, doors: a.doors.length, windows: a.windows.length, columns: a.columns.length,
    electrical: a.electrical.length, plumbing: a.plumbing.length, ceiling: a.ceiling.length, furniture: a.furniture.length,
    finishes: a.finishes.length, missing: a.missing.length + a.conflicts.length + review.added.length, layers: a.inventory.layers.length,
  };

  const roomRects = (id: number) => plan.rooms.find((r) => r.id === id)?.floor ?? [];
  const focusOf = (id: string | null): Mark | null => {
    if (!id) return null;
    if (id.startsWith('layer:')) return { kind: 'layer', name: id.slice(6) };
    if (id.startsWith('R')) return { kind: 'rects', rects: roomRects(Number(id.slice(1))) };
    const di = /^D(\d+)$/.exec(id), wi = /^W(\d+)$/.exec(id);
    if (di) {
      const l = plan.doors[Number(di[1]) - 1]?.lintel;
      return l ? { kind: 'box', cx: l.cx, cy: l.cy, len: l.len, th: l.th, ang: l.ang } : null;
    }
    if (wi) {
      const w = plan.windows[Number(wi[1]) - 1];
      return w ? { kind: 'box', ...w } : null;
    }
    const wl = a.walls.find((w) => w.id === id);
    if (wl) return { kind: 'box', cx: wl.cx as number, cy: wl.cy as number, len: wl.length as number, th: wl.thickness as number, ang: wl.ang as number };
    const all = [...a.columns, ...a.electrical, ...a.plumbing, ...a.ceiling, ...a.furniture, ...a.finishes];
    const e = all.find((x) => x.id === id);
    if (e?.pos) {
      const sz = (e.size as number[] | undefined)?.[0];
      return { kind: 'point', x: e.pos[0], y: e.pos[1], r: sz ? sz / 2 : 0.2 };
    }
    return null;
  };

  const listFor = (s: Sec): El[] =>
    s === 'walls' ? a.walls : s === 'doors' ? a.doors : s === 'windows' ? a.windows : s === 'columns' ? a.columns
    : s === 'electrical' ? a.electrical : s === 'plumbing' ? a.plumbing : s === 'ceiling' ? a.ceiling
    : s === 'furniture' ? a.furniture : s === 'finishes' ? a.finishes : [];

  const dots = useMemo(() => {
    if (sec === 'rooms') return a.rooms.map((r) => ({ x: r.center[0], y: r.center[1] }));
    return listFor(sec).flatMap((e) => (e.pos ? [{ x: e.pos[0], y: e.pos[1] }] : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sec, a]);
  const focus = useMemo(() => focusOf(pick), [pick, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  const setMark = (id: string, state: 'verified' | 'rejected' | null, what: string) =>
    onReview(mark(review, id, state ? { state, value: review.marks[id]?.value } : review.marks[id]?.value ? { state: 'corrected', value: review.marks[id]!.value } : null, state ? `${state === 'verified' ? 'Verified' : 'Rejected'} ${what}` : `Cleared review of ${what}`));

  const elCols: Record<string, Col<El>[]> = {
    walls: [
      { h: 'Kind', v: (e) => e.kind as string }, { h: 'Length', v: (e) => m2(e.length as number) },
      { h: 'Thickness', v: (e) => `${Math.round((e.thickness as number) * 1000)} mm` }, { h: 'Rooms', v: (e) => (e.rooms as string[]).join(', ') || '—' },
    ],
    doors: [
      { h: 'Type', v: (e) => e.type }, { h: 'Width', v: (e) => m2(Number(corrected(e.id, 'width') ?? e.width)), edit: { field: 'width', kind: 'number', get: (e) => e.width as number } },
      { h: 'Connects', v: (e) => (e.connects as string[]).join(' ↔ ') }, { h: 'Swings into', v: (e) => e.swingsInto as string },
      { h: 'Height', v: () => <i className="na">Not shown</i> },
    ],
    windows: [
      { h: 'Type', v: (e) => e.type }, { h: 'Width', v: (e) => m2(Number(corrected(e.id, 'width') ?? e.width)), edit: { field: 'width', kind: 'number', get: (e) => e.width as number } },
      { h: 'Room', v: (e) => (e.rooms as string[]).join(', ') || '—' }, { h: 'Sill', v: (e) => (corrected(e.id, 'sill') != null ? m2(Number(corrected(e.id, 'sill'))) : <i className="na">Not shown</i>), edit: { field: 'sill', kind: 'number', get: () => '' } },
    ],
    columns: [{ h: 'Type', v: (e) => e.type }, { h: 'Size', v: (e) => (e.size as number[]).map((v) => `${Math.round(v * 1000)}`).join(' × ') + ' mm' }, { h: 'Room', v: (e) => e.roomName ?? '—' }],
    electrical: [{ h: 'Type', v: (e) => e.type }, { h: 'Room', v: (e) => e.roomName ?? '—' }, { h: 'Block', v: (e) => e.block as string }],
    plumbing: [{ h: 'Type', v: (e) => e.type }, { h: 'Room', v: (e) => e.roomName ?? '—' }, { h: 'Block', v: (e) => e.block as string }],
    furniture: [{ h: 'Type', v: (e) => e.type }, { h: 'Room', v: (e) => e.roomName ?? '—' }, { h: 'Block', v: (e) => e.block as string }],
    ceiling: [
      { h: 'Type', v: (e) => e.type }, { h: 'Level', v: (e) => { const c = corrected(e.id, 'level') ?? e.level; return c != null && c !== '' ? m2(Number(c)) : '—'; }, edit: { field: 'level', kind: 'number', get: (e) => (e.level as number) ?? '' } },
      { h: 'Material', v: (e) => (e.materials as string[]).join(', ') || '—' }, { h: 'Room', v: (e) => e.roomName ?? '—' },
      { h: 'Text / area', v: (e) => (e.text as string) ?? `${(e.area as number)?.toFixed(1)} m²` },
    ],
    finishes: [{ h: 'Type', v: (e) => e.type }, { h: 'Text', v: (e) => e.text as string }, { h: 'Room', v: (e) => e.roomName ?? '—' }],
  };

  const roomCols: Col<RoomReport>[] = [
    { h: 'Name', v: (r) => roomName(r.id), edit: { field: 'name', kind: 'text', get: (r) => roomName(r.id) } },
    { h: 'Type', v: (r) => <>{String(corrected(`R${r.id}`, 'type') ?? r.type)}{r.typeStatus === 'inferred' && !corrected(`R${r.id}`, 'type') && <small className="na"> (guessed)</small>}</>, edit: { field: 'type', kind: 'type', get: (r) => String(corrected(`R${r.id}`, 'type') ?? r.type) } },
    { h: 'Size', v: (r) => `${r.size[0].toFixed(2)} × ${r.size[1].toFixed(2)} m` }, { h: 'Area', v: (r) => `${r.area.toFixed(1)} m²` },
    { h: 'Ceiling', v: (r) => (r.falseCeiling ? `False ${r.falseCeiling.toFixed(2)} m` : r.ceilingHeight ? m2(r.ceilingHeight) : <i className="na">Not shown</i>) },
    { h: 'Doors / win.', v: (r) => `${r.doors.length} / ${r.windows.length}` },
    { h: 'MEP', v: (r) => { const e = Object.values(r.electrical).reduce((x, y) => x + y, 0), p = Object.values(r.plumbing).reduce((x, y) => x + y, 0); return e || p ? `${e} elec · ${p} plumb` : '—'; } },
  ];

  function row<T extends { status: Status; confidence: number; layer: string | null; handle: string | null; method: string }>(id: string, e: T, cols: Col<T>[], what: string) {
    const m = review.marks[id];
    const open = editing === id;
    return (
      <Fragment key={id}>
        <tr className={`${pick === id ? 'on' : ''} ${m?.state === 'rejected' ? 'rejected' : ''}`} onClick={() => setPick(id)}>
          <td className="mono">{id.startsWith('R') ? `R${id.slice(1)}` : id}</td>
          {cols.map((c) => <td key={c.h}>{c.v(e)}</td>)}
          <td><StatusChip s={e.status} />{m && <span className={`rv rv-${m.state}`}>{m.state}</span>}</td>
          <td className="num">{Math.round(e.confidence * 100)}%</td>
          <td className="src" title={e.method}>{src(e)}</td>
          <td className="acts" onClick={(ev) => ev.stopPropagation()}>
            <button className="icon-btn xs" title="Verify" aria-label={`Verify ${what}`} aria-pressed={m?.state === 'verified'} onClick={() => setMark(id, m?.state === 'verified' ? null : 'verified', what)}>✓</button>
            <button className="icon-btn xs" title="Reject (not really there)" aria-label={`Reject ${what}`} aria-pressed={m?.state === 'rejected'} onClick={() => setMark(id, m?.state === 'rejected' ? null : 'rejected', what)}>✕</button>
            {cols.some((c) => c.edit) && <button className="icon-btn xs" title="Correct" aria-label={`Correct ${what}`} aria-pressed={open} onClick={() => { setEditing(open ? null : id); setVals({}); }}>✎</button>}
          </td>
        </tr>
        {open && (
          <tr className="editrow">
            <td colSpan={cols.length + 5}>
              <div className="editbox">
                <small>{e.method}</small>
                {cols.filter((c) => c.edit).map((c) => {
                  const ed = c.edit!;
                  const cur = vals[ed.field] ?? String(ed.get(e) ?? '');
                  return (
                    <label key={ed.field}>
                      {c.h}{ed.kind === 'number' ? ' (m)' : ''}
                      {ed.kind === 'type' ? (
                        <select value={cur} onChange={(ev) => setVals({ ...vals, [ed.field]: ev.target.value })}>
                          {ROOM_TYPES.map((t) => <option key={t}>{t}</option>)}
                        </select>
                      ) : (
                        <input type={ed.kind === 'number' ? 'number' : 'text'} step="0.01" value={cur} onChange={(ev) => setVals({ ...vals, [ed.field]: ev.target.value })} />
                      )}
                    </label>
                  );
                })}
                <button className="btn sm pri" onClick={() => {
                  let r = review;
                  for (const c of cols.filter((c) => c.edit)) {
                    const ed = c.edit!;
                    const v = vals[ed.field];
                    if (v == null || v === String(ed.get(e) ?? '')) continue;
                    if (ed.kind === 'number' && !(Number(v) > 0 && Number(v) < 20)) continue;
                    const to = ed.kind === 'number' ? Number(v) : v.trim();
                    if (id.startsWith('R') && ed.field === 'name') onRename(Number(id.slice(1)), String(to));
                    const prev = r.marks[id]?.value ?? {};
                    r = mark(r, id, { state: 'corrected', value: { ...prev, [ed.field]: to } }, `Corrected ${what} ${ed.field}: ${String(ed.get(e) ?? '—')} → ${to} (extracted value kept)`);
                  }
                  onReview(r);
                  setEditing(null);
                  setVals({});
                }}>Save correction</button>
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  const head = (cols: { h: string }[]) => (
    <thead><tr><th>ID</th>{cols.map((c) => <th key={c.h}>{c.h}</th>)}<th>Status</th><th>Conf.</th><th>Source (layer · handle)</th><th>Review</th></tr></thead>
  );

  const reviewed = Object.values(review.marks).filter((m) => m.state !== 'rejected').length;

  return (
    <div className="analysis" role="region" aria-label="Plan analysis">
      <header className="an-head">
        <div>
          <h2>Plan analysis</h2>
          <small>
            {a.quality.elements} elements from {a.inventory.entities.toLocaleString()} CAD entities · average confidence {a.quality.confidence != null ? `${Math.round(a.quality.confidence * 100)}%` : '—'} · {reviewed} reviewed
          </small>
        </div>
        <div className="an-acts">
          {review.approved ? (
            <span className="approved">Approved {new Date(review.approved).toLocaleString()} <button className="btn sm" onClick={() => onReview({ ...mark(review, 'plan', null, 'Withdrew plan approval'), approved: undefined })}>Withdraw</button></span>
          ) : (
            <button className="btn sm pri" onClick={() => onReview({ ...mark(review, 'plan', { state: 'verified' }, 'Approved the analysed floor plan'), approved: new Date().toISOString() })}>Approve floor plan</button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Close analysis"><Icon name="close" size={18} /></button>
        </div>
      </header>

      <div className="an-body">
        <nav className="an-tabs" aria-label="Analysis sections">
          {SECS.map((s) => (
            <button key={s.id} aria-pressed={sec === s.id} onClick={() => { setSec(s.id); setPick(null); setEditing(null); }}>
              {s.label}{counts[s.id] != null && <span className={`cnt${counts[s.id] === 0 ? ' zero' : ''}`}>{counts[s.id]}</span>}
            </button>
          ))}
        </nav>

        <div className="an-table">
          {sec === 'summary' && (
            <>
              <table className="tbl kv">
                <tbody>
                  {a.summary.map((s) => (
                    <tr key={s.label}><th>{s.label}</th><td>{s.value ?? <i className="na">Not in the drawing</i>}</td><td><StatusChip s={s.status} /></td></tr>
                  ))}
                </tbody>
              </table>
              <p className="note">
                <b>How to read this:</b> <i>Detected</i> = read straight from the drawing. <i>Calculated</i> = measured from its geometry.
                <i> Inferred</i> = a best guess, with the reason given. <i>Not available</i> = not in the file. Nothing is made up. Click any row in the
                other sections to see where it is on your drawing.
              </p>
            </>
          )}

          {sec === 'rooms' && (
            <table className="tbl">
              {head(roomCols)}
              <tbody>
                {a.rooms.map((r) => row(`R${r.id}`, r, roomCols, `room ${roomName(r.id)}`))}
              </tbody>
            </table>
          )}

          {elCols[sec] && (
            listFor(sec).length ? (
              <table className="tbl">
                {head(elCols[sec])}
                <tbody>{listFor(sec).map((e) => row(e.id, e, elCols[sec], `${e.id} ${e.type ?? ''}`.trim()))}</tbody>
              </table>
            ) : (
              <div className="empty">
                <b>Not in this drawing.</b>
                <p>{sec === 'electrical' ? 'No electrical symbols or layers were found. Upload the electrical layout to add them.'
                  : sec === 'plumbing' ? 'No plumbing fixtures or layers were found.'
                  : sec === 'ceiling' ? 'No reflected ceiling plan or ceiling notes. Ceiling details are not assumed.'
                  : sec === 'columns' ? 'No columns on a column or structure layer. Columns are not guessed from wall shapes.'
                  : sec === 'furniture' ? 'The drawing shows no furniture blocks. The furniture in 3D is a proposal, not part of the drawing.'
                  : sec === 'finishes' ? 'No flooring or wall finish notes were found.' : 'Nothing found.'}</p>
              </div>
            )
          )}

          {sec === 'rooms' && pick?.startsWith('R') && (() => {
            const r = a.rooms.find((x) => `R${x.id}` === pick)!;
            return (
              <div className="detail">
                <h3>{roomName(r.id)}</h3>
                <p><b>Name:</b> {r.nameSource}. <b>Area:</b> {r.method}. <b>Perimeter</b> ≈ {r.perimeter.toFixed(1)} m.</p>
                {r.statedSize && <p className={r.status === 'conflicting' ? 'warn' : ''}><b>Drawing says:</b> “{r.statedSize.text}” ({r.statedSize.size.join(' × ')} m)</p>}
                <p><b>Doors:</b> {r.doors.join(', ') || 'none'} · <b>Windows:</b> {r.windows.join(', ') || 'none'}</p>
                {Object.keys(r.electrical).length > 0 && <p><b>Electrical:</b> {Object.entries(r.electrical).map(([k, v]) => `${v} × ${k.toLowerCase()}`).join(', ')}</p>}
                {Object.keys(r.plumbing).length > 0 && <p><b>Plumbing:</b> {Object.entries(r.plumbing).map(([k, v]) => `${v} × ${k.toLowerCase()}`).join(', ')}</p>}
                <button className="btn sm" onClick={() => onOpenRoom(r.id)}>Design this room in 3D</button>
              </div>
            );
          })()}

          {sec === 'missing' && (
            <>
              <h3>Not in the drawing</h3>
              <ul className="misslist">{a.missing.map((m) => <li key={m.item}><b>{m.item}</b><span>{m.detail}</span></li>)}</ul>
              <h3>Needs checking</h3>
              {a.conflicts.length ? (
                <ul className="misslist warn">{a.conflicts.map((c, i) => <li key={i} onClick={() => c.room && setPick(`R${c.room}`)}><b>{c.item}</b><span>{c.detail}</span></li>)}</ul>
              ) : <p className="note">No conflicts found within this drawing. Cross-checking against other sheets (electrical, sections) needs those files.</p>}
              <h3>Reported by you</h3>
              {review.added.length ? <ul className="misslist">{review.added.map((m) => <li key={m.id}><b>{m.kind}{m.room != null ? ` · ${roomName(m.room)}` : ''}</b><span>{m.note}</span></li>)}</ul> : <p className="note">Nothing yet.</p>}
              <form className="missform" onSubmit={(e) => {
                e.preventDefault();
                if (!miss.note.trim()) return;
                onReview(addMissing(review, miss.kind, miss.room ? Number(miss.room) : null, miss.note.trim()));
                setMiss({ ...miss, note: '' });
              }}>
                <select value={miss.kind} onChange={(e) => setMiss({ ...miss, kind: e.target.value })} aria-label="What is missing">
                  {['Window', 'Door', 'Column', 'Electrical point', 'Plumbing point', 'Ceiling detail', 'Dimension', 'Other'].map((k) => <option key={k}>{k}</option>)}
                </select>
                <select value={miss.room} onChange={(e) => setMiss({ ...miss, room: e.target.value })} aria-label="Room">
                  <option value="">Whole plan</option>
                  {plan.rooms.map((r) => <option key={r.id} value={r.id}>{roomName(r.id)}</option>)}
                </select>
                <input value={miss.note} onChange={(e) => setMiss({ ...miss, note: e.target.value })} placeholder="e.g. 1.2 m window on the north wall" aria-label="Details" />
                <button className="btn sm pri" type="submit">Report missing</button>
              </form>
            </>
          )}

          {sec === 'layers' && (
            <>
              <p className="note">{a.inventory.entities.toLocaleString()} entities read from {a.inventory.space === 'model' ? 'model space' : a.inventory.space}
                {a.inventory.truncated ? ' (very large drawing: only part was read)' : ''}. Click a layer to show it on the drawing.</p>
              <table className="tbl">
                <thead><tr><th>Layer</th><th>Reads as</th><th>Entities</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {a.inventory.layers.map((l) => (
                    <tr key={l.name} className={pick === `layer:${l.name}` ? 'on' : ''} onClick={() => setPick(`layer:${l.name}`)}>
                      <td className="mono"><i className="lsw" style={{ background: CAT_COLOR[l.category] ?? CAT_COLOR.other }} />{l.name}</td><td>{l.category}</td>
                      <td>{Object.entries(l.entities).map(([k, v]) => `${v} ${k}`).join(', ')}</td><td className="num">{l.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {a.inventory.blocks.length > 0 && (
                <>
                  <h3>Blocks (symbols)</h3>
                  <table className="tbl">
                    <thead><tr><th>Block</th><th>Reads as</th><th className="num">Count</th></tr></thead>
                    <tbody>{a.inventory.blocks.map((b) => <tr key={b.name}><td className="mono">{b.name}</td><td>{b.type ?? b.category}</td><td className="num">{b.count}</td></tr>)}</tbody>
                  </table>
                </>
              )}
            </>
          )}

          {sec === 'review' && (
            review.history.length ? (
              <ul className="log">{review.history.map((h, i) => <li key={i}><time>{new Date(h.at).toLocaleString()}</time> <b>{h.id}</b> {h.change}</li>)}</ul>
            ) : <p className="note">Verifications and corrections you make are logged here. The extracted values are always kept next to your corrections.</p>
          )}
        </div>

        <div className="an-dwg">
          <DrawingCanvas plan={plan} analysis={a} focus={focus} dots={dots} hidden={hidden} />
          <div className="legend">
            {Array.from(new Set(a.drawing.layers.map((l) => l.category))).map((c) => (
              <button key={c} className="lg" aria-pressed={!hidden.has(c)} onClick={() => { const h = new Set(hidden); if (h.has(c)) h.delete(c); else h.add(c); setHidden(h); }}>
                <i style={{ background: CAT_COLOR[c] ?? CAT_COLOR.other }} />{c}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
