import * as THREE from "three";
import {
  createElement,
  Building2,
  Check,
  Download,
  Eye,
  Grid3x3,
  Hammer,
  Home,
  Infinity as InfinityIcon,
  LayoutGrid,
  Layers,
  MousePointer2,
  Package,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  TrainFront,
  Trash2,
  Undo2,
  type IconNode,
} from "lucide";
import type { TownCameraControls } from "@/core/scene.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { isTypingTarget } from "@/control/keyboard.js";
import { BaseUIOverlay } from "@/ui/overlay.js";
import { requestAssetThumbnail } from "@/ui/thumbnail.js";
import { BUILD_MODE_CONFIG, WORLD_BOUNDS } from "@/constants/game.js";

const { STORAGE_KEY, PROP_HEIGHTS } = BUILD_MODE_CONFIG;

export interface BuildModeOptions {
  controls?: TownCameraControls;
  onToggleActive?: (active: boolean) => void;
}

type BuilderCategory = "all" | "buildings" | "kit" | "railway" | "props";
interface BuilderEntry {
  key: string;
  url: string;
  category: BuilderCategory;
  sourceCategory: "buildings" | "kit" | "props";
}
interface SavedBuilderItem {
  kind: string;
  category?: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale?: number;
}

function renderIcon(icon: IconNode, size = 16): string {
  return createElement(icon, { width: size, height: size, "stroke-width": 2 }).outerHTML;
}

function pickTileIcon(entry: BuilderEntry): IconNode {
  const k = entry.key.toLowerCase();
  if (/train|railway|station/.test(k)) return TrainFront;
  if (/saloon|hotel|bank|church|sheriff|store|homestead|settlement|stable|house/.test(k)) return Building2;
  if (/water_tower|windmill|well/.test(k)) return Home;
  if (entry.category === "kit") return Hammer;
  return Package;
}

export class BuildMode extends BaseUIOverlay {
  private placingItem: BuilderEntry | null = null;
  private activeCategory: BuilderCategory = "all";
  private searchQuery = "";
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
  private readonly catalog: Record<BuilderCategory, BuilderEntry[]> = {
    all: [],
    buildings: [],
    kit: [],
    railway: [],
    props: [],
  };
  private readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hit = new THREE.Vector3();
  private readonly proj = new THREE.Vector3();
  private readonly selBox = new THREE.Box3();

