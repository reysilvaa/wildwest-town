import * as THREE from "three";
import { assembleModularCharacter, getRandomHatUrl, getRandomModularConfig, type NPCModel } from "@/entities/npc/modular.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";
import { CollisionWorld } from "@/core/collision.js";
import { CrowdWorld } from "@/core/crowd.js";
import { createNPCRagdoll, type NPCRagdoll } from "@/core/ragdoll.js";
import { aimBoneLocal } from "@/core/rig.js";
import { getModelsManifest, loadGLTF } from "@/environment/assets.js";
import { triggerBuildingDoor, type InteractiveBuilding } from "@/environment/world/town.js";
import { applyLanternArmPose } from "@/entities/npc/lantern.js";
import { IS_MOBILE } from "@/ui/mobile.js";

export type NPCState = "IDLE" | "WALK" | "GREET" | "ACTIVITY" | "ENTERING" | "INDOORS" | "EXITING" | "LEAVING" | "DEAD" | "DEPARTED";

const TOWN_GATES: readonly [number, number][] = [
  [10.0, 72.0],
  [-34.0, 12.0],
  [44.0, 22.0],
];

export type NPCZone = "center" | "south" | "west" | "east";

export interface TownActivity {
  name: string;
  description: string;
  spot: THREE.Vector3;
  facingAngle: number;
  duration: number;
  zone?: NPCZone;
}

export interface NPCOptions {
  name?: string;
  modelUrl?: string;
  modelIndex?: number;
  homeZone?: NPCZone;
  modularAccessory?: "cowboy_hat" | "none" | "random";
  outfitColor?: number | THREE.Color;
  initialPos?: [number, number, number];
  buildingBoxes?: THREE.Box3[];
  camera?: THREE.Camera;
  walkSpeed?: number;
  dataUrl?: string;
  scale?: number;
  stationary?: boolean;
  facingAngle?: number;
  startActivityIndex?: number;
  getBuildings?: () => readonly InteractiveBuilding[];
}

export interface NPCEnvContext {
  isRaining?: boolean;
  isNight?: boolean;
}

export interface NPCController {
  id: string;
  name: string;
  model: NPCModel | null;
  update: (dt: number, env?: NPCEnvContext) => void;
  getState: () => NPCState;
  getCurrentActivity: () => string;
  getCurrentActivityIndex?: () => number;
  getPosition: () => THREE.Vector3;
  getPortraitUrl: () => string;
  getZone: () => NPCZone;
  getCurrentBuilding: () => string | null;
  teleport: (x: number, y: number, z: number) => void;
  faceTarget: (targetPos: THREE.Vector3, duration?: number) => void;
  pause: (duration: number) => void;
  knockdown: (duration?: number, impulseDir?: THREE.Vector3) => void;
  setStandoffPose: (mode: "none" | "ready" | "draw") => void;
  arriveFromGate: () => void;
  isPaused: () => boolean;
}

let sharedAnimCachePromise: Promise<Map<string, THREE.AnimationClip[]>> | null = null;

const SKIP_TRACK = /hand|thumb|index|middle|ring|pinky|forearm[12]|\.00[123]/i;
function filterTracks(clip: THREE.AnimationClip): THREE.AnimationClip {
  const cloned = clip.clone();
  cloned.tracks = cloned.tracks.filter((t) =>
    !SKIP_TRACK.test(t.name) &&
    (t.name.endsWith(".quaternion") || t.name.endsWith(".rotation") ||
      (/hips/i.test(t.name) && (t.name.endsWith(".position") || t.name.endsWith(".translation"))))
  );
  return cloned;
}

interface NPCDataPayload {
  activities?: { name: string; description: string; spot: [number, number, number]; facingAngle: number; duration: number; zone?: NPCZone }[];
}

const npcDataCache = new Map<string, Promise<NPCDataPayload | null>>();

function loadNPCData(url: string): Promise<NPCDataPayload | null> {
  let promise = npcDataCache.get(url);
  if (!promise) {
    promise = fetch(url)
      .then((res) => (res.ok ? (res.json() as Promise<NPCDataPayload>) : null))
      .catch((err) => {
        console.warn("[NPC] Failed to load npc_data:", err);
        return null;
      });
    npcDataCache.set(url, promise);
  }
  return promise;
}

