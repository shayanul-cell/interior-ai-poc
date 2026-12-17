'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Design, PlanResponse, ViewOptions } from '@/lib/types';
import type { Mode, Tool, Viewer, ViewerEvents } from '@/lib/viewer';

export interface Viewer3DHandle {
  resetCamera: () => void;
  planPoint: (x: number, y: number) => { x: number; y: number; room: number | null } | null;
}

interface Props {
  plan: PlanResponse | null;
  design: Design | null;
  options: ViewOptions;
  mode: Mode;
  tool: Tool;
  focus: number | null;
  roomId: number | null;
  selected: number | null;
  events: ViewerEvents;
  onDropItem?: (catalogIndex: number, clientX: number, clientY: number) => void;
}

/** Mounts the three.js viewer (client only) and forwards state changes to it. */
const Viewer3D = forwardRef<Viewer3DHandle, Props>(function Viewer3D(props, ref) {
  const { plan, design, options, mode, tool, focus, roomId, selected } = props;
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let alive = true;
    import('@/lib/viewer').then(({ Viewer }) => {
      if (!alive || !host.current) return;
      const v = new Viewer(host.current);
      const dark = window.matchMedia('(prefers-color-scheme: dark)');
      const bg = () => v.setBackground(dark.matches ? '#0a1430' : '#e4e9f2');
      bg();
      dark.addEventListener('change', bg);
      const ev = () => latest.current.events;
      v.events = {
        onSelect: (id) => ev().onSelect?.(id),
        onRoomPick: (id) => ev().onRoomPick?.(id),
        onDesign: (d) => ev().onDesign?.(d),
        onMode: (m) => ev().onMode?.(m),
        onClash: (n) => ev().onClash?.(n),
        onMeasure: (m) => ev().onMeasure?.(m),
      };
      const l = latest.current;
      v.setOptions(l.options);
      v.setScene(l.plan, l.design);
      v.setMode(l.mode);
      v.setTool(l.tool);
      v.setFocus(l.focus);
      v.setRoom(l.roomId);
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
  useEffect(() => viewer.current?.setMode(mode), [mode]);
  useEffect(() => viewer.current?.setTool(tool), [tool]);
  useEffect(() => viewer.current?.setFocus(focus), [focus]);
  useEffect(() => viewer.current?.setRoom(roomId), [roomId]);
  useEffect(() => viewer.current?.setSelected(selected), [selected]);
  useImperativeHandle(ref, () => ({
    resetCamera: () => viewer.current?.resetCamera(),
    planPoint: (x, y) => viewer.current?.planPoint(x, y) ?? null,
  }), []);

  return (
    <div
      ref={host}
      className="viewer-host"
      aria-label="Floor plan view"
      role="application"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-interior-item')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => {
        const i = e.dataTransfer.getData('application/x-interior-item');
        if (i === '') return;
        e.preventDefault();
        latest.current.onDropItem?.(Number(i), e.clientX, e.clientY);
      }}
    />
  );
});

export default Viewer3D;
