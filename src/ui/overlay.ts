/**
 * Base HUD/toolbar overlay encapsulating visibility toggling, button creation, and cleanup.
 */
export abstract class BaseUIOverlay {
  protected active = false;
  protected readonly container: HTMLDivElement;

  constructor(containerClass: string) {
    this.container = document.createElement("div");
    this.container.className = containerClass;
    document.body.appendChild(this.container);
  }

  protected makeButton(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-2.5 py-1 rounded border border-amber-500/45 bg-stone-900/80 hover:bg-amber-600/50 text-amber-100 text-xs font-semibold ${cls}`;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  public isActive = (): boolean => this.active;

  public toggle(force?: boolean): void {
    const next = typeof force === "boolean" ? force : !this.active;
    if (next === this.active) return;
    this.active = next;
    this.container.classList.toggle("hidden", !this.active);
    this.container.classList.toggle("flex", this.active);
    this.onToggle(this.active);
  }

  protected onToggle(_active: boolean): void {}

  public dispose(): void {
    this.toggle(false);
    this.container.remove();
  }
}

export { BaseUIOverlay as BaseUI };