async function getSharedNPCAnimations(): Promise<Map<string, THREE.AnimationClip[]>> {
  if (sharedAnimCachePromise) return sharedAnimCachePromise;

  sharedAnimCachePromise = (async () => {
    const { animations } = await getModelsManifest();
    const map = new Map<string, THREE.AnimationClip[]>([["Idle", []], ["Walk", []], ["Wave", []]]);
    const groups: Array<[string, string[]]> = [
      ["Idle", Object.entries(animations.npc).filter(([k]) => k.startsWith("idle")).map(([, u]) => u)],
      ["Walk", Object.entries(animations.npc).filter(([k]) => k.startsWith("walk")).map(([, u]) => u)],
      ["Wave", Object.entries(animations.npc).filter(([k]) => k.startsWith("wave")).map(([, u]) => u)],
    ];

    await Promise.all(
      groups.flatMap(([groupName, urls]) =>
        urls.map((url) =>
          loadGLTF(url)
            .then((gltf) => {
              const clip = gltf.animations?.[0];
              if (clip) {
                clip.name = groupName;
                map.get(groupName)!.push(filterTracks(clip));
              }
            })
            .catch(() => null)
        )
      )
    );
    return map;
  })();

  return sharedAnimCachePromise;
}

export class NPC implements NPCController {
  public readonly id: string;
  public readonly name: string;
  public model: NPCModel | null = null;

  private state: NPCState = "ACTIVITY";
  private stateTimer = 0.6 + Math.random() * 7.5;
  private stuckTimer = 0;
  private animAccum = Math.random() * 0.05;
  private readonly lastProgressPos = new THREE.Vector3();
  private pauseTimer = 0;
  private knockdownTimer = 0;
  private isFallen = false;
  private activeRagdoll: NPCRagdoll | null = null;
  private standoffPose: "none" | "ready" | "draw" = "none";
  private greetCooldown = 0;
  private faceTimer = 0;
  private forcedFaceTarget: THREE.Vector3 | null = null;
  private targetBuilding: InteractiveBuilding | null = null;
  private portraitUrl = "/models/npc/portraits/npc_001.png";
  private baseScale = 0.85;

  private currentActivityIndex: number;
  private readonly activities: TownActivity[] = [];
  private currentActionName = "Idle";
  private activeAction: THREE.AnimationAction | null = null;

  private readonly currentPos: THREE.Vector3;
  private readonly targetRotation = new THREE.Quaternion();
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly _tmpDir = new THREE.Vector3();

  private readonly collisionWorld: CollisionWorld;
  private readonly crowdWorld = CrowdWorld.getInstance();
  private currentDest: THREE.Vector3 | null = null;
  private readonly options: NPCOptions;
  private readonly otherNPCsRef: () => NPCController[];

  constructor(
    options: NPCOptions,
    collisionWorld: CollisionWorld = CollisionWorld.getInstance(),
    otherNPCsRef: () => NPCController[] = () => []
  ) {
    this.options = options;
    this.id = `npc_${Math.random().toString(36).slice(2, 9)}`;
    this.name = options.name ?? "Resident";
    this.currentPos = new THREE.Vector3(...(options.initialPos ?? [10.0, 0.0, -10.0]));
    this.currentActivityIndex = options.startActivityIndex ?? 0;
    this.collisionWorld = collisionWorld;
    this.otherNPCsRef = otherNPCsRef;
    if (!options.stationary) this.registerInCrowd();
    this.initActivitiesAndNodes();
  }

  private registerInCrowd(): void {
    this.crowdWorld.registerAgent({
      id: this.id,
      getPosition: () => this.currentPos,
      getTarget: () => (this.state === "WALK" ? this.currentDest : null),
      isActive: () => this.state !== "INDOORS" && this.state !== "ENTERING",
      params: {
        radius: 0.55,
        height: 1.75,
        maxSpeed: this.options.walkSpeed ?? 1.65,
        maxAcceleration: 8.0,
        separationWeight: 4.5 + Math.random() * 1.5,
      },
    });
  }

