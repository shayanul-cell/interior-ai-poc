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
  Scandinavian: {
    wall: '#f6f4ef', wallTop: '#d8d3c8', floor: ['wood', '#e0c9a6'], wet: ['tile', '#e9e9e6'],
    fabric: '#c9ccc9', fabric2: '#b9bdb9', accent: '#7a9a8a', wood: '#d9bf98', metal: ['#2a2a2a', 0.5, 0.45],
    cabinet: '#f2f1ec', counter: '#e9e4da', feature: '#a9b8ad', rug: ['#e7e1d6', '#cfc8bb'], light: '#fff4e2', lum: 1.1,
    books: ['#7a9a8a', '#e0c9a6', '#c9ccc9'], decor: true,
  },
  Japandi: {
    wall: '#ece6dc', wallTop: '#5a4a3c', floor: ['wood', '#b89470'], wet: ['tile', '#cfc8bd'],
    fabric: '#d8cfc0', fabric2: '#c9bfae', accent: '#3c3a36', wood: '#6b4f3a', metal: ['#2b2a28', 0.4, 0.5],
    cabinet: '#cdbfa8', counter: '#e4ddd1', feature: '#b5a892', rug: ['#cfc3b0', '#a8987f'], light: '#ffe6c4', lum: 1,
    books: ['#3c3a36', '#b5a892', '#8a6e55'], decor: false,
  },
  Industrial: {
    wall: '#d7d4cf', wallTop: '#3a3a3a', floor: ['tile', '#8d8b87'], wet: ['tile', '#7f7d79'],
    fabric: '#6b4a35', fabric2: '#5d4130', accent: '#b5562e', wood: '#5a3e2b', metal: ['#1f1f1f', 0.85, 0.4],
    cabinet: '#2f3133', counter: '#9c9993', feature: '#8a4b33', rug: ['#4a4a4a', '#9a8f80'], light: '#ffd29a', lum: 0.95,
    books: ['#b5562e', '#3a3a3a', '#9a8f80'], decor: true,
  },
  'Contemporary Indian': {
    wall: '#f3ead9', wallTop: '#5b2b2b', floor: ['marble', '#efe8dc'], wet: ['tile', '#d8cfc0'],
    fabric: '#b5523b', fabric2: '#d1a24a', accent: '#1f6f6b', wood: '#7a4b2a', metal: ['#b8893a', 0.9, 0.3],
    cabinet: '#e7dcc8', counter: '#2c2a28', feature: '#1f6f6b', rug: ['#a43d32', '#d1a24a'], light: '#ffcf90', lum: 1.05,
    books: ['#b5523b', '#1f6f6b', '#d1a24a'], decor: true,
  },
  'Traditional Indian': {
    wall: '#efdcb8', wallTop: '#6b2a1a', floor: ['tile', '#a65b3a'], wet: ['tile', '#c9b89a'],
    fabric: '#8e1f2c', fabric2: '#c6922e', accent: '#c6922e', wood: '#4a2c18', metal: ['#a87b2e', 0.9, 0.35],
    cabinet: '#5a3520', counter: '#3a2e26', feature: '#8e1f2c', rug: ['#8e1f2c', '#c6922e'], light: '#ffc27a', lum: 1,
    books: ['#8e1f2c', '#c6922e', '#2e4a3a'], decor: true,
  },
  Mediterranean: {
    wall: '#f7f3ea', wallTop: '#2f5d8a', floor: ['tile', '#c9835c'], wet: ['tile', '#e6e3dc'],
    fabric: '#e9e1d2', fabric2: '#3e6e9c', accent: '#2f5d8a', wood: '#9a7550', metal: ['#3a2e24', 0.6, 0.5],
    cabinet: '#f2efe7', counter: '#e8e0d0', feature: '#3e6e9c', rug: ['#3e6e9c', '#e9e1d2'], light: '#ffe3b8', lum: 1.1,
    books: ['#2f5d8a', '#c9835c', '#e9e1d2'], decor: true,
  },
  Bohemian: {
    wall: '#efe3cf', wallTop: '#6b3b2a', floor: ['wood', '#9b6a43'], wet: ['tile', '#d7c3a3'],
    fabric: '#b8603c', fabric2: '#6f7a3a', accent: '#d49a2a', wood: '#8a5a35', metal: ['#9a7a3a', 0.7, 0.4],
    cabinet: '#c7a77a', counter: '#e3d6c0', feature: '#c07a52', rug: ['#a8432f', '#e0b04a'], light: '#ffcd8a', lum: 1,
    books: ['#b8603c', '#6f7a3a', '#d49a2a'], decor: true,
  },
};

export const STYLE_NAMES = Object.keys(STYLES) as StyleName[];
