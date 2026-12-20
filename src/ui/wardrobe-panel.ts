import type * as THREE from "three";
import {
  WARDROBE_CATALOG,
  applyNPCBodyScale,
  applyNPCWardrobe,
  getNPCWardrobeState,
  randomizeNPCWardrobe,
} from "@/entities/npc/wardrobe.js";

const pillStyle = (active: boolean): string =>
  `flex:1 1 auto;padding:4px 7px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;` +
  `border:1px solid ${active ? "#8b2500" : "rgba(107,68,42,0.35)"};` +
  `background:${active ? "#8b2500" : "rgba(255,248,236,0.75)"};` +
  `color:${active ? "#fff8ec" : "#2c1810"}`;

export function getWardrobeSignature(root: THREE.Group | undefined): string {
  if (!root) return "";
  const w = getNPCWardrobeState(root);
  return `${w.headIdx},${w.outfitIdx},${w.hat ? 1 : 0},${w.heightScale.toFixed(2)},${w.buildScale.toFixed(2)}`;
}

export function renderWardrobeSection(root: THREE.Group, busy: boolean): string {
  const w = getNPCWardrobeState(root);
  return (
    `<div class="insp-wardrobe" style="margin:8px 0;padding:8px 9px;border-radius:8px;background:rgba(107,68,42,0.12);border:1px solid rgba(107,68,42,0.28);opacity:${busy ? 0.6 : 1}">` +
    `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">` +
    `<span style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b442a">Wardrobe</span>` +
    `<button class="insp-btn alt" data-act="w-rand" style="flex:0 0 auto;padding:3px 8px;font-size:11px">${busy ? "Loading..." : "Randomize"}</button></div>` +
    `<div style="font-size:10px;text-transform:uppercase;color:#6b442a;margin:4px 0 3px">Head</div>` +
    `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px">${WARDROBE_CATALOG.heads.map((h, i) => `<button type="button" data-act="w-head" data-val="${i}" style="${pillStyle(w.headIdx === i)}">${h.label}</button>`).join("")}</div>` +
    `<div style="font-size:10px;text-transform:uppercase;color:#6b442a;margin:4px 0 3px">Outfit</div>` +
    `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px">${WARDROBE_CATALOG.outfits.map((o, i) => `<button type="button" data-act="w-outfit" data-val="${i}" style="${pillStyle(w.outfitIdx === i)}">${o.label}</button>`).join("")}</div>` +
    `<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">` +
    `<button type="button" data-act="w-hat" style="${pillStyle(w.hat)}">Cowboy Hat: ${w.hat ? "ON" : "OFF"}</button></div>` +
    `<div style="display:grid;grid-template-columns:52px 1fr 34px;align-items:center;gap:6px;font-size:11px;color:#2c1810">` +
    `<span>Height</span><input type="range" data-slide="height" min="0.76" max="0.96" step="0.01" value="${w.heightScale.toFixed(2)}" style="accent-color:#8b2500"/><span>${Math.round((w.heightScale / 0.85) * 100)}%</span>` +
    `<span>Build</span><input type="range" data-slide="build" min="0.88" max="1.18" step="0.01" value="${w.buildScale.toFixed(2)}" style="accent-color:#8b2500"/><span>${Math.round(w.buildScale * 100)}%</span>` +
    `</div></div>`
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
  if (act === "w-rand") return randomizeNPCWardrobe(root);
  if (act === "w-head" && val !== undefined) return applyNPCWardrobe(root, { headIdx: Number(val) });
  if (act === "w-outfit" && val !== undefined) return applyNPCWardrobe(root, { outfitIdx: Number(val) });
  if (act === "w-hat") return applyNPCWardrobe(root, { hat: !getNPCWardrobeState(root).hat });
  return null;
}
