import type { StyleName } from './types';

/** One style = one palette + material choices. Geometry and layout never change between styles. */
export interface StyleDef {
  wall: string;
  wallTop: string;
  floor: ['wood' | 'marble' | 'tile', string];
  wet: ['wood' | 'marble' | 'tile', string];
  fabric: string;
  fabric2: string;
  accent: string;
  wood: string;
  metal: [string, number, number]; // colour, metalness, roughness
  cabinet: string;
  counter: string;
  feature: string | null; // accent wall behind bed / sofa
  rug: [string, string];
  light: string;
  lum: number;
  books: string[];
  decor: boolean;
}

export const STYLES: Record<StyleName, StyleDef> = {
  Modern: {
    wall: '#f1f0ec', wallTop: '#2c3038', floor: ['wood', '#c49a6c'], wet: ['tile', '#d9dadc'],
    fabric: '#50555e', fabric2: '#5b616b', accent: '#d9a33a', wood: '#a87b52', metal: ['#1d1e21', 0.6, 0.35],
    cabinet: '#f4f4f2', counter: '#e7e5e0', feature: '#2e3a46', rug: ['#8b8f96', '#d9d6cf'], light: '#fff1de', lum: 1,
    books: ['#2e3a46', '#d9a33a', '#8b8f96'], decor: true,
  },
  Contemporary: {
    wall: '#ebe4d9', wallTop: '#4a3b30', floor: ['wood', '#8a5a3a'], wet: ['tile', '#cfc6b8'],
    fabric: '#c2ab8e', fabric2: '#b39c80', accent: '#c0623b', wood: '#6e462b', metal: ['#8f7a55', 0.8, 0.35],
    cabinet: '#6e7a4c', counter: '#dcd4c6', feature: '#8b9a76', rug: ['#c0623b', '#e9dcc7'], light: '#ffd7a3', lum: 1,
    books: ['#c0623b', '#6e7a4c', '#e9dcc7'], decor: true,
  },
  Minimalist: {
    wall: '#f8f7f4', wallTop: '#c9c3b8', floor: ['wood', '#e3d4bd'], wet: ['tile', '#ecebe7'],
    fabric: '#ebe5da', fabric2: '#e2dbcf', accent: '#b9b2a5', wood: '#d6c2a3', metal: ['#c4c4c4', 0.5, 0.4],
    cabinet: '#f3f1ec', counter: '#f6f5f2', feature: null, rug: ['#e6e0d5', '#e6e0d5'], light: '#fff7ec', lum: 1.1,
    books: ['#d6c2a3', '#ebe5da', '#b9b2a5'], decor: false,
  },
  Luxury: {
    wall: '#e8e2d6', wallTop: '#1b2430', floor: ['marble', '#f2efea'], wet: ['marble', '#e9e4dc'],
    fabric: '#1f5a49', fabric2: '#1a4d3f', accent: '#c9a24a', wood: '#3b281c', metal: ['#c9a24a', 0.95, 0.22],
    cabinet: '#1d2a3a', counter: '#f0ece5', feature: '#1e3b34', rug: ['#1d2a3a', '#c9a24a'], light: '#ffcd8c', lum: 1.25,
    books: ['#1f5a49', '#c9a24a', '#7a1f2b'], decor: true,
  },
};

export const STYLE_NAMES = Object.keys(STYLES) as StyleName[];
