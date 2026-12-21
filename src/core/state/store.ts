import { createStore } from "zustand/vanilla";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { STORAGE_KEYS } from "@/core/constants/game.js";
import type { QualitySetting } from "@/core/engine/quality.js";
import type { TimeOfDay, WeatherCondition } from "@/core/types/world.js";

function computeRank(rep: number): string {
  if (rep >= 500) return "Frontier Legend";
  if (rep >= 250) return "Town Marshal";
  if (rep >= 100) return "Bounty Hunter";
  if (rep >= 30) return "Gunslinger";
  return "Drifter";
}

export interface GameState {
  paused: boolean;
  timeOfDay: TimeOfDay;
  condition: WeatherCondition;
  autoCycle: boolean;
  bounty: number;
  reputation: number;
  rank: string;
  bountyToast: string | null;
  bountyToastSeq: number;
  quality: QualitySetting;

  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  setWeatherState: (timeOfDay: TimeOfDay, condition: WeatherCondition, autoCycle: boolean) => void;
  addBounty: (deltaBounty: number, deltaRep: number, toast: string) => void;
  cycleQuality: () => void;
}

/**
 * Layer 0 vanilla Zustand store for discrete game, world, and UI state.
 * Never store 60fps Three.js transforms, velocities, or THREE.* instances here.
 */
export const gameStore = createStore<GameState>()(
  subscribeWithSelector(
    persist(
      (set) => ({
        paused: false,
        timeOfDay: "day",
        condition: "clear",
        autoCycle: true,
        bounty: 0,
        reputation: 0,
        rank: "Drifter",
        bountyToast: null,
        bountyToastSeq: 0,
        quality: "auto",

        setPaused: (paused) => set({ paused }),
        togglePaused: () => set((s) => ({ paused: !s.paused })),
        setWeatherState: (timeOfDay, condition, autoCycle) =>
          set({ timeOfDay, condition, autoCycle }),
        addBounty: (deltaBounty, deltaRep, toast) =>
          set((s) => {
            const reputation = s.reputation + deltaRep;
            return {
              bounty: s.bounty + deltaBounty,
              reputation,
              rank: computeRank(reputation),
              bountyToast: toast,
              bountyToastSeq: s.bountyToastSeq + 1,
            };
          }),
        cycleQuality: () =>
          set((s) => {
            const order: QualitySetting[] = ["auto", "low", "medium", "high"];
            const next = order[(order.indexOf(s.quality) + 1) % order.length] ?? "auto";
            return { quality: next };
          }),
      }),
      {
        name: STORAGE_KEYS.gameStore,
        partialize: (s) => ({
          bounty: s.bounty,
          reputation: s.reputation,
          rank: s.rank,
          quality: s.quality,
        }),
      }
    )
  )
);
