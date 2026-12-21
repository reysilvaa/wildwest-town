import * as THREE from "three";
import { getMoveInput, isTypingTarget } from "@/systems/control/keyboard.js";
import { KEYBINDS } from "@/core/constants/keybinds.js";
import { CrowdWorld } from "@/core/physics/crowd.js";
import { CombatSystem } from "@/systems/gameplay/combat.js";
import { RDR_LOCOMOTION_CONFIG } from "@/core/constants/game.js";
import { HORSE_OBB_HALF_L, HORSE_OBB_HALF_W } from "@/entities/horse/collision.js";
import { AimWalkMovement, BaseMovement, RunMovement, WalkMovement, type LocomotionMode } from "@/systems/gameplay/locomotion.js";
import type { TownCameraControls } from "@/core/engine/scene.js";
import type { HorseCollider } from "@/entities/horse/horse.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { NPCModel } from "@/entities/npc/modular.js";

export interface NPCHudSink {
  setVisible: (visible: boolean) => void;
  setMountLabel: (label: "MOUNT" | "DISMOUNT") => void;
  dispose: () => void;
}

export interface NPCControlOptions {
  controls: TownCameraControls;
  npcs: readonly NPCController[];
  createHud?: (cb: {
    onMount: () => void;
    onWave: () => void;
    onAim: () => void;
    onShoot: () => void;
    onRelease: () => void;
  }) => NPCHudSink;
  getExtraNPCs?: () => readonly NPCController[];
  getHorseColliders?: () => readonly HorseCollider[];
  getDynamicBoxes?: () => readonly THREE.Box3[];
  onToggleMount?: (pos: THREE.Vector3, riderModel?: NPCModel) => boolean;
  getMountedHorsePose?: () => { position: THREE.Vector3; rotationY: number; speed: number } | null;
  onGunshot: (hitPos?: { x: number; y: number; z: number }) => void;
  onFootstep?: (dist: number) => void;
  onFootprint?: (x: number, y: number, z: number, rotY: number, isLeft: boolean) => void;
  onDust?: (x: number, y: number, z: number, intensity: number) => void;
}

export class NPCControl {
  private target: NPCController | null = null;
  private activeClip: THREE.AnimationClip | null = null;
  private aiming = false;
  private dustTimer = 0;
  private stepTimer = 0;
  private leftFoot = false;
  private leanAngle = 0;
  private bankAngle = 0;
  private orbitYaw = 0;
  private orbitPitch = 0.26;
  private draggingCam = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  private readonly walkMove = new WalkMovement();
  private readonly runMove = new RunMovement();
  private readonly aimMove = new AimWalkMovement();
  private activeMover: BaseMovement = this.walkMove;
  private readonly combat = new CombatSystem();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly hud: NPCHudSink | null;

