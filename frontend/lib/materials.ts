import * as THREE from 'three';
import type { StyleDef } from './styles';

let seed = 1;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export const shade = (hex: string, f: number) => {
  const c = new THREE.Color(hex);
  const h = { h: 0, s: 0, l: 0 };
  c.getHSL(h);
  c.setHSL(h.h, h.s, Math.min(1, Math.max(0, h.l * f)));
  return `#${c.getHexString()}`;
};

function canvasTexture(size: number, draw: (x: CanvasRenderingContext2D, n: number) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Procedural floor textures; each texture tile covers `unit` metres (see makeMaterials). */
export function floorTexture(kind: 'wood' | 'marble' | 'tile', base: string) {
  seed = 7;
  if (kind === 'wood')
    return canvasTexture(512, (x, n) => {
      const planks = 5, pw = n / planks;
      for (let p = 0; p < planks; p++) {
        let y = -rand() * n;
        while (y < n) {
          const len = n * (0.5 + rand() * 0.6);
          x.fillStyle = shade(base, 0.86 + rand() * 0.24);
          x.fillRect(p * pw, y, pw, len);
          x.globalAlpha = 0.12;
          x.strokeStyle = shade(base, 0.6);
          for (let k = 0; k < 7; k++) {
            const gx = p * pw + rand() * pw;
            x.beginPath();
            x.moveTo(gx, y);
            x.bezierCurveTo(gx + 6, y + len / 3, gx - 6, y + (2 * len) / 3, gx, y + len);
            x.stroke();
          }
          x.globalAlpha = 1;
          x.fillStyle = shade(base, 0.55);
          x.fillRect(p * pw, y, pw, 2);
          y += len;
        }
        x.fillStyle = shade(base, 0.55);
        x.fillRect(p * pw, 0, 2, n);
      }
    });
  if (kind === 'marble')
    return canvasTexture(512, (x, n) => {
      x.fillStyle = base;
      x.fillRect(0, 0, n, n);
      for (let k = 0; k < 26; k++) {
        x.globalAlpha = 0.06 + rand() * 0.12;
        x.strokeStyle = rand() > 0.85 ? '#b9a27a' : '#8d8f96';
        x.lineWidth = 0.6 + rand() * 2;
        x.beginPath();
        let px = rand() * n, py = 0;
        x.moveTo(px, py);
        while (py < n) {
          px += (rand() - 0.5) * 60;
          py += 20 + rand() * 40;
          x.lineTo(px, py);
        }
        x.stroke();
      }
      x.globalAlpha = 1;
      x.strokeStyle = shade(base, 0.82);
      x.lineWidth = 2;
      x.strokeRect(0, 0, n, n);
    });
  return canvasTexture(256, (x, n) => {
    x.fillStyle = base;
    x.fillRect(0, 0, n, n);
    x.fillStyle = shade(base, 0.97);
    x.fillRect(0, 0, n / 2, n / 2);
    x.fillRect(n / 2, n / 2, n / 2, n / 2);
    x.strokeStyle = shade(base, 0.78);
    x.lineWidth = 3;
    for (const v of [0, n / 2]) {
      x.beginPath();
      x.moveTo(v, 0);
      x.lineTo(v, n);
      x.moveTo(0, v);
      x.lineTo(n, v);
      x.stroke();
    }
  });
}

function rugTexture(a: string, b: string) {
  return canvasTexture(256, (x, n) => {
    x.fillStyle = b;
    x.fillRect(0, 0, n, n);
    x.strokeStyle = a;
    x.lineWidth = 10;
    x.strokeRect(14, 14, n - 28, n - 28);
    x.lineWidth = 3;
    x.strokeRect(32, 32, n - 64, n - 64);
    x.globalAlpha = 0.35;
    x.fillStyle = a;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if ((i + j) % 2 === 0) x.fillRect(48 + i * 27, 48 + j * 27, 14, 14);
  }, false);
}

export type Mats = ReturnType<typeof makeMaterials>;

export function makeMaterials(S: StyleDef) {
  const M = (color: string, rough = 0.8, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: metal > 0.5 ? 0.9 : 0.35, ...extra });
  const floor = M('#ffffff', S.floor[0] === 'marble' ? 0.18 : 0.55, 0, { map: floorTexture(S.floor[0], S.floor[1]) });
  floor.userData.unit = S.floor[0] === 'wood' ? 1.0 : 1.2;
  const wet = M('#ffffff', 0.3, 0, { map: floorTexture(S.wet[0], S.wet[1]) });
  wet.userData.unit = 1.2;
  return {
    floor, wet,
    wall: M(S.wall, 0.92), wallTop: M(S.wallTop, 0.7), wood: M(S.wood, 0.55), fabric: M(S.fabric, 0.95), fabric2: M(S.fabric2, 0.95),
    accent: M(S.accent, 0.8), metal: M(S.metal[0], S.metal[2], S.metal[1]), cabinet: M(S.cabinet, 0.5), counter: M(S.counter, 0.25),
    white: M('#f6f4ef', 0.9), linen: M('#ece8e0', 0.95), dark: M('#1a1b1e', 0.5), ceramic: M('#fbfbf9', 0.15), steel: M('#c9cbcf', 0.3, 0.85),
    screen: M('#0d0f12', 0.2, 0.1), glass: M('#bcd6e6', 0.05, 0, { transparent: true, opacity: 0.28 }), mirror: M('#dfe7ee', 0.05, 0.9),
    plant: M('#3f6b3a', 0.9), plant2: M('#58864a', 0.9), pot: M(S.decor ? shade(S.accent, 0.9) : '#e9e6df', 0.7), frame: M(S.wallTop, 0.6),
    shade: M('#fff6e6', 0.9, 0, { emissive: new THREE.Color(S.light), emissiveIntensity: 0.9 }), threshold: M('#c9c4ba', 0.6), ground: M('#c3cad6', 1),
    feature: S.feature ? M(S.feature, 0.85) : null, rug: M('#ffffff', 1, 0, { map: rugTexture(S.rug[0], S.rug[1]) }),
    books: S.books.map((c) => M(c, 0.8)),
  };
}
