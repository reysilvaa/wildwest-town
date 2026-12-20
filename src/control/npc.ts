import * as THREE from "three";
import { isPressed } from "@/control/keyboard.js";
import { CrowdWorld } from "@/core/crowd.js";
import { CombatSystem } from "@/gameplay/combat.js";
import { AimWalkMovement, BaseMovement, RunMovement, WalkMovement, type LocomotionMode } from "@/gameplay/locomotion.js";
import type { TownCameraControls } from "@/core/scene.js";
import type { HorseCollider } from "@/entities/horse/horse.js";
import type { NPCController } from "@/entities/npc/controller.js";
import type { NPCModel } from "@/entities/npc/modular.js";

export interface NPCControlOptions {
  controls: TownCameraControls;
  npcs: readonly NPCController[];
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
  private activeLocomotion: LocomotionMode = "Idle";
  private aiming = false;
  private dustTimer = 0;
  private stepTimer = 0;
  private leftFoot = false;
  private leanAngle = 0;

  private readonly walkMove = new WalkMovement();
  private readonly runMove = new RunMovement();
  private readonly aimMove = new AimWalkMovement();
  private activeMover: BaseMovement = this.walkMove;
  private readonly combat = new CombatSystem();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly desiredCamPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly bar: HTMLDivElement;
  private readonly mountBtn: HTMLButtonElement;

  constructor(private readonly opts: NPCControlOptions) {
    this.bar = document.createElement("div");
    this.bar.className =
      "fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 rounded-full bg-stone-950/85 border border-amber-500/50 text-amber-100 text-xs font-semibold z-[11500] backdrop-blur-sm";

    this.mountBtn = this.makeButton("MOUNT", () => this.toggleMount());
    this.bar.append(
      this.mountBtn,
      this.makeButton("WAVE", () => this.playWave()),
      this.makeButton("AIM", () => this.toggleAim()),
      this.makeButton("SHOOT", () => this.shoot(), "bg-red-900/60 hover:bg-red-700/75"),
      this.makeButton("RELEASE", () => this.setTarget(null))
    );
    document.body.appendChild(this.bar);
  }

  private makeButton(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-3 py-1 rounded-full border border-amber-500/45 bg-amber-900/35 hover:bg-amber-600/55 ${cls}`;
    b.addEventListener("click", onClick);
    return b;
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
    this.activeLocomotion = "Idle";
    this.aiming = false;
    this.leanAngle = 0;
    this.bar.classList.toggle("hidden", !npc);
    this.bar.classList.toggle("flex", Boolean(npc));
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
    this.mountBtn.textContent = riding ? "DISMOUNT" : "MOUNT";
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
      if (Math.hypot(x - op.x, z - op.z) < 0.72) return true;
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
        if (Math.abs(localX) < 0.52 && Math.abs(localZ) < 0.92) return true;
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
      this.mountBtn.textContent = "DISMOUNT";
      this.target.pause(0.4);
      return false;
    }
    if (this.mountBtn.textContent !== "MOUNT") this.mountBtn.textContent = "MOUNT";
    if (!this.target.model.root.visible) return false;

    const model = this.target.model;
    const root = model.root;
    this.target.pause(0.4, true);

    const fwd = (isPressed("w") || isPressed("arrowup") ? 1 : 0) - (isPressed("s") || isPressed("arrowdown") ? 1 : 0);
    const turn = (isPressed("a") || isPressed("arrowleft") ? 1 : 0) - (isPressed("d") || isPressed("arrowright") ? 1 : 0);
    const sprinting = isPressed("shift") && !this.aiming && fwd > 0;

    // Polymorphic movement strategy (WalkMovement / RunMovement / AimWalkMovement)
    const nextMover: BaseMovement = this.aiming ? this.aimMove : sprinting ? this.runMove : this.walkMove;
    if (nextMover !== this.activeMover) {
      nextMover.syncSpeed(this.activeMover.getSpeed());
      this.activeMover = nextMover;
    }

    const res = this.activeMover.step(root.position, root.rotation.y, fwd, turn, dt, this.isEntityBlocked);
    root.rotation.y = res.rotY;

    const walkClip = model.animations.get("Walk");
    const runClip = model.animations.get("Run") ?? walkClip;
    const idleClip = model.animations.get("Idle");
    const switchAnim = (next: LocomotionMode, speedScale = 1) => {
      const clips = { Idle: idleClip, Walk: walkClip, Run: runClip };
      const clip = clips[next];
      if (!clip) return;
      const act = model.mixer.clipAction(clip);
      act.timeScale = speedScale;
      if (this.activeLocomotion !== next) {
        const prevClip = clips[this.activeLocomotion];
        if (prevClip && prevClip !== clip) model.mixer.clipAction(prevClip).fadeOut(0.18);
        act.reset().fadeIn(0.18).play();
        this.activeLocomotion = next;
      }
    };

    this.leanAngle += (res.leanAngle - this.leanAngle) * Math.min(1, 8.5 * dt);
    root.rotation.x = this.leanAngle;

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
      switchAnim(res.mode, res.animScale);
    } else if (this.activeLocomotion !== "Idle") {
      switchAnim("Idle", 1);
    }

    const sinR = Math.sin(root.rotation.y), cosR = Math.cos(root.rotation.y);
    const backDist = this.aiming ? 2.6 : 4.4;
    const sideOffset = this.aiming ? 0.65 : 0;
    this.desiredCamPos.set(
      root.position.x - sinR * backDist + cosR * sideOffset,
      root.position.y + (this.aiming ? 1.85 : 2.55),
      root.position.z - cosR * backDist - sinR * sideOffset
    );
    this.desiredLook.set(
      root.position.x + sinR * (this.aiming ? 4 : 0.8),
      root.position.y + 1.45,
      root.position.z + cosR * (this.aiming ? 4 : 0.8)
    );
    const smooth = Math.min(1, 7.5 * dt);
    this.camPos.lerp(this.desiredCamPos, smooth);
    this.camLook.lerp(this.desiredLook, smooth);
    this.opts.controls.setLookAt(this.camPos.x, this.camPos.y, this.camPos.z, this.camLook.x, this.camLook.y, this.camLook.z, false);
    return true;
  }

  public dispose(): void {
    this.setTarget(null);
    this.bar.remove();
  }
}

export const initNPCControl = (opts: NPCControlOptions): NPCControl => new NPCControl(opts);
