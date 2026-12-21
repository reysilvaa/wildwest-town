import * as THREE from "three";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { getModelsManifest, loadGLTF, loadOptionalGLTF } from "@/core/assets/loader.js";
import { getRoutesConfig } from "@/core/assets/routes.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { assembleModularCharacter, getRandomHatUrl } from "@/entities/npc/modular.js";
import { cacheRiderBones, poseRider, type RiderBones } from "@/entities/horse/animation.js";
import { createReinStrip, updateReinStrip, type ReinStrip } from "@/entities/horse/reins.js";
import { CrowdWorld } from "@/core/physics/crowd.js";
import { BaseWorldSystem } from "@/core/engine/system.js";
import { ENTITY_DIMENSIONS, HORSE_BONES, NPC_BONES } from "@/core/constants/rig.js";
import { applyShadows, normalizeModelScale } from "@/core/assets/model-utils.js";
import { StateMachine } from "@/core/engine/fsm.js";
import { wrapAngle } from "@/core/math/math.js";
import type { VehiclePhase } from "@/core/types/vehicle.js";

export interface StagecoachOptions {
  onDust?: (x: number, y: number, z: number, intensity: number) => void;
  onArrive?: (pos: THREE.Vector3) => void;
}

/**
 * Articulated frontier stagecoach (2 draft horses on front pivot + covered wagon + driver with reins + 2 passengers)
 * following a smooth CatmullRomCurve3 road path through Main Street and around the Church.
 */
class StagecoachSystem extends BaseWorldSystem {
  private readonly root = new THREE.Group();
  private readonly horsePivot = new THREE.Group();
  private readonly mixers: THREE.AnimationMixer[] = [];
  private readonly walkActions: THREE.AnimationAction[] = [];
  private readonly idleActions: THREE.AnimationAction[] = [];
  private readonly seatedRiders: Array<{ root: THREE.Group; bones: RiderBones }> = [];
  private readonly reins: ReinStrip[] = [];
  private readonly wheelPivots: THREE.Group[] = [];
  private animPhase = 0;
  private ready = false;

  private readonly fsm = new StateMachine<VehiclePhase>("WAITING");
  private waitDuration = 6;
  private curSpeed = 0;
  private distAlong = 0;
  private heading = 0;
  private dustTimer = 0;

