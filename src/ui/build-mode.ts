import * as THREE from "three";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { isTypingTarget } from "@/control/keyboard.js";

const STORAGE_KEY = "wildwest_placed_props_v1";
const PROP_KEYS = ["barrel", "crates", "bench", "cart", "fence", "hitching_post"] as const;
type PropKey = (typeof PROP_KEYS)[number];
interface SavedProp { kind: PropKey; x: number; y: number; z: number; rotY: number; scale?: number; }

const PROP_HEIGHTS: Record<PropKey, number> = {
  barrel: 0.9, crates: 1.0, bench: 0.85, cart: 1.8, fence: 1.1, hitching_post: 1.2,
};

export class BuildMode {
  private active = false;
  private placingKind: PropKey | null = null;
  private movingSelected = false;
  private rotY = 0;
  private propScale = 1;
  private selectedObj: THREE.Object3D | null = null;
  private selectedPlaced: { data: SavedProp; mesh: THREE.Object3D } | null = null;
  private ghost: THREE.Object3D | null = null;
  private boxHelper: THREE.BoxHelper | null = null;
  private down = { x: 0, y: 0 };

  private readonly placed: Array<{ data: SavedProp; mesh: THREE.Object3D }> = [];
  private readonly cache = new Map<PropKey, Promise<THREE.Object3D | null>>();
  private readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hit = new THREE.Vector3();
  private readonly proj = new THREE.Vector3();
  private readonly selBox = new THREE.Box3();

