import { isTypingTarget } from "@/systems/control/keyboard.js";
import { KEYBINDS } from "@/core/constants/keybinds.js";
import { BaseUIOverlay } from "@/ui/shared/overlay.js";

const FILTERS = [
  { id: "none", label: "Natural", css: "none" },
  { id: "sepia", label: "1885 Sepia", css: "sepia(0.82) contrast(1.12) brightness(0.96)" },
  { id: "warm", label: "Golden West", css: "sepia(0.32) saturate(1.35) contrast(1.08)" },
  { id: "noir", label: "Frontier Noir", css: "grayscale(1) contrast(1.28) brightness(0.95)" },
] as const;

export class PhotoMode extends BaseUIOverlay {
  private filterIdx = 1;
  private readonly filterBtn: HTMLButtonElement;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly renderNow: () => void
  ) {
    super("fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2.5 px-3.5 py-2 rounded-lg bg-stone-950/85 border border-amber-500/50 text-amber-100 text-xs font-semibold tracking-wider z-[12000] backdrop-blur-sm");
    this.filterBtn = this.makeButton("", () => this.cycleFilter());
    this.container.append(
      this.filterBtn,
      this.makeButton("SNAP [SPACE]", () => this.snap(), "bg-amber-600/40"),
      this.makeButton("EXIT [P]", () => this.toggle(false))
    );
    window.addEventListener("keydown", this.onKeyDown);
  }

  private applyFilter(): void {
    const p = FILTERS[this.filterIdx]!;
    this.canvas.style.filter = this.active ? p.css : "";
    this.filterBtn.textContent = `FILTER: ${p.label.toUpperCase()} [F]`;
  }

  private cycleFilter(): void {
    this.filterIdx = (this.filterIdx + 1) % FILTERS.length;
    this.applyFilter();
  }

  public snap(): void {
    this.renderNow();
    const out = Object.assign(document.createElement("canvas"), { width: this.canvas.width, height: this.canvas.height });
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.filter = FILTERS[this.filterIdx]!.css;
    ctx.drawImage(this.canvas, 0, 0);
    Object.assign(document.createElement("a"), {
      download: `wildwest-${FILTERS[this.filterIdx]!.id}-${Date.now()}.png`,
      href: out.toDataURL("image/png"),
    }).click();
  }

  protected override onToggle(active: boolean): void {
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === this.canvas || el === this.container || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
      if (active) {
        el.dataset.photoDisplay ??= el.style.display;
        el.style.display = "none";
      } else if (el.dataset.photoDisplay !== undefined) {
        el.style.display = el.dataset.photoDisplay;
        delete el.dataset.photoDisplay;
      }
    }
    this.applyFilter();
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === KEYBINDS.pause) { e.preventDefault(); this.toggle(); }
    else if (this.active && k === KEYBINDS.cancel) this.toggle(false);
    else if (this.active && k === "f") this.cycleFilter();
    else if (this.active && e.code === "Space") { e.preventDefault(); this.snap(); }
  };

  public override dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    super.dispose();
  }
}

export const initPhotoMode = (canvas: HTMLCanvasElement, renderNow: () => void): PhotoMode =>
  new PhotoMode(canvas, renderNow);