  // Smooth sweeping curve: South Gate -> Main St (stop near z=4) -> curve East in front of Church -> curve North out of town
  private curve: THREE.CatmullRomCurve3;
  private curveLength: number;
  private stopDist: number;
  private readonly _pNow = new THREE.Vector3();
  private readonly _pAhead = new THREE.Vector3();
  private readonly _tanNow = new THREE.Vector3();
  private readonly _tanAhead = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly options: StagecoachOptions = {}
  ) {
    super();
    this.curve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(10.0, 0, 64.0),
        new THREE.Vector3(10.0, 0, 32.0),
        new THREE.Vector3(10.0, 0, 4.0),
        new THREE.Vector3(10.0, 0, -14.0),
        new THREE.Vector3(15.0, 0, -19.5),
        new THREE.Vector3(27.0, 0, -19.5),
        new THREE.Vector3(32.0, 0, -25.0),
        new THREE.Vector3(32.0, 0, -60.0),
      ],
      false,
      "catmullrom",
      0.35
    );
    this.curveLength = this.curve.getLength();
    this.stopDist = 60.0; // Stops on Main Street around z = 4

    this.root.name = "frontier-stagecoach";
    this.root.visible = false;
    this.root.add(this.horsePivot);
    scene.add(this.root);
    void this.loadAssets();
  }

  private async loadAssets(): Promise<void> {
    try {
      const [manifest, routes] = await Promise.all([getModelsManifest(), getRoutesConfig()]);
      if (routes?.stagecoach?.waypoints?.length) {
        this.curve = new THREE.CatmullRomCurve3(
          routes.stagecoach.waypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
          false,
          "catmullrom",
          0.35
        );
        this.curveLength = this.curve.getLength();
        this.stopDist = routes.stagecoach.stopDist;
      }
      const cartUrl = manifest.props?.["stagecoach"]
        ? `${manifest.props["stagecoach"]}?v=2`
        : manifest.props?.["cart"];
      const horseUrl = manifest.animals?.["horse"];
      if (!cartUrl || !horseUrl) return;

      const [cartGltf, horseGltf, rideGltf, horseIdleGltf, horseWalkGltf] = await Promise.all([
        loadGLTF(cartUrl),
        loadGLTF(horseUrl),
        loadOptionalGLTF(manifest.animations.npc["ride_001"]),
        loadOptionalGLTF(manifest.animations.horse["idle_headtail"]),
        loadOptionalGLTF(manifest.animations.horse["harness_trot"] ?? manifest.animations.horse["harness_walk"]),
      ]);
      const sitClip = rideGltf?.animations?.[0] ?? null;

      const cart = cartGltf.scene.clone(true);
      if (!manifest.props?.["stagecoach"]) cart.scale.set(1.76, 0.288, 0.612);
      cart.rotation.y = Math.PI / 2;
      const scaledBox = new THREE.Box3().setFromObject(cart);
      const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
      cart.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z + 2.3);
      applyShadows(cart, true, true);

      // Center-pivot the 4 wheel meshes (Cylinder*) so they spin cleanly around their own axles
      const wheelMeshes: THREE.Mesh[] = [];
      cart.traverse((c) => {
        if ((c as THREE.Mesh).isMesh && /cylinder/i.test(c.name)) wheelMeshes.push(c as THREE.Mesh);
      });
      for (const wm of wheelMeshes) {
        const parent = wm.parent;
        if (!parent) continue;
        wm.geometry.computeBoundingBox();
        const center = wm.geometry.boundingBox?.getCenter(new THREE.Vector3());
        if (!center) continue;
        const pivot = new THREE.Group();
        pivot.position.copy(wm.position).add(center.clone().multiply(wm.scale));
        parent.add(pivot);
        wm.position.copy(center).negate().multiply(wm.scale);
        pivot.add(wm);
        this.wheelPivots.push(pivot);
      }

      this.root.add(cart);

      // Yoke & lifted tongue are baked directly into stagecoach.glb from Blender

      // Driver on front wooden bench + 2 passengers facing each other inside cabin
      let driverRoot: THREE.Group | null = null;
      const attachCoachNPC = async (charIdx: number, pos: [number, number, number], rotY: number) => {
        const charUrl = manifest.npc.characters[charIdx % manifest.npc.characters.length];
        if (!charUrl) return null;
        const npc = await assembleModularCharacter({
          modelUrl: charUrl,
          accessoryUrl: await getRandomHatUrl(),
        });
        npc.root.scale.setScalar(0.8);
        npc.root.position.set(pos[0], pos[1], pos[2]);
        npc.root.rotation.y = rotY;
        this.root.add(npc.root);
        if (sitClip) {
          npc.mixer.clipAction(sitClip).play();
          this.mixers.push(npc.mixer);
        }
        this.seatedRiders.push({ root: npc.root, bones: cacheRiderBones(npc.root) });
        return npc.root;
      };
      const [drv] = await Promise.all([
        attachCoachNPC(0, [0, 0.90, 1.72], Math.PI),          // Driver on front bench
        attachCoachNPC(1, [-0.52, 0.56, 2.50], Math.PI / 2),  // Front-left passenger
        attachCoachNPC(2, [0.52, 0.56, 2.50], -Math.PI / 2),  // Front-right passenger
        attachCoachNPC(0, [-0.52, 0.56, 3.22], Math.PI / 2),  // Mid-left passenger
        attachCoachNPC(1, [0.52, 0.56, 3.22], -Math.PI / 2),  // Mid-right passenger
        attachCoachNPC(2, [-0.52, 0.56, 3.92], Math.PI / 2),  // Rear-left passenger
        attachCoachNPC(0, [0.52, 0.56, 3.92], -Math.PI / 2),  // Rear-right passenger
      ]);
      driverRoot = drv;

      // Pair of draft horses mounted on horsePivot so they turn smoothly into corners ahead of the wagon
      const { scale: hScale, yOffset: hYOffset } = normalizeModelScale(horseGltf.scene, ENTITY_DIMENSIONS.horseTargetHeight);
      const idleClip = horseIdleGltf?.animations?.[0] ?? horseGltf.animations.find((a) => /idle/i.test(a.name)) ?? horseGltf.animations[0] ?? null;
      const walkClip = horseWalkGltf?.animations?.[0] ?? horseGltf.animations.find((a) => /walk|trot|run|gallop/i.test(a.name)) ?? horseGltf.animations[1] ?? null;

      const driverHandL = driverRoot?.getObjectByName(NPC_BONES.leftHand) ?? driverRoot ?? undefined;
      const driverHandR = driverRoot?.getObjectByName(NPC_BONES.rightHand) ?? driverRoot ?? undefined;

      const sides = [-0.68, 0.68] as const;
      for (let s = 0; s < sides.length; s++) {
        const sideX = sides[s]!;
        const horse = SkeletonUtils.clone(horseGltf.scene);
        horse.scale.setScalar(hScale);
        horse.position.set(sideX, hYOffset, -1.05);
        horse.rotation.y = Math.PI;
        horse.traverse((c) => {
          if ((c as THREE.Mesh).isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
          }
        });
        this.horsePivot.add(horse);

        // Connect driver's hands to each horse's bridle/head with leather reins
        const bit = horse.getObjectByName(HORSE_BONES.head) ?? horse.getObjectByName("reins_04_l_067") ?? horse.getObjectByName("head_019");
        const hand = s === 0 ? driverHandL : driverHandR;
        if (bit && hand) {
          const rein = createReinStrip(bit, hand);
          this.root.add(rein.mesh);
          this.reins.push(rein);
        }

        // Connect HorseYoke crossbar directly to each horse's chest/collar with a leather trace strap
        const chest = horse.getObjectByName(HORSE_BONES.chest) ?? horse.getObjectByName(HORSE_BONES.spine) ?? horse.getObjectByName("spine_03_011") ?? horse.getObjectByName("spine_02_010");
        if (chest) {
          const yokeAnchor = new THREE.Object3D();
          yokeAnchor.position.set(sideX, 0.96, -0.32);
          this.root.add(yokeAnchor);
          const trace = createReinStrip(yokeAnchor, chest);
          this.root.add(trace.mesh);
          this.reins.push(trace);
        }

        const mixer = new THREE.AnimationMixer(horse);
        this.mixers.push(mixer);
        if (walkClip) {
          const wa = mixer.clipAction(walkClip);
          wa.play();
          this.walkActions.push(wa);
        }
        if (idleClip) this.idleActions.push(mixer.clipAction(idleClip));
      }

      // Register stagecoach as a dynamic crowd obstacle so autonomous NPCs & patrol horses steer around it
      CrowdWorld.getInstance().registerAgent({
        id: "stagecoach-blocker",
        getPosition: () => this.root.position,
        params: { radius: 1.65, height: 2.5, maxSpeed: 0, maxAcceleration: 0, separationWeight: 6.0 },
      });

      this.ready = true;
    } catch (err) {
      console.warn("[Stagecoach] Failed to load assets:", err);
    }
  }

  private setMovingAnim(moving: boolean): void {
    for (let i = 0; i < this.walkActions.length; i++) {
      const wa = this.walkActions[i]!;
      const ia = this.idleActions[i];
      if (moving) {
        ia?.fadeOut(0.3);
        wa.reset().fadeIn(0.3).play();
      } else {
        wa.fadeOut(0.3);
        ia?.reset().fadeIn(0.3).play();
      }
    }
  }

  /** Returns world-space bounding box of the stagecoach when active in town (for collision). */
  public getColliderBox(): THREE.Box3 | null {
    if (!this.ready || !this.root.visible) return null;
    return new THREE.Box3().setFromObject(this.root);
  }

  public update(dt: number): void {
    if (!this.ready) return;
    this.fsm.tick(dt);

    if (this.fsm.state === "WAITING") {
      if (this.fsm.timeInState >= this.waitDuration) {
        this.fsm.transition("APPROACHING");
        this.distAlong = 0;
        this.curSpeed = 4.2;
        this.heading = 0;
        this.horsePivot.rotation.y = 0;
        this.root.visible = true;
        this.setMovingAnim(true);
      }
      return;
    }

    if (this.fsm.state === "STOPPED") {
      if (this.fsm.timeInState >= 7.5) {
        this.fsm.transition("DEPARTING");
        this.setMovingAnim(true);
      }
    } else {
      const isApproachingStop = this.fsm.state === "APPROACHING";
      const distToStop = this.stopDist - this.distAlong;
      const desiredSpd = isApproachingStop && distToStop < 10 ? Math.max(0.7, (distToStop / 10) * 4.5) : 4.5;
      this.curSpeed += (desiredSpd - this.curSpeed) * Math.min(1, 3.0 * dt);
      this.distAlong += this.curSpeed * dt;

      if (isApproachingStop && this.distAlong >= this.stopDist) {
        this.distAlong = this.stopDist;
        this.curSpeed = 0;
        this.fsm.transition("STOPPED");
        this.setMovingAnim(false);
        this.options.onArrive?.(this.root.position.clone());
      } else if (this.distAlong >= this.curveLength) {
        this.root.visible = false;
        this.fsm.transition("WAITING");
        this.waitDuration = 38 + Math.random() * 22;
        return;
      }
    }

    const u = Math.min(0.999, this.distAlong / this.curveLength);
    const uAhead = Math.min(0.999, (this.distAlong + 3.2) / this.curveLength);
    this.curve.getPointAt(u, this._pNow);
    this.curve.getPointAt(uAhead, this._pAhead);
    this.curve.getTangentAt(u, this._tanNow);
    this.curve.getTangentAt(uAhead, this._tanAhead);

    const gy = getGroundHeightOnly(this._pNow.x, this._pNow.z);
    this.root.position.set(this._pNow.x, gy, this._pNow.z);
    CrowdWorld.getInstance().teleportAgent("stagecoach-blocker", this.root.position);

    // Smooth wagon heading + articulated front horse steering into the upcoming curve
    const targetHeading = Math.atan2(this._tanNow.x, this._tanNow.z) + Math.PI;
    const diff = wrapAngle(targetHeading - this.heading);
    this.heading += diff * Math.min(1, 5.0 * dt);
    this.root.rotation.y = this.heading;

    const aheadHeading = Math.atan2(this._tanAhead.x, this._tanAhead.z) + Math.PI;
    const steerDiff = wrapAngle(aheadHeading - this.heading);
    const clampedSteer = Math.max(-0.42, Math.min(0.42, steerDiff));
    this.horsePivot.rotation.y += (clampedSteer - this.horsePivot.rotation.y) * Math.min(1, 6.0 * dt);

    for (let i = 0; i < this.mixers.length; i++) {
      this.mixers[i]!.timeScale = this.curSpeed > 0.2 ? Math.max(0.5, this.curSpeed / 2.2) : 1.0;
      this.mixers[i]!.update(dt);
    }

    const isMoving = this.curSpeed > 0.25;
    if (isMoving) {
      const wheelSpin = (this.curSpeed / 0.54) * dt;
      for (let i = 0; i < this.wheelPivots.length; i++) {
        // Blender local Z-thin wheel axle maps to Three.js local Y after glTF export
        this.wheelPivots[i]!.rotation.y += wheelSpin;
      }
    }
    this.animPhase += dt * (isMoving ? 4.8 : 1.5);
    for (let i = 0; i < this.seatedRiders.length; i++) {
      const r = this.seatedRiders[i]!;
      poseRider(r.root, r.bones, this.animPhase, isMoving, 0);
    }
    for (let i = 0; i < this.reins.length; i++) {
      updateReinStrip(this.root, this.reins[i]!);
    }

    if (this.curSpeed > 0.8 && this.options.onDust) {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.14;
        const backX = this._pNow.x + Math.sin(this.heading) * 2.6;
        const backZ = this._pNow.z + Math.cos(this.heading) * 2.6;
        this.options.onDust(backX, gy, backZ, 1.4);
      }
    }
  }
}

export const initStagecoach = (scene: THREE.Scene, options?: StagecoachOptions): StagecoachSystem =>
  new StagecoachSystem(scene, options);
