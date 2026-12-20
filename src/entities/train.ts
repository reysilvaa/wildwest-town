import * as THREE from "three";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { CollisionWorld } from "@/core/collision.js";
import { BaseWorldSystem } from "@/core/system.js";
import { QUALITY } from "@/core/quality.js";

export interface RailwayOptions {
  onArrive?: (pos: THREE.Vector3) => void;
}

type TrainPhase = "WAITING" | "APPROACHING" | "STOPPED" | "DEPARTING";

interface SteamPuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

const TRACK_X = -64.0;
const TRACK_SEGMENT_LEN = 17.7;
const TRACK_START_Z = -106.0;
const TRACK_COUNT = 13; // Covers Z = -106 .. +124
const TRAIN_START_Z = -118.0;
const TRAIN_STOP_Z = -2.0; // Stops right alongside Train Station
const TRAIN_END_Z = 128.0;
const CARS_OFFSET_Z = -18.8; // Coupled directly behind locomotive

/**
 * Desert Railway Outpost & Moving Steam Train:
 * - Places modular railway tracks, Train Station, Water Tower, Cargo, and Shed along the West frontier corridor (X = -64).
 * - Animates a coupled Steam Locomotive + Boxcars rolling along the track, braking smoothly at the station, emitting steam puffs, and departing.
 */
