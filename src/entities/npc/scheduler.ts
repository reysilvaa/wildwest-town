import type * as THREE from "three";
import type { InteractiveBuilding } from "@/environment/world/town.js";
import type { NPCController, NPCEnvContext, NPCZone, TownActivity } from "@/entities/npc/types.js";

export function pickNextBuilding(
  buildings: readonly InteractiveBuilding[] | undefined,
  currentPos: THREE.Vector3,
  env: NPCEnvContext
): InteractiveBuilding | null {
  if (!buildings || buildings.length === 0) return null;
  const indoorChance = env.isRaining ? 0.85 : env.isNight ? 0.68 : 0.22;
  if (Math.random() >= indoorChance) return null;
  const available = buildings.filter((b) => b.occupants.length < 4);
  const nightFav = env.isNight ? available.filter((b) => /saloon|hotel|inn|bar/i.test(b.label)) : [];
  const nearby = available.filter((b) => b.entryPos.distanceTo(currentPos) < 42);
  const pool = nightFav.length > 0 ? nightFav : nearby.length > 0 ? nearby : available;
  return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)]! : null;
}

export function pickNextActivityIndex(
  selfId: string,
  activities: readonly TownActivity[],
  currentActivityIndex: number,
  others: readonly NPCController[],
  homeZone?: NPCZone
): number {
  const occupiedIndices = new Set<number>();
  for (let i = 0; i < others.length; i++) {
    const other = others[i]!;
    if (other.id === selfId) continue;
    const oPos = other.getPosition();
    for (let k = 0; k < activities.length; k++) {
      if (activities[k]!.spot.distanceTo(oPos) < 2.4) occupiedIndices.add(k);
    }
    if (typeof other.getCurrentActivityIndex === "function") {
      occupiedIndices.add(other.getCurrentActivityIndex());
    }
  }

  const preferHome = homeZone !== undefined && Math.random() < 0.25;
  const candidates: number[] = [];
  for (let i = 0; i < activities.length; i++) {
    if (i === currentActivityIndex || occupiedIndices.has(i)) continue;
    if (!preferHome || activities[i]!.zone === homeZone) candidates.push(i);
  }
  if (candidates.length === 0) {
    for (let i = 0; i < activities.length; i++) {
      if (i !== currentActivityIndex && !occupiedIndices.has(i)) candidates.push(i);
    }
  }
  if (candidates.length === 0) {
    for (let i = 0; i < activities.length; i++) {
      if (i !== currentActivityIndex) candidates.push(i);
    }
  }
  return candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
}
