import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { roomAt } from './catalog';
import { PIECES, box } from './furniture';
import { clashes, distToRect, snapToWall } from './geom';
import { floorTexture, makeMaterials, shade, type Mats } from './materials';
import { STYLES } from './styles';
import type { Design, PlacedItem, PlanResponse, RectSpec, Room, ViewOptions } from './types';

export type Mode = '3d' | '2d' | 'walk';
export type Tool = 'select' | 'measure';

/** Events the viewer reports back to React while the user edits. */
export interface ViewerEvents {
  onSelect?: (id: number | null) => void;
  onRoomPick?: (roomId: number | null) => void;
  onRoomOpen?: (roomId: number) => void; // a room's name tag was clicked
  onDesign?: (d: Design) => void;
  onMode?: (m: Mode) => void;
  onClash?: (names: string[]) => void;
  onMeasure?: (metres: number | null) => void;
}

const FULL_HEIGHT = 2.8;
const CUT_HEIGHT = 1.15;
const EYE = 1.6;
const ACC = 0xe0115f;
const INK = '#0b1f4b';

type Box4 = [number, number, number, number];

/** Framework-free three.js scene. React owns the UI and calls these methods. */
export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp = new THREE.PerspectiveCamera(50, 1, 0.05, 500);
  private ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);
  private orthoH = 20;
  private orbit: OrbitControls;
  private orbit2: OrbitControls;
  private sun = new THREE.DirectionalLight('#fff1dc', 1.7);
  private root: THREE.Group | null = null;
  private overlay = new THREE.Group();
  private measureG = new THREE.Group();
  private sprites: THREE.Sprite[] = [];
  private plan: PlanResponse | null = null;
  private design: Design | null = null;
  private opts: ViewOptions = { style: 'Modern', walls: 'cut', furniture: true, labels: true };
  private mode: Mode = '3d';
  private tool: Tool = 'select';
  private focus: number | null = null;
  private room: number | null = null;
  private selected: number | null = null;
  private groups = new Map<number, THREE.Group>();
  private floors = new Map<number, THREE.Mesh>();
  private helper: THREE.BoxHelper | null = null;
  private ray = new THREE.Raycaster();
  private drag: { id: number; off: THREE.Vector3; moved: boolean; alt: boolean; cx: number; cy: number } | null = null;
  private down: { x: number; y: number } | null = null;
  private measure: { a: THREE.Vector3 | null; b: THREE.Vector3 | null } = { a: null, b: null };
  private walk = { yaw: 0, pitch: 0, look: false, keys: new Set<string>() };
  private dirty = true;
  private anim: ((t: number) => void) | null = null;
  private grow: ((t: number) => boolean) | null = null; // construction animation after a new plan
  private raf = 0;
  private last = 0;
  private ro: ResizeObserver;
  events: ViewerEvents = {};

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
    this.scene.add(this.sun, this.sun.target, this.overlay, this.measureG);

    this.persp.position.set(10, 12, 12);
    this.orbit = new OrbitControls(this.persp, r.domElement);
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.addEventListener('change', () => (this.dirty = true));
    this.orbit2 = new OrbitControls(this.ortho, r.domElement);
    this.orbit2.enableRotate = false;
    this.orbit2.enableDamping = true;
    this.orbit2.screenSpacePanning = true;
    this.orbit2.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.orbit2.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    this.orbit2.enabled = false;
    this.orbit2.addEventListener('change', () => (this.dirty = true));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    // Capture phase on the host runs before OrbitControls' own listener on the canvas.
    host.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    this.resize();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - (this.last || t)) / 1000);
      this.last = t;
      this.anim?.(t);
      if (this.grow) {
        if (this.grow(t)) this.grow = null;
        this.dirty = true;
      }
      if (this.mode === 'walk') this.walkStep(dt);
      else if (this.ctl.update()) this.dirty = true;
      if (this.dirty) {
        r.render(this.scene, this.cam);
        this.dirty = false;
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  private get cam(): THREE.Camera {
    return this.mode === '2d' ? this.ortho : this.persp;
  }

  private get ctl() {
    return this.mode === '2d' ? this.orbit2 : this.orbit;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.host.removeEventListener('pointerdown', this.onDown, true);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    this.ro.disconnect();
    this.clear();
    this.orbit.dispose();
    this.orbit2.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setBackground(color: string) {
    this.scene.background = new THREE.Color(color);
    this.dirty = true;
  }

  // ---------------------------------------------------------------- public API

  /** New plan: build with the construction animation. Same plan, new design: rebuild quietly. */
  setScene(plan: PlanResponse | null, design: Design | null) {
    if (plan !== this.plan) {
      this.plan = plan;
      this.design = design;
      this.selected = this.focus = this.room = null;
      if (this.mode === 'walk') this.mode = '3d';
      this.syncControls();
      this.build(true);
      this.frame();
      return;
    }
    if (design === this.design) return; // our own edit coming back from React
    this.design = design;
    if (this.selected != null && !design?.items.some((i) => i.id === this.selected)) this.selected = null;
    this.build();
  }

  setOptions(o: ViewOptions) {
    const changed = JSON.stringify(o) !== JSON.stringify(this.opts);
    this.opts = { ...o };
    if (changed) this.build();
  }

  setMode(m: Mode) {
    if (m === this.mode || !this.plan) return;
    const prev = this.mode;
    this.mode = m;
    this.clearMeasure();
    this.syncControls();
    this.build();
    if (m === 'walk') this.startWalk();
    else if (prev === 'walk' || m === '2d' || prev === '2d') this.frame(prev === 'walk' ? 0 : 600);
  }

  setFocus(roomId: number | null) {
    if (roomId === this.focus) return;
    this.focus = roomId;
    if (roomId != null) this.room = roomId;
    this.build();
    if (this.mode === 'walk') this.startWalk();
    else this.frame();
  }

  setRoom(roomId: number | null) {
    if (roomId === this.room) return;
    this.room = roomId;
    this.highlightRoom();
    this.buildOverlay();
  }

  setSelected(id: number | null) {
    if (id !== this.selected) this.select(id, false);
  }

  setTool(t: Tool) {
    this.tool = t;
    this.clearMeasure();
    this.host.style.cursor = t === 'measure' ? 'crosshair' : '';
  }

  /** Frame the whole home (or the focused room) again. */
  resetCamera() {
    if (this.mode === 'walk') this.startWalk();
    else this.frame();
  }

  /** Plan point (metres) and room under a screen position, for drops from the catalog. */
  planPoint(clientX: number, clientY: number): { x: number; y: number; room: number | null } | null {
    if (!this.plan) return null;
    const p = this.floorPoint(clientX, clientY);
    if (!p) return null;
    return { x: p.x, y: -p.z, room: roomAt(this.plan, p.x, -p.z) };
  }

  /** Test hook: jump to the end of any animation and draw now. */
  settle() {
    this.anim?.(performance.now() + 1e6);
    if (this.grow?.(performance.now() + 1e6)) this.grow = null;
    if (this.mode !== 'walk') this.ctl.update();
    this.renderer.render(this.scene, this.cam);
  }

  // ---------------------------------------------------------------- cameras

  private syncControls() {
    this.orbit.enabled = this.mode === '3d';
    this.orbit2.enabled = this.mode === '2d';
    this.host.style.cursor = this.mode === 'walk' ? 'grab' : this.tool === 'measure' ? 'crosshair' : '';
  }

  private bounds(): Box4 | null {
    const plan = this.plan;
    if (!plan) return null;
    const f = this.focusRoom();
    if (f) return f.bbox;
    return [-plan.size[0] / 2, -plan.size[1] / 2, plan.size[0] / 2, plan.size[1] / 2];
  }

  private focusRoom(): Room | null {
    return (this.focus != null && this.plan?.rooms.find((r) => r.id === this.focus)) || null;
  }

  private frame(ms = 800) {
    const b = this.bounds();
    if (!b) return;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, span = Math.max(b[2] - b[0], b[3] - b[1], 3);
    if (this.mode === '2d') {
      this.anim = null;
      this.orthoH = span * 1.45 + 2;
      this.ortho.zoom = 1;
      this.resize();
      this.ortho.position.set(cx, 80, -cy + 0.001);
      this.orbit2.target.set(cx, 0, -cy);
      this.ortho.lookAt(cx, 0, -cy);
      this.orbit2.update();
      this.buildOverlay();
      this.dirty = true;
      return;
    }
    this.persp.fov = 50;
    this.persp.updateProjectionMatrix();
    const k = this.focus != null ? 1.25 : 1;
    this.fly(new THREE.Vector3(cx + span * 0.5 * k, span * 1.05 * k, -cy + span * 0.62 * k), new THREE.Vector3(cx, 0, -cy), ms);
    this.orbit.minDistance = 1;
  }

  private fly(pos: THREE.Vector3, tgt: THREE.Vector3, ms = 800) {
    const p0 = this.persp.position.clone(), t0 = this.orbit.target.clone(), start = performance.now();
    if (ms <= 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 1;
    this.anim = (now) => {
      const k = Math.min(1, (now - start) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.persp.position.lerpVectors(p0, pos, e);
      this.orbit.target.lerpVectors(t0, tgt, e);
      this.dirty = true;
      if (k >= 1) this.anim = null;
    };
  }

  private resize() {
    const w = this.host.clientWidth, h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    const a = w / h, H = this.orthoH;
    Object.assign(this.ortho, { left: (-H * a) / 2, right: (H * a) / 2, top: H / 2, bottom: -H / 2 });
    this.ortho.updateProjectionMatrix();
    this.dirty = true;
  }

  // ---------------------------------------------------------------- walk mode

  private startWalk() {
    const plan = this.plan;
    if (!plan) return;
    const r = this.focusRoom() ?? plan.rooms.find((x) => x.id === this.room) ?? [...plan.rooms].sort((a, b) => b.area - a.area)[0];
    if (!r) return;
    this.anim = null;
    const [x0, y0, x1, y1] = r.bbox;
    // Start near one end of the room, looking along its longer side.
    const long = x1 - x0 >= y1 - y0;
    const sx = long ? x0 + (x1 - x0) * 0.2 : r.center[0], sy = long ? r.center[1] : y0 + (y1 - y0) * 0.2;
    const [px, py] = this.free(sx, sy) ? [sx, sy] : r.center;
    this.persp.position.set(px, EYE, -py);
    this.walk.yaw = long ? -Math.PI / 2 : 0;
    this.walk.pitch = -0.12;
    this.persp.fov = 70;
    this.persp.updateProjectionMatrix();
    this.persp.rotation.set(this.walk.pitch, this.walk.yaw, 0, 'YXZ');
    this.dirty = true;
  }

  private free(x: number, y: number) {
    const plan = this.plan!;
    return ![...plan.walls, ...plan.windows].some((w) => distToRect(x, y, w) < 0.22);
  }

  private walkStep(dt: number) {
    const k = this.walk.keys;
    const f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const s = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
    const turn = (k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0);
    if (turn) this.walk.yaw += turn * 1.8 * dt;
    if (f || s) {
      const v = (k.has('shift') ? 3.2 : 1.6) * dt, y = this.walk.yaw;
      // three.js camera looks down -z; plan y = -z.
      const dx = (-Math.sin(y) * f + Math.cos(y) * s) * v, dz = (-Math.cos(y) * f - Math.sin(y) * s) * v;
      const p = this.persp.position;
      if (this.free(p.x + dx, -(p.z + dz))) p.set(p.x + dx, EYE, p.z + dz);
      else if (this.free(p.x + dx, -p.z)) p.x += dx;
      else if (this.free(p.x, -(p.z + dz))) p.z += dz;
    }
    if (f || s || turn || this.walk.look) {
      this.persp.rotation.set(this.walk.pitch, this.walk.yaw, 0, 'YXZ');
      this.dirty = true;
    }
  }

  private onKey = (e: KeyboardEvent) => {
    if (this.mode !== 'walk' || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
    const key = e.key.toLowerCase();
    if (e.type === 'keydown' && key === 'escape') {
      this.walk.keys.clear();
      this.setMode('3d');
      this.events.onMode?.('3d');
      return;
    }
    if (['w', 'a', 's', 'd', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
      e.preventDefault();
      if (e.type === 'keydown') this.walk.keys.add(key);
      else this.walk.keys.delete(key);
    }
  };

  // ---------------------------------------------------------------- picking and dragging

  private ndc(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  private floorPoint(clientX: number, clientY: number) {
    this.ray.setFromCamera(this.ndc(clientX, clientY), this.cam);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : null;
  }

  private item(id: number | null) {
    return id == null ? undefined : this.design?.items.find((i) => i.id === id);
  }

  private select(id: number | null, notify = true) {
    this.selected = id;
    const it = this.item(id);
    const names = it && this.plan && this.design ? clashes(it, this.design.items, this.plan) : [];
    this.drawHelper(names.length > 0);
    if (notify) this.events.onSelect?.(id);
    this.events.onClash?.(names);
  }

  private drawHelper(bad: boolean) {
    if (this.helper) {
      this.scene.remove(this.helper);
      this.helper.dispose();
      this.helper = null;
    }
    const g = this.selected != null ? this.groups.get(this.selected) : undefined;
    if (g) {
      this.helper = new THREE.BoxHelper(g, bad ? 0xff3b30 : ACC);
      (this.helper.material as THREE.LineBasicMaterial).depthTest = false;
      this.helper.renderOrder = 25;
      this.scene.add(this.helper);
    }
    this.dirty = true;
  }

  private onDown = (e: PointerEvent) => {
    if (!this.plan || e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY };
    if (this.mode === 'walk') {
      this.walk.look = true;
      this.host.style.cursor = 'grabbing';
      return;
    }
    if (this.tool === 'measure') {
      const p = this.floorPoint(e.clientX, e.clientY);
      this.ctl.enabled = false;
      if (!p) return;
      if (!this.measure.a || this.measure.b) this.measure = { a: p, b: null };
      else this.measure.b = p;
      this.drawMeasure(p);
      return;
    }
    if (this.labelAt(e.clientX, e.clientY) != null) return; // a room tag: opened on release
    this.ray.setFromCamera(this.ndc(e.clientX, e.clientY), this.cam);
    const hit = this.ray.intersectObjects([...this.groups.values()], true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && o.userData.itemId == null) o = o.parent;
    if (!o) return; // empty space: let the camera orbit or pan
    const id = o.userData.itemId as number;
    this.select(id);
    const p = this.floorPoint(e.clientX, e.clientY);
    if (!p) return;
    this.ctl.enabled = false;
    this.drag = { id, off: p.sub(o.position), moved: false, alt: false, cx: o.position.x, cy: -o.position.z };
  };

  private onMove = (e: PointerEvent) => {
    if (this.mode === 'walk' && this.walk.look) {
      this.walk.yaw -= e.movementX * 0.004;
      this.walk.pitch = Math.max(-1.2, Math.min(1.2, this.walk.pitch - e.movementY * 0.004));
      return;
    }
    if (this.tool === 'measure' && this.measure.a && !this.measure.b) {
      const p = this.floorPoint(e.clientX, e.clientY);
      if (p) this.drawMeasure(p);
      return;
    }
    if (!this.drag) {
      if (!this.down && this.mode !== 'walk' && this.tool === 'select') {
        const over = this.labelAt(e.clientX, e.clientY) != null;
        if (over !== this.overLabel) { this.overLabel = over; this.host.style.cursor = over ? 'pointer' : ''; }
      }
      return;
    }
    if (!this.plan || !this.design) return;
    const g = this.groups.get(this.drag.id), p = this.floorPoint(e.clientX, e.clientY), it = this.item(this.drag.id);
    if (!g || !p || !it) return;
    p.sub(this.drag.off);
    let cand: PlacedItem = { ...it, cx: Math.round(p.x * 20) / 20, cy: Math.round(-p.z * 20) / 20 };
    if (!e.altKey) {
      const [sx, sy] = snapToWall(cand, this.plan);
      cand = { ...cand, cx: sx, cy: sy };
    }
    g.position.set(cand.cx, 0, -cand.cy);
    Object.assign(this.drag, { moved: true, cx: cand.cx, cy: cand.cy });
    this.drawHelper(clashes(cand, this.design.items, this.plan).length > 0);
  };

  private onUp = (e: PointerEvent) => {
    const drag = this.drag, down = this.down;
    this.drag = null;
    this.down = null;
    if (this.mode === 'walk') {
      this.walk.look = false;
      this.host.style.cursor = 'grab';
      return;
    }
    this.ctl.enabled = true;
    if (this.tool === 'measure') return;
    if (drag?.moved && this.plan && this.design) {
      const { cx, cy } = drag;
      const room = roomAt(this.plan, cx, cy);
      const items = this.design.items.map((it) => (it.id === drag.id ? { ...it, cx, cy, room: room ?? it.room, user: true } : it));
      this.design = { ...this.design, items };
      this.renderer.shadowMap.needsUpdate = true;
      this.select(drag.id, false);
      this.events.onDesign?.(this.design);
      return;
    }
    // A click (not a camera drag) on empty floor picks that room; elsewhere clears the selection.
    if (!drag && down && this.plan && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5 && e.target === this.renderer.domElement) {
      const tagged = this.labelAt(e.clientX, e.clientY);
      if (tagged != null) {
        this.select(null);
        this.setRoom(tagged);
        this.events.onRoomOpen?.(tagged);
        return;
      }
      this.ray.setFromCamera(this.ndc(e.clientX, e.clientY), this.cam);
      const hit = this.ray.intersectObjects([...this.floors.values()], false)[0];
      this.select(null);
      const id = hit ? (hit.object.userData.roomId as number) : null;
      this.setRoom(id);
      this.events.onRoomPick?.(id);
    }
  };

  private overLabel = false;

  /** Room id of the name tag under the pointer, if any. */
  private labelAt(x: number, y: number): number | null {
    const tags = this.sprites.filter((s) => s.userData.roomId != null && s.visible);
    if (!tags.length) return null;
    this.ray.setFromCamera(this.ndc(x, y), this.cam);
    const hit = this.ray.intersectObjects(tags, false)[0];
    return hit ? (hit.object.userData.roomId as number) : null;
  }

  // ---------------------------------------------------------------- measure tool

  private clearMeasure() {
    this.measure = { a: null, b: null };
    disposeGroup(this.measureG);
    this.events.onMeasure?.(null);
    this.dirty = true;
  }

  private drawMeasure(to: THREE.Vector3) {
    disposeGroup(this.measureG);
    const a = this.measure.a;
    if (!a) return;
    const b = this.measure.b ?? to;
    const y = this.mode === '2d' ? 3 : 0.03;
    const A = new THREE.Vector3(a.x, y, a.z), B = new THREE.Vector3(b.x, y, b.z);
    const d = Math.hypot(B.x - A.x, B.z - A.z);
    this.measureG.add(line([A, B], '#ff3b30'));
    for (const P of [A, B]) {
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 16), new THREE.MeshBasicMaterial({ color: '#ff3b30', depthTest: false }));
      dot.rotation.x = -Math.PI / 2;
      dot.position.copy(P);
      dot.renderOrder = 31;
      this.measureG.add(dot);
    }
    if (d > 0.05) {
      const sp = tag(`${d.toFixed(2)} m`, '#ff3b30', '#fff', this.mode === '2d' ? this.textSize() * 1.2 : 0.4);
      sp.position.set((A.x + B.x) / 2, y + 0.3, (A.z + B.z) / 2);
      this.measureG.add(sp);
    }
    this.events.onMeasure?.(d);
    this.dirty = true;
  }

  // ---------------------------------------------------------------- 2D dimensions

  /** Label height in metres for 2D: about 2.4% of the framed span. */
  private textSize() {
    const b = this.bounds();
    return b ? Math.max(0.22, Math.max(b[2] - b[0], b[3] - b[1]) * 0.036) : 0.32;
  }

  private buildOverlay() {
    disposeGroup(this.overlay);
    this.dirty = true;
    const plan = this.plan;
    if (!plan || this.mode !== '2d') return;
    const f = this.focusRoom();
    const outer: Box4 = f ? f.bbox : wallBounds(plan);
    const h = this.textSize();
    dims(this.overlay, outer, h * 2.6, INK, h);
    const r = !f && this.room != null ? plan.rooms.find((x) => x.id === this.room) : null;
    if (r) dims(this.overlay, r.bbox, -h * 1.3, '#e0115f', h);
  }

  // ---------------------------------------------------------------- scene

  private clear() {
    if (this.helper) {
      this.scene.remove(this.helper);
      this.helper.dispose();
      this.helper = null;
    }
    this.groups.clear();
    this.floors.clear();
    if (!this.root) return;
    this.scene.remove(this.root);
    disposeGroup(this.root);
    this.root = null;
    this.sprites = [];
  }

  private highlightRoom() {
    for (const [id, mesh] of this.floors) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.set(id === this.room && this.focus == null ? '#e0115f' : '#000000');
      mat.emissiveIntensity = 0.12;
    }
    this.dirty = true;
  }

  private build(animate = false) {
    this.clear();
    this.grow = null;
    this.renderer.shadowMap.autoUpdate = false;
    const plan = this.plan;
    this.dirty = true;
    if (!plan) {
      this.buildOverlay();
      return;
    }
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
    const F = this.focusRoom();
    const clip: Box4 | null = F ? [F.bbox[0] - 0.45, F.bbox[1] - 0.45, F.bbox[2] + 0.45, F.bbox[3] + 0.45] : null;
    const M = (c: string, rough: number) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, envMapIntensity: 0.35 });
    const paint = new Map<string, THREE.MeshStandardMaterial>();
    const paintMat = (c: string) => {
      if (!paint.has(c)) paint.set(c, M(c, 0.92));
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
    const matCache = new Map<string, Mats>();
    const matsFor = (it: PlacedItem) => {
      const fab = finish[it.room]?.fabric, col = it.color;
      if (!fab && !col) return m;
      const key = `${fab}|${col}`;
      if (!matCache.has(key)) {
        let x: Mats = m;
        if (fab) x = { ...x, fabric: M(fab, 0.95), fabric2: M(shade(fab, 1.12), 0.95) };
        if (col) x = { ...x, fabric: M(col, 0.95), fabric2: M(shade(col, 1.12), 0.95), cabinet: M(col, 0.5), wood: M(col, 0.55) };
        matCache.set(key, x);
      }
      return matCache.get(key)!;
    };
    const H = this.mode === 'walk' ? FULL_HEIGHT : this.mode === '2d' || this.opts.walls === 'cut' ? CUT_HEIGHT : FULL_HEIGHT;
    const prism = (r0: RectSpec, y0: number, y1: number, mat: THREE.Material | THREE.Material[] | null) => {
      const r = clip ? clipRect(r0, clip) : r0;
      if (!r) return null;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(r.len, y1 - y0, r.th), mat ?? sideMats(r));
      mesh.position.set(r.cx, (y0 + y1) / 2, -r.cy);
      mesh.rotation.y = r.ang;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
      rise.push({ o: mesh, y0, yc: (y0 + y1) / 2, d: sweep(r.cx, r.cy) });
      return mesh;
    };
    const inClip = (x: number, y: number) => !clip || (x >= clip[0] && x <= clip[2] && y >= clip[1] && y <= clip[3]);

    for (const w of plan.walls) prism(w, 0, H, null);
    for (const d of plan.doors) {
      if (!inClip(d.hinge[0], d.hinge[1])) continue;
      if (H > 2.15) prism(d.lintel, 2.1, H, null);
      const o = new THREE.Vector2(d.open[0] - d.hinge[0], d.open[1] - d.hinge[1]).normalize();
      const leaf = new THREE.Group();
      leaf.position.set(d.hinge[0], 0, -d.hinge[1]);
      leaf.rotation.y = Math.atan2(o.y, o.x);
      root.add(leaf);
      rise.push({ o: leaf, y0: 0, yc: 0, d: sweep(d.hinge[0], d.hinge[1]) + 250 });
      box(leaf, d.width / 2, 0, 0, d.width - 0.02, 0.04, Math.min(2.05, H), m.wood);
      box(leaf, d.width - 0.12, 0.04, 1.0, 0.12, 0.02, 0.025, m.metal, false);
      if (this.mode === '2d') {
        // door swing drawn as a quarter circle, like a plan drawing
        const c = new THREE.Vector2(d.closed[0] - d.hinge[0], d.closed[1] - d.hinge[1]);
        const a0 = Math.atan2(c.y, c.x), a1 = Math.atan2(o.y, o.x);
        let da = a1 - a0;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 16; i++) {
          const t = a0 + (da * i) / 16;
          pts.push(new THREE.Vector3(d.hinge[0] + Math.cos(t) * d.width, 1.3, -(d.hinge[1] + Math.sin(t) * d.width)));
        }
        root.add(line(pts, '#7d8597'));
      }
    }
    for (const w of plan.windows) {
      prism(w, 0, Math.min(0.9, H), null);
      if (H > 2.15) prism(w, 2.1, H, null);
      const top = Math.min(2.1, H);
      if (top > 0.95) {
        const g = prism({ ...w, th: 0.02 }, 0.9, top, m.glass);
        if (g) g.castShadow = false;
        const fr = prism({ ...w, len: 0.05, th: w.th * 0.6 }, 0.9, top, m.frame);
        if (fr) fr.castShadow = false;
      }
      if (this.mode === '2d' && (!clip || clipRect(w, clip))) {
        const r = clip ? clipRect(w, clip)! : w;
        const c = Math.cos(r.ang), s = Math.sin(r.ang);
        root.add(line([new THREE.Vector3(r.cx - (c * r.len) / 2, 1.3, -(r.cy - (s * r.len) / 2)), new THREE.Vector3(r.cx + (c * r.len) / 2, 1.3, -(r.cy + (s * r.len) / 2))], '#5aa9e6'));
      }
    }

    if (!F) root.add(this.rects(plan.slab, -0.004, m.threshold));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), m.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    ground.receiveShadow = true;
    root.add(ground);
    for (const r of plan.rooms) {
      if (F && r.id !== F.id) continue;
      const wet = ['bath', 'kitchen', 'balcony', 'utility', 'garage'].includes(r.type);
      const f = finish[r.id]?.floor;
      let mat: THREE.MeshStandardMaterial;
      if (f) {
        mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: f.kind === 'marble' ? 0.18 : f.kind === 'tile' ? 0.35 : 0.55,
          map: floorTexture(f.kind, f.color), envMapIntensity: 0.35 });
        mat.userData.unit = f.kind === 'wood' ? 1.0 : 1.2;
      } else {
        mat = (wet ? m.wet : m.floor).clone(); // own copy so the room can be highlighted alone
      }
      const fm = this.rects(r.floor, 0.001 * (r.id % 3), mat);
      fm.userData.roomId = r.id;
      this.floors.set(r.id, fm);
      root.add(fm);
    }

    if (this.opts.furniture) {
      const items: PlacedItem[] = this.design?.items ?? plan.items.map((it, i) => ({ ...it, id: i + 1 }));
      for (const it of items) {
        if (F && it.room !== F.id) continue;
        if (it.decor && !it.user && !S.decor && (it.room + Math.round(it.cx * 10)) % 2) continue; // minimalist: fewer decor pieces
        const g = new THREE.Group();
        g.position.set(it.cx, 0, -it.cy);
        g.rotation.y = it.rot;
        g.userData.itemId = it.id;
        this.groups.set(it.id, g);
        root.add(g);
        drops.push({ o: g, d: 1350 + sweep(it.cx, it.cy) * 0.6 });
        PIECES[it.type]?.(g, it, matsFor(it), { cutaway: H < 2, hasFeature: !!S.feature });
        if (m.feature && !it.user && !finish[it.room]?.wall && (it.type === 'bed' || it.type === 'sofa'))
          box(g, 0, -it.d / 2 - 0.005, 0, it.w + 0.9, 0.012, H - 0.01, m.feature, false);
      }
    }

    for (const r of [...plan.rooms].filter((x) => !F || x.id === F.id).sort((a, b) => b.area - a.area).slice(0, 10)) {
      const L = new THREE.PointLight(S.light, (2.5 + r.area * 0.25) * S.lum, 0, 2);
      L.position.set(r.center[0], 2.45, -r.center[1]);
      root.add(L);
    }
    if (this.opts.labels && this.mode !== 'walk')
      for (const r of plan.rooms) {
        if (F && r.id !== F.id) continue;
        const name = finish[r.id]?.name || r.name;
        const sp = this.mode === '2d' ? tag(`${name}  ${r.area.toFixed(1)} m²`, 'rgba(255,255,255,0.92)', INK, this.textSize()) : label(name, `${r.area.toFixed(1)} m² · ${r.size[0].toFixed(1)} × ${r.size[1].toFixed(1)} m`);
        sp.position.set(r.center[0], this.mode === '2d' ? 4 : H + 0.6, -r.center[1]);
        sp.userData.roomId = r.id;
        this.sprites.push(sp);
        root.add(sp);
      }

    const b = this.bounds()!, span = Math.max(b[2] - b[0], b[3] - b[1], 3), ccx = (b[0] + b[2]) / 2, ccy = (b[1] + b[3]) / 2;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -span * 0.75;
    sc.right = sc.top = span * 0.75;
    sc.near = 0.5;
    sc.far = span * 4;
    sc.updateProjectionMatrix();
    this.sun.position.set(ccx + span * 0.5, span * 1.1, -ccy + span * 0.7);
    this.sun.target.position.set(ccx, 0, -ccy);
    this.renderer.shadowMap.needsUpdate = true;
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) this.animateBuild(rise, drops);
    this.highlightRoom();
    this.buildOverlay();
    if (this.selected != null) this.select(this.groups.has(this.selected) ? this.selected : null, !this.groups.has(this.selected));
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

