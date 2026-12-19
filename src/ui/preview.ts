import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { InteractiveBuilding } from "@/environment/world/town.js";

export type PreviewTarget =
  | { kind: "npc"; npc: NPCController }
  | { kind: "building"; building: InteractiveBuilding }
  | null;

/** Lazy 1:1 3D preview renderer for Inspector drawer (0 GPU RAM until first open, 30Hz while visible). */
export class InspectorPreview {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
  private readonly pivot = new THREE.Group();
  private renderer: THREE.WebGLRenderer | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private key = "";
  private spin = 0;
  private drag = false;
  private dragX = 0;
  private accum = 0;

  constructor(private readonly stage: HTMLElement) {
    const keyLight = new THREE.DirectionalLight(0xfff2d6, 2.2);
    keyLight.position.set(4, 7, 6);
    const rimLight = new THREE.DirectionalLight(0xffb45c, 0.9);
    rimLight.position.set(-5, 4, -5);
    this.scene.add(new THREE.HemisphereLight(0xfff1d6, 0x4a2f1d, 1.35), keyLight, rimLight, this.pivot);

    stage.addEventListener("pointerdown", (e) => { this.drag = true; this.dragX = e.clientX; });
    window.addEventListener("pointermove", (e) => { if (this.drag) { this.spin += (e.clientX - this.dragX) * 0.012; this.dragX = e.clientX; } });
    window.addEventListener("pointerup", () => { this.drag = false; });
  }

  private getRenderer(): THREE.WebGLRenderer {
    if (this.renderer) return this.renderer;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(288, 288, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.stage.prepend(this.renderer.domElement);
    return this.renderer;
  }

  private mountNPC(npc: NPCController): void {
    if (!npc.model) return;
    const clone = SkeletonUtils.clone(npc.model.root);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.scale.setScalar(1);
    clone.traverse((c) => { c.frustumCulled = false; c.visible = true; });
    this.pivot.add(clone);

    const st = npc.getState();
    const pref = st === "WALK" || st === "ENTERING" || st === "EXITING" ? "Walk" : "Wave";
    const clip = npc.model.animations.get(pref) ?? npc.model.animations.get("Walk") ?? npc.model.animations.get("Wave");
    if (clip) { this.mixer = new THREE.AnimationMixer(clone); this.mixer.clipAction(clip).play(); this.mixer.update(0.016); }
    this.pivot.updateMatrixWorld(true);

    const head = clone.getObjectByName("Head_08");
    const hp = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.55, 0);
    clone.position.set(-hp.x, 0, -hp.z);
    this.cam.position.set(0, hp.y - 0.02, 1.35);
    this.cam.lookAt(0, hp.y - 0.08, 0);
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
    const dist = Math.max(Math.max(size.x, size.y * 1.15, size.z * 0.85) * 1.75, 7);
    this.cam.position.set(0, size.y * 0.22, dist);
    this.cam.lookAt(0, -size.y * 0.04, 0);
  }

  public setTarget(target: PreviewTarget): void {
    const key = !target ? "" : target.kind === "npc" ? `n:${target.npc.id}` : `b:${target.building.id}`;
    if (key === this.key) return;
    this.key = key;
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.pivot.clear();
    this.pivot.rotation.set(0, 0, 0);
    this.spin = 0;
    if (!target) return;
    if (target.kind === "npc") this.mountNPC(target.npc);
    else this.mountBuilding(target.building);
    this.getRenderer().render(this.scene, this.cam);
  }

  public update(dt: number): void {
    this.accum += dt;
    if (this.accum >= 0.033 || this.drag) {
      this.pivot.rotation.y = this.spin;
      this.mixer?.update(this.accum);
      this.accum = 0;
      this.getRenderer().render(this.scene, this.cam);
    }
  }
}
