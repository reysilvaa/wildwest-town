import { createElement, Lock, type IconNode } from "lucide";
import type { TimeOfDay, WeatherCondition } from "@/world/weather/sun-moon.js";
import { isTypingTarget } from "@/systems/control/keyboard.js";
import { getCommands } from "@/core/engine/commands.js";
import { getQualityPreset } from "@/core/engine/quality.js";
import { gameStore } from "@/core/state/store.js";

function renderLucideIcon(icon: IconNode, size = 12, cls = ""): string {
  const el = createElement(icon, { width: size, height: size, "stroke-width": 2.3 });
  if (cls) el.setAttribute("class", cls);
  return el.outerHTML;
}

export interface SettingsMenuHandlers {
  onToggleTime: () => void;
  onToggleCondition: () => void;
  onToggleCycle: () => void;
  onToggleMute?: () => boolean;
  isMuted?: () => boolean;
  onTriggerDialogue?: () => void;
  onToggleCamera?: () => void;
}

export interface SettingsMenu {
  update: (timeOfDay: TimeOfDay, condition: WeatherCondition, autoCycle: boolean) => void;
  container: HTMLDivElement;
  setAudioMuted: (muted: boolean) => void;
  toggleMenu: (open?: boolean) => void;
}

interface MenuItemDef {
  id: string;
  section?: string;
  label: string;
  shortcut: string;
  getBadge: () => string;
  getDesc: () => string;
  isLocked?: () => boolean;
  action: () => void;
}

