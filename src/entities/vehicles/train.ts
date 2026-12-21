import * as THREE from "three";
import { getModelsManifest, loadOptionalGLTF } from "@/core/assets/loader.js";
import { getRoutesConfig } from "@/core/assets/routes.js";
import { getGroundHeightOnly } from "@/core/math/terrain-height.js";
import { BaseWorldSystem } from "@/core/engine/system.js";
import { QUALITY } from "@/core/engine/quality.js";
import { applyShadows } from "@/core/assets/model-utils.js";
import { StateMachine } from "@/core/engine/fsm.js";
import { worldEvents } from "@/core/engine/events.js";
import { RAILWAY_TRACK_X } from "@/world/town/railway.js";
import type { VehiclePhase } from "@/core/types/vehicle.js";

export interface TrainOptions {
  onArrive?: (pos: THREE.Vector3) => void;
}

interface SteamPuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

const TRAIN_START_Z = -118.0;
const TRAIN_STOP_Z = -2.0; // Stops right alongside Train Station
const TRAIN_END_Z = 128.0;
const CARS_OFFSET_Z = -18.8; // Coupled directly behind locomotive

/**
 * Moving Frontier Steam Train entity (coupled Locomotive + Boxcars + smokestack steam puffs).
 * Static tracks & station infrastructure live in src/world/town/railway.ts.
 */
class TrainSystem extends BaseWorldSystem {
  private readonly trainRoot = new THREE.Group();
  private readonly steamGroup = new THREE.Group();
  private readonly puffs: SteamPuff[] = [];
  private readonly puffGeo = new THREE.SphereGeometry(0.42, 7, 6);
  private readonly puffMat = new THREE.MeshStandardMaterial({
    color: 0xeae6df,
    roughness: 0.95,
    metalness: 0.0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });

