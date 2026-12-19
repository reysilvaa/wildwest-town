import * as THREE from "three";
import { isPressed } from "@/control/keyboard.js";
import { CollisionWorld } from "@/core/collision.js";
import { CrowdWorld } from "@/core/crowd.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import type { TownCameraControls } from "@/core/scene.js";
import type { NPCController } from "@/entities/npc/controller.js";

export interface NPCControlOptions {
  controls: TownCameraControls;
  npcs: readonly NPCController[];
  onGunshot: (hitPos?: { x: number; y: number; z: number }) => void;
  onFootstep?: (dist: number) => void;
  onDust?: (x: number, y: number, z: number, intensity: number) => void;
}

export interface NPCControlSystem {
  setTarget: (npc: NPCController | null) => void;
  getTarget: () => NPCController | null;
  update: (dt: number) => boolean;
}

export function initNPCControl({ controls, npcs, onGunshot, onFootstep, onDust }: NPCControlOptions): NPCControlSystem {
  let target: NPCController | null = null;
  let curSpeed = 0;
  let walkActive = false;
  let aiming = false;
  let dustTimer = 0;
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const desiredCamPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();

  const bar = document.createElement("div");
  bar.className =
    "fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 rounded-full bg-stone-950/85 border border-amber-500/50 text-amber-100 text-xs font-semibold z-[11500] backdrop-blur-sm";

  const mkBtn = (label: string, onClick: () => void, cls = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-3 py-1 rounded-full border border-amber-500/45 bg-amber-900/35 hover:bg-amber-600/55 ${cls}`;
    b.addEventListener("click", onClick);
    return b;
  };

  function setTarget(npc: NPCController | null): void {
    if (target && target !== npc) target.setStandoffPose("none");
    target = npc;
    curSpeed = 0;
    walkActive = false;
    aiming = false;
    bar.classList.toggle("hidden", !npc);
    bar.classList.toggle("flex", Boolean(npc));
    if (npc) {
      CrowdWorld.getInstance().stopAgent(npc.id);
      const p = npc.getPosition();
      const rot = npc.model?.root.rotation.y ?? 0;
      camPos.set(p.x - Math.sin(rot) * 4.5, p.y + 2.5, p.z - Math.cos(rot) * 4.5);
      camLook.set(p.x, p.y + 1.4, p.z);
    }
  }

  bar.append(
    mkBtn("WAVE", () => {
      const clip = target?.model?.animations.get("Wave");
      if (!clip || !target?.model) return;
      const act = target.model.mixer.clipAction(clip);
      act.setLoop(THREE.LoopOnce, 1);
      act.reset().fadeIn(0.15).play();
    }),
    mkBtn("AIM", () => {
      if (!target) return;
      aiming = !aiming;
      target.setStandoffPose(aiming ? "draw" : "none");
    }),
    mkBtn("SHOOT", () => {
      if (!target?.model) return;
      const root = target.model.root;
      target.setStandoffPose("draw");
      const fwd = new THREE.Vector3(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y));
      const origin = target.getPosition();
      let hitNpc: NPCController | null = null;
      let bestD = 16;
      for (const other of npcs) {
        if (other.id === target.id || !other.model?.root.visible || other.getState() === "DEAD") continue;
        const to = other.getPosition().clone().sub(origin);
        const d = to.length();
        if (d < bestD && to.normalize().dot(fwd) > 0.72) { bestD = d; hitNpc = other; }
      }
      if (hitNpc) {
        const lp = hitNpc.getPosition();
        hitNpc.knockdown(6.5, fwd);
        onGunshot({ x: lp.x + fwd.x * 0.9, y: lp.y, z: lp.z + fwd.z * 0.9 });
      } else {
        onGunshot();
      }
      setTimeout(() => { if (!aiming) target?.setStandoffPose("none"); }, 700);
    }, "bg-red-900/60 hover:bg-red-700/75"),
    mkBtn("RELEASE", () => setTarget(null))
  );
  document.body.appendChild(bar);

  function update(dt: number): boolean {
    if (!target?.model?.root.visible) return false;
    const model = target.model;
    const root = model.root;
    target.pause(0.4);

    const fwd = (isPressed("w") || isPressed("arrowup") ? 1 : 0) - (isPressed("s") || isPressed("arrowdown") ? 1 : 0);
    const turn = (isPressed("a") || isPressed("arrowleft") ? 1 : 0) - (isPressed("d") || isPressed("arrowright") ? 1 : 0);
    const sprinting = isPressed("shift") && !aiming;

    if (turn !== 0) root.rotation.y += turn * (aiming ? 1.8 : 2.5) * dt;

    const targetSpd = fwd === 0 ? 0 : (aiming ? 1.5 : sprinting ? 4.6 : 2.4) * fwd;
    curSpeed += (targetSpd - curSpeed) * Math.min(1, 8.5 * dt);
    const absSpd = Math.abs(curSpeed);

    const walkClip = model.animations.get("Walk");
    const idleClip = model.animations.get("Idle");

    if (absSpd > 0.08) {
      const dx = Math.sin(root.rotation.y) * curSpeed * dt;
      const dz = Math.cos(root.rotation.y) * curSpeed * dt;
      const col = CollisionWorld.getInstance();
      const px = root.position.x, py = root.position.y, pz = root.position.z;
      const nx = !col.isWallBlocked(px, py, pz, dx, 0, 0.35) ? THREE.MathUtils.clamp(px + dx, -58, 58) : px;
      const nz = !col.isWallBlocked(nx, py, pz, 0, dz, 0.35) ? THREE.MathUtils.clamp(pz + dz, -58, 58) : pz;
      const ny = col.getExactSurfaceHeight(nx, nz, py, getGroundHeightOnly(nx, nz));
      target.teleport(nx, ny, nz);

      onFootstep?.(1.0);
      if (sprinting && onDust) {
        dustTimer -= dt;
        if (dustTimer <= 0) {
          dustTimer = 0.16;
          onDust(nx, ny, nz, 0.65);
        }
      }

      if (walkClip) {
        const wa = model.mixer.clipAction(walkClip);
        wa.timeScale = Math.max(0.45, absSpd / 2.2) * (curSpeed < 0 ? -0.85 : 1);
        if (!walkActive) {
          if (idleClip) model.mixer.clipAction(idleClip).fadeOut(0.18);
          wa.reset().fadeIn(0.18).play();
          walkActive = true;
        }
      }
    } else if (walkActive) {
      if (walkClip) model.mixer.clipAction(walkClip).fadeOut(0.2);
      if (idleClip) model.mixer.clipAction(idleClip).reset().fadeIn(0.2).play();
      walkActive = false;
    }

    // Smooth over-the-shoulder / follow camera
    const sinR = Math.sin(root.rotation.y);
    const cosR = Math.cos(root.rotation.y);
    const backDist = aiming ? 2.6 : 4.4;
    const sideOffset = aiming ? 0.65 : 0;
    desiredCamPos.set(
      root.position.x - sinR * backDist + cosR * sideOffset,
      root.position.y + (aiming ? 1.85 : 2.55),
      root.position.z - cosR * backDist - sinR * sideOffset
    );
    desiredLook.set(
      root.position.x + sinR * (aiming ? 4 : 0.8),
      root.position.y + 1.45,
      root.position.z + cosR * (aiming ? 4 : 0.8)
    );
    const smooth = Math.min(1, 7.5 * dt);
    camPos.lerp(desiredCamPos, smooth);
    camLook.lerp(desiredLook, smooth);
    controls.setLookAt(camPos.x, camPos.y, camPos.z, camLook.x, camLook.y, camLook.z, false);
    return true;
  }

  return { setTarget, getTarget: () => target, update };
}
