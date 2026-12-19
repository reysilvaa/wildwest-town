import * as THREE from "three";
import type { InteractiveBuilding } from "@/environment/world/town.js";

interface PanelNode {
  el: HTMLDivElement;
  sig: string;
  lastTf: string;
}

export class BuildingPanelUI {
  private readonly layer: HTMLDivElement;
  private readonly nodes = new Map<string, PanelNode>();
  private readonly proj = new THREE.Vector3();
  private vpW = window.innerWidth;
  private vpH = window.innerHeight;

  constructor(
    private readonly getBuildings: () => readonly InteractiveBuilding[],
    private readonly onSelectBuilding?: (building: InteractiveBuilding) => void
  ) {
    this.layer = document.createElement("div");
    this.layer.className = "bldg-occ-layer";
    document.body.appendChild(this.layer);
    window.addEventListener("resize", this.onResize);
  }

  private readonly onResize = (): void => {
    this.vpW = window.innerWidth;
    this.vpH = window.innerHeight;
  };

  public update(camera: THREE.Camera): void {
    const buildings = this.getBuildings();

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i]!;
      const occ = b.occupants;
      let entry = this.nodes.get(b.id);

      if (occ.length === 0) {
        if (entry && entry.el.style.display !== "none") {
          entry.el.style.display = "none";
          entry.sig = "";
          entry.lastTf = "";
        }
        continue;
      }

      this.proj.copy(b.roofPos).project(camera);
      const dist = camera.position.distanceTo(b.roofPos);
      const inView = this.proj.z >= -1 && this.proj.z <= 1 && dist < 85;

      if (!inView) {
        if (entry && entry.el.style.display !== "none") {
          entry.el.style.display = "none";
          entry.lastTf = "";
        }
        continue;
      }

      if (!entry) {
        const el = document.createElement("div");
        el.className = "bldg-occ-bubble";
        if (this.onSelectBuilding) {
          el.style.pointerEvents = "auto";
          el.style.cursor = "pointer";
          el.title = `Click to focus on ${b.label}`;
          el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const current = this.getBuildings().find((item) => item.id === b.id);
            if (current) this.onSelectBuilding?.(current);
          });
        }
        this.layer.appendChild(el);
        entry = { el, sig: "", lastTf: "" };
        this.nodes.set(b.id, entry);
      }

      let sig = "";
      for (let k = 0; k < occ.length; k++) sig += (k > 0 ? "," : "") + occ[k]!.id;
      if (entry.sig !== sig) {
        entry.sig = sig;
        let chips = "";
        for (let k = 0; k < occ.length; k++) {
          const o = occ[k]!;
          chips +=
            `<div class="bldg-occ-chip">` +
            `<img class="bldg-occ-avatar" src="${o.portraitUrl}" alt="${o.name}" />` +
            `<span class="bldg-occ-name">${o.name}</span>` +
            `</div>`;
        }
        entry.el.innerHTML = `<div class="bldg-occ-title">${b.label} (${occ.length})</div><div class="bldg-occ-faces">${chips}</div>`;
      }

      const sx = ((this.proj.x * 0.5 + 0.5) * this.vpW).toFixed(1);
      const sy = ((-this.proj.y * 0.5 + 0.5) * this.vpH).toFixed(1);
      const scale = Math.max(0.65, Math.min(1.05, 36 / Math.max(18, dist))).toFixed(2);
      const tf = `translate3d(${sx}px,${sy}px,0) translate(-50%,-100%) scale(${scale})`;
      if (entry.el.style.display !== "flex") entry.el.style.display = "flex";
      if (entry.lastTf !== tf) {
        entry.lastTf = tf;
        entry.el.style.transform = tf;
      }
    }
  }

  public dispose(): void {
    window.removeEventListener("resize", this.onResize);
    this.layer.remove();
  }
}

export const initBuildingPanels = (
  getBuildings: () => readonly InteractiveBuilding[],
  onSelectBuilding?: (building: InteractiveBuilding) => void
): BuildingPanelUI => new BuildingPanelUI(getBuildings, onSelectBuilding);
