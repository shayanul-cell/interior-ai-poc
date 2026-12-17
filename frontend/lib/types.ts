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
}

export type StyleName = 'Modern' | 'Contemporary' | 'Minimalist' | 'Luxury';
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
}