// ------------------------------------------------------------------ helpers

function disposeGroup(g: THREE.Object3D) {
  g.traverse((n) => {
    const mesh = n as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of mats) {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    }
  });
  g.clear();
}

/** Part of a wall rectangle inside an axis-aligned box (for showing one room on its own). */
function clipRect(r: RectSpec, b: Box4): RectSpec | null {
  const c = Math.cos(r.ang), s = Math.sin(r.ang);
  let t0 = -r.len / 2, t1 = r.len / 2;
  const pad = r.th / 2;
  for (const [o, d, lo, hi] of [[r.cx, c, b[0] - pad, b[2] + pad], [r.cy, s, b[1] - pad, b[3] + pad]] as const) {
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let a = (lo - o) / d, z = (hi - o) / d;
    if (a > z) [a, z] = [z, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, z);
  }
  if (t1 - t0 < 0.05) return null;
  const tm = (t0 + t1) / 2;
  return { ...r, cx: r.cx + c * tm, cy: r.cy + s * tm, len: t1 - t0 };
}

function wallBounds(plan: PlanResponse): Box4 {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of plan.walls) {
    const c = Math.abs(Math.cos(w.ang)), s = Math.abs(Math.sin(w.ang));
    const ex = (c * w.len + s * w.th) / 2, ey = (s * w.len + c * w.th) / 2;
    x0 = Math.min(x0, w.cx - ex);
    x1 = Math.max(x1, w.cx + ex);
    y0 = Math.min(y0, w.cy - ey);
    y1 = Math.max(y1, w.cy + ey);
  }
  return [x0, y0, x1, y1];
}

