'use client';

import { useEffect, useState } from 'react';

const STEPS = [
  'Reading the drawing…',
  'Finding walls…',
  'Placing doors and windows…',
  'Measuring rooms…',
  'Naming rooms…',
  'Arranging furniture…',
];

/** Construction scene shown while a plan is being read: a plan draws itself, walls stack up, a crane swings. */
export default function BuildLoader({ title }: { title: string }) {
  const [step, setStep] = useState(0);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 1300);
    const t = setTimeout(() => setSlow(true), 8000);
    return () => {
      clearInterval(id);
      clearTimeout(t);
    };
  }, []);

  return (
    <div className="build" role="status" aria-live="polite">
      <svg viewBox="0 0 260 170" className="build-art" aria-hidden="true">
        {/* blueprint grid */}
        <g className="bp-grid">
          {Array.from({ length: 12 }, (_, i) => <line key={`v${i}`} x1={20 + i * 20} y1={20} x2={20 + i * 20} y2={150} />)}
          {Array.from({ length: 7 }, (_, i) => <line key={`h${i}`} x1={20} y1={30 + i * 20} x2={240} y2={30 + i * 20} />)}
        </g>
        {/* floor plan drawing itself */}
        <path className="bp-plan" pathLength={1} d="M40 150 V100 H150 V150 Z M95 100 V150 M40 125 H70 M80 125 H95 M120 100 V125 H150" />
        {/* walls stacking up */}
        <g className="blocks">
          {[0, 1, 2, 3].map((row) =>
            [0, 1, 2, 3, 4].map((col) => (
              <rect key={`${row}-${col}`} className="blk" x={45 + col * 20 + (row % 2) * 6} y={140 - row * 10} width={18} height={9} rx={1.5}
                style={{ animationDelay: `${(row * 5 + col) * 0.11}s` }} />
            )),
          )}
        </g>
        {/* crane */}
        <g className="crane">
          <rect x={196} y={26} width={6} height={124} className="crane-mast" />
          <path d="M196 26 L199 14 L202 26" className="crane-mast" />
          <rect x={118} y={24} width={110} height={5} className="crane-mast" />
          <g className="trolley">
            <rect x={-6} y={29} width={12} height={4} className="crane-mast" />
            <line x1={0} y1={33} x2={0} y2={70} className="cable" />
            <rect x={-9} y={70} width={18} height={9} rx={1.5} className="blk load" />
          </g>
        </g>
        <line x1={10} y1={150} x2={250} y2={150} className="ground" />
      </svg>
      <div className="build-text">
        <b>{title}</b>
        <span key={step} className="build-step">{STEPS[step]}</span>
        {slow && <small>Still working. The free server goes to sleep when idle and can take up to a minute to wake up.</small>}
      </div>
    </div>
  );
}
