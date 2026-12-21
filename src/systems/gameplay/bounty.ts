import { gameStore } from "@/core/state/store.js";

/**
 * Lightweight Frontier Bounty & Reputation gameplay loop.
 */
export function createBountySystem() {
  return {
    recordShotHit(): void {
      gameStore.getState().addBounty(25, 15, "+$25 Bounty · +15 Rep");
    },
    recordArrival(vehicle: "stagecoach" | "train"): void {
      gameStore
        .getState()
        .addBounty(0, 5, vehicle === "train" ? "Steam Train Arrived · +5 Rep" : "Stagecoach Arrived · +5 Rep");
    },
  };
}