function line(pts: THREE.Vector3[], color: string) {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
  l.renderOrder = 30;
  return l;
}

/** Dimension lines along the top and left of a box; off > 0 places them outside, < 0 inside. */
function dims(g: THREE.Group, b: Box4, off: number, color: string, h: number) {
  const [x0, y0, x1, y1] = b, Y = 3, t = h * 0.45;
  const yTop = y1 + off, xLeft = x0 - off;
  const V = (x: number, y: number) => new THREE.Vector3(x, Y, -y);
  g.add(line([V(x0, yTop), V(x1, yTop)], color));
  for (const x of [x0, x1]) g.add(line([V(x, yTop - t), V(x, yTop + t)], color));
  g.add(line([V(xLeft, y0), V(xLeft, y1)], color));
  for (const y of [y0, y1]) g.add(line([V(xLeft - t, y), V(xLeft + t, y)], color));
  const top = tag(`${(x1 - x0).toFixed(2)} m`, '#ffffff', color, h);
  top.position.copy(V((x0 + x1) / 2, yTop + Math.sign(off || 1) * h * 0.9));
  const left = tag(`${(y1 - y0).toFixed(2)} m`, '#ffffff', color, h);
  left.position.copy(V(xLeft - Math.sign(off || 1) * h * 0.9, (y0 + y1) / 2));
  (left.material as THREE.SpriteMaterial).rotation = Math.PI / 2;
  g.add(top, left);
}

/** Small pill label (dimensions, measurements, 2D room names). */
function tag(text: string, bg: string, fg: string, h = 0.32) {
  const c = document.createElement('canvas'), x = c.getContext('2d')!, s = 3;
  const font = `600 ${15 * s}px "Red Hat Text", system-ui, sans-serif`;
  x.font = font;
  c.width = Math.ceil(x.measureText(text).width + 18 * s);
  c.height = 26 * s;
  x.fillStyle = bg;
  x.beginPath();
  x.roundRect(0, 0, c.width, c.height, 8 * s);
  x.fill();
  x.fillStyle = fg;
  x.font = font;
  x.textBaseline = 'middle';
  x.fillText(text, 9 * s, c.height / 2 + s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  sp.scale.set((h * c.width) / c.height, h, 1);
  sp.renderOrder = 32;
  return sp;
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