class RailwaySystem extends BaseWorldSystem {
  private readonly staticRoot = new THREE.Group();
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
  private phase: TrainPhase = "APPROACHING";
  private timer = 0;
  private curZ = TRAIN_START_Z + 38.0; // Start visible approaching town soon after load
  private curSpeed = 9.5;
  private puffTimer = 0;
  private readonly colliderBox = new THREE.Box3();
  private readonly _arrivePos = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly options: RailwayOptions = {}
  ) {
    super();
    this.staticRoot.name = "desert-railway-outpost";
    this.trainRoot.name = "frontier-steam-train";
    this.trainRoot.visible = false;
    this.steamGroup.name = "train-steam-puffs";
    scene.add(this.staticRoot, this.trainRoot, this.steamGroup);
    void this.loadAssets();
  }

  private async loadAssets(): Promise<void> {
    try {
      const manifest = await getModelsManifest();
      const trackUrl = manifest.kit?.["railway_track_001"];
      const locoUrl = manifest.kit?.["railway_locomotive_001"];
      const carsUrl = manifest.kit?.["railway_cars_001"];
      const stationUrl = manifest.buildings?.["train_station_001"];
      const towerUrl = manifest.structures?.["railway_water_tower"];
      const cargoUrl = manifest.kit?.["railway_cargo_001"];
      const shedUrl = manifest.kit?.["railway_shed_001"];

      const safeLoad = (url?: string) => (url ? loadGLTF(url).catch(() => null) : Promise.resolve(null));
      const [trackGltf, locoGltf, carsGltf, stationGltf, towerGltf, cargoGltf, shedGltf] = await Promise.all([
        safeLoad(trackUrl),
        safeLoad(locoUrl),
        safeLoad(carsUrl),
        safeLoad(stationUrl),
        safeLoad(towerUrl),
        safeLoad(cargoUrl),
        safeLoad(shedUrl),
      ]);

      const prepShadows = (obj: THREE.Object3D, cast = true) => {
        obj.traverse((c) => {
          if ((c as THREE.Mesh).isMesh) {
            c.castShadow = cast && QUALITY.tier !== "low";
            c.receiveShadow = true;
          }
        });
      };

      // 1. Lay seamless railway track segments along X = TRACK_X
      if (trackGltf) {
        for (let i = 0; i < TRACK_COUNT; i++) {
          const seg = trackGltf.scene.clone(true);
          const z = TRACK_START_Z + i * TRACK_SEGMENT_LEN;
          seg.position.set(TRACK_X, getGroundHeightOnly(TRACK_X, z), z);
          prepShadows(seg, false);
          this.staticRoot.add(seg);
        }
      }

      // 2. Place Train Station, Water Tower, Platform Cargo, and Shed beside the tracks
      const collision = CollisionWorld.getInstance();
      const placeStatic = (
        gltf: Awaited<ReturnType<typeof safeLoad>>,
        x: number,
        z: number,
        rotY = 0,
        addCollider = true
      ) => {
        if (!gltf) return;
        const obj = gltf.scene.clone(true);
        obj.position.set(x, getGroundHeightOnly(x, z), z);
        obj.rotation.y = rotY;
        prepShadows(obj, true);
        this.staticRoot.add(obj);
        if (addCollider) {
          obj.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(obj);
          box.expandByVector(new THREE.Vector3(-0.35, 0, -0.35));
          collision.addBox(box);
        }
      };

      placeStatic(stationGltf, TRACK_X + 10.2, -4.0, 0, true);
      placeStatic(cargoGltf, TRACK_X + 10.6, 0.8, 0, false);
      placeStatic(towerGltf, TRACK_X + 7.2, -19.5, 0, true);
      placeStatic(shedGltf, TRACK_X + 10.2, 12.5, 0, true);

      // 3. Assemble moving Steam Train (Locomotive + Coupled Boxcars)
      if (locoGltf) {
        const loco = locoGltf.scene.clone(true);
        loco.position.set(0, 0.22, 0);
        prepShadows(loco, true);
        this.trainRoot.add(loco);
      }
      if (carsGltf) {
        const cars = carsGltf.scene.clone(true);
        cars.position.set(0, 0.22, CARS_OFFSET_Z);
        prepShadows(cars, true);
        this.trainRoot.add(cars);
      }

      if (locoGltf || carsGltf) {
        this.trainRoot.position.set(TRACK_X, getGroundHeightOnly(TRACK_X, this.curZ), this.curZ);
        this.trainRoot.visible = true;
        this.ready = true;
      }
    } catch (err) {
      console.warn("[Railway] Failed to load railway assets:", err);
    }
  }

  private spawnSteamPuff(moving: boolean): void {
    const maxPuffs = QUALITY.tier === "low" ? 10 : 22;
    if (this.puffs.length >= maxPuffs) return;
    const mat = this.puffMat.clone();
    const mesh = new THREE.Mesh(this.puffGeo, mat);
    // Smokestack sits near front-top of locomotive (+Z forward)
    mesh.position.set(
      TRACK_X + (Math.random() - 0.5) * 0.25,
      this.trainRoot.position.y + 5.25,
      this.curZ + 5.1 + (Math.random() - 0.5) * 0.25
    );
    const baseScale = moving ? 0.85 : 0.55;
    mesh.scale.setScalar(baseScale);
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
    // Update rising steam puffs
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

    if (this.phase === "WAITING") {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.phase = "APPROACHING";
        this.curZ = TRAIN_START_Z;
        this.curSpeed = 11.5;
        this.trainRoot.visible = true;
      }
      return;
    }

    if (this.phase === "APPROACHING") {
      const remaining = TRAIN_STOP_Z - this.curZ;
      const targetSpeed = remaining < 32 ? Math.max(0.6, (remaining / 32) * 11.5) : 11.5;
      this.curSpeed += (targetSpeed - this.curSpeed) * Math.min(1, 2.2 * dt);
      this.curZ += this.curSpeed * dt;
      if (this.curZ >= TRAIN_STOP_Z) {
        this.curZ = TRAIN_STOP_Z;
        this.curSpeed = 0;
        this.phase = "STOPPED";
        this.timer = 12.0;
        this._arrivePos.set(TRACK_X + 5.0, getGroundHeightOnly(TRACK_X, this.curZ), this.curZ);
        this.options.onArrive?.(this._arrivePos);
      }
    } else if (this.phase === "STOPPED") {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.phase = "DEPARTING";
        this.curSpeed = 0.4;
      }
    } else if (this.phase === "DEPARTING") {
      this.curSpeed += (12.5 - this.curSpeed) * Math.min(1, 0.75 * dt);
      this.curZ += this.curSpeed * dt;
      if (this.curZ >= TRAIN_END_Z) {
        this.phase = "WAITING";
        this.timer = 8.0;
        this.curSpeed = 0;
        this.trainRoot.visible = false;
        return;
      }
    }

    const groundY = getGroundHeightOnly(TRACK_X, this.curZ);
    this.trainRoot.position.set(TRACK_X, groundY, this.curZ);

    // Emit periodic smokestack steam puffs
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
      new THREE.Vector3(TRACK_X - 1.9, this.trainRoot.position.y, this.curZ + CARS_OFFSET_Z - 11.5),
      new THREE.Vector3(TRACK_X + 1.9, this.trainRoot.position.y + 4.8, this.curZ + 7.8)
    );
    return this.colliderBox;
  }
}

export const initRailway = (scene: THREE.Scene, options: RailwayOptions = {}): RailwaySystem =>
  new RailwaySystem(scene, options);
