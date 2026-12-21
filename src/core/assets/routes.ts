import { DATA_URLS } from "@/core/constants/game.js";

export interface RoutesConfig {
  stagecoach: {
    stopDist: number;
    waypoints: Array<[number, number, number]>;
  };
  railway: {
    trackX: number;
    trackSegmentLen: number;
    trackStartZ: number;
    trackCount: number;
    trainStartZ: number;
    trainStopZ: number;
    trainEndZ: number;
    carsOffsetZ: number;
    structures: Array<{
      group: "buildings" | "structures" | "kit";
      key: string;
      offsetX: number;
      z: number;
      collider: boolean;
    }>;
  };
}

let routesPromise: Promise<RoutesConfig | null> | null = null;

/**
 * Loads and caches /models/routes.json (Single Source of Truth for stagecoach & railway routes).
 */
export function getRoutesConfig(): Promise<RoutesConfig | null> {
  if (!routesPromise) {
    routesPromise = fetch(DATA_URLS.routes)
      .then((r) => (r.ok ? (r.json() as Promise<RoutesConfig>) : null))
      .catch(() => null);
  }
  return routesPromise;
}