  private readonly lotHeader: HTMLDivElement;
  private readonly lotCountEl: HTMLSpanElement;
  private readonly gizmoBar: HTMLDivElement;
  private readonly bottomDock: HTMLDivElement;
  private readonly tilesGrid: HTMLDivElement;
  private readonly searchInput: HTMLInputElement;
  private readonly filterPill: HTMLDivElement;
  private readonly blueprintTitle: HTMLDivElement;
  private readonly blueprintMeta: HTMLDivElement;
  private readonly tabBtns: Record<BuilderCategory, HTMLButtonElement>;
  private readonly selectBtn: HTMLButtonElement;
  private readonly snapBtn: HTMLButtonElement;
  private readonly viewBtn: HTMLButtonElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly moveBtn: HTMLButtonElement;
  private readonly gridGroup = new THREE.Group();
  private topViewActive = false;
  private catalogBtns: HTMLButtonElement[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement,
    private readonly options: BuildModeOptions = {}
  ) {
    // Top-center Sims-style compact icon toolbar in Wild West espresso/brass palette
    super(
      "fixed top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1c1410]/92 border border-[#c89347]/65 shadow-[0_10px_30px_rgba(0,0,0,0.65)] z-[11500] backdrop-blur-md"
    );
    this.root.name = "player-placed-props";
    scene.add(this.root);

    // Sims-style glowing brass lot grid + perimeter border on the ground
    const grid = new THREE.GridHelper(170, 85, 0xe0a957, 0xc89347);
    grid.position.set(5, 0.04, 5);
    const gm = grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.28;
    const borderPts = [
      new THREE.Vector3(-80, 0.07, -80),
      new THREE.Vector3(90, 0.07, -80),
      new THREE.Vector3(90, 0.07, 90),
      new THREE.Vector3(-80, 0.07, 90),
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderLine = new THREE.LineLoop(
      borderGeo,
      new THREE.LineBasicMaterial({ color: 0xf5d08a, transparent: true, opacity: 0.8 })
    );
    this.gridGroup.name = "builder-lot-grid";
    this.gridGroup.add(grid, borderLine);
    this.gridGroup.visible = false;
    scene.add(this.gridGroup);

    // Top-left Lot Name Plate (like Sims "BARGAIN BEND" in Frontier Brass & Parchment)
    this.lotHeader = document.createElement("div");
    this.lotHeader.className =
      "fixed top-3 left-3 hidden items-center gap-2.5 px-3.5 py-1.5 rounded-xl bg-[#1c1410]/92 border border-[#c89347]/65 shadow-[0_8px_24px_rgba(0,0,0,0.6)] z-[11500] backdrop-blur-md text-[#f2e5cc]";
    this.lotCountEl = document.createElement("span");
    this.lotCountEl.className =
      "px-2 py-0.5 rounded-md bg-[#332216] border border-[#c89347]/40 text-[10px] font-bold tracking-wider text-[#e0a957]";
    this.lotCountEl.textContent = "SANDBOX";
    this.lotHeader.innerHTML = `<span class="text-[#e0a957] flex items-center">${renderIcon(Home, 16)}</span><span class="text-xs font-extrabold tracking-[0.14em] uppercase">Frontier Town 1885</span>`;
    this.lotHeader.appendChild(this.lotCountEl);
    document.body.appendChild(this.lotHeader);

    // Top-center tool strip buttons
    const makeToolBtn = (icon: IconNode, title: string, onClick: () => void, label?: string, extra = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.title = title;
      b.className = `flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2b1e16] hover:bg-[#3e2b1f] text-[#f2e5cc] border border-[#c89347]/35 text-[11px] font-bold tracking-wide cursor-pointer transition-colors ${extra}`;
      b.innerHTML = `${renderIcon(icon, 15)}${label ? `<span>${label}</span>` : ""}`;
      b.addEventListener("click", onClick);
      return b;
    };

    this.selectBtn = makeToolBtn(MousePointer2, "Select / Move [Esc]", () => {
      this.exitPlacing();
      this.clearSelection();
    });
    this.snapBtn = makeToolBtn(Grid3x3, "Cycle Grid Snap [G]", () => this.cycleSnap(), "0.5m");
    this.viewBtn = makeToolBtn(Eye, "Toggle Top / Street View", () => this.toggleTopView(), "TOP");
    this.exportBtn = makeToolBtn(
      Download,
      "Export Town Layout JSON",
      () => this.exportLayout(),
      "EXPORT",
      "!bg-[#21402a] hover:!bg-[#2c5739] !border-[#6fb883]/50 !text-[#d8f5df]"
    );

    const divider = () => {
      const d = document.createElement("div");
      d.className = "w-px h-5 bg-[#c89347]/30 mx-0.5";
      return d;
    };

    this.container.append(
      this.selectBtn,
      makeToolBtn(RotateCcw, "Rotate Left [,]", () => this.applyTransform(0, -Math.PI / 4)),
      makeToolBtn(RotateCw, "Rotate Right [.]", () => this.applyTransform(0, Math.PI / 4)),
      divider(),
      this.snapBtn,
      this.viewBtn,
      divider(),
      makeToolBtn(Undo2, "Undo [Z]", () => this.undo()),
      makeToolBtn(Trash2, "Clear Placed Items", () => this.clearAll(), undefined, "hover:!bg-[#6e1f18] hover:!border-[#e06c60]/60"),
      divider(),
      this.exportBtn,
      makeToolBtn(
        Check,
        "Finish Build Mode [B]",
        () => this.toggle(false),
        "DONE",
        "!bg-[#c89347] hover:!bg-[#dfa858] !text-[#1c1410] !border-[#f5d08a]"
      )
    );

    // Floating object transform gizmo bar
    this.gizmoBar = document.createElement("div");
    this.gizmoBar.className =
      "fixed hidden items-center gap-1 px-2 py-1 rounded-xl bg-[#1c1410]/95 border border-[#e0a957]/80 shadow-xl z-[11600] -translate-x-1/2 -translate-y-full pointer-events-auto";
    this.moveBtn = this.makeButton("MOVE", () => {
      this.movingSelected = !this.movingSelected;
      this.moveBtn.classList.toggle("bg-[#c89347]", this.movingSelected);
      this.moveBtn.classList.toggle("text-[#1c1410]", this.movingSelected);
    });
    this.gizmoBar.append(
      this.moveBtn,
      this.makeButton("↺", () => this.applyTransform(0, -Math.PI / 4)),
      this.makeButton("↻", () => this.applyTransform(0, Math.PI / 4)),
      this.makeButton("−", () => this.applyTransform(-1, 0)),
      this.makeButton("+", () => this.applyTransform(1, 0)),
      this.makeButton("✕", () => this.deleteSelected(), "bg-[#7a2018] hover:bg-[#992a20]")
    );
    document.body.appendChild(this.gizmoBar);

    // Full-width Sims-4-style Bottom Build Dock in Wild West Frontier theme
    this.bottomDock = document.createElement("div");
    this.bottomDock.className = "fixed bottom-0 inset-x-0 hidden flex-col z-[11500] pointer-events-none select-none";

    // Top shelf above dock: Search bar (left) & Filter / Snap indicator (right)
    const shelf = document.createElement("div");
    shelf.className = "flex items-center justify-between px-3 pb-1.5 pointer-events-none";

    const searchWrap = document.createElement("div");
    searchWrap.className =
      "pointer-events-auto flex items-center gap-2 px-3 py-1 rounded-full bg-[#1c1410]/92 border border-[#c89347]/65 shadow-lg backdrop-blur-md w-56";
    this.searchInput = document.createElement("input");
    this.searchInput.type = "text";
    this.searchInput.placeholder = "Search town assets...";
    this.searchInput.className =
      "bg-transparent text-xs text-[#f2e5cc] placeholder-[#a89275] outline-none w-full";
    this.searchInput.addEventListener("input", () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.renderTiles();
    });
    const searchIcon = document.createElement("span");
    searchIcon.className = "text-[#e0a957] flex items-center";
    searchIcon.innerHTML = renderIcon(Search, 14);
    searchWrap.append(this.searchInput, searchIcon);

    this.filterPill = document.createElement("div");
    this.filterPill.className =
      "pointer-events-auto flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1c1410]/92 border border-[#c89347]/65 shadow-lg backdrop-blur-md text-[11px] font-bold text-[#e0a957]";
    this.filterPill.innerHTML = `${renderIcon(SlidersHorizontal, 13)}<span>BUILDINGS</span>`;
    shelf.append(searchWrap, this.filterPill);

    // Main dock panel
    const dockBody = document.createElement("div");
    dockBody.className =
      "pointer-events-auto flex items-stretch gap-2.5 px-3 py-2.5 bg-gradient-to-t from-[#160f0b]/97 via-[#221711]/95 to-[#2a1d15]/95 border-t-2 border-[#c89347]/75 shadow-[0_-12px_36px_rgba(0,0,0,0.75)] backdrop-blur-md";

    // Left vertical icon rail (like Sims 4 category tabs)
    const rail = document.createElement("div");
    rail.className = "flex flex-col justify-between gap-1.5 pr-1 border-r border-[#c89347]/25";
    const makeRailTab = (cat: BuilderCategory, icon: IconNode, label: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.title = label;
      b.className =
        "w-10 h-10 rounded-lg flex items-center justify-center bg-[#2e2017] hover:bg-[#422e20] text-[#d6be9b] border border-[#c89347]/35 cursor-pointer transition-all";
      b.innerHTML = renderIcon(icon, 18);
      b.addEventListener("click", () => this.switchCategory(cat));
      return b;
    };
    this.tabBtns = {
      all: makeRailTab("all", LayoutGrid, "All Assets"),
      buildings: makeRailTab("buildings", Building2, "Buildings & Structures"),
      kit: makeRailTab("kit", Layers, "Modular Kit"),
      railway: makeRailTab("railway", TrainFront, "Railway & Train"),
      props: makeRailTab("props", Package, "Props & Decor"),
    };
    rail.append(this.tabBtns.all, this.tabBtns.buildings, this.tabBtns.kit, this.tabBtns.railway, this.tabBtns.props);

    // Left Frontier Blueprint Summary Card (Sims 4 house cutaway equivalent)
    const blueprint = document.createElement("div");
    blueprint.className =
      "hidden sm:flex flex-col justify-between w-48 shrink-0 rounded-xl p-2.5 bg-gradient-to-br from-[#2d2017] to-[#1a120d] border border-[#c89347]/45 shadow-inner";
    const bpTop = document.createElement("div");
    bpTop.innerHTML = `<div class="text-[9px] font-bold uppercase tracking-[0.18em] text-[#c89347]">Frontier Blueprint</div>`;
    this.blueprintTitle = document.createElement("div");
    this.blueprintTitle.className = "text-sm font-extrabold text-[#f2e5cc] tracking-wide mt-0.5";
    this.blueprintTitle.textContent = "Buildings";
    this.blueprintMeta = document.createElement("div");
    this.blueprintMeta.className = "text-[11px] text-[#b9a282] mt-1 leading-snug";
    this.blueprintMeta.textContent = "Click a tile below, then click ground to place.";
    bpTop.append(this.blueprintTitle, this.blueprintMeta);

    const bpFoot = document.createElement("div");
    bpFoot.className = "flex items-center justify-between pt-2 border-t border-[#c89347]/20 text-[11px] font-bold text-[#e0a957]";
    bpFoot.innerHTML = `<span class="flex items-center gap-1">${renderIcon(InfinityIcon, 14)}<span>SANDBOX</span></span><span class="text-[10px] text-[#b9a282]">[G] Snap · [,] [.] Rot</span>`;
    blueprint.append(bpTop, bpFoot);

    // Right 2-row horizontal scrollable catalog tile grid (signature Sims 4 2-row grid!)
    const gridScroll = document.createElement("div");
    gridScroll.className = "flex-1 overflow-x-auto overflow-y-hidden pb-0.5";
    this.tilesGrid = document.createElement("div");
    this.tilesGrid.className = "grid grid-rows-2 grid-flow-col auto-cols-[106px] gap-2 min-h-[192px]";
    gridScroll.appendChild(this.tilesGrid);

    dockBody.append(rail, blueprint, gridScroll);
    this.bottomDock.append(shelf, dockBody);
    document.body.appendChild(this.bottomDock);

    void this.loadCatalog().then(() => this.restoreSaved());

    domElement.addEventListener("pointermove", this.onPointerMove);
    domElement.addEventListener("pointerdown", this.onPointerDown);
    domElement.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("keydown", this.onKeyDown);
  }