  constructor(private readonly opts: NPCControlOptions) {
    this.hud = opts.createHud
      ? opts.createHud({
          onMount: () => this.toggleMount(),
          onWave: () => this.playWave(),
          onAim: () => this.toggleAim(),
          onShoot: () => this.shoot(),
          onRelease: () => this.setTarget(null),
        })
      : null;

    const isUiClick = (target: EventTarget | null) =>
      target instanceof HTMLElement && Boolean(target.closest("button, input, textarea, [data-ui], .western-inspector"));

    // RDR2 PC controls when controlling an NPC:
    // - Right-click hold: Aim | Left-click: Shoot | Middle-drag or Scroll wheel: 360° Orbit Camera
    // - E: Mount/Dismount | G: Wave/Greet | Esc: Release
    window.addEventListener("pointerdown", (e) => {
      if (!this.target || isUiClick(e.target)) return;
      if (e.button === 2) {
        this.aiming = true;
        this.target.setStandoffPose("draw");
      } else if (e.button === 0) {
        this.shoot();
      } else if (e.button === 1) {
        e.preventDefault();
        this.draggingCam = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.draggingCam || !this.target) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.orbitYaw -= dx * 0.0065;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.005, -0.12, 1.15);
    });
    window.addEventListener("pointerup", (e) => {
      if (e.button === 2 && this.target) {
        this.aiming = false;
        this.target.setStandoffPose("none");
      } else if (e.button === 1) {
        this.draggingCam = false;
      }
    });
    window.addEventListener(
      "wheel",
      (e) => {
        if (!this.target || isUiClick(e.target)) return;
        e.preventDefault();
        this.orbitYaw += Math.sign(e.deltaY) * 0.14;
      },
      { passive: false }
    );
    window.addEventListener("keydown", (e) => {
      if (!this.target || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === KEYBINDS.mount) this.toggleMount();
      else if (k === KEYBINDS.wave) this.playWave();
      else if (k === KEYBINDS.cancel) this.setTarget(null);
    });
    window.addEventListener("contextmenu", (e) => {
      if (this.target) e.preventDefault();
    });
  }

  public getTarget = (): NPCController | null => this.target;

  public setTarget = (npc: NPCController | null): void => {
    if (this.target && this.target !== npc) {
      this.target.setStandoffPose("none");
      if (this.target.model) this.target.model.root.rotation.x = 0;
      if (this.opts.getMountedHorsePose?.()) this.opts.onToggleMount?.(this.target.getPosition());
    }
    this.target = npc;
    this.walkMove.reset();
    this.runMove.reset();
    this.aimMove.reset();
    this.activeClip = null;
    this.aiming = false;
    this.leanAngle = 0;
    this.bankAngle = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0.26;
    this.draggingCam = false;
    this.hud?.setVisible(Boolean(npc));
    if (npc) {
      CrowdWorld.getInstance().removeAgent(npc.id);
      if (npc.model) {
        npc.model.root.visible = true;
        npc.model.root.rotation.order = "YXZ";
      }
      const p = npc.getPosition();
      const rot = npc.model?.root.rotation.y ?? 0;
      this.camPos.set(p.x - Math.sin(rot) * 4.5, p.y + 2.5, p.z - Math.cos(rot) * 4.5);
      this.camLook.set(p.x, p.y + 1.4, p.z);
    }
  };

  private toggleMount(): void {
    if (!this.target || !this.opts.onToggleMount) return;
    const riding = this.opts.onToggleMount(this.target.getPosition(), this.target.model ?? undefined);
    this.hud?.setMountLabel(riding ? "DISMOUNT" : "MOUNT");
    if (!riding && this.target.model) {
      const p = this.target.model.root.position;
      this.target.teleport(p.x, p.y, p.z);
    }
  }

  private playWave(): void {
    const clip = this.target?.model?.animations.get("Wave");
    if (!clip || !this.target?.model) return;
    const act = this.target.model.mixer.clipAction(clip);
    act.setLoop(THREE.LoopOnce, 1);
    act.reset().fadeIn(0.15).play();
  }

  private toggleAim(): void {
    if (!this.target) return;
    this.aiming = !this.aiming;
    this.target.setStandoffPose(this.aiming ? "draw" : "none");
  }

  private shoot(): void {
    if (!this.target?.model) return;
    this.target.setStandoffPose("draw");
    const shootClip = this.target.model.animations.get("PistolShoot");
    if (shootClip) {
      const act = this.target.model.mixer.clipAction(shootClip);
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = false;
      act.reset().fadeIn(0.08).play();
      setTimeout(() => act.fadeOut(RDR_LOCOMOTION_CONFIG.blendDuration), 520);
    }
    const allTargets = this.opts.getExtraNPCs ? [...this.opts.npcs, ...this.opts.getExtraNPCs()] : this.opts.npcs;
    this.combat.fireShot(this.target, allTargets, this.opts.onGunshot);
    const shooter = this.target;
    setTimeout(() => { if (!this.aiming && this.target === shooter) shooter.setStandoffPose("none"); }, 700);
  }

  private isEntityBlocked = (x: number, z: number): boolean => {
    for (let i = 0; i < this.opts.npcs.length; i++) {
      const o = this.opts.npcs[i]!;
      if (o.id === this.target?.id || !o.model?.root.visible || o.getState() === "DEAD") continue;
      const op = o.getPosition();
      if (Math.hypot(x - op.x, z - op.z) < RDR_LOCOMOTION_CONFIG.separationRadius) return true;
    }
    const horses = this.opts.getHorseColliders?.();
    if (horses) {
      for (let i = 0; i < horses.length; i++) {
        const h = horses[i]!;
        const dx = x - h.position.x;
        const dz = z - h.position.z;
        const cos = Math.cos(h.rotationY);
        const sin = Math.sin(h.rotationY);
        const localX = dx * cos - dz * sin;
        const localZ = dx * sin + dz * cos;
        if (Math.abs(localX) < HORSE_OBB_HALF_W && Math.abs(localZ) < HORSE_OBB_HALF_L) return true;
      }
    }
    const dynBoxes = this.opts.getDynamicBoxes?.();
    if (dynBoxes) {
      for (let i = 0; i < dynBoxes.length; i++) {
        const b = dynBoxes[i]!;
        if (x + 0.45 > b.min.x && x - 0.45 < b.max.x && z + 0.45 > b.min.z && z - 0.45 < b.max.z) return true;
      }
    }
    return false;
  };

  public update(dt: number): boolean {
    if (!this.target?.model) return false;
    const mounted = this.opts.getMountedHorsePose?.();
    if (mounted) {
      this.hud?.setMountLabel("DISMOUNT");
      this.target.pause(0.4);
      return false;
    }
    this.hud?.setMountLabel("MOUNT");
    if (!this.target.model.root.visible) return false;

    const model = this.target.model;
    const root = model.root;
    this.target.pause(0.4, true);

    const { fwd, turn, sprint } = getMoveInput();
    const sprinting = sprint && !this.aiming;

    // Polymorphic movement strategy (WalkMovement / RunMovement / AimWalkMovement)
    const nextMover: BaseMovement = this.aiming ? this.aimMove : sprinting ? this.runMove : this.walkMove;
    if (nextMover !== this.activeMover) {
      nextMover.syncState(this.activeMover);
      this.activeMover = nextMover;
    }

    const res = this.activeMover.step(root.position, root.rotation.y, fwd, turn, dt, this.isEntityBlocked);
    root.rotation.y = res.rotY;

    const walkClip = this.aiming ? (model.animations.get("PistolWalk") ?? model.animations.get("Walk")) : model.animations.get("Walk");
    const runClip = model.animations.get("Run") ?? walkClip;
    const idleClip = this.aiming ? (model.animations.get("PistolIdle") ?? model.animations.get("Idle")) : model.animations.get("Idle");
    const switchAnim = (next: LocomotionMode, speedScale = 1) => {
      const clips = { Idle: idleClip, Walk: walkClip, Run: runClip };
      const clip = clips[next];
      if (!clip) return;
      const act = model.mixer.clipAction(clip);
      act.timeScale = speedScale;
      if (this.activeClip !== clip) {
        if (this.activeClip) model.mixer.clipAction(this.activeClip).fadeOut(0.18);
        act.reset().fadeIn(0.18).play();
        this.activeClip = clip;
      }
    };

    this.leanAngle += (res.leanAngle - this.leanAngle) * Math.min(1, 7.0 * dt);
    this.bankAngle += (res.bankAngle - this.bankAngle) * Math.min(1, 6.5 * dt);
    root.rotation.x = this.leanAngle;
    root.rotation.z = this.bankAngle;

    if (res.moved || res.turningInPlace) {
      if (res.moved) {
        this.target.teleport(res.x, res.y, res.z);
        this.opts.onFootstep?.(1.0);
        this.stepTimer -= dt;
        if (this.stepTimer <= 0) {
          this.stepTimer = res.mode === "Run" ? 0.24 : 0.38;
          this.leftFoot = !this.leftFoot;
          this.opts.onFootprint?.(res.x, res.y, res.z, res.rotY, this.leftFoot);
        }
        if (res.mode === "Run" && this.opts.onDust) {
          this.dustTimer -= dt;
          if (this.dustTimer <= 0) {
            this.dustTimer = 0.16;
            this.opts.onDust(res.x, res.y, res.z, 0.65);
          }
        }
      }
      switchAnim(res.mode, res.animScale);
    } else {
      switchAnim("Idle", 1);
    }

    const camYaw = root.rotation.y + this.orbitYaw;
    const sinR = Math.sin(camYaw), cosR = Math.cos(camYaw);
    const backDist = this.aiming ? 2.6 : 4.4;
    const sideOffset = this.aiming ? 0.65 : 0;
    const horizDist = backDist * Math.cos(this.orbitPitch);
    const camY = root.position.y + (this.aiming ? 1.55 : 1.45) + backDist * Math.sin(this.orbitPitch);
    this.desiredCamPos.set(
      root.position.x - sinR * horizDist + cosR * sideOffset,
      Math.max(root.position.y + 0.65, camY),
      root.position.z - cosR * horizDist - sinR * sideOffset
    );
    this.desiredLook.set(
      root.position.x + Math.sin(root.rotation.y) * (this.aiming ? 4 : 0.6),
      root.position.y + 1.45,
      root.position.z + Math.cos(root.rotation.y) * (this.aiming ? 4 : 0.6)
    );
    const smooth = Math.min(1, 7.5 * dt);
    this.camPos.lerp(this.desiredCamPos, smooth);
    this.camLook.lerp(this.desiredLook, smooth);
    this.opts.controls.setLookAt(this.camPos.x, this.camPos.y, this.camPos.z, this.camLook.x, this.camLook.y, this.camLook.z, false);
    return true;
  }

  public dispose(): void {
    this.setTarget(null);
    this.hud?.dispose();
  }
}

export const initNPCControl = (opts: NPCControlOptions): NPCControl => new NPCControl(opts);
