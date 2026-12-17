'use client';

import { useEffect, useState } from 'react';
import { MOODS } from '@/lib/moods';
import { STYLE_NAMES, STYLES } from '@/lib/styles';
import { materialImage, thumbnail } from '@/lib/thumbs';
import type { Design, PlanResponse, StyleName } from '@/lib/types';
import Icon from './Icons';

const WET = ['bath', 'kitchen', 'balcony', 'utility', 'garage'];
const LOOK = [
  { type: 'sofa', w: 2.1, d: 0.9, label: 'Sofa' }, { type: 'bed', w: 1.6, d: 2.0, label: 'Bed' },
  { type: 'dining', w: 1.6, d: 0.9, label: 'Dining' }, { type: 'armchair', w: 0.85, d: 0.85, label: 'Armchair' },
  { type: 'tv', w: 1.8, d: 0.45, label: 'TV unit' }, { type: 'wardrobe', w: 1.8, d: 0.6, label: 'Wardrobe' },
];

interface Props {
  plan: PlanResponse;
  design: Design;
  current: StyleName;
  onApply: (s: StyleName) => void;
  onNext: () => void;
  onBack: () => void;
}

/** Step 2: choose the look of the home before anything is built or furnished. */
export default function Moodboard({ plan, design, current, onApply, onNext, onBack }: Props) {
  const [pick, setPick] = useState<StyleName>(current);
  const [pics, setPics] = useState<Record<string, string>>({});
  const [floors, setFloors] = useState<Record<string, string>>({});
  const S = STYLES[pick];
  const M = MOODS[pick];

  // Floor samples for every card (cheap), furniture pictures for the board on show (WebGL, so one look at a time).
  useEffect(() => {
    const f: Record<string, string> = {};
    for (const s of STYLE_NAMES) f[s] = materialImage(STYLES[s].floor[0], STYLES[s].floor[1], 96);
    setFloors(f);
  }, []);
  useEffect(() => {
    let alive = true;
    const out: Record<string, string> = {};
    let i = 0;
    const step = () => {
      if (!alive || i >= LOOK.length) return;
      const l = LOOK[i++];
      out[l.type] = thumbnail(l.type, l.w, l.d, 200, pick);
      setPics({ ...out });
      requestAnimationFrame(step);
    };
    setPics({});
    requestAnimationFrame(step);
    return () => { alive = false; };
  }, [pick]);

  const nameOf = (id: number) => design.rooms[id]?.name || plan.rooms.find((r) => r.id === id)?.name || 'Room';
  const applied = current === pick;
  const own = Object.values(design.rooms).filter((f) => f.floor || f.wall || f.fabric).length;

  return (
    <div className="mood" role="region" aria-label="Moodboard">
      <header className="an-head">
        <div>
          <h2>Moodboard</h2>
          <small>Choose the look first. Its colours and materials go into every room in 3D, and the furniture follows it.</small>
        </div>
        <div className="an-acts">
          <button className="btn sm" onClick={onBack}><Icon name="back" size={16} />Plan</button>
          <button className="btn sm pri" onClick={() => { onApply(pick); onNext(); }}>Use {pick} · see it in 3D →</button>
        </div>
      </header>

      <div className="mood-body">
        <nav className="mood-list" aria-label="Looks">
          {STYLE_NAMES.map((s) => (
            <button key={s} className="mood-card" aria-pressed={pick === s} onClick={() => setPick(s)}>
              <span className="mc-strip">
                {floors[s] && <img src={floors[s]} alt="" />}
                {MOODS[s].palette.map((p) => <i key={p.role} style={{ background: p.hex }} />)}
              </span>
              <b>{s}{current === s && <em className="badge">Current</em>}</b>
              <small>{MOODS[s].tagline}</small>
            </button>
          ))}
        </nav>

        <div className="board">
          <section className="b-hero" style={{ background: S.wall }}>
            {S.feature && <div className="b-feature" style={{ background: S.feature }} />}
            <div className="b-floor" style={floors[pick] ? { backgroundImage: `url(${floors[pick]})` } : { background: S.floor[1] }} />
            {pics.sofa && <img className="b-sofa" src={pics.sofa} alt={`${pick} sofa`} />}
            {pics.armchair && <img className="b-chair" src={pics.armchair} alt="" />}
            <div className="b-title">
              <h3>{pick}</h3>
              <p>{M.about}</p>
              <div className="b-kw">{M.keywords.map((k) => <span key={k}>{k}</span>)}</div>
            </div>
          </section>

          <section className="b-sec">
            <h4>Colour palette</h4>
            <div className="b-pal">
              {M.palette.map((p) => (
                <div key={p.role} className="b-col">
                  <i style={{ background: p.hex }} />
                  <b>{p.name}</b>
                  <small className="mono">{p.role} · {p.hex}</small>
                  <span>{p.why}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="b-sec">
            <h4>Materials</h4>
            <div className="b-mats">
              {M.materials.map((m) => (
                <div key={m.label} className="b-mat">
                  <i className={`mt mt-${m.kind}`}
                    style={m.kind === 'wood' || m.kind === 'marble' || m.kind === 'tile' ? { backgroundImage: `url(${materialImage(m.kind, m.color, 120)})` } : { backgroundColor: m.color }} />
                  <b>{m.label}</b>
                  <small>{m.use}</small>
                </div>
              ))}
            </div>
          </section>

          <section className="b-sec">
            <h4>Furniture in this look</h4>
            <div className="b-look">
              {LOOK.map((l) => (
                <figure key={l.type}>
                  {pics[l.type] ? <img src={pics[l.type]} alt={`${pick} ${l.label.toLowerCase()}`} /> : <span className="ph" />}
                  <figcaption>{l.label}</figcaption>
                </figure>
              ))}
            </div>
          </section>

          <section className="b-sec">
            <h4>Room by room</h4>
            <table className="tbl b-rooms">
              <thead><tr><th>Room</th><th>Walls</th><th>Floor</th><th>Upholstery</th></tr></thead>
              <tbody>
                {[...plan.rooms].sort((a, b) => b.area - a.area).map((r) => {
                  const wet = WET.includes(r.type);
                  const fin = design.rooms[r.id] ?? {};
                  const [kind, col] = wet ? S.wet : S.floor;
                  return (
                    <tr key={r.id}>
                      <td><b>{nameOf(r.id)}</b> <small className="na">{r.area.toFixed(1)} m²</small></td>
                      <td><i className="dotc" style={{ background: fin.wall ?? S.wall }} />{fin.wall ? 'Your colour' : M.palette[0].name}</td>
                      <td><i className="dotc sq" style={{ backgroundImage: `url(${materialImage(fin.floor?.kind ?? kind, fin.floor?.color ?? col, 48)})` }} />
                        {fin.floor?.name ?? (wet ? M.materials[1].label : M.materials[0].label)}</td>
                      <td><i className="dotc" style={{ background: fin.fabric ?? S.fabric }} />{wet ? '—' : fin.fabric ? 'Your colour' : M.palette[2].name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {own > 0 && <p className="note">{own} room{own > 1 ? 's have' : ' has'} your own finishes, which stay as they are. Change them later in Finishes.</p>}
            <p className="note"><b>Suits:</b> {M.suits}</p>
          </section>

          <div className="b-foot">
            {applied ? <span className="approved">This is your current look</span> : <button className="btn sm" onClick={() => onApply(pick)}>Use {pick}</button>}
            <button className="btn sm pri" onClick={() => { onApply(pick); onNext(); }}>Next: see it in 3D →</button>
          </div>
        </div>
      </div>
    </div>
  );
}
