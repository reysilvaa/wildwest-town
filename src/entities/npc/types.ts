import type * as THREE from "three";
import type { NPCModel } from "@/entities/npc/modular.js";
import type { InteractiveBuilding } from "@/environment/world/town.js";

export type NPCState =
  | "IDLE"
  | "WALK"
  | "GREET"
  | "ACTIVITY"
  | "ENTERING"
  | "INDOORS"
  | "EXITING"
  | "LEAVING"
  | "DEAD"
  | "DEPARTED";

export const TOWN_GATES: readonly [number, number][] = [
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
  pause: (duration: number, keepAnim?: boolean) => void;
  knockdown: (duration?: number, impulseDir?: THREE.Vector3) => void;
  setStandoffPose: (mode: "none" | "ready" | "draw") => void;
  arriveFromGate: () => void;
  isPaused: () => boolean;
}

export interface NPCDataPayload {
  activities?: {
    name: string;
    description: string;
    spot: [number, number, number];
    facingAngle: number;
    duration: number;
    zone?: NPCZone;
  }[];
}

const npcDataCache = new Map<string, Promise<NPCDataPayload | null>>();

export function loadNPCData(url: string): Promise<NPCDataPayload | null> {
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
