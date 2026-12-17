import * as THREE from 'three';
import { PIECES } from './furniture';
import { floorTexture, makeMaterials, type Mats } from './materials';
import { STYLES } from './styles';
import type { StyleName } from './types';

/** Small 3/4-view pictures of each catalog piece, rendered once in the browser and cached. */
let renderer: THREE.WebGLRenderer | null = null;
const matsByStyle = new Map<StyleName, Mats>();
const cache = new Map<string, string>();

export function thumbnail(type: string, w: number, d: number, size = 160, style: StyleName = 'Modern'): string {
  const key = `${type}:${w}:${d}:${size}:${style}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  }
  if (!matsByStyle.has(style)) matsByStyle.set(style, makeMaterials(STYLES[style]));
  const mats = matsByStyle.get(style);
  renderer.setSize(size, size, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#9a9184', 1.6));
  const sun = new THREE.DirectionalLight('#fff4e6', 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const g = new THREE.Group();
  PIECES[type]?.(g, { type, room: 0, cx: 0, cy: 0, rot: 0, w, d }, mats!, { cutaway: true, hasFeature: false });
  scene.add(g);
  const bb = new THREE.Box3().setFromObject(g), c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
  const r = Math.max(s.x, s.y, s.z) * 0.62 + 0.05;
  const cam = new THREE.OrthographicCamera(-r, r, r, -r, 0.1, 50);
  cam.position.set(c.x + 3, c.y + 2.6, c.z + 3.4);
  cam.lookAt(c);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL('image/png');
  g.traverse((n) => (n as THREE.Mesh).geometry?.dispose());
  cache.set(key, url);
  return url;
}

const swatchCache = new Map<string, string>();

/** A small picture of a floor/wood material (the same procedural texture the 3D view uses). */
export function materialImage(kind: 'wood' | 'marble' | 'tile', color: string, px = 160): string {
  const key = `${kind}:${color}:${px}`;
  const hit = swatchCache.get(key);
  if (hit) return hit;
  const tex = floorTexture(kind, color);
  const src = tex.image as HTMLCanvasElement;
  const c = document.createElement('canvas');
  c.width = c.height = px;
  c.getContext('2d')!.drawImage(src, 0, 0, src.width / 2, src.height / 2, 0, 0, px, px);
  const url = c.toDataURL('image/png');
  tex.dispose();
  swatchCache.set(key, url);
  return url;
}
