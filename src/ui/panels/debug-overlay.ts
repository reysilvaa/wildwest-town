import * as THREE from "three";
import { KEYBINDS } from "@/core/constants/keybinds.js";
import type { NPCController } from "@/entities/npc/types.js";
import { HORSE_OBB_HALF_L, HORSE_OBB_HALF_W, type HorseCollider } from "@/entities/horse/collision.js";
import { RDR_LOCOMOTION_CONFIG } from "@/core/constants/game.js";
import { CollisionWorld } from "@/core/physics/collision.js";
import type { InteractiveBuilding } from "@/world/town/town.js";

export interface DevDebugOptions {
  scene: THREE.Scene;
  buildingBoxes: readonly THREE.Box3[];
  getBuildings?: () => readonly InteractiveBuilding[];
  getDynamicBoxes?: () => readonly THREE.Box3[];
  getHorseColliders?: () => readonly HorseCollider[];
  getNPCs: () => readonly NPCController[];
}

export interface DevDebugController {
  update: () => void;
  togglePanel: () => void;
}

export function initDevDebugMenu(opts: DevDebugOptions): DevDebugController {
  const state = {
    open: false,
    walls: false,
    porches: false,
    buildings: false,
    dynamic: false,
    horses: false,
    npcs: false,
    skeletons: false,
  };

  const root = new THREE.Group();
  root.name = "__DevDebugOverlay";
  opts.scene.add(root);

  // 1. Static invisible walls / CollisionWorld + building Box3 helpers (synced dynamically as town streams in)
  const wallsGroup = new THREE.Group();
  wallsGroup.visible = false;
  let lastWallCount = -1;
  root.add(wallsGroup);

  // 1b. Walkable porches / wooden decks
  const porchGroup = new THREE.Group();
  porchGroup.visible = false;
  let lastPorchCount = -1;
  const porchMat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
  root.add(porchGroup);

  // 1c. Building bounds, entryPos (blue pin), doorPos (magenta pin), and entry->door line
  const bldgGroup = new THREE.Group();
  bldgGroup.visible = false;
  let lastBldgCount = -1;
  const pinGeo = new THREE.SphereGeometry(0.22, 8, 8);
  const entryMat = new THREE.MeshBasicMaterial({ color: 0x3b82f6, wireframe: true });
  const doorMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, wireframe: true });
  const linkMat = new THREE.LineBasicMaterial({ color: 0xff9500 });
  root.add(bldgGroup);

  // 2. Dynamic prop/stagecoach Box3 helpers (rebuilt lazily when enabled)
  const dynGroup = new THREE.Group();
  dynGroup.visible = false;
  root.add(dynGroup);

  // 3. Horse OBB wireframes
  const horseGroup = new THREE.Group();
  horseGroup.visible = false;
  const horseBoxGeo = new THREE.EdgesGeometry(
    new THREE.BoxGeometry(HORSE_OBB_HALF_W * 2, 1.65, HORSE_OBB_HALF_L * 2)
  );
  const horseBoxMat = new THREE.LineBasicMaterial({ color: 0x00e5ff });
  root.add(horseGroup);

  // 4. NPC separation rings
  const npcGroup = new THREE.Group();
  npcGroup.visible = false;
  const ringPts: THREE.Vector3[] = [];
  const r = RDR_LOCOMOTION_CONFIG.separationRadius;
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * r, 0.08, Math.sin(a) * r));
  }
  const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
  const ringMat = new THREE.LineBasicMaterial({ color: 0x34c759 });
  root.add(npcGroup);

  // 5. NPC Skeleton helpers
  const skelHelpers = new Map<string, THREE.SkeletonHelper>();
  const syncSkeletons = () => {
    for (const h of skelHelpers.values()) root.remove(h);
    skelHelpers.clear();
    if (!state.skeletons) return;
    for (const n of opts.getNPCs()) {
      const m = n.model?.root;
      if (!m) continue;
      const helper = new THREE.SkeletonHelper(m);
      root.add(helper);
      skelHelpers.set(n.id, helper);
    }
  };

  // Floating HUD button + compact drawer (dev-only)
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;top:12px;left:calc(50% + 72px);z-index:1200;font:600 12px/1.3 system-ui,sans-serif;color:#fff8ec";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.textContent = "🛠 Debug (F3)";
  toggleBtn.style.cssText =
    "padding:6px 12px;border-radius:999px;border:1px solid rgba(255,248,236,0.35);background:rgba(28,18,12,0.78);" +
    "color:#fff8ec;font:600 12px/1 system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(6px)";

  const panel = document.createElement("div");
  panel.style.cssText =
    "display:none;margin-top:8px;padding:10px 12px;min-width:210px;border-radius:10px;" +
    "border:1px solid rgba(255,248,236,0.28);background:rgba(22,15,11,0.9);backdrop-filter:blur(8px);" +
    "box-shadow:0 8px 24px rgba(0,0,0,0.4)";

  const items: Array<{ key: keyof Omit<typeof state, "open">; label: string; color: string }> = [
    { key: "walls", label: "Invisible Walls (All)", color: "#ff3b30" },
    { key: "porches", label: "Walkable Porches/Decks", color: "#38bdf8" },
    { key: "buildings", label: "Buildings & Doors", color: "#ff9500" },
    { key: "dynamic", label: "Dynamic Colliders", color: "#ffcc00" },
    { key: "horses", label: "Horse OBB Boxes", color: "#00e5ff" },
    { key: "npcs", label: "NPC Separation Rings", color: "#34c759" },
    { key: "skeletons", label: "NPC Skeletons", color: "#bf5af2" },
  ];

  const syncUI = () => {
    panel.style.display = state.open ? "block" : "none";
    toggleBtn.style.background = state.open ? "rgba(139,37,0,0.92)" : "rgba(28,18,12,0.78)";
    wallsGroup.visible = state.walls;
    porchGroup.visible = state.porches;
    bldgGroup.visible = state.buildings;
    dynGroup.visible = state.dynamic;
    horseGroup.visible = state.horses;
    npcGroup.visible = state.npcs;
  };

  for (const it of items) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;gap:8px;padding:4px 0;cursor:pointer;user-select:none";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.style.accentColor = it.color;
    cb.addEventListener("change", () => {
      state[it.key] = cb.checked;
      if (it.key === "skeletons") syncSkeletons();
      syncUI();
    });
    const dot = document.createElement("span");
    dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${it.color};display:inline-block;flex:0 0 auto`;
    const txt = document.createElement("span");
    txt.textContent = it.label;
    row.append(cb, dot, txt);
    panel.appendChild(row);
  }

  const togglePanel = () => {
    state.open = !state.open;
    syncUI();
  };

  toggleBtn.addEventListener("click", togglePanel);
  wrap.append(toggleBtn, panel);
  document.body.appendChild(wrap);

  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() === KEYBINDS.debugOverlay) {
      e.preventDefault();
      togglePanel();
    }
  });

  const update = () => {
    if (state.walls) {
      const staticBoxes = CollisionWorld.getInstance().getStaticBoxes();
      const total = opts.buildingBoxes.length + staticBoxes.length;
      if (total !== lastWallCount) {
        lastWallCount = total;
        wallsGroup.clear();
        for (const box of opts.buildingBoxes) wallsGroup.add(new THREE.Box3Helper(box, 0xff3b30));
        for (const box of staticBoxes) wallsGroup.add(new THREE.Box3Helper(box, 0xff6b35));
      }
    }

    if (state.porches) {
      const surfaces = CollisionWorld.getInstance().getWalkableSurfaces();
      if (surfaces.length !== lastPorchCount) {
        lastPorchCount = surfaces.length;
        porchGroup.clear();
        for (const s of surfaces) {
          const pts = [
            new THREE.Vector3(s.minX, s.topY + 0.04, s.minZ),
            new THREE.Vector3(s.maxX, s.topY + 0.04, s.minZ),
            new THREE.Vector3(s.maxX, s.topY + 0.04, s.maxZ),
            new THREE.Vector3(s.minX, s.topY + 0.04, s.maxZ),
            new THREE.Vector3(s.minX, s.topY + 0.04, s.minZ),
          ];
          porchGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), porchMat));
        }
      }
    }

    if (state.buildings && opts.getBuildings) {
      const bldgs = opts.getBuildings();
      if (bldgs.length !== lastBldgCount) {
        lastBldgCount = bldgs.length;
        bldgGroup.clear();
        for (const b of bldgs) {
          const box = new THREE.Box3().setFromObject(b.root);
          bldgGroup.add(new THREE.Box3Helper(box, 0xff9500));
          const ePin = new THREE.Mesh(pinGeo, entryMat);
          ePin.position.set(b.entryPos.x, b.entryPos.y + 0.35, b.entryPos.z);
          const dPin = new THREE.Mesh(pinGeo, doorMat);
          dPin.position.set(b.doorPos.x, b.doorPos.y + 0.35, b.doorPos.z);
          const lineGeo = new THREE.BufferGeometry().setFromPoints([ePin.position.clone(), dPin.position.clone()]);
          bldgGroup.add(ePin, dPin, new THREE.Line(lineGeo, linkMat));
        }
      }
    }

    if (state.dynamic && opts.getDynamicBoxes) {
      const boxes = opts.getDynamicBoxes();
      while (dynGroup.children.length > boxes.length) dynGroup.remove(dynGroup.children[dynGroup.children.length - 1]!);
      for (let i = 0; i < boxes.length; i++) {
        let helper = dynGroup.children[i] as THREE.Box3Helper | undefined;
        if (!helper) {
          helper = new THREE.Box3Helper(boxes[i]!, 0xffcc00);
          dynGroup.add(helper);
        } else {
          helper.box = boxes[i]!;
        }
      }
    }

    if (state.horses && opts.getHorseColliders) {
      const colliders = opts.getHorseColliders();
      while (horseGroup.children.length > colliders.length) {
        horseGroup.remove(horseGroup.children[horseGroup.children.length - 1]!);
      }
      for (let i = 0; i < colliders.length; i++) {
        let mesh = horseGroup.children[i] as THREE.LineSegments | undefined;
        if (!mesh) {
          mesh = new THREE.LineSegments(horseBoxGeo, horseBoxMat);
          horseGroup.add(mesh);
        }
        const h = colliders[i]!;
        mesh.position.set(h.position.x, h.position.y + 0.85, h.position.z);
        mesh.rotation.set(0, h.rotationY, 0);
      }
    }

    if (state.npcs) {
      const list = opts.getNPCs();
      while (npcGroup.children.length > list.length) npcGroup.remove(npcGroup.children[npcGroup.children.length - 1]!);
      for (let i = 0; i < list.length; i++) {
        let ring = npcGroup.children[i] as THREE.Line | undefined;
        if (!ring) {
          ring = new THREE.Line(ringGeo, ringMat);
          npcGroup.add(ring);
        }
        const n = list[i]!;
        ring.visible = Boolean(n.model?.root.visible && n.getState() !== "DEAD");
        if (ring.visible) {
          const p = n.getPosition();
          ring.position.set(p.x, p.y, p.z);
        }
      }
    }
  };

  return { update, togglePanel };
}
