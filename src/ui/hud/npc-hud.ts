import { createButton, createPanel } from "@/ui/shared/components.js";

export interface NPCHudCallbacks {
  onMount: () => void;
  onWave: () => void;
  onAim: () => void;
  onShoot: () => void;
  onRelease: () => void;
}

export interface NPCHud {
  setVisible: (visible: boolean) => void;
  setMountLabel: (label: "MOUNT" | "DISMOUNT") => void;
  dispose: () => void;
}

/**
 * Bottom action bar HUD when player is actively controlling an NPC.
 */
export function initNPCHud(cb: NPCHudCallbacks): NPCHud {
  const bar = createPanel({
    variant: "pill",
    className: "fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 z-[11500]",
  });

  const mountBtn = createButton({ label: "MOUNT", size: "pill", onClick: cb.onMount });
  bar.append(
    mountBtn,
    createButton({ label: "WAVE", size: "pill", onClick: cb.onWave }),
    createButton({ label: "AIM", size: "pill", onClick: cb.onAim }),
    createButton({ label: "SHOOT", variant: "destructive", size: "pill", onClick: cb.onShoot }),
    createButton({ label: "RELEASE", variant: "ghost", size: "pill", onClick: cb.onRelease })
  );
  document.body.appendChild(bar);

  return {
    setVisible(visible: boolean) {
      bar.classList.toggle("hidden", !visible);
      bar.classList.toggle("flex", visible);
    },
    setMountLabel(label: "MOUNT" | "DISMOUNT") {
      if (mountBtn.textContent !== label) mountBtn.textContent = label;
    },
    dispose() {
      bar.remove();
    },
  };
}