  private ready = false;
  private readonly fsm = new StateMachine<VehiclePhase>("APPROACHING");
  private trackX = RAILWAY_TRACK_X;
  private startZ = TRAIN_START_Z;
  private stopZ = TRAIN_STOP_Z;
  private endZ = TRAIN_END_Z;
  private carsOffsetZ = CARS_OFFSET_Z;
  private curZ = TRAIN_START_Z + 38.0;
  private curSpeed = 9.5;
  private puffTimer = 0;
  private readonly colliderBox = new THREE.Box3();
  private readonly _arrivePos = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly options: TrainOptions = {}
  ) {
    super();
    this.trainRoot.name = "frontier-steam-train";
    this.trainRoot.visible = false;
    this.steamGroup.name = "train-steam-puffs";
    scene.add(this.trainRoot, this.steamGroup);
    void this.loadAssets();
  }

  private async loadAssets(): Promise<void> {
    try {
      const [manifest, routes] = await Promise.all([getModelsManifest(), getRoutesConfig()]);
      if (routes?.railway) {
        this.trackX = routes.railway.trackX;
        this.startZ = routes.railway.trainStartZ;
        this.stopZ = routes.railway.trainStopZ;
        this.endZ = routes.railway.trainEndZ;
        this.carsOffsetZ = routes.railway.carsOffsetZ;
        this.curZ = this.startZ + 38.0;
      }
      const [locoGltf, carsGltf] = await Promise.all([
        loadOptionalGLTF(manifest.kit?.["railway_locomotive_001"]),
        loadOptionalGLTF(manifest.kit?.["railway_cars_001"]),
      ]);

      const cast = QUALITY.tier !== "low";
      if (locoGltf) {
        const loco = locoGltf.scene.clone(true);
        loco.position.set(0, 0.22, 0);
        applyShadows(loco, cast, true);
        this.trainRoot.add(loco);
      }
      if (carsGltf) {
        const cars = carsGltf.scene.clone(true);
        cars.position.set(0, 0.22, this.carsOffsetZ);
        applyShadows(cars, cast, true);
        this.trainRoot.add(cars);
      }

      if (locoGltf || carsGltf) {
        this.trainRoot.position.set(this.trackX, getGroundHeightOnly(this.trackX, this.curZ), this.curZ);
        this.trainRoot.visible = true;
        this.ready = true;
      }
    } catch (err) {
      console.warn("[Train] Failed to load train assets:", err);
    }
  }

  private spawnSteamPuff(moving: boolean): void {
    const maxPuffs = QUALITY.tier === "low" ? 10 : 22;
    if (this.puffs.length >= maxPuffs) return;
    const mat = this.puffMat.clone();
    const mesh = new THREE.Mesh(this.puffGeo, mat);
    mesh.position.set(
      this.trackX + (Math.random() - 0.5) * 0.25,
      this.trainRoot.position.y + 5.25,
      this.curZ + 5.1 + (Math.random() - 0.5) * 0.25
    );
    mesh.scale.setScalar(moving ? 0.85 : 0.55);
    this.steamGroup.add(mesh);
    this.puffs.push({
      mesh,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 0.9 + 0.5,
        moving ? 2.4 + Math.random() * 0.8 : 1.5 + Math.random() * 0.5,
        moving ? -2.2 - Math.random() * 1.2 : (Math.random() - 0.5) * 0.4
      ),
      age: 0,
      maxAge: moving ? 2.4 : 2.8,
    });
  }

  public update(dt: number): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]!;
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.steamGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.puffs.splice(i, 1);
        continue;
      }
      const t = p.age / p.maxAge;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(0.75 + t * 2.8);
      (p.mesh.material as THREE.MeshStandardMaterial).opacity = 0.55 * (1 - t) * (1 - t);
    }

    if (!this.ready) return;
    this.fsm.tick(dt);

    if (this.fsm.state === "WAITING") {
      if (this.fsm.timeInState >= 8.0) {
        this.fsm.transition("APPROACHING");
        this.curZ = this.startZ;
        this.curSpeed = 11.5;
        this.trainRoot.visible = true;
      }
      return;
    }

    if (this.fsm.state === "APPROACHING") {
      const remaining = this.stopZ - this.curZ;
      const targetSpeed = remaining < 32 ? Math.max(0.6, (remaining / 32) * 11.5) : 11.5;
      this.curSpeed += (targetSpeed - this.curSpeed) * Math.min(1, 2.2 * dt);
      this.curZ += this.curSpeed * dt;
      if (this.curZ >= this.stopZ) {
        this.curZ = this.stopZ;
        this.curSpeed = 0;
        this.fsm.transition("STOPPED");
        this._arrivePos.set(this.trackX + 5.0, getGroundHeightOnly(this.trackX, this.curZ), this.curZ);
        this.options.onArrive?.(this._arrivePos);
        worldEvents.emit("vehicle:arrived", {
          vehicle: "train",
          pos: { x: this._arrivePos.x, y: this._arrivePos.y, z: this._arrivePos.z },
        });
      }
    } else if (this.fsm.state === "STOPPED") {
      if (this.fsm.timeInState >= 12.0) {
        this.fsm.transition("DEPARTING");
        this.curSpeed = 0.4;
      }
    } else if (this.fsm.state === "DEPARTING") {
      this.curSpeed += (12.5 - this.curSpeed) * Math.min(1, 0.75 * dt);
      this.curZ += this.curSpeed * dt;
      if (this.curZ >= this.endZ) {
        this.fsm.transition("WAITING");
        this.curSpeed = 0;
        this.trainRoot.visible = false;
        return;
      }
    }

    const groundY = getGroundHeightOnly(this.trackX, this.curZ);
    this.trainRoot.position.set(this.trackX, groundY, this.curZ);

    const isMoving = this.curSpeed > 0.35;
    this.puffTimer -= dt;
    if (this.puffTimer <= 0) {
      this.puffTimer = isMoving ? Math.max(0.14, 0.42 - this.curSpeed * 0.022) : 0.65;
      this.spawnSteamPuff(isMoving);
    }
  }

  public getColliderBox(): THREE.Box3 | null {
    if (!this.ready || !this.trainRoot.visible) return null;
    this.colliderBox.set(
      new THREE.Vector3(this.trackX - 1.9, this.trainRoot.position.y, this.curZ + this.carsOffsetZ - 11.5),
      new THREE.Vector3(this.trackX + 1.9, this.trainRoot.position.y + 4.8, this.curZ + 7.8)
    );
    return this.colliderBox;
  }
}

export const initTrain = (scene: THREE.Scene, options: TrainOptions = {}): TrainSystem =>
  new TrainSystem(scene, options);
