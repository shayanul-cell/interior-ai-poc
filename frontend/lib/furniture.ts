import * as THREE from 'three';
import type { Item } from './types';
import type { Mats } from './materials';

/**
 * Parametric furniture, built in a local frame: origin at footprint centre, width along +u,
 * depth along v with the BACK at v = -d/2 (against the wall) and the FRONT at v = +d/2.
 * Plan (u, v) maps to three.js (x, -z); y is up.
 */
export function box(p: THREE.Object3D, u: number, v: number, y: number, w: number, d: number, h: number, mat: THREE.Material, cast = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(u, y + h / 2, -v);
  m.castShadow = cast;
  m.receiveShadow = true;
  p.add(m);
  return m;
}

function cyl(p: THREE.Object3D, u: number, v: number, y: number, r: number, h: number, mat: THREE.Material, rTop = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, 24), mat);
  m.position.set(u, y + h / 2, -v);
  m.castShadow = m.receiveShadow = true;
  p.add(m);
  return m;
}

function ball(p: THREE.Object3D, u: number, v: number, y: number, r: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat);
  m.position.set(u, y, -v);
  m.castShadow = true;
  p.add(m);
  return m;
}

function sub(p: THREE.Object3D, u: number, v: number, rot: number) {
  const g = new THREE.Group();
  g.position.set(u, 0, -v);
  g.rotation.y = rot;
  p.add(g);
  return g;
}

type Builder = (g: THREE.Group, it: Item, m: Mats, ctx: { cutaway: boolean; hasFeature: boolean }) => void;

