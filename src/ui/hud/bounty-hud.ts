import { gameStore } from "@/core/state/store.js";

/**
 * Compact Wild West Bounty & Reputation HUD pill + transient toast notification.
 */
export function initBountyHUD(): void {
  const pill = document.createElement("div");
  pill.className =
    "fixed top-3 right-3 z-[10500] flex items-center gap-2 px-3 py-1 rounded-full bg-[#1c1410]/85 border border-[#c89347]/55 text-[#f2e5cc] text-[11px] font-bold tracking-wide shadow-lg backdrop-blur-sm pointer-events-none select-none";
  pill.innerHTML = `<span class="text-[#e0a957]" data-rank>DRIFTER</span><span class="opacity-40">·</span><span data-bounty>$0</span>`;
  document.body.appendChild(pill);

  const toast = document.createElement("div");
  toast.className =
    "fixed top-12 right-3 z-[10500] px-3 py-1 rounded-lg bg-[#2a1d15]/95 border border-[#e0a957]/70 text-[#f5d08a] text-[11px] font-bold tracking-wide shadow-xl opacity-0 transition-opacity duration-300 pointer-events-none select-none";
  document.body.appendChild(toast);

  const rankEl = pill.querySelector<HTMLSpanElement>("[data-rank]");
  const bountyEl = pill.querySelector<HTMLSpanElement>("[data-bounty]");
  let hideTimer = 0;

  const syncPill = (rank: string, bounty: number) => {
    if (rankEl) rankEl.textContent = rank.toUpperCase();
    if (bountyEl) bountyEl.textContent = `$${bounty}`;
  };

  const init = gameStore.getState();
  syncPill(init.rank, init.bounty);

  gameStore.subscribe(
    (s) => s.bountyToastSeq,
    () => {
      const { rank, bounty, bountyToast } = gameStore.getState();
      syncPill(rank, bounty);
      if (bountyToast) {
        toast.textContent = bountyToast;
        toast.style.opacity = "1";
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
          toast.style.opacity = "0";
        }, 2600);
      }
    }
  );
}
