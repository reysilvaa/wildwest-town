import * as THREE from "three";
import { CollisionWorld } from "@/core/physics/collision.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { MOVEMENT_CONFIG, RDR_LOCOMOTION_CONFIG } from "@/core/constants/game.js";
import type { LocomotionMode, MoveResult } from "@/core/types/game.js";

export type { LocomotionMode, MoveResult };

/**
 * RDR2-style weighted ground movement with 2D momentum inertia, angular acceleration/deceleration,
 * speed-dependent turn arcs, centripetal banking, and BVH sliding collision.
 */
export abstract class BaseMovement {
  protected curSpeed = 0;
  protected velX = 0;
  protected velZ = 0;
  protected angVel = 0;
  protected readonly collision = CollisionWorld.getInstance();

  abstract readonly mode: LocomotionMode;
  abstract readonly maxSpeed: number;
  abstract readonly turnRate: number;
  abstract readonly leanTarget: number;
  readonly accel: number = MOVEMENT_CONFIG.WALK.accel;
  readonly decel: number = MOVEMENT_CONFIG.WALK.decel;
  readonly radius: number = MOVEMENT_CONFIG.WALK.radius;

  public reset(): void {
    this.curSpeed = 0;
    this.velX = 0;
    this.velZ = 0;
    this.angVel = 0;
  }

  public syncSpeed(speed: number): void {
    this.curSpeed = speed;
  }

  public syncState(other: BaseMovement): void {
    this.curSpeed = other.curSpeed;
    this.velX = other.velX;
    this.velZ = other.velZ;
    this.angVel = other.angVel;
  }

  public getSpeed(): number {
    return this.curSpeed;
  }

  protected abstract getAnimScale(absSpeed: number, signedSpeed: number): number;

  public step(
    pos: THREE.Vector3,
    rotY: number,
    fwd: number,
    turn: number,
    dt: number,
    isEntityBlocked?: (x: number, z: number) => boolean
  ): MoveResult {
    // 1. Speed-dependent angular velocity with inertia (no instant yaw snapping)
    const speedRatio = Math.min(1, Math.hypot(this.velX, this.velZ) / Math.max(0.1, this.maxSpeed));
    const effectiveTurnRate = THREE.MathUtils.lerp(RDR_LOCOMOTION_CONFIG.turnRateIdle, this.turnRate, speedRatio);
    const targetAngVel = turn * effectiveTurnRate;
    const angRate = Math.abs(targetAngVel) > Math.abs(this.angVel) ? RDR_LOCOMOTION_CONFIG.turnAccel : RDR_LOCOMOTION_CONFIG.turnDecel;
    this.angVel += (targetAngVel - this.angVel) * Math.min(1, angRate * dt);
    if (Math.abs(this.angVel) < 0.01 && turn === 0) this.angVel = 0;

    const nextRotY = rotY + this.angVel * dt;
    const turnNorm = THREE.MathUtils.clamp(this.angVel / Math.max(0.1, effectiveTurnRate), -1, 1);

    // 2. 2D momentum-driven acceleration/deceleration (slight carry-through drift on sharp turns & stop-plant)
    const targetSpd = fwd === 0 ? 0 : this.maxSpeed * fwd;
    const desVx = Math.sin(nextRotY) * targetSpd;
    const desVz = Math.cos(nextRotY) * targetSpd;
    const rate = fwd !== 0 ? this.accel : this.decel;
    const alpha = Math.min(1, rate * dt);
    this.velX += (desVx - this.velX) * alpha;
    this.velZ += (desVz - this.velZ) * alpha;

    const worldSpd = Math.hypot(this.velX, this.velZ);
    const fwdDot = this.velX * Math.sin(nextRotY) + this.velZ * Math.cos(nextRotY);
    this.curSpeed = fwdDot >= 0 ? worldSpd : -worldSpd;

    const turningInPlace = worldSpd <= RDR_LOCOMOTION_CONFIG.stopPlantSpeed && Math.abs(this.angVel) > 0.35;
    const bankAngle = THREE.MathUtils.clamp(
      this.angVel * (worldSpd / Math.max(1.0, this.maxSpeed)) * RDR_LOCOMOTION_CONFIG.bankIntensity,
      -0.18,
      0.18
    );

    if (worldSpd <= RDR_LOCOMOTION_CONFIG.stopPlantSpeed) {
      if (fwd === 0) {
        this.velX = 0;
        this.velZ = 0;
        this.curSpeed = 0;
      }
      return {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        rotY: nextRotY,
        speed: 0,
        leanAngle: 0,
        bankAngle: 0,
        turnNorm,
        mode: turningInPlace ? "Walk" : "Idle",
        animScale: turningInPlace ? Math.max(0.45, Math.abs(turnNorm) * 0.72) : 1,
        moved: false,
        turningInPlace,
      };
    }

    const dx = this.velX * dt;
    const dz = this.velZ * dt;
    const { x: nx, z: nz } = this.collision.moveWithSlide(pos.x, pos.y, pos.z, dx, dz, this.radius, isEntityBlocked);
    const ny = this.collision.getExactSurfaceHeight(nx, nz, pos.y, getGroundHeightOnly(nx, nz));

    return {
      x: nx,
      y: ny,
      z: nz,
      rotY: nextRotY,
      speed: this.curSpeed,
      leanAngle: this.leanTarget * speedRatio,
      bankAngle,
      turnNorm,
      mode: this.mode,
      animScale: this.getAnimScale(worldSpd, this.curSpeed),
      moved: true,
      turningInPlace: false,
    };
  }
}