export const PIECES: Record<string, Builder> = {
  bed(g, { w, d }, m, ctx) {
    box(g, 0, 0, 0, w, d, 0.3, m.wood);
    box(g, 0, 0.03, 0.3, w - 0.06, d - 0.12, 0.2, m.white);
    box(g, 0, -d / 2 + 0.05, 0, w + 0.12, 0.1, 1.1, ctx.hasFeature ? m.fabric : m.wood);
    for (const s of [-1, 1]) box(g, (s * w) / 4, -d / 2 + 0.33, 0.5, w / 2 - 0.12, 0.34, 0.13, m.linen);
    box(g, 0, d / 2 - 0.4, 0.5, w + 0.02, 0.55, 0.03, m.accent);
  },
  nightstand(g, _it, m) {
    box(g, 0, 0, 0, 0.46, 0.4, 0.5, m.wood);
    cyl(g, 0, -0.05, 0.5, 0.05, 0.28, m.metal);
    cyl(g, 0, -0.05, 0.74, 0.15, 0.2, m.shade, 0.1);
  },
  wardrobe(g, { w, d }, m) {
    box(g, 0, 0, 0, w, d, 2.2, m.cabinet);
    const n = Math.max(2, Math.round(w / 0.6));
    for (let k = 1; k < n; k++) box(g, -w / 2 + (k * w) / n, d / 2 + 0.003, 0.05, 0.012, 0.006, 2.1, m.dark, false);
    for (let k = 0; k < n; k++) box(g, -w / 2 + ((k + 0.5) * w) / n + (k % 2 ? -1 : 1) * (w / n / 2 - 0.08), d / 2 + 0.02, 0.9, 0.02, 0.03, 0.4, m.metal, false);
  },
  sofa(g, { w, d }, m) {
    for (const s of [-1, 1]) for (const t of [-1, 1]) cyl(g, s * (w / 2 - 0.1), t * (d / 2 - 0.1), 0, 0.025, 0.1, m.metal);
    box(g, 0, 0, 0.1, w, d, 0.3, m.fabric);
    box(g, 0, -d / 2 + 0.11, 0.1, w, 0.22, 0.72, m.fabric);
    for (const s of [-1, 1]) box(g, s * (w / 2 - 0.1), 0, 0.1, 0.2, d, 0.55, m.fabric);
    const cw = (w - 0.4) / 3;
    for (let k = 0; k < 3; k++) box(g, -w / 2 + 0.2 + (k + 0.5) * cw, 0.08, 0.4, cw - 0.03, d - 0.3, 0.12, m.fabric2);
    for (const s of [-1, 1]) box(g, s * (w / 2 - 0.42), -d / 2 + 0.3, 0.52, 0.42, 0.14, 0.38, m.accent).rotation.x = -0.25;
  },
  armchair(g, _it, m) {
    box(g, 0, 0, 0.1, 0.85, 0.85, 0.3, m.fabric);
    box(g, 0, -0.33, 0.1, 0.85, 0.2, 0.68, m.fabric);
    for (const s of [-1, 1]) box(g, s * 0.35, 0, 0.1, 0.15, 0.85, 0.5, m.fabric);
    box(g, 0, 0.08, 0.4, 0.52, 0.6, 0.1, m.fabric2);
    for (const s of [-1, 1]) for (const t of [-1, 1]) cyl(g, s * 0.36, t * 0.36, 0, 0.022, 0.1, m.metal);
  },
  coffee(g, { w, d }, m) {
    box(g, 0, 0, 0.36, w, d, 0.05, m.wood);
    for (const s of [-1, 1]) for (const t of [-1, 1]) cyl(g, s * (w / 2 - 0.06), t * (d / 2 - 0.06), 0, 0.02, 0.36, m.metal);
  },
  rug(g, { w, d }, m) {
    box(g, 0, 0, 0.002, w, d, 0.012, m.rug, false);
  },
  tv(g, { w, d }, m) {
    box(g, 0, 0, 0.12, w, d, 0.42, m.cabinet);
    for (const s of [-1, 1]) cyl(g, s * (w / 2 - 0.08), 0, 0, 0.02, 0.12, m.metal);
    box(g, 0, -d / 2 + 0.02, 0.95, 1.3, 0.04, 0.75, m.screen);
  },
  dining(g, { w, d }, m) {
    box(g, 0, 0, 0.72, w, d, 0.04, m.wood);
    for (const s of [-1, 1]) for (const t of [-1, 1]) box(g, s * (w / 2 - 0.08), t * (d / 2 - 0.08), 0, 0.05, 0.05, 0.72, m.wood);
    const seats: [number, number, number][] = [
      [-w / 4, -d / 2 - 0.3, 0], [w / 4, -d / 2 - 0.3, 0], [-w / 4, d / 2 + 0.3, Math.PI], [w / 4, d / 2 + 0.3, Math.PI],
      [-w / 2 - 0.3, 0, -Math.PI / 2], [w / 2 + 0.3, 0, Math.PI / 2],
    ];
    for (const [u, v, r] of seats) {
      const c = sub(g, u, v, r);
      box(c, 0, 0, 0.44, 0.44, 0.44, 0.05, m.fabric2);
      box(c, 0, -0.2, 0.49, 0.44, 0.04, 0.42, m.fabric2);
      for (const s of [-1, 1]) for (const t of [-1, 1]) box(c, s * 0.19, t * 0.19, 0, 0.03, 0.03, 0.44, m.metal);
    }
    cyl(g, 0, 0, 0.76, 0.07, 0.22, m.pot);
    ball(g, 0, 0, 1.0, 0.1, m.plant2);
  },
  counter(g, it, m, ctx) {
    const { w, d } = it;
    box(g, 0, 0.02, 0, w, d - 0.05, 0.1, m.dark);
    box(g, 0, 0, 0.1, w, d, 0.76, m.cabinet);
    box(g, 0, 0.01, 0.86, w + 0.02, d + 0.02, 0.04, m.counter);
    box(g, 0, -d / 2 + 0.006, 0.9, w, 0.012, 0.55, m.wet, false);
    if (!ctx.cutaway) box(g, 0, -d / 2 + 0.175, 1.45, w, 0.35, 0.72, m.cabinet);
    const n = Math.max(1, Math.round(w / 0.6));
    for (let k = 1; k < n; k++) box(g, -w / 2 + (k * w) / n, d / 2 + 0.002, 0.12, 0.01, 0.004, 0.7, m.dark, false);
    if (!it.plain && w >= 1.5) {
      box(g, -w / 4, 0.02, 0.9, 0.62, 0.42, 0.012, m.steel, false);
      cyl(g, -w / 4, -0.2, 0.9, 0.015, 0.3, m.steel);
      box(g, w / 4, 0.02, 0.9, 0.6, 0.5, 0.012, m.screen, false);
    }
  },
  fridge(g, _it, m) {
    box(g, 0, 0, 0, 0.7, 0.7, 1.85, m.steel);
    box(g, 0.28, 0.36, 0.9, 0.02, 0.03, 0.6, m.dark, false);
  },
  shower(g, _it, m) {
    box(g, 0, 0, 0, 0.9, 0.9, 0.05, m.ceramic);
    box(g, 0, 0.445, 0.05, 0.9, 0.01, 1.95, m.glass, false);
    cyl(g, 0, -0.38, 1.9, 0.1, 0.02, m.steel);
  },
  wc(g, _it, m) {
    box(g, 0, -0.26, 0, 0.4, 0.18, 0.8, m.ceramic);
    cyl(g, 0, 0.06, 0, 0.17, 0.4, m.ceramic, 0.2);
  },
  vanity(g, { w, d }, m) {
    box(g, 0, 0, 0.12, w, d, 0.68, m.cabinet);
    box(g, 0, 0.02, 0.8, 0.44, 0.34, 0.1, m.ceramic);
    box(g, 0, -d / 2 + 0.01, 1.15, 0.6, 0.02, 0.8, m.mirror, false);
  },
  desk(g, { w, d }, m) {
    box(g, 0, 0, 0.72, w, d, 0.035, m.wood);
    for (const s of [-1, 1]) box(g, s * (w / 2 - 0.03), 0, 0, 0.04, d - 0.04, 0.72, m.metal);
    box(g, 0, -0.12, 0.755, 0.55, 0.03, 0.34, m.screen);
    const c = sub(g, 0, d / 2 + 0.35, 0);
    box(c, 0, 0, 0.45, 0.48, 0.46, 0.06, m.fabric2);
    box(c, 0, 0.21, 0.5, 0.46, 0.05, 0.5, m.fabric2);
    cyl(c, 0, 0, 0, 0.03, 0.45, m.metal);
  },
  shelf(g, { w, d }, m) {
    box(g, 0, 0, 0, w, d, 1.8, m.wood);
    for (let k = 0; k < 4; k++) {
      box(g, 0, 0.02, 0.15 + k * 0.42, w - 0.06, d - 0.03, 0.3, m.dark, false);
      let u = -w / 2 + 0.06, b = k;
      while (u < w / 2 - 0.12) {
        const bw = 0.03 + ((b * 7) % 5) * 0.012;
        box(g, u + bw / 2, 0.04, 0.17 + k * 0.42, bw, d - 0.1, 0.22 + ((b * 3) % 4) * 0.02, m.books[b % m.books.length], false);
        u += bw + 0.005;
        b++;
      }
    }
  },
  plant(g, _it, m) {
    cyl(g, 0, 0, 0, 0.15, 0.42, m.pot, 0.18);
    ball(g, 0, 0, 0.78, 0.3, m.plant);
    ball(g, 0.1, 0.08, 1.02, 0.2, m.plant2);
  },
  lounge(g, _it, m) {
    for (const s of [-1, 1]) {
      const c = sub(g, s * 0.45, 0, 0);
      box(c, 0, 0, 0.35, 0.5, 0.5, 0.06, m.wood);
      box(c, 0, -0.22, 0.4, 0.5, 0.05, 0.45, m.wood);
      for (const a of [-1, 1]) for (const b of [-1, 1]) box(c, a * 0.22, b * 0.22, 0, 0.03, 0.03, 0.35, m.metal);
    }
    cyl(g, 0, 0.1, 0, 0.22, 0.45, m.wood);
  },
  pooja(g, { w, d }, m) {
    box(g, 0, 0, 0, w, d, 0.75, m.wood);
    box(g, 0, -0.1, 0.75, w, 0.25, 0.9, m.wood);
    box(g, 0, 0.04, 0.85, w - 0.2, 0.02, 0.6, m.accent, false);
  },
  washer(g, _it, m) {
    box(g, 0, 0, 0, 0.6, 0.6, 0.85, m.white);
    cyl(g, 0, 0.3, 0.4, 0.18, 0.02, m.dark).rotation.x = Math.PI / 2;
  },
};
