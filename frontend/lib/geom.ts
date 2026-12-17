import { ITEM_NAMES } from './catalog';
import type { PlacedItem, PlanResponse, RectSpec } from './types';

/** Oriented rectangle in plan metres: centre, half width (along ang), half depth, angle. */
export interface OBB {
  cx: number;
  cy: number;
  hw: number;
  hd: number;
  ang: number;
}

// Pieces whose chairs stick out past the table top: [extra width, extra depth, forward shift].
const EXTRA: Record<string, [number, number, number]> = { dining: [0.7, 0.7, 0], desk: [0, 0.6, 0.3] };
// Flat things that other furniture may stand on.
const UNDER = new Set(['rug']);

/** Local (u, v) of a piece maps to plan (u cos r - v sin r, u sin r + v cos r); its back is at v = -d/2. */
export function footprint(it: Pick<PlacedItem, 'type' | 'cx' | 'cy' | 'w' | 'd' | 'rot'>): OBB {
  const [ew, ed, s] = EXTRA[it.type] ?? [0, 0, 0];
  return { cx: it.cx - Math.sin(it.rot) * s, cy: it.cy + Math.cos(it.rot) * s, hw: (it.w + ew) / 2, hd: (it.d + ed) / 2, ang: it.rot };
}

export const rectObb = (r: RectSpec): OBB => ({ cx: r.cx, cy: r.cy, hw: r.len / 2, hd: r.th / 2, ang: r.ang });

function reach(o: OBB, ux: number, uy: number) {
  const c = Math.cos(o.ang), s = Math.sin(o.ang);
  return o.hw * Math.abs(c * ux + s * uy) + o.hd * Math.abs(-s * ux + c * uy);
}

/** Separating-axis test; touching (within margin) does not count. */
export function overlaps(a: OBB, b: OBB, margin = 0.02) {
  for (const t of [a.ang, a.ang + Math.PI / 2, b.ang, b.ang + Math.PI / 2]) {
    const ux = Math.cos(t), uy = Math.sin(t);
    if (Math.abs((a.cx - b.cx) * ux + (a.cy - b.cy) * uy) >= reach(a, ux, uy) + reach(b, ux, uy) - margin) return false;
  }
  return true;
}

export function distToRect(x: number, y: number, r: RectSpec) {
  const c = Math.cos(r.ang), s = Math.sin(r.ang), dx = x - r.cx, dy = y - r.cy;
  const lu = Math.abs(dx * c + dy * s) - r.len / 2, lv = Math.abs(-dx * s + dy * c) - r.th / 2;
  return Math.hypot(Math.max(lu, 0), Math.max(lv, 0));
}

/** Names of what this piece runs into: other furniture and walls. */
export function clashes(it: PlacedItem, items: PlacedItem[], plan: PlanResponse): string[] {
  if (UNDER.has(it.type)) return [];
  const me = footprint(it), out: string[] = [];
  for (const o of items) {
    if (o.id === it.id || UNDER.has(o.type)) continue;
    if (overlaps(me, footprint(o))) out.push(ITEM_NAMES[o.type] ?? o.type);
  }
  if ([...plan.walls, ...plan.windows].some((w) => overlaps(me, rectObb(w), 0.03))) out.push('a wall');
  return [...new Set(out)];
}

/** Pull a piece flush against a parallel wall behind it when it is close (within 35 cm). */
export function snapToWall(it: PlacedItem, plan: PlanResponse): [number, number] {
  const nb = [Math.sin(it.rot), -Math.cos(it.rot)]; // back direction
  const bc = [it.cx + (nb[0] * it.d) / 2, it.cy + (nb[1] * it.d) / 2];
  let best: number | null = null;
  for (const w of [...plan.walls, ...plan.windows]) {
    if (Math.abs(Math.sin(w.ang - it.rot)) > 0.08) continue; // not parallel
    const t = (w.cx - bc[0]) * nb[0] + (w.cy - bc[1]) * nb[1];
    const gap = t - w.th / 2;
    if (gap < -0.08 || gap > 0.35) continue;
    const along = Math.abs((bc[0] - w.cx) * Math.cos(w.ang) + (bc[1] - w.cy) * Math.sin(w.ang));
    if (along > w.len / 2 + it.w / 4) continue;
    if (best === null || Math.abs(gap) < Math.abs(best)) best = gap;
  }
  return best === null ? [it.cx, it.cy] : [it.cx + nb[0] * best, it.cy + nb[1] * best];
}
