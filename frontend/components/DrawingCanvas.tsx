'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Analysis, PlanResponse } from '@/lib/types';

/** What to outline on the drawing. All in plan metres. */
export type Mark =
  | { kind: 'rects'; rects: [number, number, number, number][] }
  | { kind: 'box'; cx: number; cy: number; len: number; th: number; ang: number }
  | { kind: 'point'; x: number; y: number; r?: number }
  | { kind: 'layer'; name: string };

const CAT_COLOR: Record<string, string> = {
  wall: '#5b6787', door: '#7a62c9', window: '#2f8fd8', opening: '#2f8fd8', column: '#b0532f', electrical: '#c79a00',
  plumbing: '#1f9e8a', ceiling: '#9a5ab8', furniture: '#8a7a64', dimension: '#a0a7b8', annotation: '#8a93aa', hatch: '#b8bfcc',
  grid: '#c4c9d4', hvac: '#5f9a3a', other: '#8f97ab',
};

interface Props {
  plan: PlanResponse;
  analysis: Analysis;
  focus: Mark | null;
  dots: { x: number; y: number }[];
  hidden: Set<string>;
}

/** The uploaded drawing's own lines, with the selected element outlined. Drag to pan, scroll to zoom. */
export default function DrawingCanvas({ plan, analysis, focus, dots, hidden }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<{ cx: number; cy: number; s: number } | null>(null);
  const [tick, setTick] = useState(0);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);

  const fit = useCallback((x0: number, y0: number, x1: number, y1: number) => {
    const c = ref.current;
    if (!c) return;
    const w = c.clientWidth || 600, h = c.clientHeight || 400;
    const s = Math.min(w / Math.max(x1 - x0, 0.5), h / Math.max(y1 - y0, 0.5)) * 0.88;
    setView({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s });
  }, []);

  const fitAll = useCallback(() => fit(-plan.size[0] / 2 - 0.6, -plan.size[1] / 2 - 0.6, plan.size[0] / 2 + 0.6, plan.size[1] / 2 + 0.6), [fit, plan.size]);

  useEffect(() => { fitAll(); }, [fitAll]);

  // Zoom to the picked element, keeping at least ~5 m of context around it.
  useEffect(() => {
    if (!focus || focus.kind === 'layer') return;
    let b: [number, number, number, number];
    if (focus.kind === 'rects') {
      b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const r of focus.rects) b = [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])];
    } else if (focus.kind === 'box') {
      b = [focus.cx - focus.len / 2, focus.cy - focus.len / 2, focus.cx + focus.len / 2, focus.cy + focus.len / 2];
    } else b = [focus.x, focus.y, focus.x, focus.y];
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const hw = Math.max((b[2] - b[0]) / 2 + 1, 2.5), hh = Math.max((b[3] - b[1]) / 2 + 1, 2.5);
    fit(cx - hw, cy - hh, cx + hw, cy + hh);
  }, [focus, fit]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => setTick((t) => t + 1));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = ref.current;
    if (!c || !view) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    g.fillStyle = dark ? '#0a1430' : '#fbfcfe';
    g.fillRect(0, 0, W, H);
    const X = (x: number) => W / 2 + (x - view.cx) * view.s;
    const Y = (y: number) => H / 2 - (y - view.cy) * view.s;
    const focusLayer = focus?.kind === 'layer' ? focus.name : null;

    for (const L of analysis.drawing.layers) {
      if (hidden.has(L.category) && L.name !== focusLayer) continue;
      const on = L.name === focusLayer;
      g.strokeStyle = on ? '#e0115f' : CAT_COLOR[L.category] ?? CAT_COLOR.other;
      g.globalAlpha = focusLayer && !on ? 0.25 : 0.9;
      g.lineWidth = on ? 2 : L.category === 'wall' ? 1.4 : 1;
      g.beginPath();
      const s = L.segs;
      for (let i = 0; i < s.length; i += 4) {
        g.moveTo(X(s[i]), Y(s[i + 1]));
        g.lineTo(X(s[i + 2]), Y(s[i + 3]));
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    if (!hidden.has('annotation') && view.s > 25) {
      g.fillStyle = dark ? '#a9b3cf' : '#4a5677';
      g.font = `${Math.min(13, Math.max(9, view.s * 0.12))}px system-ui, sans-serif`;
      for (const [x, y, t] of analysis.drawing.texts) g.fillText(t, X(x), Y(y));
    }

    // markers for every element in the current list
    g.fillStyle = 'rgba(224,17,95,0.35)';
    for (const d of dots) {
      g.beginPath();
      g.arc(X(d.x), Y(d.y), 4, 0, Math.PI * 2);
      g.fill();
    }

    if (focus && focus.kind !== 'layer') {
      g.strokeStyle = '#e0115f';
      g.fillStyle = 'rgba(224,17,95,0.16)';
      g.lineWidth = 2.5;
      if (focus.kind === 'rects') {
        for (const r of focus.rects) g.fillRect(X(r[0]), Y(r[3]), (r[2] - r[0]) * view.s, (r[3] - r[1]) * view.s);
        let b = [Infinity, Infinity, -Infinity, -Infinity];
        for (const r of focus.rects) b = [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])];
        g.setLineDash([6, 4]);
        g.strokeRect(X(b[0]), Y(b[3]), (b[2] - b[0]) * view.s, (b[3] - b[1]) * view.s);
        g.setLineDash([]);
      } else if (focus.kind === 'box') {
        g.save();
        g.translate(X(focus.cx), Y(focus.cy));
        g.rotate(-focus.ang);
        const w = focus.len * view.s, h = Math.max(focus.th * view.s, 6);
        g.fillRect(-w / 2, -h / 2, w, h);
        g.strokeRect(-w / 2 - 3, -h / 2 - 3, w + 6, h + 6);
        g.restore();
      } else {
        const r = Math.max((focus.r ?? 0.2) * view.s, 9);
        g.beginPath();
        g.arc(X(focus.x), Y(focus.y), r, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(X(focus.x), Y(focus.y), r + 8, 0, Math.PI * 2);
        g.globalAlpha = 0.5;
        g.stroke();
        g.globalAlpha = 1;
      }
    }
  }, [view, analysis, focus, dots, hidden, tick]);

  return (
    <div className="dwg">
      <canvas
        ref={ref}
        aria-label="Original drawing with the selected element outlined"
        onPointerDown={(e) => {
          if (!view) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !view) return;
          setView({ ...view, cx: d.cx - (e.clientX - d.x) / view.s, cy: d.cy + (e.clientY - d.y) / view.s });
        }}
        onPointerUp={() => { drag.current = null; }}
        onWheel={(e) => {
          if (!view || !ref.current) return;
          const rect = ref.current.getBoundingClientRect();
          const k = Math.exp(-e.deltaY * 0.0015);
          const mx = (e.clientX - rect.left - rect.width / 2) / view.s + view.cx;
          const my = -(e.clientY - rect.top - rect.height / 2) / view.s + view.cy;
          const s = Math.min(Math.max(view.s * k, 2), 2000);
          setView({ s, cx: mx - (mx - view.cx) * (view.s / s), cy: my - (my - view.cy) * (view.s / s) });
        }}
      />
      <button className="btn sm dwg-fit" onClick={fitAll}>Fit drawing</button>
      {analysis.drawing.sampled && <span className="dwg-note">Large drawing: every few lines shown</span>}
    </div>
  );
}

export { CAT_COLOR };