  private async loadCatalog(): Promise<void> {
    const m = await getModelsManifest();
    const allBuildings: BuilderEntry[] = Object.entries({ ...m.buildings, ...m.structures }).map(([key, url]) => ({
      key,
      url,
      category: /train|railway/i.test(key) ? "railway" : "buildings",
      sourceCategory: "buildings",
    }));
    const allKit: BuilderEntry[] = Object.entries(m.kit ?? {}).map(([key, url]) => ({
      key,
      url,
      category: /train|railway|station/i.test(key) ? "railway" : "kit",
      sourceCategory: "kit",
    }));
    const allProps: BuilderEntry[] = Object.entries(m.props ?? {}).map(([key, url]) => ({
      key,
      url,
      category: "props",
      sourceCategory: "props",
    }));

    this.catalog.buildings = allBuildings.filter((e) => e.category === "buildings");
    this.catalog.kit = allKit;
    this.catalog.railway = [...allBuildings, ...allKit].filter((e) => e.category === "railway");
    this.catalog.props = allProps;
    const seen = new Set<string>();
    this.catalog.all = [...allBuildings, ...allKit, ...allProps].filter((e) => {
      if (seen.has(e.key)) return false;
      seen.add(e.key);
      return true;
    });
    this.switchCategory(this.activeCategory);
    this.updateLotCount();
  }

