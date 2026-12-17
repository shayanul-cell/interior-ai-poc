import type { Design, FloorChoice, PlanResponse } from './types';

/** Furniture the user can add. Sizes in metres (w along the back wall, d front to back). */
export const CATALOG: { type: string; label: string; w: number; d: number; group: string }[] = [
  { group: 'Living', type: 'sofa', label: 'Sofa (3 seat)', w: 2.1, d: 0.9 },
  { group: 'Living', type: 'armchair', label: 'Armchair', w: 0.85, d: 0.85 },
  { group: 'Living', type: 'coffee', label: 'Coffee table', w: 1.1, d: 0.6 },
  { group: 'Living', type: 'tv', label: 'TV unit', w: 1.8, d: 0.45 },
  { group: 'Living', type: 'rug', label: 'Rug', w: 2.0, d: 1.4 },
  { group: 'Living', type: 'shelf', label: 'Bookshelf', w: 1.0, d: 0.35 },
  { group: 'Living', type: 'lounge', label: 'Lounge chairs pair', w: 1.4, d: 0.6 },
  { group: 'Living', type: 'plant', label: 'Plant', w: 0.45, d: 0.45 },
  { group: 'Dining', type: 'dining', label: 'Dining table, 6 chairs', w: 1.6, d: 0.9 },
  { group: 'Bedroom', type: 'bed', label: 'Double bed', w: 1.6, d: 2.0 },
  { group: 'Bedroom', type: 'bed', label: 'King bed', w: 1.9, d: 2.1 },
  { group: 'Bedroom', type: 'bed', label: 'Single bed', w: 0.95, d: 2.0 },
  { group: 'Bedroom', type: 'nightstand', label: 'Nightstand', w: 0.46, d: 0.4 },
  { group: 'Bedroom', type: 'wardrobe', label: 'Wardrobe', w: 1.8, d: 0.6 },
  { group: 'Study', type: 'desk', label: 'Desk with chair', w: 1.2, d: 0.6 },
  { group: 'Kitchen', type: 'counter', label: 'Kitchen counter', w: 1.8, d: 0.6 },
  { group: 'Kitchen', type: 'fridge', label: 'Fridge', w: 0.7, d: 0.7 },
  { group: 'Kitchen', type: 'washer', label: 'Washing machine', w: 0.6, d: 0.6 },
  { group: 'Bath', type: 'vanity', label: 'Vanity with mirror', w: 0.8, d: 0.5 },
  { group: 'Bath', type: 'wc', label: 'WC', w: 0.4, d: 0.7 },
  { group: 'Bath', type: 'shower', label: 'Shower', w: 0.9, d: 0.9 },
  { group: 'Other', type: 'pooja', label: 'Pooja unit', w: 0.8, d: 0.5 },
];

export const ITEM_NAMES: Record<string, string> = {
  sofa: 'Sofa', armchair: 'Armchair', coffee: 'Coffee table', tv: 'TV unit', rug: 'Rug', shelf: 'Bookshelf',
  lounge: 'Lounge chairs', plant: 'Plant', dining: 'Dining table', bed: 'Bed', nightstand: 'Nightstand',
  wardrobe: 'Wardrobe', desk: 'Desk', counter: 'Kitchen counter', fridge: 'Fridge', washer: 'Washing machine',
  vanity: 'Vanity', wc: 'WC', shower: 'Shower', pooja: 'Pooja unit',
};

export const FLOORS: FloorChoice[] = [
  { name: 'Oak', kind: 'wood', color: '#c49a6c' },
  { name: 'Walnut', kind: 'wood', color: '#7a5034' },
  { name: 'Light ash', kind: 'wood', color: '#e3d4bd' },
  { name: 'Grey oak', kind: 'wood', color: '#a49d92' },
  { name: 'White marble', kind: 'marble', color: '#f2efea' },
  { name: 'Black marble', kind: 'marble', color: '#3a3b3f' },
  { name: 'Grey tile', kind: 'tile', color: '#c9cacd' },
  { name: 'Sand tile', kind: 'tile', color: '#ddd0b8' },
  { name: 'Terracotta', kind: 'tile', color: '#c0714d' },
  { name: 'Sage tile', kind: 'tile', color: '#a9b8a0' },
];

export const PAINTS: { name: string; color: string }[] = [
  { name: 'Warm white', color: '#f1f0ec' },
  { name: 'Greige', color: '#d8d0c4' },
  { name: 'Sage', color: '#b7c4ad' },
  { name: 'Sky', color: '#bfd3e2' },
  { name: 'Blush', color: '#ecd2cb' },
  { name: 'Ochre', color: '#ddb56f' },
  { name: 'Terracotta', color: '#c98b6b' },
  { name: 'Navy', color: '#33435e' },
  { name: 'Forest', color: '#3f5a48' },
  { name: 'Charcoal', color: '#43464c' },
];

export const FABRICS: { name: string; color: string }[] = [
  { name: 'Charcoal', color: '#50555e' },
  { name: 'Linen', color: '#d9cfbf' },
  { name: 'Camel', color: '#b08a5e' },
  { name: 'Olive', color: '#6e7a4c' },
  { name: 'Emerald', color: '#1f5a49' },
  { name: 'Navy', color: '#2b3a57' },
  { name: 'Rust', color: '#a8532f' },
  { name: 'Blush', color: '#d6a7a0' },
];

export function designFromPlan(plan: PlanResponse): Design {
  return { items: plan.items.map((it, i) => ({ ...it, id: i + 1 })), rooms: {} };
}

/** Saved designs are kept per drawing in this browser. */
export function designKey(plan: PlanResponse) {
  return `interior-design:v1:${plan.file}:${plan.stats.walls}:${plan.stats.rooms}:${plan.size.map((v) => v.toFixed(2)).join('x')}`;
}

export function loadDesign(plan: PlanResponse): Design | null {
  try {
    const raw = localStorage.getItem(designKey(plan));
    if (!raw) return null;
    const d = JSON.parse(raw) as Design;
    return Array.isArray(d.items) && d.rooms && typeof d.rooms === 'object' ? d : null;
  } catch {
    return null;
  }
}

export function saveDesign(plan: PlanResponse, d: Design) {
  try {
    localStorage.setItem(designKey(plan), JSON.stringify(d));
  } catch {
    /* storage full or blocked: design still works for this visit */
  }
}

/** Room whose floor contains point (x, y) in plan metres, or null. */
export function roomAt(plan: PlanResponse, x: number, y: number): number | null {
  for (const r of plan.rooms) {
    for (const [a, b, c, d] of r.floor) if (x >= a && x <= c && y >= b && y <= d) return r.id;
  }
  return null;
}
