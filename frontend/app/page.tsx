'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import BuildLoader from '@/components/BuildLoader';
import Panel from '@/components/Panel';
import Viewer3D, { type Viewer3DHandle } from '@/components/Viewer3D';
import { samplePlan, uploadPlan } from '@/lib/api';
import type { PlanResponse, View, ViewOptions } from '@/lib/types';

export default function Home() {
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [options, setOptions] = useState<ViewOptions>({ style: 'Modern', walls: 'cut', furniture: true, labels: true });
  const [units, setUnits] = useState('auto');
  const [view, setView] = useState<View>({ kind: 'overview' });
  const [status, setStatus] = useState('Building the sample plan');
  const [busy, setBusy] = useState(true);
  const viewer = useRef<Viewer3DHandle>(null);
  const lastSource = useRef<File | 'sample'>('sample');

  const run = useCallback(async (src: File | 'sample', u: string) => {
    lastSource.current = src;
    setBusy(true);
    setStatus(src === 'sample' ? 'Building the sample plan' : `Building ${src.name}`);
    try {
      const p = src === 'sample' ? await samplePlan(u) : await uploadPlan(src, u);
      setPlan(p);
      setView({ kind: 'overview' });
      setStatus('');
    } catch (e) {
      setStatus(`Could not read this plan: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { run('sample', 'auto'); }, [run]);

  const goto = (v: View) => {
    setView(v);
    viewer.current?.setView(v);
  };

  return (
    <>
      <header className="band">
        <h1>CAD floor plan to 3D interior</h1>
        <p>Proof of concept: upload a floor plan, get detected rooms, auto-placed furniture and four styles on the same geometry.</p>
      </header>
      <main className="layout">
        <Panel
          plan={plan} options={options} units={units} view={view} busy={busy}
          onFile={(f) => run(f, units)}
          onSample={() => run('sample', units)}
          onOptions={setOptions}
          onUnits={(u) => { setUnits(u); run(lastSource.current, u); }}
          onView={goto}
        />
        <section className="view">
          <Viewer3D ref={viewer} plan={plan} options={options} />
          {busy && <BuildLoader title={status} />}
          {!busy && status && <div className="status" role="status">{status}</div>}
          <div className="hint">Drag to orbit · scroll to zoom · right-drag to pan</div>
        </section>
      </main>
    </>
  );
}
