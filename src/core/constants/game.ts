import type { PropKey } from "@/core/types/game.js";

export const WORLD_BOUNDS = {
  MIN: -58,
  MAX: 58,
  BUILD_MIN: -55,
  BUILD_MAX: 55,
} as const;

export const MOVEMENT_CONFIG = {
  WALK: { maxSpeed: 2.35, turnRate: 2.15, leanTarget: 0.03, accel: 3.6, decel: 4.8, radius: 0.35 },
  RUN: { maxSpeed: 4.55, turnRate: 1.45, leanTarget: 0.14, accel: 4.2, decel: 5.2 },
  AIM: { maxSpeed: 1.45, turnRate: 1.65, accel: 4.5, decel: 6.0 },
  HORSE_TROT: { maxSpeed: 4.2, turnRate: 2.0, leanTarget: 0, accel: 5.5, decel: 6.5, radius: 0.75 },
  HORSE_GALLOP: { maxSpeed: 8.2, turnRate: 2.35, accel: 4.8, decel: 5.5 },
} as const;

/** Tunable RDR2-style physical weight, inertia, and anatomical turn-lead parameters. */
export const WORLD_GRAVITY = -9.81;

export const DATA_URLS = {
  manifest: "/models/manifest.json",
  routes: "/models/routes.json",
  horseData: "/models/horse_data.json",
  npcData: "/models/npc_data.json",
  townLayout: "/models/town_layout.json",
  townLights: "/models/town_lights.json",
  porchMap: "/models/buildings/porch_map.json",
} as const;

export const STORAGE_KEYS = {
  placedProps: "rey_ww_placed_props_v2",
  tourDone: "rey_ww_tour_done",
  assetBuild: "rey_asset_cache_build",
} as const;

export const RDR_LOCOMOTION_CONFIG = {
  turnAccel: 6.2,
  turnDecel: 7.4,
  turnRateIdle: 1.85,
  bankIntensity: 0.14,
  headLeadMax: 0.36,
  neckLeadMax: 0.18,
  spineLeadMax: 0.20,
  pivotThresholdRad: Math.PI * 0.5, // 90 deg sharp turn triggers slow-down plant-and-turn arc
  stopPlantSpeed: 0.12,
  separationRadius: 0.82,
  separationPush: 5.5,
  blendDuration: 0.18,
} as const;

export const COMBAT_CONFIG = {
  RANGE: 18,
  CONE_DOT: 0.72,
  KNOCKDOWN_DURATION: 6.5,
  BLOOD_OFFSET: 0.9,
} as const;

export const BUILD_MODE_CONFIG = {
  STORAGE_KEY: "wildwest_placed_props_v1",
  PROP_KEYS: ["barrel", "crates", "bench", "cart", "fence", "hitching_post"] as const satisfies readonly PropKey[],
  PROP_HEIGHTS: {
    barrel: 0.9,
    crates: 1.0,
    bench: 0.85,
    cart: 1.8,
    fence: 1.1,
    hitching_post: 1.2,
  } as const satisfies Record<PropKey, number>,
} as const;

export const PHOTO_FILTERS = [
  { id: "none", label: "Natural", css: "none" },
  { id: "sepia", label: "1885 Sepia", css: "sepia(0.82) contrast(1.12) brightness(0.96)" },
  { id: "warm", label: "Golden West", css: "sepia(0.32) saturate(1.35) contrast(1.08)" },
  { id: "noir", label: "Frontier Noir", css: "grayscale(1) contrast(1.28) brightness(0.95)" },
] as const;

export const SPATIAL_AUDIO_CONFIG = {
  WINDMILLS: [
    [3.5, -23.0],
    [40.5, 34.0],
    [-27.5, 54.0],
  ] as readonly [number, number][],
  CROWD_RADIUS_SQ: 784,
  FOOTSTEP_RADIUS_SQ: 484,
} as const;
