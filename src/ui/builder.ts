import * as THREE from "three";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { isTypingTarget } from "@/control/keyboard.js";
import { BaseUIOverlay } from "@/ui/overlay.js";
import { BUILD_MODE_CONFIG, WORLD_BOUNDS } from "@/constants/game.js";

const { STORAGE_KEY, PROP_HEIGHTS } = BUILD_MODE_CONFIG;

type BuilderCategory = "buildings" | "kit" | "props";
interface BuilderEntry {
  key: string;
  url: string;
  category: BuilderCategory;
}
interface SavedBuilderItem {
  kind: string;
  category?: BuilderCategory;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale?: number;
}

export class BuildMode extends BaseUIOverlay {
  private placingItem: BuilderEntry | null = null;
  private activeCategory: BuilderCategory = "buildings";
  private gridSnap = 0.5;
  private movingSelected = false;
  private rotY = 0;
  private propScale = 1;
  private selectedObj: THREE.Object3D | null = null;
  private selectedPlaced: { data: SavedBuilderItem; mesh: THREE.Object3D } | null = null;
  private ghost: THREE.Object3D | null = null;
  private boxHelper: THREE.BoxHelper | null = null;
  private down = { x: 0, y: 0 };

  private readonly placed: Array<{ data: SavedBuilderItem; mesh: THREE.Object3D }> = [];
  private readonly cache = new Map<string, Promise<THREE.Object3D | null>>();
  private readonly catalog: Record<BuilderCategory, BuilderEntry[]> = { buildings: [], kit: [], props: [] };
  private readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hit = new THREE.Vector3();
  private readonly proj = new THREE.Vector3();
  private readonly selBox = new THREE.Box3();

  private readonly gizmoBar: HTMLDivElement;
  private readonly bottomBar: HTMLDivElement;
  private readonly itemsRow: HTMLDivElement;
  private readonly tabBtns: Record<BuilderCategory, HTMLButtonElement>;
  private readonly selectBtn: HTMLButtonElement;
  private readonly snapBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly moveBtn: HTMLButtonElement;
  private catalogBtns: HTMLButtonElement[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement
  ) {
    super("fixed top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1.5 px-3 py-1.5 rounded-full bg-stone-950/85 border border-amber-500/50 shadow-lg z-[11500] backdrop-blur-sm");
    this.root.name = "player-placed-props";
    scene.add(this.root);

    this.selectBtn = this.makeButton("SELECT", () => { this.exitPlacing(); this.clearSelection(); });
    this.snapBtn = this.makeButton("SNAP 0.5m", () => this.cycleSnap());
    this.exportBtn = this.makeButton("EXPORT JSON", () => this.exportLayout(), "bg-emerald-800/70 hover:bg-emerald-700/80");
    this.container.append(
      this.selectBtn,
      this.snapBtn,
      this.makeButton("UNDO [Z]", () => this.undo()),
      this.exportBtn,
      this.makeButton("CLEAR", () => this.clearAll()),
      this.makeButton("DONE [B]", () => this.toggle(false), "bg-amber-700/60")
    );

    this.gizmoBar = document.createElement("div");
    this.gizmoBar.className =
      "fixed hidden items-center gap-1 px-2 py-1 rounded-full bg-stone-950/90 border border-white/60 shadow-xl z-[11600] -translate-x-1/2 -translate-y-full pointer-events-auto";
    this.moveBtn = this.makeButton("MOVE", () => {
      this.movingSelected = !this.movingSelected;
      this.moveBtn.classList.toggle("bg-amber-600/60", this.movingSelected);
    });
    this.gizmoBar.append(
      this.moveBtn,
      this.makeButton("↺", () => this.applyTransform(0, -Math.PI / 4)),
      this.makeButton("↻", () => this.applyTransform(0, Math.PI / 4)),
      this.makeButton("−", () => this.applyTransform(-1, 0)),
      this.makeButton("+", () => this.applyTransform(1, 0)),
      this.makeButton("✕", () => this.deleteSelected(), "bg-red-900/70 hover:bg-red-700/80")
    );
    document.body.appendChild(this.gizmoBar);

    this.bottomBar = document.createElement("div");
    this.bottomBar.className =
      "fixed bottom-4 left-1/2 -translate-x-1/2 hidden flex-col gap-1.5 px-3 py-2 rounded-xl bg-stone-950/90 border border-amber-500/50 shadow-2xl z-[11500] backdrop-blur-sm max-w-[92vw]";
    const tabsRow = document.createElement("div");
    tabsRow.className = "flex items-center gap-1.5";
    this.tabBtns = {
      buildings: this.makeButton("BUILDINGS", () => this.switchCategory("buildings"), "px-2.5 py-1 text-[11px]"),
      kit: this.makeButton("MODULAR KIT", () => this.switchCategory("kit"), "px-2.5 py-1 text-[11px]"),
      props: this.makeButton("PROPS", () => this.switchCategory("props"), "px-2.5 py-1 text-[11px]"),
    };
    tabsRow.append(this.tabBtns.buildings, this.tabBtns.kit, this.tabBtns.props);
    this.itemsRow = document.createElement("div");
    this.itemsRow.className = "flex items-center gap-1.5 overflow-x-auto pb-0.5";
    this.bottomBar.append(tabsRow, this.itemsRow);
    document.body.appendChild(this.bottomBar);

    void this.loadCatalog().then(() => this.restoreSaved());

    domElement.addEventListener("pointermove", this.onPointerMove);
    domElement.addEventListener("pointerdown", this.onPointerDown);
    domElement.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("keydown", this.onKeyDown);
  }