  private updateLotCount(): void {
    const townCount = this.scene.getObjectByName("ModularTown")?.children.filter((c) => c.visible).length ?? 0;
    this.lotCountEl.textContent = `${townCount + this.placed.length} ASSETS`;
  }

  private switchCategory(cat: BuilderCategory): void {
    this.activeCategory = cat;
    const labels: Record<BuilderCategory, { title: string; desc: string }> = {
      all: { title: "All Assets", desc: "Every building, modular kit piece, railway asset & prop." },
      buildings: { title: "Town Buildings", desc: "Saloon, Bank, Hotel, Sheriff, Church, Outpost & Structures." },
      kit: { title: "Modular Kit", desc: "Normalized prefix kits: saloon_*, farm_*, barn_*, hotel_*, railway_*." },
      railway: { title: "Railway Outpost", desc: "Train station, tracks, steam locomotive, cars & cargo." },
      props: { title: "Frontier Props", desc: "Barrels, crates, carts, fences & street details." },
    };
    (Object.keys(this.tabBtns) as BuilderCategory[]).forEach((k) => {
      const active = k === cat;
      this.tabBtns[k].classList.toggle("!bg-[#c89347]", active);
      this.tabBtns[k].classList.toggle("!text-[#1c1410]", active);
      this.tabBtns[k].classList.toggle("shadow-[0_0_12px_rgba(200,147,71,0.5)]", active);
    });
    this.blueprintTitle.textContent = labels[cat].title;
    this.blueprintMeta.textContent = labels[cat].desc;
    this.filterPill.innerHTML = `${renderIcon(SlidersHorizontal, 13)}<span>${labels[cat].title.toUpperCase()} (${this.catalog[cat].length})</span>`;
    this.renderTiles();
  }

