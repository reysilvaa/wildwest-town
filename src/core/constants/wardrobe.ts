export interface HeadCatalogEntry {
  label: string;
  url: string;
  handsUrl: string;
}

export interface OutfitCatalogEntry {
  label: string;
  urls: string[];
}

export const HEAD_LABELS: Record<string, string> = {
  head_001: "Arthur",
  head_002: "Jokowi",
  head_003: "Prabowo",
};

export const OUTFIT_LABELS: Record<string, string> = {
  suit_001: "Cowboy",
  suit_002: "Suit A",
  suit_003: "Suit B",
};

export const DEFAULT_WARDROBE_CATALOG: {
  heads: HeadCatalogEntry[];
  outfits: OutfitCatalogEntry[];
  hatUrl: string;
} = {
  heads: [
    { label: "Arthur", url: "/models/npc/heads/head_001.glb", handsUrl: "/models/npc/hands/hands_002.glb" },
    { label: "Jokowi", url: "/models/npc/heads/head_002.glb", handsUrl: "/models/npc/hands/hands_002.glb" },
    { label: "Prabowo", url: "/models/npc/heads/head_003.glb", handsUrl: "/models/npc/hands/hands_002.glb" },
  ],
  outfits: [
    { label: "Cowboy", urls: ["/models/npc/outfits/suit_001.glb"] },
    { label: "Suit A", urls: ["/models/npc/outfits/suit_002.glb"] },
    { label: "Suit B", urls: ["/models/npc/outfits/suit_003.glb", "/models/npc/footwear/boots_003.glb"] },
    {
      label: "Modular",
      urls: [
        "/models/npc/tops/shirt_001.glb",
        "/models/npc/bottoms/pants_001.glb",
        "/models/npc/footwear/boots_001.glb",
        "/models/npc/accessories/suspenders_001.glb",
      ],
    },
  ],
  hatUrl: "/models/npc/hats/hat_001.glb",
};
