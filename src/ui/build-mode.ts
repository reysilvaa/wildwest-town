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

export function initPropPlacer(scene: THREE.Scene, camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
  let active = false;
  let placingKind: PropKey | null = null;
  let movingSelected = false;
  let rotY = 0;
  let propScale = 1;
  let selectedObj: THREE.Object3D | null = null;
  let selectedPlaced: { data: SavedProp; mesh: THREE.Object3D } | null = null;

  const placed: Array<{ data: SavedProp; mesh: THREE.Object3D }> = [];
  const cache = new Map<PropKey, Promise<THREE.Object3D | null>>();
  const root = new THREE.Group();
  root.name = "player-placed-props";
  scene.add(root);

  let ghost: THREE.Object3D | null = null;
  let boxHelper: THREE.BoxHelper | null = null;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  const proj = new THREE.Vector3();
  const selBox = new THREE.Box3();

  function loadTemplate(kind: PropKey): Promise<THREE.Object3D | null> {
    let p = cache.get(kind);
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
      cache.set(kind, p);
    }
    return p;
  }

  function makeGhost(src: THREE.Object3D): THREE.Object3D {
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

  const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(placed.map((p) => p.data))); } catch {} };

  async function spawn(data: SavedProp) {
    const tpl = await loadTemplate(data.kind);
    if (!tpl) return;
    const mesh = tpl.clone(true);
    mesh.position.set(data.x, data.y, data.z);
    mesh.rotation.y = data.rotY;
    mesh.scale.setScalar(data.scale ?? 1);
    root.add(mesh);
    placed.push({ data, mesh });
  }

  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (Array.isArray(raw)) {
      for (const p of raw as SavedProp[]) {
        if (typeof p?.x === "number" && PROP_KEYS.includes(p.kind)) void spawn(p);
      }
    }
  } catch {}

  const mkBtn = (label: string, onClick: () => void, cls = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-2.5 py-1 rounded border border-amber-500/40 bg-stone-900/80 hover:bg-amber-600/50 text-amber-100 text-xs font-semibold ${cls}`;
    b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    return b;
  };

  // Top-center Sims-style compact toolstrip
  const topBar = document.createElement("div");
  topBar.className =
    "fixed top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1.5 px-3 py-1.5 rounded-full bg-stone-950/85 border border-amber-500/50 shadow-lg z-[11500] backdrop-blur-sm";

  const clearSelection = () => {
    selectedObj = null;
    selectedPlaced = null;
    movingSelected = false;
    if (boxHelper) { scene.remove(boxHelper); boxHelper.dispose(); boxHelper = null; }
    gizmoBar.classList.add("hidden");
    gizmoBar.classList.remove("flex");
  };

  const exitPlacing = () => {
    placingKind = null;
    if (ghost) { scene.remove(ghost); ghost = null; }
    catalogBtns.forEach((b) => b.classList.remove("ring-2", "ring-amber-400", "bg-amber-700/50"));
    selectBtn.classList.add("bg-amber-600/50");
  };

  const selectBtn = mkBtn("SELECT", () => { exitPlacing(); clearSelection(); });
  const undo = () => { const last = placed.pop(); if (last) { if (selectedPlaced === last) clearSelection(); root.remove(last.mesh); save(); } };
  const clearAll = () => { clearSelection(); while (placed.length) root.remove(placed.pop()!.mesh); save(); };
  topBar.append(selectBtn, mkBtn("UNDO [Z]", undo), mkBtn("CLEAR", clearAll), mkBtn("DONE [B]", () => toggle(false), "bg-amber-700/60"));
  document.body.appendChild(topBar);

  // Floating world gizmo pill above selected object (Move / Rotate / Scale / Delete)
  const gizmoBar = document.createElement("div");
  gizmoBar.className =
    "fixed hidden items-center gap-1 px-2 py-1 rounded-full bg-stone-950/90 border border-white/60 shadow-xl z-[11600] -translate-x-1/2 -translate-y-full pointer-events-auto";

  const applyTransform = (dScale: number, dRot: number) => {
    if (selectedObj) {
      if (dScale !== 0) selectedObj.scale.multiplyScalar(dScale > 0 ? 1.15 : 1 / 1.15);
      if (dRot !== 0) selectedObj.rotation.y += dRot;
      if (selectedPlaced) {
        selectedPlaced.data.scale = selectedObj.scale.x;
        selectedPlaced.data.rotY = selectedObj.rotation.y;
        save();
      }
      boxHelper?.update();
      return;
    }
    if (dScale !== 0) propScale = THREE.MathUtils.clamp(propScale * (dScale > 0 ? 1.15 : 1 / 1.15), 0.25, 4);
    if (dRot !== 0) rotY += dRot;
    if (ghost) { ghost.scale.setScalar(propScale); ghost.rotation.y = rotY; }
  };

  const deleteSelected = () => {
    if (!selectedObj) return;
    if (selectedPlaced) {
      const idx = placed.indexOf(selectedPlaced);
      if (idx >= 0) placed.splice(idx, 1);
      root.remove(selectedPlaced.mesh);
      save();
    } else {
      selectedObj.visible = false; // shortcut: hides default town object in-session
    }
    clearSelection();
  };

  const moveBtn = mkBtn("MOVE", () => {
    movingSelected = !movingSelected;
    moveBtn.classList.toggle("bg-amber-600/60", movingSelected);
  });
  gizmoBar.append(
    moveBtn,
    mkBtn("↺", () => applyTransform(0, -Math.PI / 4)),
    mkBtn("↻", () => applyTransform(0, Math.PI / 4)),
    mkBtn("−", () => applyTransform(-1, 0)),
    mkBtn("+", () => applyTransform(1, 0)),
    mkBtn("✕", deleteSelected, "bg-red-900/70 hover:bg-red-700/80")
  );
  document.body.appendChild(gizmoBar);

  // Bottom Sims-style catalog bar (no auto-spawn until user clicks a card)
  const bottomBar = document.createElement("div");
  bottomBar.className =
    "fixed bottom-4 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 rounded-xl bg-stone-950/85 border border-amber-500/50 shadow-2xl z-[11500] backdrop-blur-sm";

  async function startPlacing(kind: PropKey, btnIdx: number) {
    clearSelection();
    placingKind = kind;
    selectBtn.classList.remove("bg-amber-600/50");
    catalogBtns.forEach((b, i) => {
      b.classList.toggle("ring-2", i === btnIdx);
      b.classList.toggle("ring-amber-400", i === btnIdx);
      b.classList.toggle("bg-amber-700/50", i === btnIdx);
    });
    if (ghost) { scene.remove(ghost); ghost = null; }
    const tpl = await loadTemplate(kind);
    if (!tpl || !active || placingKind !== kind) return;
    ghost = makeGhost(tpl);
    ghost.rotation.y = rotY;
    ghost.scale.setScalar(propScale);
    scene.add(ghost);
  }

  const catalogBtns = PROP_KEYS.map((k, i) =>
    mkBtn(k.replace("_", " ").toUpperCase(), () => void startPlacing(k, i), "px-3 py-2")
  );
  bottomBar.append(...catalogBtns);
  document.body.appendChild(bottomBar);

  const setNdc = (x: number, y: number) => {
    const r = domElement.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  };

  const raycastGround = (x: number, y: number) => {
    setNdc(x, y);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    const cx = THREE.MathUtils.clamp(hit.x, -55, 55);
    const cz = THREE.MathUtils.clamp(hit.z, -55, 55);
    return { x: cx, y: getGroundHeightOnly(cx, cz), z: cz };
  };

  const selectWorldObject = (x: number, y: number) => {
    setNdc(x, y);
    const hits = raycaster.intersectObjects(scene.children, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      if (!cur.visible || cur === boxHelper) continue;
      while (cur && cur.parent && cur.parent !== root && cur.parent !== scene) cur = cur.parent;
      if (!cur || cur === ghost) continue;

      const found = placed.find((p) => p.mesh === cur);
      const target = found ? found.mesh : (h.object.parent && h.object.parent !== scene && !/ground|terrain|sky|cloud/i.test(h.object.name) ? h.object.parent : null);
      if (!target) continue;

      clearSelection();
      selectedObj = target;
      selectedPlaced = found ?? null;
      boxHelper = new THREE.BoxHelper(target, 0xffffff);
      scene.add(boxHelper);
      gizmoBar.classList.remove("hidden");
      gizmoBar.classList.add("flex");
      return;
    }
    clearSelection();
  };

  let down = { x: 0, y: 0 };
  domElement.addEventListener("pointermove", (e) => {
    if (!active) return;
    if (placingKind && ghost) {
      const pt = raycastGround(e.clientX, e.clientY);
      if (pt) { ghost.position.set(pt.x, pt.y, pt.z); ghost.rotation.y = rotY; ghost.scale.setScalar(propScale); }
    } else if (movingSelected && selectedObj) {
      const pt = raycastGround(e.clientX, e.clientY);
      if (pt) {
        selectedObj.position.set(pt.x, pt.y, pt.z);
        boxHelper?.update();
        if (selectedPlaced) { selectedPlaced.data.x = pt.x; selectedPlaced.data.y = pt.y; selectedPlaced.data.z = pt.z; }
      }
    }
  });

  domElement.addEventListener("pointerdown", (e) => { if (active && e.button === 0) down = { x: e.clientX, y: e.clientY }; });
  domElement.addEventListener("pointerup", (e) => {
    if (!active || e.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
    if (movingSelected && selectedObj) {
      movingSelected = false;
      moveBtn.classList.remove("bg-amber-600/60");
      if (selectedPlaced) save();
      return;
    }
    if (placingKind && ghost) {
      const pt = raycastGround(e.clientX, e.clientY);
      if (pt) void spawn({ kind: placingKind, x: pt.x, y: pt.y, z: pt.z, rotY, scale: propScale }).then(save);
      return;
    }
    selectWorldObject(e.clientX, e.clientY);
  });

  function toggle(force?: boolean) {
    const next = typeof force === "boolean" ? force : !active;
    if (next === active) return;
    active = next;
    topBar.classList.toggle("hidden", !active);
    topBar.classList.toggle("flex", active);
    bottomBar.classList.toggle("hidden", !active);
    bottomBar.classList.toggle("flex", active);
    exitPlacing();
    clearSelection();
  }

  function update() {
    if (!active || !selectedObj) return;
    selBox.setFromObject(selectedObj);
    proj.set((selBox.min.x + selBox.max.x) * 0.5, selBox.max.y + 0.35, (selBox.min.z + selBox.max.z) * 0.5).project(camera);
    const inView = proj.z >= -1 && proj.z <= 1;
    gizmoBar.style.display = inView ? "flex" : "none";
    if (inView) {
      gizmoBar.style.left = `${(proj.x * 0.5 + 0.5) * window.innerWidth}px`;
      gizmoBar.style.top = `${(-proj.y * 0.5 + 0.5) * window.innerHeight}px`;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); toggle(); }
    else if (active && k === "escape") {
      if (placingKind) exitPlacing();
      else if (selectedObj) clearSelection();
      else toggle(false);
    } else if (active && (k === "[" || k === "-")) applyTransform(-1, 0);
    else if (active && (k === "]" || k === "=" || k === "+")) applyTransform(1, 0);
    else if (active && (k === "," || k === ".")) applyTransform(0, (k === "." ? 1 : -1) * (Math.PI / 4));
    else if (active && (k === "delete" || k === "backspace")) deleteSelected();
    else if (active && k === "z") undo();
  });

  return { toggle, update, isActive: () => active };
}
