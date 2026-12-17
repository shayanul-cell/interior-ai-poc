/** Scene description returned by the backend (`POST /api/plans`). All lengths in metres, plan centred on 0,0. */
export type Vec2 = [number, number];

export interface RectSpec {
  cx: number;
  cy: number;
  len: number;
  th: number;
  ang: number;
}

export interface Door {
  hinge: Vec2;
  closed: Vec2;
  open: Vec2;
  width: number;
  lintel: RectSpec;
}

export type RoomType =
  | 'bedroom' | 'living' | 'dining' | 'kitchen' | 'bath' | 'study'
  | 'balcony' | 'pooja' | 'utility' | 'corridor' | 'garage' | 'closet';

export interface Room {
  id: number;
  name: string;
  type: RoomType;
  typeGuessed: boolean;
  label: string | null;
  area: number;
  size: Vec2;
  center: Vec2;
  bbox: [number, number, number, number];
  floor: [number, number, number, number][];
  camera: { eye: [number, number, number]; target: [number, number, number] };
}

export interface Item {
  type: string;
  room: number;
  cx: number;
  cy: number;
  rot: number;
  w: number;
  d: number;
  decor?: boolean;
  plain?: boolean;
}

export interface PlanResponse {
  file: string;
  units: { unit: string; source: string };
  size: Vec2;
  walls: RectSpec[];
  doors: Door[];
  windows: RectSpec[];
  rooms: Room[];
  slab: [number, number, number, number][];
  items: Item[];
  warnings: string[];
  stats: { walls: number; doors: number; windows: number; rooms: number; items: number; ms: number };
  analysis: Analysis | null;
}

export type StyleName =
  | 'Modern' | 'Contemporary' | 'Minimalist' | 'Luxury' | 'Scandinavian' | 'Japandi' | 'Industrial'
  | 'Contemporary Indian' | 'Traditional Indian' | 'Mediterranean' | 'Bohemian';
export type WallMode = 'cut' | 'full';
export type View = { kind: 'overview' } | { kind: 'top' } | { kind: 'room'; roomId: number };

export interface ViewOptions {
  style: StyleName;
  walls: WallMode;
  furniture: boolean;
  labels: boolean;
}

/** An editable furniture piece: the backend's auto layout plus anything the user adds. */
export interface PlacedItem extends Item {
  id: number;
  user?: boolean;
  color?: string; // main colour override (fabric, cabinet or wood)
}

export type FloorKind = 'wood' | 'marble' | 'tile';

export interface FloorChoice {
  name: string;
  kind: FloorKind;
  color: string;
}

/** Per-room finishes chosen by the user; anything unset follows the global style. */
export interface RoomFinish {
  name?: string;
  floor?: FloorChoice;
  wall?: string;
  fabric?: string;
}

export interface Design {
  items: PlacedItem[];
  rooms: Record<number, RoomFinish>;
  style?: StyleName; // the moodboard picked for the whole home
}

/* ---- Architectural analysis (traceable extraction) ---- */
export type Status = 'detected' | 'calculated' | 'inferred' | 'uncertain' | 'conflicting' | 'not available';

/** One extracted element. Fields beyond the common ones depend on its kind. */
export interface El {
  id: string;
  type?: string;
  status: Status;
  method: string;
  confidence: number;
  layer: string | null;
  handle: string | null;
  pos?: Vec2;
  room?: number | null;
  roomName?: string | null;
  [k: string]: unknown;
}

export interface RoomReport {
  id: number;
  name: string;
  type: RoomType;
  nameStatus: Status;
  nameSource: string;
  typeStatus: Status;
  area: number;
  size: Vec2;
  perimeter: number;
  center: Vec2;
  bbox: [number, number, number, number];
  ceilingHeight: number | null;
  falseCeiling: number | null;
  doors: string[];
  windows: string[];
  electrical: Record<string, number>;
  plumbing: Record<string, number>;
  furniture: Record<string, number>;
  status: Status;
  method: string;
  confidence: number;
  layer: string | null;
  handle: string | null;
  statedSize?: { size: Vec2; text: string; handle: string; layer: string };
}

export interface Analysis {
  summary: { label: string; value: string | null; status: Status }[];
  rooms: RoomReport[];
  walls: El[];
  doors: El[];
  windows: El[];
  columns: El[];
  electrical: El[];
  plumbing: El[];
  ceiling: El[];
  furniture: El[];
  finishes: El[];
  notes: { text: string; layer: string; handle: string; pos: Vec2 }[];
  missing: { item: string; detail: string }[];
  conflicts: { item: string; detail: string; handle?: string; layer?: string; room?: number }[];
  inventory: {
    entities: number;
    byType: Record<string, number>;
    layers: { name: string; category: string; entities: Record<string, number>; total: number }[];
    blocks: { name: string; count: number; category: string; type: string | null }[];
    texts: number;
    space: string;
    truncated: boolean;
  };
  quality: { elements: number; confidence: number | null };
  drawing: { layers: { name: string; category: string; segs: number[] }[]; texts: [number, number, string, string][]; sampled: boolean };
}

/** The user's review of the extraction: verifications, corrections (originals kept), reports of missing items. */
export interface ReviewMark {
  state: 'verified' | 'rejected' | 'corrected';
  value?: Record<string, string | number>;
}
export interface Review {
  marks: Record<string, ReviewMark>;
  added: { id: string; kind: string; room: number | null; note: string; at: string }[];
  history: { at: string; id: string; change: string }[];
  approved?: string;
}
