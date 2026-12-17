import * as THREE from 'three';
import { PIECES } from './furniture';
import { makeMaterials, type Mats } from './materials';
import { STYLES } from './styles';

/** Small 3/4-view pictures of each catalog piece, rendered once in the browser and cached. */
let renderer: THREE.WebGLRenderer | null = null;
let mats: Mats | null = null;
const cache = new Map<string, string>();

export function thumbnail(type: string, w: number, d: number, size = 160): string {
  const key = `${type}:${w}:${d}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    mats = makeMaterials(STYLES.Modern);
  }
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