export function initSettingsMenu(handlers: SettingsMenuHandlers): SettingsMenu {
  let currentTimeOfDay: TimeOfDay = "day";
  let currentCondition: WeatherCondition = "clear";
  let currentAutoCycle = false;
  let isAudioMuted = handlers.isMuted ? handlers.isMuted() : false;
  let isMenuOpen = false;
  let selectedIdx = 0;
  let isStreetCam = false;

  // Hidden trigger button kept for programmatic open (e.g. from RDR2 Pause Menu)
  const toggleBtn = document.createElement("button");
  toggleBtn.id = "western-menu-toggle";
  toggleBtn.type = "button";
  toggleBtn.className = "hidden";
  document.body.appendChild(toggleBtn);

  const menuContainer = document.createElement("div");
  menuContainer.id = "western-settings-menu";
  menuContainer.className =
    "fixed inset-0 z-[11000] hidden bg-[#070707]/96 text-[#f4f4f0] backdrop-blur-sm select-none";
  menuContainer.setAttribute("role", "dialog");
  menuContainer.setAttribute("aria-label", "Red Canyon Settings Menu");

  const shell = document.createElement("div");
  shell.className =
    "h-full max-w-6xl mx-auto px-8 md:px-14 py-10 md:py-12 grid grid-cols-1 md:grid-cols-[290px_1fr] gap-8 md:gap-14 overflow-hidden";

  // Left column: Title + Hairline + Live Description
  const leftCol = document.createElement("div");
  leftCol.className = "flex flex-col h-full";
  leftCol.innerHTML = `
    <div class="font-rdr text-3xl uppercase tracking-[0.12em] text-[#f4f4f0] pb-3 border-b border-white/25">SETTINGS</div>
    <div id="western-menu-desc" class="mt-5 text-sm leading-relaxed text-[#c6c6c0]"></div>
    <div class="mt-auto pt-4 border-t border-white/20 text-[10px] uppercase tracking-[0.18em] text-white/40">RED CANYON · OPTIONS</div>
  `;

  // Right column: Scrollable RDR2 rows + bottom-right keybind footer
  const rightCol = document.createElement("div");
  rightCol.className = "flex flex-col h-full min-h-0";

  const listContainer = document.createElement("div");
  listContainer.className = "flex-1 overflow-y-auto pr-2 flex flex-col gap-1";

  const footerBar = document.createElement("div");
  footerBar.className =
    "mt-4 pt-3 border-t border-white/20 flex items-center justify-end gap-5 text-[11px] uppercase font-bold tracking-[0.12em] text-[#f4f4f0]";
  footerBar.innerHTML = `
    <span class="text-white/60">NAVIGATE <kbd class="px-1.5 py-0.5 border border-white/35 rounded-[2px] text-[10px] text-white">↑↓</kbd></span>
    <span class="text-white/60">CHANGE <kbd class="px-1.5 py-0.5 border border-white/35 rounded-[2px] text-[10px] text-white">ENTER</kbd></span>
    <button type="button" data-close-settings class="cursor-pointer hover:text-[#ef4444] transition-colors">BACK <kbd class="px-1.5 py-0.5 border border-white/45 rounded-[2px] text-[10px]">ESC</kbd></button>
  `;

  rightCol.append(listContainer, footerBar);
  shell.append(leftCol, rightCol);
  menuContainer.appendChild(shell);
  document.body.appendChild(menuContainer);

  const descEl = leftCol.querySelector("#western-menu-desc") as HTMLDivElement;
  const closeFooterBtn = footerBar.querySelector("[data-close-settings]") as HTMLButtonElement;

  function toggleCamera() {
    isStreetCam = !isStreetCam;
    if (typeof (window as unknown as { __toggleCameraView?: () => void }).__toggleCameraView === "function") {
      (window as unknown as { __toggleCameraView: () => void }).__toggleCameraView();
    }
    renderRows();
  }

  function triggerTalk() {
    if (typeof (window as unknown as { triggerConversation?: (a?: number, b?: number) => void }).triggerConversation === "function") {
      (window as unknown as { triggerConversation: (a?: number, b?: number) => void }).triggerConversation(0, 1);
    }
    renderRows();
  }

  function inspectNextNPC() {
    if (typeof (window as unknown as { inspectNPC?: (i?: number) => void }).inspectNPC === "function") {
      (window as unknown as { inspectNPC: (i?: number) => void }).inspectNPC(0);
    }
    renderRows();
  }

  function toggleWasdGuide() {
    const el = document.getElementById("wasd-indicator");
    if (el) {
      const isVisible = el.classList.contains("opacity-100");
      if (isVisible) {
        el.classList.remove("opacity-100");
        el.classList.add("opacity-0");
      } else {
        el.classList.remove("opacity-0");
        el.classList.add("opacity-100");
      }
    }
    renderRows();
  }

  const menuItems: MenuItemDef[] = [
    {
      id: "time-of-day",
      section: "WORLD & WEATHER",
      label: "Time of Day",
      shortcut: "N",
      isLocked: () => currentAutoCycle,
      getBadge: () => {
        const t = currentTimeOfDay === "day" ? "DAY" : currentTimeOfDay === "sunset" ? "DUSK" : "NIGHT";
        return currentAutoCycle ? `${renderLucideIcon(Lock, 11, "inline-block align-[-1px] mr-1")}${t}` : t;
      },
      getDesc: () =>
        currentAutoCycle
          ? "Locked while Day Cycle is ON. Turn off Day Cycle [C] to set time manually."
          : "Advance frontier sunlight between noon, golden sunset, and starry midnight. [Shortcut: N]",
      action: () => {
        if (!currentAutoCycle) handlers.onToggleTime();
      },
    },
    {
      id: "weather",
      label: "Weather",
      shortcut: "R",
      getBadge: () => (currentCondition === "rain" ? "STORM" : currentCondition === "dust" ? "DUST" : "FAIR"),
      getDesc: () => "Cycle frontier weather: Clear, Rainstorm with thunder, or blinding Dust Storm. [Shortcut: R]",
      action: () => handlers.onToggleCondition(),
    },
    {
      id: "day-cycle",
      label: "Day Cycle",
      shortcut: "C",
      getBadge: () => (currentAutoCycle ? "6M LOOP" : "OFF"),
      getDesc: () => "Automate 6-minute realistic progression of sun, moon, and lighting. [Shortcut: C]",
      action: () => handlers.onToggleCycle(),
    },
    {
      id: "graphics-quality",
      section: "GRAPHICS & AUDIO",
      label: "Graphics Quality",
      shortcut: "",
      getBadge: () => {
        const q = gameStore.getState().quality;
        return q === "auto" ? `AUTO (${getQualityPreset("auto").tier.toUpperCase()})` : q.toUpperCase();
      },
      getDesc: () =>
        "Adjust rendering resolution, shadows, and post-processing for your device (Auto detects your GPU).",
      action: () => {
        gameStore.getState().cycleQuality();
        renderRows();
      },
    },
    {
      id: "frontier-audio",
      label: "Red Canyon Music",
      shortcut: "M",
      getBadge: () => (isAudioMuted ? "MUTED" : "ACTIVE"),
      getDesc: () => "Toggle authentic western acoustic guitar, banjo, and environmental audio. [Shortcut: M]",
      action: () => {
        if (handlers.onToggleMute) {
          isAudioMuted = handlers.onToggleMute();
          renderRows();
        }
      },
    },
    {
      id: "trigger-talk",
      label: "Trigger Dialogue",
      shortcut: "T",
      getBadge: () => "CHAT",
      getDesc: () => "Prompt nearby town residents to initiate spontaneous voice conversation. [Shortcut: T]",
      action: triggerTalk,
    },
    {
      id: "camera-view",
      label: "Camera View",
      shortcut: "V",
      getBadge: () => (isStreetCam ? "STREET" : "ORBIT"),
      getDesc: () => "Switch camera between free-orbit town overview and street-level exploration.",
      action: toggleCamera,
    },
    {
      id: "town-residents",
      label: "Town Residents",
      shortcut: "I",
      getBadge: () => `${(window as unknown as { __npcs?: unknown[] }).__npcs?.length ?? 10} CITIZENS`,
      getDesc: () => "Inspect autonomous townsfolk navigating the boardwalks, saloon, and depot.",
      action: inspectNextNPC,
    },
    {
      id: "controls-guide",
      label: "Controls Guide",
      shortcut: "H",
      getBadge: () => "WASD + MOUSE",
      getDesc: () => "WASD to walk · Mouse to look · [L] or [Tab] to toggle this Settings menu.",
      action: toggleWasdGuide,
    },
    {
      id: "ride-horse",
      section: "TOWN ACTIONS",
      label: "Ride Horse",
      shortcut: "",
      getBadge: () => (getCommands().isRidingHorse?.() ? "RIDING" : "MOUNT"),
      getDesc: () => "Mount or dismount the nearest horse and ride around town with WASD + Shift.",
      action: () => {
        getCommands().toggleRideHorse?.();
        toggleMenu(false);
        renderRows();
      },
    },
    {
      id: "build-mode",
      label: "Build Mode",
      shortcut: "",
      getBadge: () => "PROPS",
      getDesc: () => "Select, move, rotate, scale, or place Western props in the town.",
      action: () => {
        toggleMenu(false);
        getCommands().toggleBuildMode?.();
      },
    },
    {
      id: "photo-mode",
      label: "Photo Mode",
      shortcut: "",
      getBadge: () => "CAMERA",
      getDesc: () => "Hide HUD, apply 1885 sepia/noir filters, and capture a PNG snapshot.",
      action: () => {
        toggleMenu(false);
        getCommands().togglePhotoMode?.();
      },
    },
    {
      id: "walkthrough",
      label: "Walkthrough Tour",
      shortcut: "G",
      getBadge: () => "REPLAY",
      getDesc: () => "Replay the interactive 3D walkthrough tour of Kertanegara Canyon features.",
      action: () => {
        toggleMenu(false);
        (window as unknown as { __startOnboarding?: () => void }).__startOnboarding?.();
      },
    },
  ];



  function renderRows(): void {
    listContainer.innerHTML = "";
    menuItems.forEach((item, idx) => {
      if (item.section) {
        const hdr = document.createElement("div");
        hdr.className =
          "font-rdr text-center text-sm uppercase tracking-[0.16em] text-[#e5e5df] pt-3 pb-1.5";
        hdr.textContent = item.section;
        listContainer.appendChild(hdr);
      }

      const row = document.createElement("div");
      const isSelected = idx === selectedIdx;
      const isLocked = item.isLocked?.() ?? false;
      row.dataset.rowIdx = String(idx);
      row.className =
        "rdr-settings-row flex items-center justify-between px-4 py-2.5 text-sm border transition-colors cursor-pointer " +
        (isSelected
          ? "bg-[#1a1414] border-[#c81e1e] text-white"
          : "bg-[#141414]/95 border-white/5 text-[#d6d6d0] hover:border-white/20") +
        (isLocked ? " opacity-50 cursor-not-allowed" : "");
      row.setAttribute("role", "menuitem");
      row.setAttribute("tabindex", "0");
      if (isLocked) row.setAttribute("aria-disabled", "true");

      const badge = item.getBadge();
      row.innerHTML = `
        <span class="flex items-center gap-2 font-medium">${item.label}</span>
        <span class="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em]">
          <span class="rdr-arrow ${isSelected ? "opacity-100" : "opacity-0"} text-white/80">&lsaquo;</span>
          <span>${badge}</span>
          <span class="rdr-arrow ${isSelected ? "opacity-100" : "opacity-0"} text-white/80">&rsaquo;</span>
        </span>
      `;

      row.addEventListener("mouseenter", () => {
        selectedIdx = idx;
        updateSelectedRowVisuals();
      });

      row.addEventListener("click", () => {
        selectedIdx = idx;
        if (!isLocked) item.action();
        updateSelectedRowVisuals();
      });

      listContainer.appendChild(row);
    });

    updateDescription();
  }

  function updateSelectedRowVisuals(): void {
    const rows = listContainer.querySelectorAll<HTMLDivElement>(".rdr-settings-row");
    rows.forEach((r) => {
      const i = Number(r.dataset.rowIdx);
      const active = i === selectedIdx;
      r.classList.toggle("border-[#c81e1e]", active);
      r.classList.toggle("bg-[#1a1414]", active);
      r.classList.toggle("text-white", active);
      r.classList.toggle("border-white/5", !active);
      r.classList.toggle("bg-[#141414]/95", !active);
      r.classList.toggle("text-[#d6d6d0]", !active);
      r.querySelectorAll(".rdr-arrow").forEach((a) => {
        a.classList.toggle("opacity-100", active);
        a.classList.toggle("opacity-0", !active);
      });
    });
    updateDescription();
  }

  function updateDescription(): void {
    const item = menuItems[selectedIdx];
    if (item && descEl) {
      descEl.textContent = item.getDesc();
    }
  }

  function toggleMenu(open?: boolean): void {
    isMenuOpen = open !== undefined ? open : !isMenuOpen;
    menuContainer.classList.toggle("hidden", !isMenuOpen);
    if (isMenuOpen) renderRows();
  }

  closeFooterBtn.addEventListener("click", () => toggleMenu(false));
  toggleBtn.addEventListener("click", () => toggleMenu());

  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;

    if (e.key.toLowerCase() === "l" || e.key === "Tab") {
      e.preventDefault();
      toggleMenu();
      return;
    }

    if (!isMenuOpen) return;

    if (e.key === "Escape") {
      e.preventDefault();
      toggleMenu(false);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % menuItems.length;
      updateSelectedRowVisuals();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + menuItems.length) % menuItems.length;
      updateSelectedRowVisuals();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const item = menuItems[selectedIdx];
      item?.action();
      updateSelectedRowVisuals();
    } else if (e.key.toLowerCase() === "n") {
      handlers.onToggleTime();
    } else if (e.key.toLowerCase() === "r") {
      handlers.onToggleCondition();
    } else if (e.key.toLowerCase() === "c") {
      handlers.onToggleCycle();
    } else if (e.key.toLowerCase() === "t") {
      triggerTalk();
    }
  });

  (window as unknown as { __updateAudioUI?: (muted: boolean) => void }).__updateAudioUI = (muted: boolean) => {
    isAudioMuted = muted;
    renderRows();
  };

  renderRows();

  function update(timeOfDay: TimeOfDay, condition: WeatherCondition, autoCycle: boolean): void {
    currentTimeOfDay = timeOfDay;
    currentCondition = condition;
    currentAutoCycle = autoCycle;
    renderRows();
  }

  function setAudioMuted(muted: boolean): void {
    isAudioMuted = muted;
    renderRows();
  }

  return {
    update,
    setAudioMuted,
    toggleMenu,
    container: menuContainer,
  };
}

