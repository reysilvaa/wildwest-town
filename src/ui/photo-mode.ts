import { isTypingTarget } from "@/control/keyboard.js";

const FILTERS = [
  { id: "none", label: "Natural", css: "none" },
  { id: "sepia", label: "1885 Sepia", css: "sepia(0.82) contrast(1.12) brightness(0.96)" },
  { id: "warm", label: "Golden West", css: "sepia(0.32) saturate(1.35) contrast(1.08)" },
  { id: "noir", label: "Frontier Noir", css: "grayscale(1) contrast(1.28) brightness(0.95)" },
] as const;

export function initPhotoMode(canvas: HTMLCanvasElement, renderNow: () => void) {
  let active = false;
  let filterIdx = 1;

  const bar = document.createElement("div");
  bar.className =
    "fixed bottom-5 left-1/2 -translate-x-1/2 hidden items-center gap-2.5 px-3.5 py-2 rounded-lg bg-stone-950/85 border border-amber-500/50 text-amber-100 text-xs font-semibold tracking-wider z-[12000] backdrop-blur-sm";

  const mkBtn = (label: string, onClick: () => void, accent = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `cursor-pointer px-2.5 py-1.5 rounded border border-amber-500/45 ${accent ? "bg-amber-600/40" : "bg-amber-900/30"} hover:bg-amber-600/50`;
    b.addEventListener("click", onClick);
    return b;
  };

  const applyFilter = () => {
    const p = FILTERS[filterIdx]!;
    canvas.style.filter = active ? p.css : "";
    filterBtn.textContent = `FILTER: ${p.label.toUpperCase()} [F]`;
  };

  const snap = () => {
    renderNow();
    const out = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.filter = FILTERS[filterIdx]!.css;
    ctx.drawImage(canvas, 0, 0);
    Object.assign(document.createElement("a"), {
      download: `wildwest-${FILTERS[filterIdx]!.id}-${Date.now()}.png`,
      href: out.toDataURL("image/png"),
    }).click();
  };

  const filterBtn = mkBtn("", () => {
    filterIdx = (filterIdx + 1) % FILTERS.length;
    applyFilter();
  });
  bar.append(filterBtn, mkBtn("SNAP [SPACE]", snap, true), mkBtn("EXIT [P]", () => toggle(false)));
  document.body.appendChild(bar);

  function toggle(force?: boolean) {
    const next = typeof force === "boolean" ? force : !active;
    if (next === active) return;
    active = next;
    bar.classList.toggle("hidden", !active);
    bar.classList.toggle("flex", active);
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === canvas || el === bar || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
      if (active) {
        el.dataset.photoDisplay ??= el.style.display;
        el.style.display = "none";
      } else if (el.dataset.photoDisplay !== undefined) {
        el.style.display = el.dataset.photoDisplay;
        delete el.dataset.photoDisplay;
      }
    }
    applyFilter();
  }

  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "p") { e.preventDefault(); toggle(); }
    else if (active && k === "escape") toggle(false);
    else if (active && k === "f") { filterIdx = (filterIdx + 1) % FILTERS.length; applyFilter(); }
    else if (active && e.code === "Space") { e.preventDefault(); snap(); }
  });

  return { toggle, isActive: () => active };
}