  private renderTiles(): void {
    this.tilesGrid.innerHTML = "";
    const pool = this.searchQuery
      ? this.catalog.all.filter((e) => e.key.toLowerCase().includes(this.searchQuery))
      : this.catalog[this.activeCategory];

    this.catalogBtns = pool.map((entry, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = this.placingItem?.key === entry.key;
      btn.className = `group flex flex-col items-center justify-between p-2 rounded-xl bg-gradient-to-b from-[#35251a] to-[#231811] hover:from-[#473223] hover:to-[#2e2016] border border-[#c89347]/35 hover:border-[#e0a957] text-[#f2e5cc] cursor-pointer transition-all shadow-sm ${
        isSelected ? "ring-2 ring-[#f5d08a] !border-[#f5d08a] !from-[#593c23] !to-[#3b2616]" : ""
      }`;
      const label = entry.key.replace(/_/g, " ").toUpperCase();
      btn.innerHTML = `
        <div data-thumb class="w-[84px] h-[60px] rounded-lg bg-gradient-to-b from-[#1a120d]/90 to-[#261a12]/80 border border-[#c89347]/30 flex items-center justify-center text-[#e0a957]/80 overflow-hidden">
          ${renderIcon(pickTileIcon(entry), 20)}
        </div>
        <span class="text-[9.5px] font-bold tracking-wide leading-tight text-center line-clamp-1 mt-1 w-full truncate">${label}</span>
      `;
      const thumbSlot = btn.querySelector<HTMLDivElement>("[data-thumb]");
      if (thumbSlot && this.active) {
        void requestAssetThumbnail(entry.key, () => this.loadTemplate(entry)).then((url) => {
          if (!url || !thumbSlot.isConnected) return;
          thumbSlot.innerHTML = `<img src="${url}" alt="${label}" class="w-full h-full object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.7)] group-hover:scale-110 transition-transform duration-150" />`;
        });
      }
      btn.addEventListener("click", () => void this.startPlacing(entry, i));
      return btn;
    });
    this.tilesGrid.append(...this.catalogBtns);
  }

  private cycleSnap(): void {
    this.gridSnap = this.gridSnap === 0.5 ? 1.0 : this.gridSnap === 1.0 ? 0 : 0.5;
    const span = this.snapBtn.querySelector("span");
    if (span) span.textContent = this.gridSnap > 0 ? `${this.gridSnap}m` : "OFF";
  }