  private async loadCatalog(): Promise<void> {
    const m = await getModelsManifest();
    this.catalog.buildings = Object.entries({ ...m.buildings, ...m.structures }).map(([key, url]) => ({
      key,
      url,
      category: "buildings",
    }));
    this.catalog.kit = Object.entries(m.kit ?? {}).map(([key, url]) => ({
      key,
      url,
      category: "kit",
    }));
    this.catalog.props = Object.entries(m.props ?? {}).map(([key, url]) => ({
      key,
      url,
      category: "props",
    }));
    this.switchCategory(this.activeCategory);
  }

  private switchCategory(cat: BuilderCategory): void {
    this.activeCategory = cat;
    (Object.keys(this.tabBtns) as BuilderCategory[]).forEach((k) => {
      this.tabBtns[k].classList.toggle("bg-amber-600/70", k === cat);
    });
    this.itemsRow.innerHTML = "";
    const list = this.catalog[cat];
    this.catalogBtns = list.map((entry, i) =>
      this.makeButton(
        entry.key.replace(/^kit_/, "").replace(/_/g, " ").toUpperCase(),
        () => void this.startPlacing(entry, i),
        "px-2.5 py-1.5 whitespace-nowrap text-[11px]"
      )
    );
    this.itemsRow.append(...this.catalogBtns);
  }

  private cycleSnap(): void {
    this.gridSnap = this.gridSnap === 0.5 ? 1.0 : this.gridSnap === 1.0 ? 0 : 0.5;
    this.snapBtn.textContent = this.gridSnap > 0 ? `SNAP ${this.gridSnap}m` : "SNAP OFF";
  }

  private exportLayout(): void {
    const entries: Array<{ asset: string; pos: [number, number, number]; rot: [number, number, number, number]; scale?: [number, number, number] }> = [];
    const townRoot = this.scene.getObjectByName("ModularTown");
    const collect = (obj: THREE.Object3D, assetKey: string) => {
      if (!obj.visible) return;
      const q = obj.quaternion;
      const s = obj.scale;
      const item: { asset: string; pos: [number, number, number]; rot: [number, number, number, number]; scale?: [number, number, number] } = {
        asset: assetKey,
        pos: [+obj.position.x.toFixed(2), +obj.position.y.toFixed(2), +obj.position.z.toFixed(2)],
        rot: [+q.x.toFixed(3), +q.y.toFixed(3), +q.z.toFixed(3), +q.w.toFixed(3)],
      };
      if (Math.abs(s.x - 1) > 0.01 || Math.abs(s.y - 1) > 0.01 || Math.abs(s.z - 1) > 0.01) {
        item.scale = [+s.x.toFixed(3), +s.y.toFixed(3), +s.z.toFixed(3)];
      }
      entries.push(item);
    };
    if (townRoot) {
      for (const ch of townRoot.children) {
        const key = (ch.userData.assetKey as string | undefined) ?? ch.name;
        if (key) collect(ch, key);
      }
    }
    for (const p of this.placed) collect(p.mesh, p.data.kind);
    const json = JSON.stringify(entries, null, 2);
    void navigator.clipboard?.writeText(json).catch(() => {});
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "town_layout_export.json";
    a.click();
    URL.revokeObjectURL(a.href);
    this.exportBtn.textContent = `EXPORTED (${entries.length})`;
    setTimeout(() => { this.exportBtn.textContent = "EXPORT JSON"; }, 1800);
  }

  private findEntry(key: string): BuilderEntry | undefined {
    for (const cat of ["buildings", "kit", "props"] as const) {
      const hit = this.catalog[cat].find((e) => e.key === key);
      if (hit) return hit;
    }
    return undefined;
  }

