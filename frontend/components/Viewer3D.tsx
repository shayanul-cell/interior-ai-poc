'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Design, PlanResponse, View, ViewOptions } from '@/lib/types';
import type { Viewer, ViewerEvents } from '@/lib/viewer';

export interface Viewer3DHandle {
  setView: (v: View) => void;
}

interface Props {
  plan: PlanResponse | null;
  design: Design | null;
  options: ViewOptions;
  editing: boolean;
  selected: number | null;
  events: ViewerEvents;
}

/** Mounts the three.js viewer (client only) and forwards plan/design/option changes to it. */
const Viewer3D = forwardRef<Viewer3DHandle, Props>(function Viewer3D({ plan, design, options, editing, selected, events }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const latest = useRef({ plan, design, options, editing, selected, events });
  latest.current = { plan, design, options, editing, selected, events };

  useEffect(() => {
    let alive = true;
    import('@/lib/viewer').then(({ Viewer }) => {
      if (!alive || !host.current) return;
      const v = new Viewer(host.current);
      const dark = window.matchMedia('(prefers-color-scheme: dark)');
      const bg = () => v.setBackground(dark.matches ? '#0a1430' : '#e4e9f2');
      bg();
      dark.addEventListener('change', bg);
      const l = latest.current;
      v.events = {
        onSelect: (id) => latest.current.events.onSelect?.(id),
        onRoomPick: (id) => latest.current.events.onRoomPick?.(id),
        onDesign: (d) => latest.current.events.onDesign?.(d),
      };
      v.setOptions(l.options);
      v.setScene(l.plan, l.design);
      v.setEditing(l.editing);
      viewer.current = v;
      (window as unknown as { __viewer: Viewer }).__viewer = v; // handy for debugging and screenshots
    });
    return () => {
      alive = false;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);

  useEffect(() => viewer.current?.setScene(plan, design), [plan, design]);
  useEffect(() => viewer.current?.setOptions(options), [options]);
  useEffect(() => viewer.current?.setEditing(editing), [editing]);
  useEffect(() => viewer.current?.setSelected(selected), [selected]);
  useImperativeHandle(ref, () => ({ setView: (v) => viewer.current?.setView(v) }), []);

  return <div ref={host} className="viewer-host" aria-label="3D view of the floor plan" role="img" />;
});

export default Viewer3D;
