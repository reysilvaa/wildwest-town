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
  const bar = document.createElement("div");
  bar.className =
    "fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2 px-3 py-2 rounded-full bg-stone-950/85 border border-amber-500/50 text-amber-100 text-xs font-semibold z-[11500] backdrop-blur-sm";

  const makeButton = (label: string, onClick: () => void, cls = ""): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `px-3 py-1 rounded-full bg-stone-800/80 hover:bg-amber-700/70 border border-amber-400/40 cursor-pointer transition-colors ${cls}`;
    b.addEventListener("click", onClick);
    return b;
  };

  const mountBtn = makeButton("MOUNT", cb.onMount);
  bar.append(
    mountBtn,
    makeButton("WAVE", cb.onWave),
    makeButton("AIM", cb.onAim),
    makeButton("SHOOT", cb.onShoot, "bg-red-900/60 hover:bg-red-700/75"),
    makeButton("RELEASE", cb.onRelease)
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
