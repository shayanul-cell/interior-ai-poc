'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { PlanResponse, View, ViewOptions } from '@/lib/types';
import type { Viewer } from '@/lib/viewer';

export interface Viewer3DHandle {
  setView: (v: View) => void;
}

interface Props {
  plan: PlanResponse | null;
  options: ViewOptions;
}

/** Mounts the three.js viewer (client only) and forwards plan/option changes to it. */
const Viewer3D = forwardRef<Viewer3DHandle, Props>(function Viewer3D({ plan, options }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const latest = useRef({ plan, options });
  latest.current = { plan, options };

  useEffect(() => {
    let alive = true;
    import('@/lib/viewer').then(({ Viewer }) => {
      if (!alive || !host.current) return;
      const v = new Viewer(host.current);
      const dark = window.matchMedia('(prefers-color-scheme: dark)');
      const bg = () => v.setBackground(dark.matches ? '#0a1430' : '#e4e9f2');
      bg();
      dark.addEventListener('change', bg);
      v.setOptions(latest.current.options);
      v.setPlan(latest.current.plan);
      viewer.current = v;
      (window as unknown as { __viewer: Viewer }).__viewer = v; // handy for debugging and screenshots
    });
    return () => {
      alive = false;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);

  useEffect(() => viewer.current?.setPlan(plan), [plan]);
  useEffect(() => viewer.current?.setOptions(options), [options]);
  useImperativeHandle(ref, () => ({ setView: (v) => viewer.current?.setView(v) }), []);

  return <div ref={host} className="viewer-host" aria-label="3D view of the floor plan" role="img" />;
});

export default Viewer3D;