  private async initActivitiesAndNodes(): Promise<void> {
    const data = await loadNPCData(this.options.dataUrl ?? "/models/npc_data.json");
    if (!data) return;

    if (Array.isArray(data.activities) && data.activities.length > 0) {
      this.activities.length = 0;
      for (const a of data.activities) {
        this.activities.push({
          name: a.name,
          description: a.description,
          spot: new THREE.Vector3(...a.spot),
          facingAngle: a.facingAngle,
          duration: a.duration,
          zone: a.zone,
        });
      }
      const initialIdx = Math.min(this.currentActivityIndex, this.activities.length - 1);
      this.currentActivityIndex = initialIdx;
      const curSpot = this.activities[initialIdx]?.spot;
      if (curSpot && !this.options.stationary) {
        const snapped = this.crowdWorld.setTarget(this.id, curSpot);
        this.currentDest = snapped ?? curSpot.clone();
      }
    }
  }

  public async loadModel(scene: THREE.Scene): Promise<NPCModel> {
    const scale = this.options.scale ?? 0.85;
    this.baseScale = scale;
    const randConfig = await getRandomModularConfig(this.options.modelIndex);

    let accessoryUrl = randConfig.accessoryUrl;
    if (this.options.modularAccessory === "cowboy_hat") {
      accessoryUrl = await getRandomHatUrl();
    } else if (this.options.modularAccessory === "none") {
      accessoryUrl = "";
    }

    const finalColor = this.options.outfitColor ?? randConfig.outfitColor;
    const resolvedModelUrl = this.options.modelUrl ?? randConfig.modelUrl;
    this.portraitUrl = resolvedModelUrl
      .replace("/characters/", "/portraits/")
      .replace(/\.glb$/i, ".png");

    const modelObj = await assembleModularCharacter(
      {
        modelUrl: resolvedModelUrl,
        accessoryUrl,
        holsterUrl: randConfig.holsterUrl,
        outfitColor: finalColor,
        pantsColor: randConfig.pantsColor,
        bootsColor: randConfig.bootsColor,
        hatColor: randConfig.hatColor,
        holsterColor: randConfig.holsterColor,
      },
      {
        position: this.currentPos,
        scale,
        castShadow: !IS_MOBILE,
        receiveShadow: true,
      },
      scene
    );

    this.model = modelObj;
    modelObj.root.userData.npcId = this.id;

    try {
      const animMap = await getSharedNPCAnimations();
      const seed = this.options.modelIndex ?? Math.floor(Math.random() * 100);
      for (const [name, clips] of animMap) {
        if (clips.length > 0) {
          if (name === "Walk") {
            const byDur = [...clips].sort((a, b) => a.duration - b.duration);
            // Shortest cycle = Run/Jog, longest cycles = Walk; every NPC gets both
            modelObj.animations.set("Run", byDur[0]!);
            const walkPool = byDur.length > 1 ? byDur.slice(1) : byDur;
            modelObj.animations.set("Walk", walkPool[seed % walkPool.length]!);
          } else {
            const picked = clips[(seed + (name === "Wave" ? 2 : 0)) % clips.length]!;
            modelObj.animations.set(name, picked);
          }
        }
      }
    } catch (err) {
      console.warn(`[NPC ${this.name}] Failed to load animations:`, err);
    }

    if (this.options.stationary) {
      modelObj.root.rotation.y = this.options.facingAngle ?? 0;
      this.fadeToAction("Idle", 0.2);
      return modelObj;
    }

    this.fadeToAction("Idle", 0.2);
    return modelObj;
  }

  public fadeToAction(name: string, duration = 0.3): void {
    if (!this.model || !this.model.mixer) return;
    if (this.currentActionName === name && this.activeAction && this.activeAction.isRunning()) return;

    const clip = this.model.animations.get(name);
    if (!clip) return;

    const prevAction = this.activeAction;
    const nextAction = this.model.mixer.clipAction(clip);

    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);

