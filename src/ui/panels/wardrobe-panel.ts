import type * as THREE from "three";
import { Dices, HardHat, Shirt, SlidersHorizontal, User } from "lucide";
import {
  WARDROBE_CATALOG,
  applyNPCBodyScale,
  applyNPCWardrobe,
  getNPCWardrobeState,
  randomizeNPCWardrobe,
} from "@/entities/npc/wardrobe.js";
import { renderIcon } from "@/ui/shared/dom.js";

type WardrobeTab = "outfit" | "head" | "body";
let activeTab: WardrobeTab = "outfit";

const tabCls = (active: boolean): string =>
  "flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] uppercase tracking-[0.1em] border rounded-[2px] cursor-pointer transition-colors " +
  (active
    ? "bg-[#b91c1c] border-[#ef4444] text-white"
    : "bg-[#141414] border-white/15 text-white/70 hover:border-[#c81e1e] hover:text-white");

const tileCls = (active: boolean): string =>
  "flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-[2px] border cursor-pointer transition-colors text-center " +
  (active
    ? "bg-[#1c1212] border-[#c81e1e] text-white shadow-[0_0_12px_rgba(200,30,30,0.3)]"
    : "bg-[#141414] border-white/10 text-[#d4d4ce] hover:border-white/30 hover:text-white");

export function getWardrobeSignature(root: THREE.Group | undefined): string {
  if (!root) return "";
  const w = getNPCWardrobeState(root);
  return `${activeTab}|${w.headIdx},${w.outfitIdx},${w.hat ? 1 : 0},${w.heightScale.toFixed(2)},${w.buildScale.toFixed(2)}`;
}

export function renderWardrobeSection(root: THREE.Group, busy: boolean): string {
  const w = getNPCWardrobeState(root);

  let bodyHtml = "";
  if (activeTab === "outfit") {
    const outfitTiles = WARDROBE_CATALOG.outfits
      .map(
        (o, i) =>
          `<button type="button" data-act="w-outfit" data-val="${i}" class="${tileCls(w.outfitIdx === i)}">` +
          `<span class="text-[#ef4444]">${renderIcon(Shirt, 22, 1.8)}</span>` +
          `<span class="text-xs uppercase tracking-[0.08em]">${o.label}</span>` +
          `</button>`
      )
      .join("");
    const hatTile =
      `<button type="button" data-act="w-hat" class="${tileCls(w.hat)} col-span-2 flex-row py-2">` +
      `<span class="text-[#ef4444]">${renderIcon(HardHat, 16, 2)}</span>` +
      `<span class="text-xs uppercase tracking-[0.1em]">COWBOY HAT: ${w.hat ? "ON" : "OFF"}</span>` +
      `</button>`;
    bodyHtml = `<div class="grid grid-cols-2 gap-2">${outfitTiles}${hatTile}</div>`;
  } else if (activeTab === "head") {
    const headTiles = WARDROBE_CATALOG.heads
      .map(
        (h, i) =>
          `<button type="button" data-act="w-head" data-val="${i}" class="${tileCls(w.headIdx === i)}">` +
          `<span class="text-[#ef4444]">${renderIcon(User, 22, 1.8)}</span>` +
          `<span class="text-xs uppercase tracking-[0.08em]">${h.label}</span>` +
          `</button>`
      )
      .join("");
    bodyHtml = `<div class="grid grid-cols-2 gap-2">${headTiles}</div>`;
  } else {
    bodyHtml =
      `<div class="flex flex-col gap-3 p-2.5 bg-[#121212] border border-white/10 rounded-[2px]">` +
      `<div class="grid grid-cols-[54px_1fr_38px] items-center gap-2 text-xs uppercase tracking-[0.08em] text-[#d4d4ce]">` +
      `<span>HEIGHT</span><input type="range" data-slide="height" min="0.76" max="0.96" step="0.01" value="${w.heightScale.toFixed(2)}" class="accent-[#c81e1e] cursor-pointer"/><span class="text-right text-white">${Math.round((w.heightScale / 0.85) * 100)}%</span>` +
      `<span>BUILD</span><input type="range" data-slide="build" min="0.88" max="1.18" step="0.01" value="${w.buildScale.toFixed(2)}" class="accent-[#c81e1e] cursor-pointer"/><span class="text-right text-white">${Math.round(w.buildScale * 100)}%</span>` +
      `</div></div>`;
  }

  return (
    `<div class="my-2 p-2.5 rounded-[2px] bg-[#0d0d0d] border border-white/15 ${busy ? "opacity-60 pointer-events-none" : ""}">` +
    `<div class="flex items-center justify-between mb-2 pb-1.5 border-b border-white/15">` +
    `<span class="text-sm uppercase tracking-[0.12em] text-[#ef4444]">WARDROBE</span>` +
    `<button type="button" data-act="w-rand" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] bg-[#161616] hover:bg-[#b91c1c] border border-white/20 hover:border-[#ef4444] text-white text-[11px] uppercase tracking-[0.1em] cursor-pointer transition-colors">` +
    `${renderIcon(Dices, 13, 2)}<span>${busy ? "LOADING" : "RANDOM"}</span></button></div>` +
    `<div class="flex items-center gap-1.5 mb-2.5">` +
    `<button type="button" data-act="w-tab" data-val="outfit" class="${tabCls(activeTab === "outfit")}">${renderIcon(Shirt, 13, 2)}<span>OUTFIT</span></button>` +
    `<button type="button" data-act="w-tab" data-val="head" class="${tabCls(activeTab === "head")}">${renderIcon(User, 13, 2)}<span>HEAD</span></button>` +
    `<button type="button" data-act="w-tab" data-val="body" class="${tabCls(activeTab === "body")}">${renderIcon(SlidersHorizontal, 13, 2)}<span>BODY</span></button>` +
    `</div>` +
    bodyHtml +
    `</div>`
  );
}

export function handleWardrobeSlider(input: HTMLInputElement, root: THREE.Group, onUpdate: () => void): void {
  const st = getNPCWardrobeState(root);
  const val = parseFloat(input.value);
  if (input.dataset.slide === "height") st.heightScale = val;
  else if (input.dataset.slide === "build") st.buildScale = val;
  applyNPCBodyScale(root, st.heightScale, st.buildScale);
  onUpdate();
  const label = input.nextElementSibling;
  if (label) {
    label.textContent =
      input.dataset.slide === "height"
        ? `${Math.round((st.heightScale / 0.85) * 100)}%`
        : `${Math.round(st.buildScale * 100)}%`;
  }
}

export function runWardrobeAction(
  act: string,
  val: string | undefined,
  root: THREE.Group
): Promise<void> | null {
  if (act === "w-tab" && (val === "outfit" || val === "head" || val === "body")) {
    activeTab = val;
    return Promise.resolve();
  }
  if (act === "w-rand") return randomizeNPCWardrobe(root);
  if (act === "w-head" && val !== undefined) return applyNPCWardrobe(root, { headIdx: Number(val) });
  if (act === "w-outfit" && val !== undefined) return applyNPCWardrobe(root, { outfitIdx: Number(val) });
  if (act === "w-hat") return applyNPCWardrobe(root, { hat: !getNPCWardrobeState(root).hat });
  return null;
}
