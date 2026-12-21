import {
  Building2,
  Hammer,
  Home,
  Package,
  TrainFront,
  type IconNode,
} from "lucide";
import { getModelsManifest } from "@/core/assets/loader.js";
import type { PropKey } from "@/core/types/game.js";

export const BUILDER_PROP_HEIGHTS = {
  barrel: 0.9,
  crates: 1.0,
  bench: 0.85,
  cart: 1.8,
  fence: 1.1,
  hitching_post: 1.2,
} as const satisfies Record<PropKey, number>;

export type BuilderCategory = "all" | "buildings" | "kit" | "railway" | "props";

export interface BuilderEntry {
  key: string;
  url: string;
  category: BuilderCategory;
  sourceCategory: "buildings" | "kit" | "props";
}

export const CATEGORY_LABELS: Record<BuilderCategory, { title: string; desc: string }> = {
  all: { title: "All Assets", desc: "Every building, modular kit piece, railway asset & prop." },
  buildings: { title: "Town Buildings", desc: "Saloon, Bank, Hotel, Sheriff, Church, Outpost & Structures." },
  kit: { title: "Modular Kit", desc: "Normalized prefix kits: saloon_*, farm_*, barn_*, railway_*." },
  railway: { title: "Railway Outpost", desc: "Train station, tracks, steam locomotive, cars & cargo." },
  props: { title: "Frontier Props", desc: "Barrels, crates, carts, fences & street details." },
};

export function pickTileIcon(entry: BuilderEntry): IconNode {
  const k = entry.key.toLowerCase();
  if (/train|railway|station/.test(k)) return TrainFront;
  if (/saloon|hotel|bank|church|sheriff|store|homestead|settlement|stable|house|outpost/.test(k)) return Building2;
  if (/water_tower|windmill|well/.test(k)) return Home;
  if (entry.category === "kit") return Hammer;
  return Package;
}

export async function loadBuilderCatalog(): Promise<Record<BuilderCategory, BuilderEntry[]>> {
  const m = await getModelsManifest();
  const allBuildings: BuilderEntry[] = Object.entries({ ...m.buildings, ...m.structures }).map(([key, url]) => ({
    key,
    url,
    category: /train|railway/i.test(key) ? "railway" : "buildings",
    sourceCategory: "buildings",
  }));
  const allKit: BuilderEntry[] = Object.entries(m.kit ?? {}).map(([key, url]) => ({
    key,
    url,
    category: /train|railway|station/i.test(key) ? "railway" : "kit",
    sourceCategory: "kit",
  }));
  const allProps: BuilderEntry[] = Object.entries(m.props ?? {}).map(([key, url]) => ({
    key,
    url,
    category: "props",
    sourceCategory: "props",
  }));

  const seen = new Set<string>();
  const all = [...allBuildings, ...allKit, ...allProps].filter((e) => {
    if (seen.has(e.key)) return false;
    seen.add(e.key);
    return true;
  });

  return {
    all,
    buildings: allBuildings.filter((e) => e.category === "buildings"),
    kit: allKit,
    railway: [...allBuildings, ...allKit].filter((e) => e.category === "railway"),
    props: allProps,
  };
}
