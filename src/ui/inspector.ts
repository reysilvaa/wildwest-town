import * as THREE from "three";
import { createElement, X } from "lucide";
import type { TownCameraControls } from "@/core/scene.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import type { NPCController } from "@/entities/npc/controller.js";
import { triggerBuildingDoor, type InteractiveBuilding } from "@/environment/world/town.js";

export interface InspectorOptions {
  scene: THREE.Scene;
  camera: THREE.Camera;
  controls: TownCameraControls;
  domElement: HTMLCanvasElement;
  npcs: readonly NPCController[];
  getExtraNPCs?: () => readonly NPCController[];
  getBuildings: () => readonly InteractiveBuilding[];
  onTalk?: (npc: NPCController) => void;
  onAskNPC?: (npc: NPCController, message: string) => Promise<string> | void;
  onControlNPC?: (npc: NPCController | null) => void;
  getControlledNPC?: () => NPCController | null;
  getSaloonState?: () => { title: string; playing: boolean };
  onNextSaloonTrack?: () => void;
}

type Target = { kind: "npc"; npc: NPCController } | { kind: "building"; building: InteractiveBuilding } | null;

export function initInspector({ scene, camera, controls, domElement, npcs, getExtraNPCs, getBuildings, onTalk, onAskNPC, onControlNPC, getControlledNPC, getSaloonState, onNextSaloonTrack }: InspectorOptions) {
  const getAllNPCs = (): readonly NPCController[] => (getExtraNPCs ? [...npcs, ...getExtraNPCs()] : npcs);
  const tip = document.body.appendChild(Object.assign(document.createElement("div"), { className: "insp-tip" }));
  const drawer = document.body.appendChild(Object.assign(document.createElement("aside"), { className: "insp-drawer" }));
  drawer.setAttribute("role", "dialog");
  const stage = drawer.appendChild(Object.assign(document.createElement("div"), { className: "insp-stage" }));
  stage.appendChild(Object.assign(document.createElement("div"), { className: "insp-stage-hint", textContent: "DRAG TO ROTATE" }));
  const body = drawer.appendChild(Object.assign(document.createElement("div"), { className: "insp-body" }));

  // Lazy 1:1 live preview renderer (0 GPU RAM until first click, 30Hz while open)
  const pvScene = new THREE.Scene();
  const pvCam = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
  let pvRenderer: THREE.WebGLRenderer | null = null;
  function getPreviewRenderer(): THREE.WebGLRenderer {
    if (pvRenderer) return pvRenderer;
    pvRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    pvRenderer.setPixelRatio(1);
    pvRenderer.setSize(288, 288, false);
    pvRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    pvRenderer.toneMappingExposure = 1.25;
    stage.prepend(pvRenderer.domElement);
    return pvRenderer;
  }

  const keyLight = new THREE.DirectionalLight(0xfff2d6, 2.2);
  keyLight.position.set(4, 7, 6);
  const rimLight = new THREE.DirectionalLight(0xffb45c, 0.9);
  rimLight.position.set(-5, 4, -5);
  const pvPivot = new THREE.Group();
  pvScene.add(new THREE.HemisphereLight(0xfff1d6, 0x4a2f1d, 1.35), keyLight, rimLight, pvPivot);

  let pvMixer: THREE.AnimationMixer | null = null;
  let pvKey = "", pvSpin = 0, pvDrag = false, pvDragX = 0, pvAccum = 0;
  stage.addEventListener("pointerdown", (e) => { pvDrag = true; pvDragX = e.clientX; });
  window.addEventListener("pointermove", (e) => { if (pvDrag) { pvSpin += (e.clientX - pvDragX) * 0.012; pvDragX = e.clientX; } });
  window.addEventListener("pointerup", () => { pvDrag = false; });

  function mountNPCPreview(npc: NPCController) {
    if (!npc.model) return;
    const clone = SkeletonUtils.clone(npc.model.root);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.scale.setScalar(1);
    clone.traverse((c) => { c.frustumCulled = false; c.visible = true; });
    pvPivot.add(clone);

    const st = npc.getState();
    const pref = st === "WALK" || st === "ENTERING" || st === "EXITING" ? "Walk" : "Wave";
    const clip = npc.model.animations.get(pref) ?? npc.model.animations.get("Walk") ?? npc.model.animations.get("Wave");
    if (clip) { pvMixer = new THREE.AnimationMixer(clone); pvMixer.clipAction(clip).play(); pvMixer.update(0.016); }
    pvPivot.updateMatrixWorld(true);

    const head = clone.getObjectByName("Head_08");
    const hp = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.55, 0);
    clone.position.set(-hp.x, 0, -hp.z);
    pvCam.position.set(0, hp.y - 0.02, 1.35);
    pvCam.lookAt(0, hp.y - 0.08, 0);
  }

  function mountBuildingPreview(bldg: InteractiveBuilding) {
    const clone = bldg.root.clone(true);
    clone.visible = true;
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.getObjectByName("__inspHl")?.removeFromParent();
    clone.getObjectByName("WindowLightShafts")?.removeFromParent();
    clone.traverse((c) => { c.frustumCulled = false; });
    pvPivot.add(clone);
    pvPivot.updateMatrixWorld(true);

    const door = clone.getObjectByName("DoorPivot");
    const entry = clone.getObjectByName("DoorEntry");
    if (door && entry) {
      const dp = door.getWorldPosition(new THREE.Vector3());
      const ep = entry.getWorldPosition(new THREE.Vector3());
      clone.rotation.y = -Math.atan2(ep.x - dp.x, ep.z - dp.z) + 0.32;
      pvPivot.updateMatrixWorld(true);
    }
    const box = new THREE.Box3().setFromObject(clone);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    clone.position.set(-center.x, -center.y, -center.z);
    const dist = Math.max(Math.max(size.x, size.y * 1.15, size.z * 0.85) * 1.75, 7);
    pvCam.position.set(0, size.y * 0.22, dist);
    pvCam.lookAt(0, -size.y * 0.04, 0);
  }

  function setPreviewTarget(target: Target) {
    const key = !target ? "" : target.kind === "npc" ? `n:${target.npc.id}` : `b:${target.building.id}`;
    if (key === pvKey) return;
    pvKey = key;
    pvMixer?.stopAllAction();
    pvMixer = null;
    pvPivot.clear();
    pvPivot.rotation.set(0, 0, 0);
    pvSpin = 0;
    if (!target) return;
    if (target.kind === "npc") mountNPCPreview(target.npc);
    else mountBuildingPreview(target.building);
    getPreviewRenderer().render(pvScene, pvCam);
  }

  // Hover visuals: NPC foot ring + full-building additive silhouette (0 material clones)
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.75, 1.0, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xe6b84c, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide })
  );
  ring.visible = false;
  scene.add(ring);

  const bldgHlMat = new THREE.MeshBasicMaterial({
    color: 0xf5c84c, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const noop = () => {};
  const bldgHlMap = new WeakMap<THREE.Object3D, THREE.Group>();
  let activeBldgHl: THREE.Group | null = null;

  function getBuildingHighlight(root: THREE.Object3D): THREE.Group {
    const cached = bldgHlMap.get(root);
    if (cached) return cached;
    const hl = Object.assign(new THREE.Group(), { name: "__inspHl", visible: false });
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    root.traverse((c) => {
      // SAFETY: Type assertion verified by Three.js isMesh property check
      if (!(c as THREE.Mesh).isMesh || c.name === "DoorBackdrop" || c.name === "WindowLightShafts") return;
      const m = new THREE.Mesh((c as THREE.Mesh).geometry, bldgHlMat);
      m.matrixAutoUpdate = false;
      m.matrix.multiplyMatrices(inv, c.matrixWorld);
      m.raycast = noop;
      hl.add(m);
    });
    root.add(hl);
    bldgHlMap.set(root, hl);
    return hl;
  }

  const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let hovered: Target = null, selected: Target = null;
  let px = 0, py = 0, dx = 0, dy = 0, lastMove = 0, refresh = 0, pulse = 0, lastSig = "";

  // ponytail: linear scan over <=32 NPCs & <=25 buildings on click/16Hz hover; use Map if >200
  function resolveHit(obj: THREE.Object3D | null): Target {
    for (let c = obj; c; c = c.parent) {
      const { npcId, buildingId } = c.userData;
      if (npcId) { const npc = getAllNPCs().find((n) => n.id === npcId); if (npc) return { kind: "npc", npc }; }
      if (buildingId) { const building = getBuildings().find((b) => b.id === buildingId); if (building) return { kind: "building", building }; }
    }
    return null;
  }

  function pickAt(cx: number, cy: number): Target {
    const r = domElement.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    for (const list of [getAllNPCs().map((n) => n.model?.root).filter((x): x is THREE.Group => !!x?.visible), getBuildings().map((b) => b.root)]) {
      if (!list.length) continue;
      const hit = raycaster.intersectObjects(list, true)[0];
      if (hit) return resolveHit(hit.object);
    }
    return null;
  }

  const focusOn = (p: THREE.Vector3, dist: number, h: number) => {
    controls.setLookAt(p.x + dist * 0.45, p.y + h, p.z + dist, p.x, p.y + 1.4, p.z, true);
  };

  let following = false;
  let lastReply = "";
  let typingLock = false;
  function select(target: Target) {
    selected = target;
    following = false;
    lastReply = "";
    typingLock = false;
    renderDrawer(true);
  }

  const closeIcon = createElement(X, { width: 16, height: 16, "stroke-width": 2.5 }).outerHTML;

  function renderDrawer(force = false) {
    if (!force && typingLock) return;
    setPreviewTarget(selected);
    if (!selected) { drawer.classList.remove("open"); lastSig = ""; return; }
    if (selected.kind === "npc") {
      const n = selected.npc, p = n.getPosition(), st = n.getState(), act = n.getCurrentActivity(), bldg = n.getCurrentBuilding();
      const isDead = st === "DEAD";
      const isControlled = getControlledNPC?.()?.id === n.id;
      const sig = `n:${n.id}:${st}:${act}:${bldg ?? ""}:${following ? 1 : 0}:${isControlled ? 1 : 0}:${lastReply}:${p.x.toFixed(0)},${p.z.toFixed(0)}`;
      if (!force && sig === lastSig) return;
      lastSig = sig;
      const replyHtml = !isDead && lastReply
        ? `<div class="insp-reply" style="margin:6px 0 8px;padding:7px 9px;border-radius:7px;background:rgba(107,68,42,0.16);font-size:12px;font-style:italic;color:#2c1810">"${lastReply}"</div>`
        : "";
      const interactHtml = isDead
        ? `<div style="margin:10px 0 4px;padding:8px;border-radius:7px;background:rgba(120,18,18,0.14);color:#6e1414;font-size:12px;font-style:italic;text-align:center">Rest in peace. Fallen in a frontier duel.</div>`
        : `${replyHtml}` +
          `<form class="insp-chat" style="display:flex;gap:6px;margin:8px 0">` +
          `<input type="text" placeholder="Ask ${n.name}..." maxlength="90" style="flex:1;min-width:0;padding:6px 8px;border-radius:6px;border:1px solid rgba(107,68,42,0.45);background:rgba(255,248,236,0.9);color:#2c1810;font-size:12px"/>` +
          `<button class="insp-btn alt" type="submit" style="flex:0 0 auto;padding:6px 10px;font-size:11px">Ask</button></form>` +
          `<div class="insp-acts"><button class="insp-btn" data-act="control">${isControlled ? "Release" : "Control"}</button><button class="insp-btn" data-act="follow">${following ? "Unfollow" : "Follow"}</button><button class="insp-btn alt" data-act="talk">Greet</button></div>`;
      body.innerHTML =
        `<div class="insp-head"><img class="insp-av" src="${n.getPortraitUrl()}" alt="${n.name}"/><div>` +
        `<div class="insp-name">${n.name}</div><div class="insp-tags"><span class="insp-tag red">${isDead ? "DECEASED" : st}</span><span class="insp-tag">${n.getZone()}</span></div></div>` +
        `<button class="insp-x" data-act="close" title="Close (Esc)">${closeIcon}</button></div>` +
        `<div class="insp-grid"><span class="insp-k">Activity</span><span class="insp-v">${isDead ? "Fallen in a Duel" : st === "INDOORS" && bldg ? `Inside ${bldg}` : act}</span>` +
        `<span class="insp-k">District</span><span class="insp-v">${n.getZone().toUpperCase()} TOWN</span>` +
        `<span class="insp-k">Position</span><span class="insp-v">${p.x.toFixed(1)}, ${p.z.toFixed(1)}</span></div>` +
        interactHtml;
    } else {
      const b = selected.building;
      const isSaloon = /saloon/i.test(b.label);
      const radio = isSaloon ? getSaloonState?.() : undefined;
      const sig = `b:${b.id}:${b.occupants.map((o) => o.id).join(",")}:${radio?.title ?? ""}`;
      if (!force && sig === lastSig) return;
      lastSig = sig;
      const occ = b.occupants.length
        ? b.occupants.map((o) => `<button class="insp-chip" data-npc="${o.id}"><img src="${o.portraitUrl}" alt="${o.name}"/>${o.name}</button>`).join("")
        : `<small style="font-style:italic;color:#6b442a">Empty right now.</small>`;
      const iconHtml = b.iconUrl
        ? `<img class="insp-av" src="${b.iconUrl}" alt="${b.label}"/>`
        : `<div class="insp-ic">${b.label[0]}</div>`;
      const radioHtml = radio
        ? `<div class="insp-k" style="margin-top:8px">Saloon Radio</div>` +
          `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:8px;background:rgba(107,68,42,0.14);margin-bottom:8px">` +
          `<span style="font-size:12px;font-weight:600">♪ ${radio.title}</span>` +
          `<button class="insp-btn alt" style="padding:3px 9px;font-size:11px;flex:0 0 auto" data-act="next-song">Next ⏭</button></div>`
        : "";
      body.innerHTML =
        `<div class="insp-head">${iconHtml}<div>` +
        `<div class="insp-name">${b.label}</div><div class="insp-tags"><span class="insp-tag red">OPEN</span><span class="insp-tag">${b.occupants.length} INSIDE</span></div></div>` +
        `<button class="insp-x" data-act="close" title="Close (Esc)">${closeIcon}</button></div>` +
        `<div class="insp-k">Occupants</div><div class="insp-occ">${occ}</div>` +
        radioHtml +
        `<div class="insp-acts"><button class="insp-btn" data-act="focus">Focus Cam</button><button class="insp-btn alt" data-act="door">Open Door</button></div>`;
    }
    drawer.classList.add("open");
  }

  body.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLInputElement && selected?.kind === "npc") {
      typingLock = true;
      selected.npc.pause(15);
      selected.npc.faceTarget(camera.position, 15);
    }
  });
  body.addEventListener("focusout", (e) => {
    if (e.target instanceof HTMLInputElement) {
      // Keep lock if focus moved to the Ask submit button inside the same drawer
      if (e.relatedTarget instanceof Node && body.contains(e.relatedTarget)) return;
      typingLock = false;
    }
  });

  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (selected?.kind !== "npc") return;
    const npc = selected.npc;
    const input = (e.target as HTMLFormElement).querySelector("input");
    const msg = input?.value.trim();
    if (!msg) return;
    typingLock = false;
    input!.value = "";
    npc.faceTarget(camera.position, 8.0);
    npc.pause(7.5);
    lastReply = "...";
    renderDrawer(true);
    const reply = await onAskNPC?.(npc, msg);
    if (selected?.kind === "npc" && selected.npc.id === npc.id && reply) {
      lastReply = reply;
      renderDrawer(true);
    }
  });

  body.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-npc]");
    if (!el) return;
    if (el.dataset.npc) { const npc = npcs.find((n) => n.id === el.dataset.npc); if (npc) select({ kind: "npc", npc }); return; }
    const act = el.dataset.act;
    if (act === "close") select(null);
    else if (act === "control" && selected?.kind === "npc") {
      const next = getControlledNPC?.()?.id === selected.npc.id ? null : selected.npc;
      onControlNPC?.(next);
      renderDrawer(true);
    }
    else if (act === "follow" && selected?.kind === "npc") {
      following = !following;
      if (following) focusOn(selected.npc.getPosition(), 5.5, 2.8);
      renderDrawer(true);
    }
    else if (act === "focus" && selected) focusOn(selected.kind === "npc" ? selected.npc.getPosition() : selected.building.entryPos, selected.kind === "npc" ? 5.5 : 11.5, selected.kind === "npc" ? 2.8 : 6);
    else if (act === "talk" && selected?.kind === "npc") { selected.npc.faceTarget(camera.position, 4.5); selected.npc.pause(3.5); onTalk?.(selected.npc); }
    else if (act === "door" && selected?.kind === "building") triggerBuildingDoor(selected.building, 3.0);
    else if (act === "next-song") { onNextSaloonTrack?.(); renderDrawer(true); }
  });

  domElement.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    px = e.clientX; py = e.clientY;
    if (hovered) tip.style.transform = `translate3d(${px}px,${py - 6}px,0) translate(-13.27%,-100%)`;
    const now = performance.now();
    if (now - lastMove < 60) return;
    lastMove = now;
    hovered = pickAt(px, py);
    domElement.style.cursor = hovered ? "pointer" : "";
    if (!hovered) { tip.style.display = "none"; return; }
    tip.innerHTML = hovered.kind === "npc"
      ? `<span>${hovered.npc.name}</span><small>${hovered.npc.getState()} · ${hovered.npc.getCurrentActivity()}</small>`
      : `<span>${hovered.building.label}</span><small>${hovered.building.occupants.length ? `${hovered.building.occupants.length} inside` : "Click to inspect"}</small>`;
    tip.style.display = "flex";
    tip.style.transform = `translate3d(${px}px,${py - 6}px,0) translate(-13.27%,-100%)`;
  });
  domElement.addEventListener("pointerleave", () => { hovered = null; domElement.style.cursor = ""; tip.style.display = "none"; });
  domElement.addEventListener("pointerdown", (e) => { dx = e.clientX; dy = e.clientY; });
  domElement.addEventListener("pointerup", (e) => { if (e.button === 0 && Math.hypot(e.clientX - dx, e.clientY - dy) <= 6) { const hit = pickAt(e.clientX, e.clientY); if (hit) select(hit); } });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && selected) select(null); });

  return {
    inspectNPCByIndex(i: number) {
      const npc = npcs[i % npcs.length];
      if (npc) { select({ kind: "npc", npc }); focusOn(npc.getPosition(), 5.5, 2.8); }
    },
    update(dt: number) {
      const active = hovered ?? selected;
      const isNpc = active?.kind === "npc" && !!active.npc.model?.root.visible;
      const isBldg = active?.kind === "building";
      ring.visible = isNpc;
      if (isNpc) {
        pulse += dt * 4.2;
        const p = active.npc.getPosition();
        ring.position.set(p.x, p.y + 0.07, p.z);
        ring.scale.setScalar(0.68 * (1 + Math.sin(pulse) * 0.06));
      }
      const nextHl = isBldg ? getBuildingHighlight(active.building.root) : null;
      if (activeBldgHl && activeBldgHl !== nextHl) activeBldgHl.visible = false;
      activeBldgHl = nextHl;
      if (activeBldgHl) { pulse += dt * 3.5; bldgHlMat.opacity = 0.16 + Math.sin(pulse) * 0.05; activeBldgHl.visible = true; }
      if (typingLock && selected?.kind === "npc") {
        selected.npc.pause(2.0);
        selected.npc.faceTarget(camera.position, 2.0);
      }
      if (following && selected?.kind === "npc") {
        if (!selected.npc.model?.root.visible || selected.npc.getState() === "INDOORS") {
          following = false;
          renderDrawer(true);
        } else {
          const fp = selected.npc.getPosition();
          controls.setTarget(fp.x, fp.y + 1.4, fp.z, true);
        }
      }
      if (selected) {
        pvAccum += dt;
        if (pvAccum >= 0.033 || pvDrag) {
          pvPivot.rotation.y = pvSpin;
          pvMixer?.update(pvAccum);
          pvAccum = 0;
          getPreviewRenderer().render(pvScene, pvCam);
        }
        if ((refresh += dt) >= 0.35) { refresh = 0; renderDrawer(false); }
      }
    },
  };
}

