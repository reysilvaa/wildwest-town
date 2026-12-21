import { Clock } from "lucide";
import { gameStore } from "@/core/state/store.js";
import { getCommands } from "@/core/engine/commands.js";
import { renderIcon } from "@/ui/shared/dom.js";

export interface PauseController {
  toggle: () => void;
}

export function initPauseControl(): PauseController {
  const toggle = () => gameStore.getState().togglePaused();

  // Ultra-subtle RDR2 bottom-right keybind hint (zero top-bar clutter)
  const cornerHint = document.createElement("div");
  cornerHint.className =
    "fixed bottom-4 right-5 z-[10200] flex items-center gap-3 text-[10px] uppercase font-semibold tracking-[0.14em] text-white/55 pointer-events-none select-none drop-shadow";
  cornerHint.innerHTML = `<span>MENU <kbd class="px-1 py-0.5 border border-white/30 rounded-[2px] text-[9px] text-white/80">ESC</kbd></span><span>SETTINGS <kbd class="px-1 py-0.5 border border-white/30 rounded-[2px] text-[9px] text-white/80">L</kbd></span><span>PHOTO <kbd class="px-1 py-0.5 border border-white/30 rounded-[2px] text-[9px] text-white/80">F6</kbd></span>`;
  document.body.appendChild(cornerHint);

  // Iconic RDR2-style slanted crimson pause screen + monochrome canvas backdrop
  const overlay = document.createElement("div");
  overlay.id = "rdr-pause-overlay";
  overlay.className =
    "fixed inset-0 z-[10400] hidden select-none pointer-events-auto bg-gradient-to-r from-black/55 via-black/15 to-black/45";

  const ribbon = document.createElement("div");
  ribbon.className =
    "relative h-full w-[min(360px,72vw)] bg-[#b80c09] flex flex-col justify-between px-8 py-10 shadow-[12px_0_40px_rgba(0,0,0,0.75)]";
  ribbon.style.clipPath = "polygon(0 0, 74% 0, 100% 100%, 0 100%)";

  const crest = document.createElement("div");
  crest.className = "text-[#0a0a0a] opacity-90 pl-2";
  crest.innerHTML = renderIcon(Clock, 44, 2.2);

  const nav = document.createElement("nav");
  nav.className = "flex flex-col gap-1.5 my-auto pl-2";

  const menuItems: Array<{ label: string; action: () => void }> = [
    { label: "RESUME", action: () => gameStore.getState().setPaused(false) },
    {
      label: "SETTINGS",
      action: () => {
        gameStore.getState().setPaused(false);
        document.getElementById("western-menu-toggle")?.click();
      },
    },
    {
      label: "TOWN BUILDER",
      action: () => {
        gameStore.getState().setPaused(false);
        getCommands()?.toggleBuildMode?.();
      },
    },
    {
      label: "PHOTO MODE",
      action: () => {
        gameStore.getState().setPaused(false);
        getCommands()?.togglePhotoMode?.();
      },
    },
    {
      label: "RIDE HORSE",
      action: () => {
        gameStore.getState().setPaused(false);
        getCommands()?.toggleRideHorse?.();
      },
    },
  ];

  for (let i = 0; i < menuItems.length; i++) {
    const item = menuItems[i]!;
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = item.label;
    el.className =
      "font-rdr text-left uppercase text-3xl tracking-[0.06em] leading-tight cursor-pointer transition-colors duration-100 " +
      (i === 0 ? "text-white" : "text-[#0a0a0a] hover:text-white");
    el.addEventListener("click", item.action);
    nav.appendChild(el);
  }

  const footer = document.createElement("div");
  footer.className = "text-[10px] uppercase font-bold tracking-[0.16em] text-[#0a0a0a]/80 pl-2";
  footer.textContent = "RED CANYON · 1885";

  ribbon.append(crest, nav, footer);

  const hints = document.createElement("div");
  hints.className =
    "fixed bottom-5 right-6 flex items-center gap-4 text-[11px] uppercase font-bold tracking-[0.12em] text-[#f4f4f0] drop-shadow";
  hints.innerHTML = `<span>SELECT <kbd class="px-1.5 py-0.5 border border-white/50 rounded-[2px] text-[10px]">CLICK</kbd></span><span>RESUME <kbd class="px-1.5 py-0.5 border border-white/50 rounded-[2px] text-[10px]">ESC</kbd></span>`;

  overlay.append(ribbon, hints);
  document.body.appendChild(overlay);

  const sync = (paused: boolean) => {
    overlay.classList.toggle("hidden", !paused);
    cornerHint.classList.toggle("hidden", paused);
    const canvas = document.querySelector("canvas");
    if (canvas instanceof HTMLCanvasElement) {
      canvas.style.filter = paused ? "grayscale(1) contrast(1.22) brightness(0.86)" : "";
    }
  };

  sync(gameStore.getState().paused);
  gameStore.subscribe((s) => s.paused, sync);
  (window as unknown as { togglePause: () => void }).togglePause = toggle;

  return { toggle };
}
