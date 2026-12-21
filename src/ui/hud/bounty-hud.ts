import { gameStore } from "@/core/state/store.js";
import { createToast } from "@/ui/shared/components.js";

/**
 * Clean RDR2-inspired top-right Wanted / Location banner + mid-left transient notification.
 */
export function initBountyHUD(): void {
  const banner = document.createElement("div");
  banner.className =
    "fixed top-4 right-0 z-[10300] pl-16 pr-6 py-2 text-right pointer-events-none select-none " +
    "bg-gradient-to-l from-black/75 via-black/35 to-transparent";
  banner.innerHTML = `
    <div data-wanted class="font-rdr text-sm uppercase tracking-[0.14em] text-[#ef4444] drop-shadow">DRIFTER</div>
    <div class="my-1 h-[1px] w-44 ml-auto bg-gradient-to-l from-white/55 via-white/25 to-transparent"></div>
    <div data-sub class="font-rdr text-xs uppercase tracking-[0.14em] text-white/75 drop-shadow">SOLOWI VALLEY · DAY</div>
    <div class="font-rdr text-3xl uppercase tracking-[0.08em] text-[#f4f4f0] leading-none drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">KERTANEGARA GULCH</div>
  `;
  document.body.appendChild(banner);

  const toast = createToast(
    "fixed top-1/3 left-5 z-[10300] border-l-2 border-l-[#c81e1e] border-y-0 border-r-0 bg-gradient-to-r from-black/80 via-black/50 to-transparent px-4 py-2 text-left"
  );

  const wantedEl = banner.querySelector<HTMLDivElement>("[data-wanted]");
  const subEl = banner.querySelector<HTMLDivElement>("[data-sub]");

  const syncBanner = () => {
    const { rank, bounty, timeOfDay, condition } = gameStore.getState();
    if (wantedEl) {
      wantedEl.textContent = bounty > 0 ? `WANTED · $${bounty} · ${rank}` : rank;
    }
    if (subEl) {
      const cond = condition === "clear" ? "" : ` · ${condition.toUpperCase()}`;
      subEl.textContent = `SOLOWI VALLEY · ${timeOfDay.toUpperCase()}${cond}`;
    }
  };

  syncBanner();
  gameStore.subscribe((s) => `${s.timeOfDay}|${s.condition}|${s.bounty}|${s.rank}`, syncBanner);
  gameStore.subscribe(
    (s) => s.bountyToastSeq,
    () => {
      const { bountyToast } = gameStore.getState();
      if (bountyToast) toast.show(bountyToast, 3200);
    }
  );
}