  private readonly topBar: HTMLDivElement;
  private readonly gizmoBar: HTMLDivElement;
  private readonly bottomBar: HTMLDivElement;
  private readonly selectBtn: HTMLButtonElement;
  private readonly moveBtn: HTMLButtonElement;
  private readonly catalogBtns: HTMLButtonElement[];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement
  ) {
    this.root.name = "player-placed-props";
    scene.add(this.root);
    this.restoreSaved();

    this.topBar = document.createElement("div");
    this.topBar.className =
      "fixed top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1.5 px-3 py-1.5 rounded-full bg-stone-950/85 border border-amber-500/50 shadow-lg z-[11500] backdrop-blur-sm";
    this.selectBtn = this.mkBtn("SELECT", () => { this.exitPlacing(); this.clearSelection(); });
    this.topBar.append(
      this.selectBtn,
      this.mkBtn("UNDO [Z]", () => this.undo()),
      this.mkBtn("CLEAR", () => this.clearAll()),
      this.mkBtn("DONE [B]", () => this.toggle(false), "bg-amber-700/60")
    );
    document.body.appendChild(this.topBar);

    this.gizmoBar = document.createElement("div");
    this.gizmoBar.className =
      "fixed hidden items-center gap-1 px-2 py-1 rounded-full bg-stone-950/90 border border-white/60 shadow-xl z-[11600] -translate-x-1/2 -translate-y-full pointer-events-auto";
    this.moveBtn = this.mkBtn("MOVE", () => {
      this.movingSelected = !this.movingSelected;
      this.moveBtn.classList.toggle("bg-amber-600/60", this.movingSelected);
    });
    this.gizmoBar.append(
      this.moveBtn,
      this.mkBtn("↺", () => this.applyTransform(0, -Math.PI / 4)),
      this.mkBtn("↻", () => this.applyTransform(0, Math.PI / 4)),
      this.mkBtn("−", () => this.applyTransform(-1, 0)),
      this.mkBtn("+", () => this.applyTransform(1, 0)),
      this.mkBtn("✕", () => this.deleteSelected(), "bg-red-900/70 hover:bg-red-700/80")
    );
    document.body.appendChild(this.gizmoBar);

    this.bottomBar = document.createElement("div");
    this.bottomBar.className =
      "fixed bottom-4 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 rounded-xl bg-stone-950/85 border border-amber-500/50 shadow-2xl z-[11500] backdrop-blur-sm";
    this.catalogBtns = PROP_KEYS.map((k, i) =>
      this.mkBtn(k.replace("_", " ").toUpperCase(), () => void this.startPlacing(k, i), "px-3 py-2")
    );
    this.bottomBar.append(...this.catalogBtns);
    document.body.appendChild(this.bottomBar);

    domElement.addEventListener("pointermove", this.onPointerMove);
    domElement.addEventListener("pointerdown", this.onPointerDown);
    domElement.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("keydown", this.onKeyDown);
  }

  private mkBtn(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-2.5 py-1 rounded border border-amber-500/40 bg-stone-900/80 hover:bg-amber-600/50 text-amber-100 text-xs font-semibold ${cls}`;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  private loadTemplate(kind: PropKey): Promise<THREE.Object3D | null> {
    let p = this.cache.get(kind);
    if (!p) {
      p = getModelsManifest()
        .then((m) => (m.props?.[kind] ? loadGLTF(m.props[kind]!) : null))
        .then((gltf) => {
          if (!gltf) return null;
          const wrap = new THREE.Group();
          const model = gltf.scene.clone(true);
          const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
          model.scale.setScalar(size.y > 0.001 ? PROP_HEIGHTS[kind] / size.y : 1);
          model.position.y -= new THREE.Box3().setFromObject(model).min.y;
          model.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
          wrap.add(model);
          return wrap;
        })
        .catch(() => null);
      this.cache.set(kind, p);
    }
    return p;
  }

  private makeGhost(src: THREE.Object3D): THREE.Object3D {
    const clone = src.clone(true);
    clone.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = false;
      m.receiveShadow = false;
      const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mt) => {
        const gm = mt.clone();
        gm.transparent = true;
        gm.opacity = 0.5;
        return gm;
      });
      m.material = Array.isArray(m.material) ? mats : mats[0]!;
    });
    return clone;
  }

  private save(): void {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.placed.map((p) => p.data))); } catch {}
  }

  private restoreSaved(): void {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
      if (Array.isArray(raw)) {
        for (const p of raw as SavedProp[]) {
          if (typeof p?.x === "number" && PROP_KEYS.includes(p.kind)) void this.spawn(p);
        }
      }
    } catch {}
  }

  private async spawn(data: SavedProp): Promise<void> {
    const tpl = await this.loadTemplate(data.kind);
    if (!tpl) return;
    const mesh = tpl.clone(true);
    mesh.position.set(data.x, data.y, data.z);
    mesh.rotation.y = data.rotY;
    mesh.scale.setScalar(data.scale ?? 1);
    this.root.add(mesh);
    this.placed.push({ data, mesh });
  }

  private clearSelection(): void {
    this.selectedObj = null;
    this.selectedPlaced = null;
    this.movingSelected = false;
    if (this.boxHelper) { this.scene.remove(this.boxHelper); this.boxHelper.dispose(); this.boxHelper = null; }
    this.gizmoBar.classList.add("hidden");
    this.gizmoBar.classList.remove("flex");
  }

  private exitPlacing(): void {
    this.placingKind = null;
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    this.catalogBtns.forEach((b) => b.classList.remove("ring-2", "ring-amber-400", "bg-amber-700/50"));
    this.selectBtn.classList.add("bg-amber-600/50");
  }

  private async startPlacing(kind: PropKey, btnIdx: number): Promise<void> {
    this.clearSelection();
    this.placingKind = kind;
    this.selectBtn.classList.remove("bg-amber-600/50");
    this.catalogBtns.forEach((b, i) => {
      b.classList.toggle("ring-2", i === btnIdx);
      b.classList.toggle("ring-amber-400", i === btnIdx);
      b.classList.toggle("bg-amber-700/50", i === btnIdx);
    });
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    const tpl = await this.loadTemplate(kind);
    if (!tpl || !this.active || this.placingKind !== kind) return;
    this.ghost = this.makeGhost(tpl);
    this.ghost.rotation.y = this.rotY;
    this.ghost.scale.setScalar(this.propScale);
    this.scene.add(this.ghost);
  }

  private applyTransform(dScale: number, dRot: number): void {
    if (this.selectedObj) {
      if (dScale !== 0) this.selectedObj.scale.multiplyScalar(dScale > 0 ? 1.15 : 1 / 1.15);
      if (dRot !== 0) this.selectedObj.rotation.y += dRot;
      if (this.selectedPlaced) {
        this.selectedPlaced.data.scale = this.selectedObj.scale.x;
        this.selectedPlaced.data.rotY = this.selectedObj.rotation.y;
        this.save();
      }
      this.boxHelper?.update();
      return;
    }
    if (dScale !== 0) this.propScale = THREE.MathUtils.clamp(this.propScale * (dScale > 0 ? 1.15 : 1 / 1.15), 0.25, 4);
    if (dRot !== 0) this.rotY += dRot;
    if (this.ghost) { this.ghost.scale.setScalar(this.propScale); this.ghost.rotation.y = this.rotY; }
  }

  private deleteSelected(): void {
    if (!this.selectedObj) return;
    if (this.selectedPlaced) {
      const idx = this.placed.indexOf(this.selectedPlaced);
      if (idx >= 0) this.placed.splice(idx, 1);
      this.root.remove(this.selectedPlaced.mesh);
      this.save();
    } else {
      this.selectedObj.visible = false;
    }
    this.clearSelection();
  }

  private undo(): void {
    const last = this.placed.pop();
    if (!last) return;
    if (this.selectedPlaced === last) this.clearSelection();
    this.root.remove(last.mesh);
    this.save();
  }

  private clearAll(): void {
    this.clearSelection();
    while (this.placed.length) this.root.remove(this.placed.pop()!.mesh);
    this.save();
  }

  private setNdc(x: number, y: number): void {
    const r = this.domElement.getBoundingClientRect();
    this.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  private raycastGround(x: number, y: number): { x: number; y: number; z: number } | null {
    this.setNdc(x, y);
    if (!this.raycaster.ray.intersectPlane(this.plane, this.hit)) return null;
    const cx = THREE.MathUtils.clamp(this.hit.x, -55, 55);
    const cz = THREE.MathUtils.clamp(this.hit.z, -55, 55);
    return { x: cx, y: getGroundHeightOnly(cx, cz), z: cz };
  }

  private selectWorldObject(x: number, y: number): void {
    this.setNdc(x, y);
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      if (!cur.visible || cur === this.boxHelper) continue;
      while (cur && cur.parent && cur.parent !== this.root && cur.parent !== this.scene) cur = cur.parent;
      if (!cur || cur === this.ghost) continue;

      const found = this.placed.find((p) => p.mesh === cur);
      const target = found ? found.mesh : (h.object.parent && h.object.parent !== this.scene && !/ground|terrain|sky|cloud/i.test(h.object.name) ? h.object.parent : null);
      if (!target) continue;

      this.clearSelection();
      this.selectedObj = target;
      this.selectedPlaced = found ?? null;
      this.boxHelper = new THREE.BoxHelper(target, 0xffffff);
      this.scene.add(this.boxHelper);
      this.gizmoBar.classList.remove("hidden");
      this.gizmoBar.classList.add("flex");
      return;
    }
    this.clearSelection();
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.active) return;
    if (this.placingKind && this.ghost) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) { this.ghost.position.set(pt.x, pt.y, pt.z); this.ghost.rotation.y = this.rotY; this.ghost.scale.setScalar(this.propScale); }
    } else if (this.movingSelected && this.selectedObj) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) {
        this.selectedObj.position.set(pt.x, pt.y, pt.z);
        this.boxHelper?.update();
        if (this.selectedPlaced) { this.selectedPlaced.data.x = pt.x; this.selectedPlaced.data.y = pt.y; this.selectedPlaced.data.z = pt.z; }
      }
    }
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.active && e.button === 0) this.down = { x: e.clientX, y: e.clientY };
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.active || e.button !== 0 || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) return;
    if (this.movingSelected && this.selectedObj) {
      this.movingSelected = false;
      this.moveBtn.classList.remove("bg-amber-600/60");
      if (this.selectedPlaced) this.save();
      return;
    }
    if (this.placingKind && this.ghost) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) void this.spawn({ kind: this.placingKind, x: pt.x, y: pt.y, z: pt.z, rotY: this.rotY, scale: this.propScale }).then(() => this.save());
      return;
    }
    this.selectWorldObject(e.clientX, e.clientY);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); this.toggle(); }
    else if (this.active && k === "escape") {
      if (this.placingKind) this.exitPlacing();
      else if (this.selectedObj) this.clearSelection();
      else this.toggle(false);
    } else if (this.active && (k === "[" || k === "-")) this.applyTransform(-1, 0);
    else if (this.active && (k === "]" || k === "=" || k === "+")) this.applyTransform(1, 0);
    else if (this.active && (k === "," || k === ".")) this.applyTransform(0, (k === "." ? 1 : -1) * (Math.PI / 4));
    else if (this.active && (k === "delete" || k === "backspace")) this.deleteSelected();
    else if (this.active && k === "z") this.undo();
  };

  public toggle(force?: boolean): void {
    const next = typeof force === "boolean" ? force : !this.active;
    if (next === this.active) return;
    this.active = next;
    this.topBar.classList.toggle("hidden", !this.active);
    this.topBar.classList.toggle("flex", this.active);
    this.bottomBar.classList.toggle("hidden", !this.active);
    this.bottomBar.classList.toggle("flex", this.active);
    this.exitPlacing();
    this.clearSelection();
  }

  public update(): void {
    if (!this.active || !this.selectedObj) return;
    this.selBox.setFromObject(this.selectedObj);
    this.proj.set((this.selBox.min.x + this.selBox.max.x) * 0.5, this.selBox.max.y + 0.35, (this.selBox.min.z + this.selBox.max.z) * 0.5).project(this.camera);
    const inView = this.proj.z >= -1 && this.proj.z <= 1;
    this.gizmoBar.style.display = inView ? "flex" : "none";
    if (inView) {
      this.gizmoBar.style.left = `${(this.proj.x * 0.5 + 0.5) * window.innerWidth}px`;
      this.gizmoBar.style.top = `${(-this.proj.y * 0.5 + 0.5) * window.innerHeight}px`;
    }
  }

  public isActive = (): boolean => this.active;
}

export const initPropPlacer = (scene: THREE.Scene, camera: THREE.PerspectiveCamera, domElement: HTMLElement): BuildMode =>
  new BuildMode(scene, camera, domElement);
