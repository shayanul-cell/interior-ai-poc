import type { PlanResponse } from './types';

async function asPlan(res: Response): Promise<PlanResponse> {
  if (res.ok) return res.json();
  let msg = `Server error ${res.status}`;
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') msg = body.detail;
  } catch {
    /* keep generic message */
  }
  throw new Error(msg);
}

export async function uploadPlan(file: File, units: string): Promise<PlanResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('units', units);
  return asPlan(await fetch('/api/plans', { method: 'POST', body: form }));
}

export async function samplePlan(units: string): Promise<PlanResponse> {
  return asPlan(await fetch(`/api/plans/sample?units=${encodeURIComponent(units)}`));
}

export interface ChatReply {
  reply: string;
  design: import('./types').Design | null;
  style: string | null;
  changes: string[];
  highlight: { item?: number; room?: number } | null;
  engine: string;
}

export async function sendChat(ctx: Record<string, unknown>): Promise<ChatReply> {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ctx) });
  if (res.ok) return res.json();
  let msg = `Server error ${res.status}`;
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') msg = body.detail;
  } catch {
    /* keep generic message */
  }
  throw new Error(msg);
}