  private loadTemplate(entry: BuilderEntry): Promise<THREE.Object3D | null> {
    let p = this.cache.get(entry.key);
    if (!p) {
      p = loadGLTF(entry.url)
        .then((gltf) => {
          if (!gltf) return null;
          const wrap = new THREE.Group();
          const model = gltf.scene.clone(true);
          if (entry.category === "props") {
            const targetH = (PROP_HEIGHTS as Record<string, number>)[entry.key];
            if (targetH) {
              const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
              model.scale.setScalar(size.y > 0.001 ? targetH / size.y : 1);
            }
          }
          model.position.y -= new THREE.Box3().setFromObject(model).min.y;
          model.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
          wrap.add(model);
          return wrap;
        })
        .catch(() => null);
      this.cache.set(entry.key, p);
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
        for (const p of raw as SavedBuilderItem[]) {
          if (typeof p?.x === "number" && typeof p?.kind === "string") void this.spawn(p);
        }
      }
    } catch {}
  }

  private async spawn(data: SavedBuilderItem): Promise<void> {
    const entry = this.findEntry(data.kind);
    if (!entry) return;
    const tpl = await this.loadTemplate(entry);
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
    this.placingItem = null;
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    this.catalogBtns.forEach((b) => b.classList.remove("ring-2", "ring-amber-400", "bg-amber-700/50"));
    this.selectBtn.classList.add("bg-amber-600/50");
  }

  private async startPlacing(entry: BuilderEntry, btnIdx: number): Promise<void> {
    this.clearSelection();
    this.placingItem = entry;
    this.selectBtn.classList.remove("bg-amber-600/50");
    this.catalogBtns.forEach((b, i) => {
      b.classList.toggle("ring-2", i === btnIdx);
      b.classList.toggle("ring-amber-400", i === btnIdx);
      b.classList.toggle("bg-amber-700/50", i === btnIdx);
    });
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    const tpl = await this.loadTemplate(entry);
    if (!tpl || !this.active || this.placingItem?.key !== entry.key) return;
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
    let cx = THREE.MathUtils.clamp(this.hit.x, WORLD_BOUNDS.BUILD_MIN, WORLD_BOUNDS.BUILD_MAX);
    let cz = THREE.MathUtils.clamp(this.hit.z, WORLD_BOUNDS.BUILD_MIN, WORLD_BOUNDS.BUILD_MAX);
    if (this.gridSnap > 0) {
      cx = Math.round(cx / this.gridSnap) * this.gridSnap;
      cz = Math.round(cz / this.gridSnap) * this.gridSnap;
    }
    return { x: cx, y: getGroundHeightOnly(cx, cz), z: cz };
  }

  private selectWorldObject(x: number, y: number): void {
    this.setNdc(x, y);
    const townRoot = this.scene.getObjectByName("ModularTown");
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      if (!cur.visible || cur === this.boxHelper || /ground|terrain|sky|cloud|__DevDebug/i.test(cur.name)) continue;
      while (cur && cur.parent && cur.parent !== this.root && cur.parent !== townRoot && cur.parent !== this.scene) {
        cur = cur.parent;
      }
      if (!cur || cur === this.ghost || cur === townRoot || /ground|terrain|sky|cloud|__DevDebug/i.test(cur.name)) continue;

      const found = this.placed.find((p) => p.mesh === cur);
      const target = found ? found.mesh : cur;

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
    if (this.placingItem && this.ghost) {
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
    if (this.placingItem && this.ghost) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) {
        void this.spawn({
          kind: this.placingItem.key,
          category: this.placingItem.category,
          x: pt.x,
          y: pt.y,
          z: pt.z,
          rotY: this.rotY,
          scale: this.propScale,
        }).then(() => this.save());
      }
      return;
    }
    this.selectWorldObject(e.clientX, e.clientY);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); this.toggle(); }
    else if (this.active && k === "g") this.cycleSnap();
    else if (this.active && k === "escape") {
      if (this.placingItem) this.exitPlacing();
      else if (this.selectedObj) this.clearSelection();
      else this.toggle(false);
    } else if (this.active && (k === "[" || k === "-")) this.applyTransform(-1, 0);
    else if (this.active && (k === "]" || k === "=" || k === "+")) this.applyTransform(1, 0);
    else if (this.active && (k === "," || k === ".")) this.applyTransform(0, (k === "." ? 1 : -1) * (Math.PI / 4));
    else if (this.active && (k === "delete" || k === "backspace")) this.deleteSelected();
    else if (this.active && k === "z") this.undo();
  };

  protected override onToggle(active: boolean): void {
    this.bottomBar.classList.toggle("hidden", !active);
    this.bottomBar.classList.toggle("flex", active);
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
}

export const initPropPlacer = (scene: THREE.Scene, camera: THREE.PerspectiveCamera, domElement: HTMLElement): BuildMode =>
  new BuildMode(scene, camera, domElement);
