import { designKey } from './catalog';
import type { PlanResponse, Review, ReviewMark } from './types';

export const emptyReview = (): Review => ({ marks: {}, added: [], history: [] });

const key = (plan: PlanResponse) => `${designKey(plan)}:review`;

export function loadReview(plan: PlanResponse): Review {
  try {
    const r = JSON.parse(localStorage.getItem(key(plan)) || 'null') as Review | null;
    return r && r.marks && Array.isArray(r.history) ? { ...r, added: r.added ?? [] } : emptyReview();
  } catch {
    return emptyReview();
  }
}

export function saveReview(plan: PlanResponse, r: Review) {
  try {
    localStorage.setItem(key(plan), JSON.stringify(r));
  } catch {
    /* storage blocked: review still works for this visit */
  }
}

const now = () => new Date().toISOString();

/** Set or clear a mark, logging the change. Corrections keep the extracted value in the log. */
export function mark(r: Review, id: string, m: ReviewMark | null, change: string): Review {
  const marks = { ...r.marks };
  if (m) marks[id] = m;
  else delete marks[id];
  return { ...r, marks, history: [{ at: now(), id, change }, ...r.history].slice(0, 300) };
}

export function addMissing(r: Review, kind: string, room: number | null, note: string): Review {
  const id = `U${r.added.length + 1}`;
  return { ...r, added: [...r.added, { id, kind, room, note, at: now() }], history: [{ at: now(), id, change: `Reported missing ${kind}: ${note}` }, ...r.history] };
}

/** The plan as the 3D/2D views should show it: rejected doors and windows taken out. */
export function reviewedPlan(plan: PlanResponse, r: Review): PlanResponse {
  const gone = (prefix: string, i: number) => r.marks[`${prefix}${i + 1}`]?.state === 'rejected';
  if (!Object.values(r.marks).some((m) => m.state === 'rejected')) return plan;
  return {
    ...plan,
    doors: plan.doors.filter((_, i) => !gone('D', i)),
    windows: plan.windows.filter((_, i) => !gone('W', i)),
  };
}
