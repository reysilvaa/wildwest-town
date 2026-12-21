/**
 * RDR2 Noir & Crimson Game UI Primitives (shadcn-style variant system for Vanilla TS + Tailwind v4).
 * Palette: Obsidian Black (#0a0a0a), Ash Hairline (#ffffff/18), Off-White (#f4f4f0), Crimson Red (#c81e1e).
 */

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export const UI_SURFACE = {
  bar: "rounded-[2px] bg-[#0a0a0a]/90 border border-white/15 text-[#f4f4f0] shadow-[0_8px_24px_rgba(0,0,0,0.75)] backdrop-blur-md",
  pill: "rounded-[2px] bg-[#0a0a0a]/90 border border-white/15 text-[#f4f4f0] shadow-[0_8px_24px_rgba(0,0,0,0.75)] backdrop-blur-md",
  card: "rounded-[2px] bg-[#0a0a0a]/95 border border-white/18 text-[#f4f4f0] shadow-[0_14px_36px_rgba(0,0,0,0.85)] backdrop-blur-md",
} as const;

export type ButtonVariant = "default" | "primary" | "destructive" | "ghost";
type ButtonSize = "sm" | "md" | "pill";

const BUTTON_BASE =
  "font-rdr inline-flex items-center justify-center gap-1.5 uppercase tracking-[0.1em] cursor-pointer select-none border transition-colors duration-150 focus:outline-none";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-[#0a0a0a]/90 hover:bg-[#161616]/95 hover:border-[#c81e1e] border-white/18 text-[#f4f4f0]",
  primary: "bg-[#b91c1c]/90 hover:bg-[#dc2626] border-[#ef4444]/85 text-[#ffffff] font-bold",
  destructive: "bg-[#991b1b]/95 hover:bg-[#b91c1c] border-[#ef4444] text-[#ffffff]",
  ghost: "bg-transparent hover:bg-white/10 hover:border-white/20 border-transparent text-[#f4f4f0]/80",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "px-2.5 py-1.5 rounded-[2px] text-[11px] leading-none",
  md: "px-3.5 py-2 rounded-[2px] text-xs leading-none",
  pill: "px-3.5 py-2 rounded-[2px] text-[11px] leading-none",
};

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  onClick?: (e: MouseEvent) => void;
}

export function createButton({
  label,
  variant = "default",
  size = "sm",
  className,
  onClick,
}: ButtonProps): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.className = cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className);
  if (onClick) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick(e);
    });
  }
  return btn;
}

export interface PanelProps {
  variant?: keyof typeof UI_SURFACE;
  className?: string;
}

export function createPanel({ variant = "bar", className }: PanelProps = {}): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cn(UI_SURFACE[variant], className);
  return el;
}

export interface ToastController {
  el: HTMLDivElement;
  show: (message: string, durationMs?: number) => void;
}

export function createToast(className = "fixed top-12 right-3 z-[10500]"): ToastController {
  const el = document.createElement("div");
  el.className = cn(
    "px-3 py-1.5 rounded-[2px] bg-[#0a0a0a]/95 border border-[#c81e1e] text-[#f4f4f0] text-[11px] uppercase font-bold tracking-[0.1em] shadow-xl opacity-0 transition-opacity duration-300 pointer-events-none select-none",
    className
  );
  document.body.appendChild(el);

  let timer = 0;
  return {
    el,
    show(message: string, durationMs = 2600): void {
      el.textContent = message;
      el.style.opacity = "1";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        el.style.opacity = "0";
      }, durationMs);
    },
  };
}