export class WalkMovement extends BaseMovement {
  readonly mode: LocomotionMode = "Walk";
  readonly maxSpeed: number = MOVEMENT_CONFIG.WALK.maxSpeed;
  readonly turnRate: number = MOVEMENT_CONFIG.WALK.turnRate;
  readonly leanTarget: number = MOVEMENT_CONFIG.WALK.leanTarget;

  protected getAnimScale(absSpeed: number, signedSpeed: number): number {
    return Math.max(0.55, absSpeed / 1.35) * (signedSpeed < 0 ? -0.85 : 1);
  }
}

export class RunMovement extends WalkMovement {
  override readonly mode: LocomotionMode = "Run";
  override readonly maxSpeed = MOVEMENT_CONFIG.RUN.maxSpeed;
  override readonly leanTarget = MOVEMENT_CONFIG.RUN.leanTarget;

  protected override getAnimScale(absSpeed: number): number {
    return Math.max(0.85, absSpeed / 3.8);
  }
}

export class AimWalkMovement extends WalkMovement {
  override readonly maxSpeed = MOVEMENT_CONFIG.AIM.maxSpeed;
  override readonly turnRate = MOVEMENT_CONFIG.AIM.turnRate;
}

export class HorseTrotMovement extends BaseMovement {
  readonly mode: LocomotionMode = "Walk";
  readonly maxSpeed: number = MOVEMENT_CONFIG.HORSE_TROT.maxSpeed;
  readonly turnRate: number = MOVEMENT_CONFIG.HORSE_TROT.turnRate;
  readonly leanTarget: number = MOVEMENT_CONFIG.HORSE_TROT.leanTarget;
  override readonly accel = MOVEMENT_CONFIG.HORSE_TROT.accel;
  override readonly radius = MOVEMENT_CONFIG.HORSE_TROT.radius;

  protected getAnimScale(absSpeed: number): number {
    return Math.max(0.5, Math.min(1.7, absSpeed / 1.8));
  }
}

export class HorseGallopMovement extends HorseTrotMovement {
  override readonly mode: LocomotionMode = "Run";
  override readonly maxSpeed = MOVEMENT_CONFIG.HORSE_GALLOP.maxSpeed;
  override readonly turnRate = MOVEMENT_CONFIG.HORSE_GALLOP.turnRate;
}