    if (name === "Wave" || name === "Dead") {
      nextAction.setLoop(THREE.LoopOnce, 1);
      nextAction.clampWhenFinished = true;
    } else {
      nextAction.setLoop(THREE.LoopRepeat, Infinity);
    }

    if (prevAction) {
      nextAction.crossFadeFrom(prevAction, duration, true);
    }
    nextAction.play();

    this.currentActionName = name;
    this.activeAction = nextAction;
  }

  private lastEnv: NPCEnvContext = {};

  public update(dt: number, env?: NPCEnvContext): void {
    if (!this.model || this.state === "DEPARTED") return;
    const wasRaining = Boolean(this.lastEnv.isRaining);
    if (env) this.lastEnv = env;
    const isRaining = Boolean(this.lastEnv.isRaining);

    // Adjust crowd max speed when hurrying through rain
    const baseWalk = this.options.walkSpeed ?? 1.65;
    this.crowdWorld.setMaxSpeed(this.id, isRaining ? baseWalk * 1.38 : baseWalk);

    // If rain just started while standing outside, hurry to find indoor shelter
    if (isRaining && !wasRaining && this.state === "ACTIVITY" && !this.options.stationary) {
      this.stateTimer = Math.min(this.stateTimer, 0.5 + Math.random() * 1.5);
    }

    if (this.state === "INDOORS") {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0 && this.targetBuilding) {
        const b = this.targetBuilding;
        triggerBuildingDoor(b, 2.4);
        const idx = b.occupants.findIndex((o) => o.id === this.id);
        if (idx >= 0) b.occupants.splice(idx, 1);
        this.currentPos.set(b.doorPos.x, b.entryPos.y, b.doorPos.z);
        this.model.root.position.copy(this.currentPos);
        this.model.root.scale.setScalar(this.baseScale);
        this._tmpDir.subVectors(b.entryPos, this.currentPos);
        this._tmpDir.y = 0;
        if (this._tmpDir.lengthSq() > 0.001) {
          this.targetRotation.setFromAxisAngle(this.yAxis, Math.atan2(this._tmpDir.x, this._tmpDir.z));
          this.model.root.quaternion.copy(this.targetRotation);
        }
        this.model.root.visible = true;
        this.state = "EXITING";
        this.stateTimer = 1.1; // Step ~1.2m onto porch, then hand over to 16-ray Virtual Eyes
        this.fadeToAction("Walk", 0.15);
      }
      return;
    }

    if (this.isFallen) {
      if (this.knockdownTimer > 0) this.knockdownTimer -= dt;
      if (this.activeRagdoll) {
        this.activeRagdoll.update(dt);
      } else {
        this.model.update(dt);
      }
      // Only despawn once settled AND out of player's sight (far >40m or behind camera)
      if (this.knockdownTimer <= 0) {
        const cam = this.options.camera;
        let outOfView = true;
        if (cam) {
          const dSq = cam.position.distanceToSquared(this.currentPos);
          if (dSq <= 1600) {
            cam.getWorldDirection(this._tmpDir);
            const dot =
              this._tmpDir.x * (this.currentPos.x - cam.position.x) +
              this._tmpDir.z * (this.currentPos.z - cam.position.z);
            outOfView = dot < -2.0;
          }
        }
        if (outOfView) {
          this.activeRagdoll?.dispose();
          this.activeRagdoll = null;
          this.isFallen = false;
          this.model.root.visible = false;
          this.state = "DEPARTED";
        }
      }
      return;
    }

    // Skip skeletal skinning when NPC is behind the camera (>4m away) + distance LOD
    const cam = this.options.camera;
    const camDistSq = cam ? cam.position.distanceToSquared(this.currentPos) : 0;
    let behindCamera = false;
    if (cam && camDistSq > 16) {
      cam.getWorldDirection(this._tmpDir);
      const toX = this.currentPos.x - cam.position.x;
      const toZ = this.currentPos.z - cam.position.z;
      behindCamera = this._tmpDir.x * toX + this._tmpDir.z * toZ < -2.0;
    }
    if (!behindCamera) {
      const farSq = IS_MOBILE ? 1296 : 3025;
      const midSq = IS_MOBILE ? 324 : 784;
      const animStep = this.standoffPose !== "none" ? 0 : camDistSq > farSq ? 0.1 : camDistSq > midSq ? 0.05 : 0;
      let animUpdated = false;
      if (animStep === 0) {
        this.model.update(dt + this.animAccum);
        this.animAccum = 0;
        animUpdated = true;
      } else if ((this.animAccum += dt) >= animStep) {
        this.model.update(this.animAccum);
        this.animAccum = 0;
        animUpdated = true;
      }
      if (animUpdated) {
        applyLanternArmPose(this.model);
        if (this.standoffPose !== "none") this.applyStandoffPose();
      }
    }

    if ((this.state === "ENTERING" || this.state === "EXITING") && this.targetBuilding) {
      this.stateTimer -= dt;
      const b = this.targetBuilding;
      const goal = this.state === "ENTERING" ? b.doorPos : b.entryPos;
      this._tmpDir.set(goal.x - this.currentPos.x, 0, goal.z - this.currentPos.z);
      const dist = this._tmpDir.length();
      const speed = this.options.walkSpeed ?? 1.65;

      if (dist > 0.05) {
        this._tmpDir.divideScalar(dist);
        this.targetRotation.setFromAxisAngle(this.yAxis, Math.atan2(this._tmpDir.x, this._tmpDir.z));
        this.model.root.quaternion.slerp(this.targetRotation, Math.min(1, 8 * dt));
        const step = Math.min(dist, speed * dt);
        this.currentPos.x += this._tmpDir.x * step;
        this.currentPos.z += this._tmpDir.z * step;
      }
      const baseY = getGroundHeightOnly(this.currentPos.x, this.currentPos.z);
      const targetY = this.collisionWorld.getSurfaceHeight(this.currentPos.x, this.currentPos.z, baseY);
      this.currentPos.y += (targetY - this.currentPos.y) * Math.min(1, 14 * dt);
      this.model.root.position.copy(this.currentPos);
      this.fadeToAction("Walk", 0.15);

      if (dist < 0.35 || this.stateTimer <= 0) {
        if (this.state === "ENTERING") {
          this.model.root.visible = false;
          this.crowdWorld.removeAgent(this.id);
          if (!b.occupants.some((o) => o.id === this.id)) {
            b.occupants.push({ id: this.id, name: this.name, portraitUrl: this.portraitUrl });
          }
          this.state = "INDOORS";
          this.stateTimer = 8.0 + Math.random() * 10.0;
        } else {
          this.targetBuilding = null;
          this.registerInCrowd();
          this.advanceToNextActivity();
        }
      }
      return;
    }

    if (this.pauseTimer > 0) {
      this.pauseTimer -= dt;
      this.crowdWorld.stopAgent(this.id);
      if (this.faceTimer > 0 && this.forcedFaceTarget) {
        this.faceTimer -= dt;
        this.turnToward(this.forcedFaceTarget, 6 * dt);
      }
      this.fadeToAction("Idle", 0.25);
      this.syncPosition(dt);
      return;
    }

    if (this.greetCooldown > 0) this.greetCooldown -= dt;
    const camera = this.options.camera;
    const playerNearby = camera ? camera.position.distanceToSquared(this.currentPos) < 20.25 : false;

    if (this.options.stationary) {
      if (playerNearby && camera) this.turnToward(camera.position, 5 * dt);
      return;
    }

    if (playerNearby && this.greetCooldown <= 0 && this.state !== "GREET") {
      this.state = "GREET";
      this.fadeToAction("Wave", 0.3);
      this.stateTimer = 2.8;
      this.greetCooldown = 28 + Math.random() * 15;
    }

    if (this.state === "GREET") {
      this.stateTimer -= dt;
      this.crowdWorld.stopAgent(this.id);
      if (camera) this.turnToward(camera.position, 5 * dt);
      if (this.stateTimer <= 0 || !playerNearby) {
        this.state = "ACTIVITY";
        this.fadeToAction("Idle", 0.3);
        const curAct = this.activities[this.currentActivityIndex];
        this.stateTimer = curAct ? curAct.duration * 0.5 : 4.0;
      }
    } else if (this.state === "ACTIVITY" || this.state === "IDLE") {
      this.stateTimer -= dt;
      this.crowdWorld.stopAgent(this.id);
      const curAct = this.activities[this.currentActivityIndex];
      if (curAct) {
        this.targetRotation.setFromAxisAngle(this.yAxis, curAct.facingAngle);
        this.model.root.quaternion.slerp(this.targetRotation, Math.min(1, 4 * dt));
      }
      if (this.stateTimer <= 0) {
        this.advanceToNextActivity();
      }
    } else if (this.state === "WALK" || this.state === "LEAVING") {
      const crowdAgent = this.crowdWorld.getAgent(this.id);
      if (crowdAgent && this.currentDest) {
        const ap = crowdAgent.position();
        const av = crowdAgent.velocity();
        this.currentPos.x = ap.x;
        this.currentPos.z = ap.z;

        const distToGoal = Math.hypot(this.currentDest.x - ap.x, this.currentDest.z - ap.z);
        if (distToGoal < (this.state === "LEAVING" ? 2.4 : 1.15)) {
          this.crowdWorld.stopAgent(this.id);
          if (this.state === "LEAVING") {
            this.crowdWorld.removeAgent(this.id);
            this.model.root.visible = false;
            this.state = "DEPARTED";
            return;
          }
          if (this.targetBuilding) {
            this.crowdWorld.removeAgent(this.id);
            triggerBuildingDoor(this.targetBuilding, 2.6);
            this.state = "ENTERING";
            this.stateTimer = 2.6;
            this.fadeToAction("Walk", 0.15);
            return;
          }
          this.state = "ACTIVITY";
          this.fadeToAction("Idle", 0.35);
          const curAct = this.activities[this.currentActivityIndex];
          this.stateTimer = (curAct ? curAct.duration : 6.0) * 1.6;
        } else {
          const speedSq = av.x * av.x + av.z * av.z;
          if (speedSq > 0.06) {
            const moveAngle = Math.atan2(av.x, av.z);
            this.targetRotation.setFromAxisAngle(this.yAxis, moveAngle);
            this.model.root.quaternion.slerp(this.targetRotation, Math.min(1, 7 * dt));
            this.fadeToAction("Walk", 0.2);
            if (this.activeAction && this.currentActionName === "Walk") {
              const baseSpeed = this.options.walkSpeed ?? 1.65;
              this.activeAction.setEffectiveTimeScale(Math.max(0.65, Math.min(1.65, Math.sqrt(speedSq) / (baseSpeed * 0.85))));
            }
          } else {
            this.fadeToAction("Idle", 0.2);
          }

          this.stuckTimer += dt;
          if (this.stuckTimer >= 1.2) {
            const moved = this.currentPos.distanceTo(this.lastProgressPos);
            this.lastProgressPos.copy(this.currentPos);
            this.stuckTimer = 0;
            if (moved < 0.35) {
              this.advanceToNextActivity();
            }
          }
        }
      } else {
        this.fadeToAction("Idle", 0.25);
      }
    }

    this.syncPosition(dt);
  }

  private advanceToNextActivity(): void {
    // Organic town migration: 12% chance to leave town via a frontier gate if >= 7 NPCs are currently in town
    const others = this.otherNPCsRef();
    const activeCount = others.filter((o) => o.getState() !== "DEPARTED").length;
    if (activeCount >= 7 && Math.random() < 0.12) {
      const gate = TOWN_GATES[Math.floor(Math.random() * TOWN_GATES.length)]!;
      const gatePos = new THREE.Vector3(gate[0], 0, gate[1]);
      const snapped = this.crowdWorld.setTarget(this.id, gatePos);
      this.currentDest = snapped ?? gatePos;
      this.targetBuilding = null;
      this.state = "LEAVING";
      this.fadeToAction("Walk", 0.3);
      return;
    }

    const buildings = this.options.getBuildings?.();
    const indoorChance = this.lastEnv.isRaining ? 0.85 : this.lastEnv.isNight ? 0.68 : 0.22;
    if (buildings && buildings.length > 0 && Math.random() < indoorChance) {
      const available = buildings.filter((b) => b.occupants.length < 4);
      const nightFav = this.lastEnv.isNight
        ? available.filter((b) => /saloon|hotel|inn|bar/i.test(b.label))
        : [];
      const nearby = available.filter((b) => b.entryPos.distanceTo(this.currentPos) < 42);
      const pool = nightFav.length > 0 ? nightFav : nearby.length > 0 ? nearby : available;
      if (pool.length > 0) {
        const chosen = pool[Math.floor(Math.random() * pool.length)]!;
        this.targetBuilding = chosen;
        const snappedEntry = this.crowdWorld.setTarget(this.id, chosen.entryPos);
        this.currentDest = snappedEntry ?? chosen.entryPos.clone();
        this.state = "WALK";
        this.fadeToAction("Walk", 0.35);
        return;
      }
    }
    this.targetBuilding = null;

    if (this.activities.length === 0) return;

    const occupiedIndices = new Set<number>();
    for (let i = 0; i < others.length; i++) {
      const other = others[i]!;
      if (other.id === this.id) continue;
      const oPos = other.getPosition();
      for (let k = 0; k < this.activities.length; k++) {
        if (this.activities[k]!.spot.distanceTo(oPos) < 2.4) {
          occupiedIndices.add(k);
        }
      }
      if (typeof other.getCurrentActivityIndex === "function") {
        occupiedIndices.add(other.getCurrentActivityIndex());
      }
    }

    const homeZone = this.options.homeZone;
    const preferHome = homeZone !== undefined && Math.random() < 0.25;
    const candidates: number[] = [];
    for (let i = 0; i < this.activities.length; i++) {
      if (i === this.currentActivityIndex || occupiedIndices.has(i)) continue;
      if (!preferHome || this.activities[i]!.zone === homeZone) {
        candidates.push(i);
      }
    }
    if (candidates.length === 0) {
      for (let i = 0; i < this.activities.length; i++) {
        if (i !== this.currentActivityIndex && !occupiedIndices.has(i)) candidates.push(i);
      }
    }
    if (candidates.length === 0) {
      for (let i = 0; i < this.activities.length; i++) {
        if (i !== this.currentActivityIndex) candidates.push(i);
      }
    }

    const nextIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
    this.currentActivityIndex = nextIdx;

    const act = this.activities[nextIdx]!;
    // Wide organic jitter (±3.0m) so NPCs spread cleanly across the entire street/plaza
    const jittered = act.spot.clone();
    jittered.x += (Math.random() - 0.5) * 6.0;
    jittered.z += (Math.random() - 0.5) * 6.0;
    const snapped = this.crowdWorld.setTarget(this.id, jittered);
    this.currentDest = snapped ?? jittered;
    this.state = "WALK";
    this.fadeToAction("Walk", 0.35);
  }

  private turnToward(target: THREE.Vector3, alpha: number): void {
    if (!this.model) return;
    this._tmpDir.subVectors(target, this.currentPos);
    this._tmpDir.y = 0;
    if (this._tmpDir.lengthSq() > 0.01) {
      this.targetRotation.setFromAxisAngle(this.yAxis, Math.atan2(this._tmpDir.x, this._tmpDir.z));
      this.model.root.quaternion.slerp(this.targetRotation, Math.min(1, alpha));
    }
  }

  private groundRayTimer = Math.random() * 0.08;
  private cachedSurfaceY = 0;

  private syncPosition(dt = 0.016): void {
    const agent = this.crowdWorld.getAgent(this.id);
    if (agent && this.state !== "WALK") {
      const ap = agent.position();
      this.currentPos.x = ap.x;
      this.currentPos.z = ap.z;
    }
    const baseY = getGroundHeightOnly(this.currentPos.x, this.currentPos.z);
    this.groundRayTimer -= dt;
    if (this.groundRayTimer <= 0) {
      this.groundRayTimer = 0.08; // ~12Hz BVH stair/porch foot-snap
      this.cachedSurfaceY = this.collisionWorld.getExactSurfaceHeight(
        this.currentPos.x,
        this.currentPos.z,
        this.currentPos.y,
        baseY
      );
    }
    const targetY = Math.max(baseY, this.cachedSurfaceY);
    this.currentPos.y += (targetY - this.currentPos.y) * Math.min(1, 14 * dt);
    if (this.model) {
      this.model.root.position.copy(this.currentPos);
    }
  }

  public getState(): NPCState {
    return this.state;
  }

  public getCurrentActivity(): string {
    return this.activities[this.currentActivityIndex]?.name ?? "Town Street";
  }

  public getCurrentActivityIndex(): number {
    return this.currentActivityIndex;
  }

  public getPosition(): THREE.Vector3 {
    return this.currentPos;
  }

  public getPortraitUrl(): string {
    return this.portraitUrl;
  }

  public getZone(): NPCZone {
    return this.options.homeZone ?? "center";
  }

  public getCurrentBuilding(): string | null {
    return this.targetBuilding ? this.targetBuilding.label : null;
  }

  public teleport(x: number, y: number, z: number): void {
    this.currentPos.set(x, y, z);
    this.crowdWorld.teleportAgent(this.id, this.currentPos);
    if (this.model) this.model.root.position.copy(this.currentPos);
  }

  public faceTarget(targetPos: THREE.Vector3, duration = 6.0): void {
    this.forcedFaceTarget = targetPos.clone();
    this.faceTimer = duration;
  }

  private applyStandoffPose(): void {
    if (!this.model) return;
    const r = this.model.root;
    const rArm = r.getObjectByName("RightArm_039") ?? undefined;
    const rFore = r.getObjectByName("RightForeArm_040") ?? undefined;
    const rHand = r.getObjectByName("RightHand_043") ?? undefined;
    const lArm = r.getObjectByName("LeftArm_013") ?? undefined;
    const lFore = r.getObjectByName("LeftForeArm_014") ?? undefined;

    if (this.standoffPose === "ready") {
      aimBoneLocal(r, rArm, rFore, -0.32, -0.88, -0.18);
      aimBoneLocal(r, rFore, rHand, -0.12, -0.45, 0.88);
      aimBoneLocal(r, lArm, lFore, 0.35, -0.92, 0.12);
    } else if (this.standoffPose === "draw") {
      aimBoneLocal(r, rArm, rFore, -0.05, 0.04, 1.0);
      aimBoneLocal(r, rFore, rHand, -0.02, 0.02, 1.0);
      aimBoneLocal(r, lArm, lFore, 0.38, -0.88, -0.15);
    }
  }

  public setStandoffPose(mode: "none" | "ready" | "draw"): void {
    this.standoffPose = mode;
  }

  public arriveFromGate(): void {
    if (!this.model || this.state !== "DEPARTED") return;
    const gate = TOWN_GATES[Math.floor(Math.random() * TOWN_GATES.length)]!;
    const gy = getGroundHeightOnly(gate[0], gate[1]);
    this.currentPos.set(gate[0], gy, gate[1]);
    this.model.root.position.copy(this.currentPos);
    this.model.root.rotation.x = 0;
    this.model.root.visible = true;
    this.state = "WALK";
    this.registerInCrowd();
    this.advanceToNextActivity();
  }

  public pause(duration: number): void {
    this.pauseTimer = Math.max(this.pauseTimer, duration);
  }

  public knockdown(duration = 6.5, impulseDir?: THREE.Vector3): void {
    this.standoffPose = "none";
    this.crowdWorld.removeAgent(this.id);
    this.isFallen = true;
    this.state = "DEAD";
    this.knockdownTimer = duration;
    this.pauseTimer = Math.max(this.pauseTimer, duration);
    if (this.model) {
      this.activeRagdoll?.dispose();
      this.activeRagdoll = null;
      void createNPCRagdoll(this.model.root, impulseDir).then((rg) => {
        if (this.isFallen && rg) {
          this.activeRagdoll = rg;
        } else {
          rg?.dispose();
        }
      });
    }
  }

  public isPaused(): boolean {
    return (
      this.isFallen ||
      this.pauseTimer > 0 ||
      this.state === "INDOORS" ||
      this.state === "ENTERING" ||
      this.state === "EXITING" ||
      this.state === "DEPARTED"
    );
  }
}
