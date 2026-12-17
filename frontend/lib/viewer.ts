import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { PIECES, box } from './furniture';
import { roomAt } from './catalog';
import { floorTexture, makeMaterials, shade, type Mats } from './materials';
import { STYLES } from './styles';
import type { Design, PlacedItem, PlanResponse, RectSpec, View, ViewOptions } from './types';

/** Events the viewer reports back to React while the user edits. */
export interface ViewerEvents {
  onSelect?: (id: number | null) => void;
  onRoomPick?: (roomId: number) => void;
  onDesign?: (d: Design) => void;
}

const FULL_HEIGHT = 2.8;
const CUT_HEIGHT = 1.15;

/** Framework-free three.js scene. React owns the UI and calls these methods. */
export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.05, 500);
  private controls: OrbitControls;
  private sun = new THREE.DirectionalLight('#fff1dc', 1.7);
  private root: THREE.Group | null = null;
  private sprites: THREE.Sprite[] = [];
  private plan: PlanResponse | null = null;
  private opts: ViewOptions = { style: 'Modern', walls: 'cut', furniture: true, labels: true };
  private view: View = { kind: 'overview' };
  private dirty = true;
  private anim: ((t: number) => void) | null = null;
  private grow: ((t: number) => boolean) | null = null; // construction animation after a new plan
  private design: Design | null = null;
  private editing = false;
  private selected: number | null = null;
  private groups = new Map<number, THREE.Group>();
  private floors: THREE.Mesh[] = [];
  private helper: THREE.BoxHelper | null = null;
  private ray = new THREE.Raycaster();
  private drag: { id: number; off: THREE.Vector3; moved: boolean } | null = null;
  private down: { x: number; y: number } | null = null;
  events: ViewerEvents = {};
  private raf = 0;
  private ro: ResizeObserver;

  constructor(private host: HTMLElement) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false; // scene is static: re-render shadows only after a rebuild
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.92;
    r.domElement.style.display = 'block';
    host.appendChild(r.domElement);

    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(r), 0.04).texture;
    this.scene.add(new THREE.HemisphereLight('#f4f6ff', '#8f8676', 0.35));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);

    this.camera.position.set(10, 12, 12);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', () => (this.dirty = true));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    // Capture phase on the host runs before OrbitControls' own listener on the canvas.
    host.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    this.resize();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.anim?.(t);
      if (this.grow) {
        if (this.grow(t)) this.grow = null;
        this.dirty = true;
      }
      if (this.controls.update()) this.dirty = true;
      if (this.dirty) {
        r.render(this.scene, this.camera);
        this.dirty = false;
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.host.removeEventListener('pointerdown', this.onDown, true);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.ro.disconnect();
    this.clear();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setBackground(color: string) {
    this.scene.background = new THREE.Color(color);
    this.dirty = true;
  }

  /** New plan: build with the construction animation. Same plan, new design: rebuild quietly. */
  setScene(plan: PlanResponse | null, design: Design | null) {
    if (plan !== this.plan) {
      this.plan = plan;
      this.design = design;
      this.selected = null;
      this.view = { kind: 'overview' };
      this.build(true);
      if (plan) this.setView({ kind: 'overview' });
      return;
    }
    if (design === this.design) return; // our own edit coming back from React
    this.design = design;
    if (this.selected != null && !design?.items.some((i) => i.id === this.selected)) this.selected = null;
    this.build();
  }

  setEditing(on: boolean) {
    this.editing = on;
    if (!on) this.select(null);
    this.host.style.cursor = on ? 'pointer' : '';
  }

  setSelected(id: number | null) {
    if (id !== this.selected) this.select(id, false);
  }

  private select(id: number | null, notify = true) {
    this.selected = id;
    if (this.helper) {
      this.scene.remove(this.helper);
      this.helper.dispose();
      this.helper = null;
    }
    const g = id != null ? this.groups.get(id) : undefined;
    if (g) {
      this.helper = new THREE.BoxHelper(g, 0xe0115f);
      this.scene.add(this.helper);
    }
    this.dirty = true;
    if (notify) this.events.onSelect?.(id);
  }

  private pointer(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private floorPoint(e: PointerEvent) {
    this.ray.setFromCamera(this.pointer(e), this.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : null;
  }

  private onDown = (e: PointerEvent) => {
    if (!this.editing || !this.plan || e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY };
    this.ray.setFromCamera(this.pointer(e), this.camera);
    const hit = this.ray.intersectObjects([...this.groups.values()], true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && o.userData.itemId == null) o = o.parent;
    if (!o) return; // empty space: let the camera orbit
    const id = o.userData.itemId as number;
    this.select(id);
    const p = this.floorPoint(e);
    if (!p) return;
    this.controls.enabled = false;
    this.drag = { id, off: p.sub(o.position), moved: false };
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const g = this.groups.get(this.drag.id), p = this.floorPoint(e);
    if (!g || !p) return;
    p.sub(this.drag.off);
    g.position.set(Math.round(p.x * 20) / 20, 0, Math.round(p.z * 20) / 20);
    this.drag.moved = true;
    this.helper?.update();
    this.dirty = true;
  };

  private onUp = (e: PointerEvent) => {
    const drag = this.drag, down = this.down;
    this.drag = null;
    this.down = null;
    this.controls.enabled = true;
    if (drag?.moved && this.plan && this.design) {
      const g = this.groups.get(drag.id)!;
      const cx = g.position.x, cy = -g.position.z;
      const room = roomAt(this.plan, cx, cy);
      const items = this.design.items.map((it) => (it.id === drag.id ? { ...it, cx, cy, room: room ?? it.room, user: true } : it));
      this.design = { ...this.design, items };
      this.renderer.shadowMap.needsUpdate = true;
      this.events.onDesign?.(this.design);
      return;
    }
    // A click (not a camera drag) on empty floor picks that room; on nothing clears the selection.
    if (!drag && down && this.editing && this.plan && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      this.ray.setFromCamera(this.pointer(e), this.camera);
      const hit = this.ray.intersectObjects(this.floors, false)[0];
      this.select(null);
      if (hit) this.events.onRoomPick?.(hit.object.userData.roomId as number);
    }
  };

  setOptions(o: ViewOptions) {
    const changed = JSON.stringify(o) !== JSON.stringify(this.opts);
    this.opts = { ...o };
    if (changed) this.build();
  }

  /** Test hook: jump to the end of a camera move and draw now. */
  settle() {
    this.anim?.(performance.now() + 1e6);
    if (this.grow?.(performance.now() + 1e6)) this.grow = null;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setView(v: View) {
    const plan = this.plan;
    const wasRoom = this.view.kind === 'room';
    this.view = v;
    if (this.opts.walls === 'cut' && wasRoom !== (v.kind === 'room')) this.build();
    for (const s of this.sprites) s.visible = this.opts.labels && v.kind !== 'room';
    this.camera.fov = v.kind === 'room' ? 62 : 50;
    this.camera.updateProjectionMatrix();
    if (!plan) return;
    const span = Math.max(plan.size[0], plan.size[1]);
    if (v.kind === 'overview') this.fly(new THREE.Vector3(span * 0.5, span * 1.05, span * 0.62), new THREE.Vector3(0, 0, 0));
    if (v.kind === 'top') this.fly(new THREE.Vector3(0, span * 1.45, 0.01), new THREE.Vector3(0, 0, 0));
    if (v.kind === 'room') {
      const room = plan.rooms.find((r) => r.id === v.roomId);
      if (!room) return;
      const { eye, target } = room.camera;
      this.fly(new THREE.Vector3(eye[0], eye[2], -eye[1]), new THREE.Vector3(target[0], target[2], -target[1]), 1000);
    }
    this.controls.minDistance = v.kind === 'room' ? 0.1 : 2;
  }

  private fly(pos: THREE.Vector3, tgt: THREE.Vector3, ms = 800) {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone(), start = performance.now();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 1;
    this.anim = (now) => {
      const k = Math.min(1, (now - start) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, tgt, e);
      this.dirty = true;
      if (k >= 1) this.anim = null;
    };
  }

  private resize() {
    const w = this.host.clientWidth, h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private clear() {
    if (this.helper) {
      this.scene.remove(this.helper);
      this.helper.dispose();
      this.helper = null;
    }
    this.groups.clear();
    this.floors = [];
    if (!this.root) return;
    this.scene.remove(this.root);
    this.root.traverse((n) => {
      const mesh = n as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
      for (const m of mats) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    });
    this.root = null;
    this.sprites = [];
  }

  private build(animate = false) {
    this.clear();
    this.grow = null;
    this.renderer.shadowMap.autoUpdate = false;
    const plan = this.plan;
    this.dirty = true;
    if (!plan) return;
    // Construction animation: walls rise in a sweep across the plan, then furniture drops in, then labels.
    const rise: { o: THREE.Object3D; y0: number; yc: number; d: number }[] = [];
    const drops: { o: THREE.Object3D; d: number }[] = [];
    const sx = Math.max(plan.size[0], 1), sy = Math.max(plan.size[1], 1);
    const sweep = (x: number, y: number) => Math.max(0, Math.min(1, (x / sx + 0.5 + 0.5 - y / sy) / 2)) * 1100;
    const root = (this.root = new THREE.Group());
    this.scene.add(root);
    const S = STYLES[this.opts.style];
    const m = makeMaterials(S);
    const finish = this.design?.rooms ?? {};
    const paint = new Map<string, THREE.MeshStandardMaterial>();
    const paintMat = (c: string) => {
      if (!paint.has(c)) paint.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, envMapIntensity: 0.35 }));
      return paint.get(c)!;
    };
    // Wall faces take the paint of the room they face (box faces: +x, -x, top, bottom, +z, -z).
    const faceMat = (r: RectSpec, side: 1 | -1) => {
      const n = [-Math.sin(r.ang) * side, Math.cos(r.ang) * side], d = r.th / 2 + 0.2;
      const id = roomAt(plan, r.cx + n[0] * d, r.cy + n[1] * d);
      const c = id != null ? finish[id]?.wall : undefined;
      return c ? paintMat(c) : m.wall;
    };
    const sideMats = (r: RectSpec) => [m.wall, m.wall, m.wallTop, m.wall, faceMat(r, -1), faceMat(r, 1)];
    const fabricMats = new Map<string, Mats>();
    const matsFor = (roomId: number) => {
      const c = finish[roomId]?.fabric;
      if (!c) return m;
      if (!fabricMats.has(c))
        fabricMats.set(c, { ...m, fabric: new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, envMapIntensity: 0.35 }),
          fabric2: new THREE.MeshStandardMaterial({ color: shade(c, 1.12), roughness: 0.95, envMapIntensity: 0.35 }) });
      return fabricMats.get(c)!;
    };
    // walls are full height whenever the camera is inside a room
    const cut = this.opts.walls === 'cut' && this.view.kind !== 'room';
    const H = cut ? CUT_HEIGHT : FULL_HEIGHT;
    const prism = (r: RectSpec, y0: number, y1: number, mat: THREE.Material | THREE.Material[] | null) => {
      mat = mat ?? sideMats(r);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(r.len, y1 - y0, r.th), mat);
      mesh.position.set(r.cx, (y0 + y1) / 2, -r.cy);
      mesh.rotation.y = r.ang;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
      rise.push({ o: mesh, y0, yc: (y0 + y1) / 2, d: sweep(r.cx, r.cy) });
      return mesh;
    };

    for (const w of plan.walls) prism(w, 0, H, null);
    for (const d of plan.doors) {
      if (H > 2.15) prism(d.lintel, 2.1, H, null);
      const o = new THREE.Vector2(d.open[0] - d.hinge[0], d.open[1] - d.hinge[1]).normalize();
      const leaf = new THREE.Group();
      leaf.position.set(d.hinge[0], 0, -d.hinge[1]);
      leaf.rotation.y = Math.atan2(o.y, o.x);
      root.add(leaf);
      rise.push({ o: leaf, y0: 0, yc: 0, d: sweep(d.hinge[0], d.hinge[1]) + 250 });
      box(leaf, d.width / 2, 0, 0, d.width - 0.02, 0.04, Math.min(2.05, H), m.wood);
      box(leaf, d.width - 0.12, 0.04, 1.0, 0.12, 0.02, 0.025, m.metal, false);
    }
    for (const w of plan.windows) {
      prism(w, 0, Math.min(0.9, H), null);
      if (H > 2.15) prism(w, 2.1, H, null);
      const top = Math.min(2.1, H);
      if (top > 0.95) {
        prism({ ...w, th: 0.02 }, 0.9, top, m.glass).castShadow = false;
        prism({ ...w, len: 0.05, th: w.th * 0.6 }, 0.9, top, m.frame).castShadow = false;
      }
    }

    root.add(this.rects(plan.slab, -0.004, m.threshold));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), m.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    ground.receiveShadow = true;
    root.add(ground);
    for (const r of plan.rooms) {
      const wet = ['bath', 'kitchen', 'balcony', 'utility', 'garage'].includes(r.type);
      const f = finish[r.id]?.floor;
      let mat = wet ? m.wet : m.floor;
      if (f) {
        mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: f.kind === 'marble' ? 0.18 : f.kind === 'tile' ? 0.35 : 0.55,
          map: floorTexture(f.kind, f.color), envMapIntensity: 0.35 });
        mat.userData.unit = f.kind === 'wood' ? 1.0 : 1.2;
      }
      const fm = this.rects(r.floor, 0.001 * (r.id % 3), mat);
      fm.userData.roomId = r.id;
      this.floors.push(fm);
      root.add(fm);
    }

    if (this.opts.furniture) {
      const items: PlacedItem[] = this.design?.items ?? plan.items.map((it, i) => ({ ...it, id: i + 1 }));
      for (const it of items) {
        if (it.decor && !it.user && !S.decor && (it.room + Math.round(it.cx * 10)) % 2) continue; // minimalist: fewer decor pieces
        const g = new THREE.Group();
        g.position.set(it.cx, 0, -it.cy);
        g.rotation.y = it.rot;
        g.userData.itemId = it.id;
        this.groups.set(it.id, g);
        root.add(g);
        drops.push({ o: g, d: 1350 + sweep(it.cx, it.cy) * 0.6 });
        PIECES[it.type]?.(g, it, matsFor(it.room), { cutaway: cut, hasFeature: !!S.feature });
        if (m.feature && !it.user && !finish[it.room]?.wall && (it.type === 'bed' || it.type === 'sofa')) box(g, 0, -it.d / 2 - 0.005, 0, it.w + 0.9, 0.012, H - 0.01, m.feature, false);
      }
    }

    for (const r of [...plan.rooms].sort((a, b) => b.area - a.area).slice(0, 10)) {
      const L = new THREE.PointLight(S.light, (2.5 + r.area * 0.25) * S.lum, 0, 2);
      L.position.set(r.center[0], 2.45, -r.center[1]);
      root.add(L);
    }
    if (this.opts.labels)
      for (const r of plan.rooms) {
        const sp = label(r.name, `${r.area.toFixed(1)} m² · ${r.size[0].toFixed(1)} × ${r.size[1].toFixed(1)} m`);
        sp.position.set(r.center[0], H + 0.6, -r.center[1]);
        sp.visible = this.view.kind !== 'room';
        this.sprites.push(sp);
        root.add(sp);
      }

    const span = Math.max(plan.size[0], plan.size[1]);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -span * 0.75;
    sc.right = sc.top = span * 0.75;
    sc.near = 0.5;
    sc.far = span * 4;
    sc.updateProjectionMatrix();
    this.sun.position.set(span * 0.5, span * 1.1, span * 0.7);
    this.renderer.shadowMap.needsUpdate = true;
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) this.animateBuild(rise, drops);
    if (this.selected != null) this.select(this.groups.has(this.selected) ? this.selected : null, false);
  }

  private animateBuild(rise: { o: THREE.Object3D; y0: number; yc: number; d: number }[], drops: { o: THREE.Object3D; d: number }[]) {
    const sprites = this.sprites;
    const END = 2900, start = performance.now();
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const outCubic = (k: number) => 1 - (1 - k) ** 3;
    const outBack = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
    this.renderer.shadowMap.autoUpdate = true;
    this.grow = (now) => {
      const t = now - start;
      for (const r of rise) {
        const k = Math.max(0.001, outCubic(clamp((t - r.d) / 500)));
        r.o.scale.y = k;
        r.o.position.y = r.y0 + (r.yc - r.y0) * k;
      }
      for (const f of drops) {
        const k = clamp((t - f.d) / 550);
        f.o.visible = k > 0;
        f.o.position.y = (1 - outBack(k)) * 2.2;
      }
      for (const sp of sprites) (sp.material as THREE.SpriteMaterial).opacity = clamp((t - 2300) / 500);
      if (t < END) return false;
      for (const r of rise) {
        r.o.scale.y = 1;
        r.o.position.y = r.yc;
      }
      for (const f of drops) {
        f.o.visible = true;
        f.o.position.y = 0;
      }
      for (const sp of sprites) (sp.material as THREE.SpriteMaterial).opacity = 1;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      return true;
    };
    this.grow(start);
  }

  /** Flat floor mesh from [xa, ya, xb, yb] rectangles (metres); UVs in world units so textures tile evenly. */
  private rects(list: number[][], y: number, mat: THREE.MeshStandardMaterial) {
    const unit = (mat.userData.unit as number) || 1;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const [a, b, c, d] of list) {
      const n = pos.length / 3;
      for (const [x, z] of [[a, b], [c, b], [c, d], [a, d]]) {
        pos.push(x, y, -z);
        uv.push(x / unit, z / unit);
      }
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }
}

function label(text: string, sub: string) {
  const c = document.createElement('canvas'), x = c.getContext('2d')!, s = 2;
  const head = `700 ${30 * s}px "Red Hat Display", system-ui, sans-serif`, body = `500 ${22 * s}px "Red Hat Text", system-ui, sans-serif`;
  x.font = head;
  const w1 = x.measureText(text).width;
  x.font = body;
  const w2 = x.measureText(sub).width;
  c.width = Math.ceil(Math.max(w1, w2) + 40 * s);
  c.height = 96 * s;
  x.fillStyle = 'rgba(11,31,75,0.88)';
  x.beginPath();
  x.roundRect(0, 0, c.width, c.height, 22 * s);
  x.fill();
  x.fillStyle = '#fff';
  x.font = head;
  x.fillText(text, 20 * s, 40 * s);
  x.fillStyle = '#c8d0ea';
  x.font = body;
  x.fillText(sub, 20 * s, 76 * s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  const h = 0.55;
  sp.scale.set((h * c.width) / c.height, h, 1);
  sp.renderOrder = 10;
  return sp;
}

export type { Mats };
