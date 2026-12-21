import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { InteractiveBuilding } from "@/world/town/town.js";
import { NPC_BONES } from "@/core/constants/rig.js";

export type PreviewTarget =
  | { kind: "npc"; npc: NPCController }
  | { kind: "building"; building: InteractiveBuilding }
  | null;

/** Lazy 3D preview renderer for Inspector & Fullscreen CAS Wardrobe (0 GPU RAM until first open). */
export class InspectorPreview {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
  private readonly pivot = new THREE.Group();
  private renderer: THREE.WebGLRenderer | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private key = "";
  private spin = 0;
  private pitch = 0.06;
  private camDist = 3.2;
  private lookY = 0.95;
  private minDist = 1.25;
  private maxDist = 5.5;
  private drag = false;
  private dragX = 0;
  private dragY = 0;
  private accum = 0;
  private lastW = 0;
  private lastH = 0;

  constructor(private readonly stage: HTMLElement) {
    const keyLight = new THREE.DirectionalLight(0xfff2d6, 2.2);
    keyLight.position.set(4, 7, 6);
    const rimLight = new THREE.DirectionalLight(0xffb45c, 0.9);
    rimLight.position.set(-5, 4, -5);
    this.scene.add(new THREE.HemisphereLight(0xfff1d6, 0x4a2f1d, 1.35), keyLight, rimLight, this.pivot);

    stage.addEventListener("pointerdown", (e) => {
      this.drag = true;
      this.dragX = e.clientX;
      this.dragY = e.clientY;
      stage.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      this.spin += (e.clientX - this.dragX) * 0.012;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.dragY) * 0.006, -0.35, 0.48);
      this.dragX = e.clientX;
      this.dragY = e.clientY;
    });
    window.addEventListener("pointerup", () => { this.drag = false; });
    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.camDist = THREE.MathUtils.clamp(this.camDist + e.deltaY * 0.0022, this.minDist, this.maxDist);
      },
      { passive: false }
    );
  }

  private getRenderer(): THREE.WebGLRenderer {
    if (this.renderer) return this.renderer;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.stage.prepend(this.renderer.domElement);
    this.syncSize();
    return this.renderer;
  }

  private syncSize(): void {
    if (!this.renderer) return;
    const w = Math.max(240, this.stage.clientWidth || 288);
    const h = Math.max(240, this.stage.clientHeight || 288);
    if (w === this.lastW && h === this.lastH) return;
    this.lastW = w;
    this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
  }

  private updateCameraPose(): void {
    const y = this.lookY + Math.sin(this.pitch) * this.camDist;
    const z = Math.cos(this.pitch) * this.camDist;
    this.cam.position.set(0, y, z);
    this.cam.lookAt(0, this.lookY, 0);
  }

  private mountNPC(npc: NPCController): void {
    if (!npc.model) return;
    const clone = SkeletonUtils.clone(npc.model.root);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.scale.setScalar(1);
    clone.traverse((c) => {
      c.frustumCulled = false;
      if (/lantern|socket_.*weapon/i.test(c.name)) c.visible = false;
    });
    this.pivot.add(clone);

    const clip = npc.model.animations.get("Idle") ?? npc.model.animations.get("StandingIdle");
    if (clip) { this.mixer = new THREE.AnimationMixer(clone); this.mixer.clipAction(clip).play(); this.mixer.update(0.016); }
    this.pivot.updateMatrixWorld(true);

    // Frame on the actual head bone (robust for any modular head): face-only by default, scroll out for full body.
    const head = clone.getObjectByName(NPC_BONES.head);
    const hp = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.55, 0);
    clone.position.set(-hp.x, 0, -hp.z);
    this.lookY = hp.y + 0.04;
    this.camDist = 0.8;
    this.minDist = 0.45;
    this.maxDist = 5.5;
    this.pitch = 0.02;
    this.updateCameraPose();
  }

  private mountBuilding(bldg: InteractiveBuilding): void {
    const clone = bldg.root.clone(true);
    clone.visible = true;
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.getObjectByName("__inspHl")?.removeFromParent();
    clone.getObjectByName("WindowLightShafts")?.removeFromParent();
    clone.traverse((c) => { c.frustumCulled = false; });
    this.pivot.add(clone);
    this.pivot.updateMatrixWorld(true);

    const door = clone.getObjectByName("DoorPivot");
    const entry = clone.getObjectByName("DoorEntry");
    if (door && entry) {
      const dp = door.getWorldPosition(new THREE.Vector3());
      const ep = entry.getWorldPosition(new THREE.Vector3());
      clone.rotation.y = -Math.atan2(ep.x - dp.x, ep.z - dp.z) + 0.32;
      this.pivot.updateMatrixWorld(true);
    }
    const box = new THREE.Box3().setFromObject(clone);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    clone.position.set(-center.x, -center.y, -center.z);
    this.lookY = -size.y * 0.04;
    this.camDist = Math.max(Math.max(size.x, size.y * 1.15, size.z * 0.85) * 1.75, 7);
    this.minDist = 4;
    this.maxDist = this.camDist * 2;
    this.pitch = 0.16;
    this.updateCameraPose();
  }

  public setTarget(target: PreviewTarget, force = false): void {
    const key = !target ? "" : target.kind === "npc" ? `n:${target.npc.id}` : `b:${target.building.id}`;
    if (!force && key === this.key) return;
    this.key = key;
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.pivot.clear();
    this.pivot.rotation.set(0, 0, 0);
    if (!target) return;
    if (target.kind === "npc") this.mountNPC(target.npc);
    else this.mountBuilding(target.building);
    const r = this.getRenderer();
    this.syncSize();
    r.render(this.scene, this.cam);
  }

  public update(dt: number): void {
    this.accum += dt;
    if (this.accum >= 0.033 || this.drag) {
      this.syncSize();
      this.pivot.rotation.y = this.spin;
      this.updateCameraPose();
      this.accum = 0;
      this.getRenderer().render(this.scene, this.cam);
    }
  }
}