  private exportLayout(): void {
    const entries: Array<{
      asset: string;
      pos: [number, number, number];
      rot: [number, number, number, number];
      scale?: [number, number, number];
    }> = [];
    const townRoot = this.scene.getObjectByName("ModularTown");
    const collect = (obj: THREE.Object3D, assetKey: string) => {
      if (!obj.visible) return;
      const q = obj.quaternion;
      const s = obj.scale;
      const item: {
        asset: string;
        pos: [number, number, number];
        rot: [number, number, number, number];
        scale?: [number, number, number];
      } = {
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
    const span = this.exportBtn.querySelector("span");
    if (span) {
      span.textContent = `SAVED (${entries.length})`;
      setTimeout(() => {
        span.textContent = "EXPORT";
      }, 1800);
    }
  }

  private findEntry(key: string): BuilderEntry | undefined {
    return this.catalog.all.find((e) => e.key === key);
  }

  private loadTemplate(entry: BuilderEntry): Promise<THREE.Object3D | null> {
    let p = this.cache.get(entry.key);
    if (!p) {
      p = loadGLTF(entry.url)
        .then((gltf) => {
          if (!gltf) return null;
          const wrap = new THREE.Group();
          const model = gltf.scene.clone(true);
          if (entry.sourceCategory === "props") {
            const targetH = (PROP_HEIGHTS as Record<string, number>)[entry.key];
            if (targetH) {
              const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
              model.scale.setScalar(size.y > 0.001 ? targetH / size.y : 1);
            }
          }
          model.position.y -= new THREE.Box3().setFromObject(model).min.y;
          model.traverse((c) => {
            if ((c as THREE.Mesh).isMesh) {
              c.castShadow = true;
              c.receiveShadow = true;
            }
          });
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
        gm.opacity = 0.52;
        return gm;
      });
      m.material = Array.isArray(m.material) ? mats : mats[0]!;
    });
    return clone;
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.placed.map((p) => p.data)));
    } catch {}
    this.updateLotCount();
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
    this.updateLotCount();
  }

  private clearSelection(): void {
    this.selectedObj = null;
    this.selectedPlaced = null;
    this.movingSelected = false;
    if (this.boxHelper) {
      this.scene.remove(this.boxHelper);
      this.boxHelper.dispose();
      this.boxHelper = null;
    }
    this.gizmoBar.style.display = "none";
    this.gizmoBar.classList.add("hidden");
    this.gizmoBar.classList.remove("flex");
  }

  private exitPlacing(): void {
    this.placingItem = null;
    if (this.ghost) {
      this.scene.remove(this.ghost);
      this.ghost = null;
    }
    this.catalogBtns.forEach((b) =>
      b.classList.remove("ring-2", "ring-[#f5d08a]", "!border-[#f5d08a]", "!from-[#593c23]", "!to-[#3b2616]")
    );
    this.selectBtn.classList.add("!bg-[#c89347]", "!text-[#1c1410]");
  }

  private async startPlacing(entry: BuilderEntry, btnIdx: number): Promise<void> {
    this.clearSelection();
    this.placingItem = entry;
    this.selectBtn.classList.remove("!bg-[#c89347]", "!text-[#1c1410]");
    this.catalogBtns.forEach((b, i) => {
      const on = i === btnIdx;
      b.classList.toggle("ring-2", on);
      b.classList.toggle("ring-[#f5d08a]", on);
      b.classList.toggle("!border-[#f5d08a]", on);
      b.classList.toggle("!from-[#593c23]", on);
      b.classList.toggle("!to-[#3b2616]", on);
    });
    if (this.ghost) {
      this.scene.remove(this.ghost);
      this.ghost = null;
    }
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
    if (this.ghost) {
      this.ghost.scale.setScalar(this.propScale);
      this.ghost.rotation.y = this.rotY;
    }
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
      this.updateLotCount();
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
      if (!cur.visible || cur === this.boxHelper || /ground|terrain|sky|cloud|__DevDebug|builder-lot-grid/i.test(cur.name)) continue;
      while (cur && cur.parent && cur.parent !== this.root && cur.parent !== townRoot && cur.parent !== this.scene) {
        cur = cur.parent;
      }
      if (!cur || cur === this.ghost || cur === townRoot || /ground|terrain|sky|cloud|__DevDebug|builder-lot-grid/i.test(cur.name)) continue;

      const found = this.placed.find((p) => p.mesh === cur);
      const target = found ? found.mesh : cur;

      this.clearSelection();
      this.selectedObj = target;
      this.selectedPlaced = found ?? null;
      this.boxHelper = new THREE.BoxHelper(target, 0xf5d08a);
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
      if (pt) {
        this.ghost.position.set(pt.x, pt.y, pt.z);
        this.ghost.rotation.y = this.rotY;
        this.ghost.scale.setScalar(this.propScale);
      }
    } else if (this.movingSelected && this.selectedObj) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) {
        this.selectedObj.position.set(pt.x, pt.y, pt.z);
        this.boxHelper?.update();
        if (this.selectedPlaced) {
          this.selectedPlaced.data.x = pt.x;
          this.selectedPlaced.data.y = pt.y;
          this.selectedPlaced.data.z = pt.z;
        }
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
      this.moveBtn.classList.remove("bg-[#c89347]", "text-[#1c1410]");
      if (this.selectedPlaced) this.save();
      return;
    }
    if (this.placingItem && this.ghost) {
      const pt = this.raycastGround(e.clientX, e.clientY);
      if (pt) {
        void this.spawn({
          kind: this.placingItem.key,
          category: this.placingItem.sourceCategory,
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
    if (k === "b") {
      e.preventDefault();
      this.toggle();
    } else if (this.active && k === "g") this.cycleSnap();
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

  public enterTownBuilder(useTopView = true): void {
    this.toggle(true);
    if (useTopView && !this.topViewActive) this.toggleTopView();
  }

  private toggleTopView(): void {
    this.topViewActive = !this.topViewActive;
    this.viewBtn.classList.toggle("!bg-[#c89347]", this.topViewActive);
    this.viewBtn.classList.toggle("!text-[#1c1410]", this.topViewActive);
    const span = this.viewBtn.querySelector("span");
    if (span) span.textContent = this.topViewActive ? "STREET" : "TOP";
    if (!this.options.controls) return;
    if (this.topViewActive) {
      this.options.controls.setLookAt(5, 72, 52, 5, 0, 2, true);
    } else {
      this.options.controls.setLookAt(10.0, 11.5, 30.0, 9.5, 4.5, -16.0, true);
    }
  }

  protected override onToggle(active: boolean): void {
    this.lotHeader.classList.toggle("hidden", !active);
    this.lotHeader.classList.toggle("flex", active);
    this.bottomDock.classList.toggle("hidden", !active);
    this.bottomDock.classList.toggle("flex", active);
    this.gridGroup.visible = active;
    if (active) {
      this.updateLotCount();
      this.renderTiles();
    }
    if (!active && this.topViewActive) {
      this.topViewActive = false;
      this.viewBtn.classList.remove("!bg-[#c89347]", "!text-[#1c1410]");
      const span = this.viewBtn.querySelector("span");
      if (span) span.textContent = "TOP";
    }
    this.options.onToggleActive?.(active);
    this.exitPlacing();
    this.clearSelection();
  }

  public update(): void {
    if (!this.active || !this.selectedObj) return;
    this.selBox.setFromObject(this.selectedObj);
    this.proj
      .set(
        (this.selBox.min.x + this.selBox.max.x) * 0.5,
        this.selBox.max.y + 0.35,
        (this.selBox.min.z + this.selBox.max.z) * 0.5
      )
      .project(this.camera);
    const inView = this.proj.z >= -1 && this.proj.z <= 1;
    this.gizmoBar.style.display = inView ? "flex" : "none";
    if (inView) {
      this.gizmoBar.style.left = `${(this.proj.x * 0.5 + 0.5) * window.innerWidth}px`;
      this.gizmoBar.style.top = `${(-this.proj.y * 0.5 + 0.5) * window.innerHeight}px`;
    }
  }
}

export const initPropPlacer = (
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  options?: BuildModeOptions
): BuildMode => new BuildMode(scene, camera, domElement, options);
